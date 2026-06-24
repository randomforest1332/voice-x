import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SecretCipher } from './secret-cipher.service';
import { AvailableNumber, TwilioCreds, TwilioService } from './twilio.service';

export interface PhoneNumberView {
  id: string;
  e164: string;
  twilioSid: string | null;
  twilioAccountSid: string | null;
  agentId: string | null;
  agentName: string | null;
  createdAt: Date;
}

interface ImportInput {
  phoneNumber: string;
  agentId: string;
  accountSid: string;
  authToken: string;
}

@Injectable()
export class PhoneNumbersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly twilio: TwilioService,
    private readonly cipher: SecretCipher,
  ) {}

  async list(ownerId: string): Promise<PhoneNumberView[]> {
    const numbers = await this.prisma.phoneNumber.findMany({
      where: { ownerId },
      orderBy: { createdAt: 'desc' },
      include: { agent: { select: { id: true, name: true } } },
    });
    return numbers.map((n) => this.toView(n));
  }

  searchAvailable(opts: {
    areaCode?: number;
    contains?: string;
  }): Promise<AvailableNumber[]> {
    return this.twilio.searchAvailable(opts);
  }

  /**
   * Import a number from the user's own Twilio account. We point its Voice
   * webhook at us using the supplied credentials, then store the SID + the
   * encrypted Auth Token so we can validate inbound webhooks and manage it later.
   */
  async importExisting(
    ownerId: string,
    input: ImportInput,
  ): Promise<PhoneNumberView> {
    if (!this.cipher.available) {
      throw new BadRequestException(
        'Server is missing CREDENTIALS_ENC_KEY, so Twilio tokens cannot be stored securely. Set it and retry.',
      );
    }
    await this.ensureAgentOwned(input.agentId, ownerId);

    const creds: TwilioCreds = {
      accountSid: input.accountSid,
      authToken: input.authToken,
    };
    const provisioned = await this.twilio.importExisting(creds, input.phoneNumber);

    return this.persist(ownerId, input.agentId, {
      e164: provisioned.phoneNumber,
      twilioSid: provisioned.sid,
      accountSid: input.accountSid,
      authTokenEnc: this.cipher.encrypt(input.authToken),
    });
  }

  /** Buy a number from the platform Twilio account and attach it to an agent. */
  async buy(
    ownerId: string,
    phoneNumber: string,
    agentId: string,
  ): Promise<PhoneNumberView> {
    if (!this.cipher.available) {
      throw new BadRequestException('Server is missing CREDENTIALS_ENC_KEY.');
    }
    await this.ensureAgentOwned(agentId, ownerId);
    const platform = this.twilio.platformCreds; // throws if not configured
    const provisioned = await this.twilio.purchase(phoneNumber);
    return this.persist(ownerId, agentId, {
      e164: provisioned.phoneNumber,
      twilioSid: provisioned.sid,
      accountSid: platform.accountSid,
      authTokenEnc: this.cipher.encrypt(platform.authToken),
    });
  }

  /** Re-point an existing number at a different agent. */
  async attach(
    ownerId: string,
    id: string,
    agentId: string,
  ): Promise<PhoneNumberView> {
    const number = await this.ensureOwned(id, ownerId);
    await this.ensureAgentOwned(agentId, ownerId);
    // Make sure Twilio still points its webhook at us (idempotent), using the
    // number's stored credentials.
    const creds = this.credsFor(number);
    if (number.twilioSid && creds) {
      await this.twilio.configureWebhook(creds, number.twilioSid);
    }
    const updated = await this.prisma.phoneNumber.update({
      where: { id },
      data: { agentId },
      include: { agent: { select: { id: true, name: true } } },
    });
    return this.toView(updated);
  }

  /** Remove the local mapping. Optionally release the number back to Twilio. */
  async remove(
    ownerId: string,
    id: string,
    release: boolean,
  ): Promise<{ id: string }> {
    const number = await this.ensureOwned(id, ownerId);
    const creds = this.credsFor(number);
    if (release && number.twilioSid && creds) {
      await this.twilio.release(creds, number.twilioSid);
    }
    await this.prisma.phoneNumber.delete({ where: { id } });
    return { id };
  }

  private async persist(
    ownerId: string,
    agentId: string,
    data: {
      e164: string;
      twilioSid: string;
      accountSid: string;
      authTokenEnc: string;
    },
  ): Promise<PhoneNumberView> {
    try {
      const row = await this.prisma.phoneNumber.upsert({
        where: { e164: data.e164 },
        create: {
          e164: data.e164,
          twilioSid: data.twilioSid,
          twilioAccountSid: data.accountSid,
          twilioAuthToken: data.authTokenEnc,
          agentId,
          ownerId,
        },
        update: {
          twilioSid: data.twilioSid,
          twilioAccountSid: data.accountSid,
          twilioAuthToken: data.authTokenEnc,
          agentId,
          ownerId,
        },
        include: { agent: { select: { id: true, name: true } } },
      });
      return this.toView(row);
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new BadRequestException(
          `${data.e164} is already registered to another account.`,
        );
      }
      throw err;
    }
  }

  /** Decrypt the stored credentials for management calls. Null if absent. */
  private credsFor(number: {
    twilioAccountSid: string | null;
    twilioAuthToken: string | null;
  }): TwilioCreds | null {
    if (!number.twilioAccountSid || !number.twilioAuthToken) return null;
    return {
      accountSid: number.twilioAccountSid,
      authToken: this.cipher.decrypt(number.twilioAuthToken),
    };
  }

  private toView(n: {
    id: string;
    e164: string;
    twilioSid: string | null;
    twilioAccountSid: string | null;
    agentId: string | null;
    createdAt: Date;
    agent?: { id: string; name: string } | null;
  }): PhoneNumberView {
    return {
      id: n.id,
      e164: n.e164,
      twilioSid: n.twilioSid,
      twilioAccountSid: n.twilioAccountSid,
      agentId: n.agentId,
      agentName: n.agent?.name ?? null,
      createdAt: n.createdAt,
    };
  }

  private async ensureOwned(id: string, ownerId: string) {
    const number = await this.prisma.phoneNumber.findUnique({ where: { id } });
    if (!number || number.ownerId !== ownerId) {
      throw new NotFoundException(`Phone number ${id} not found`);
    }
    return number;
  }

  private async ensureAgentOwned(agentId: string, ownerId: string): Promise<void> {
    const agent = await this.prisma.agent.findUnique({ where: { id: agentId } });
    if (!agent || agent.ownerId !== ownerId) {
      throw new NotFoundException(`Agent ${agentId} not found`);
    }
  }
}
