import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { SecretCipher } from '../telephony/secret-cipher.service';
import { TwilioCreds, TwilioService } from '../telephony/twilio.service';
import { CreateSipEndpointDto } from './dto/create-sip-endpoint.dto';

export interface SipEndpointView {
  id: string;
  label: string;
  provider: string;
  sipUri: string;
  twilioDomain: string | null;
  sipUsername: string | null;
  agentId: string | null;
  agentName: string | null;
  createdAt: Date;
}

// Returned only by `create` — the SIP password is shown once and never persisted.
export interface SipEndpointCreated extends SipEndpointView {
  sipPassword?: string;
}

// xAI native SIP ingress host (https://docs.x.ai → Voice Agent → Telephony).
const XAI_SIP_HOST = 'sip.voice.x.ai';

@Injectable()
export class SipService {
  private readonly logger = new Logger(SipService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly twilio: TwilioService,
    private readonly cipher: SecretCipher,
    private readonly config: ConfigService,
  ) {}

  async list(ownerId: string): Promise<SipEndpointView[]> {
    const rows = await this.prisma.sipEndpoint.findMany({
      where: { ownerId },
      orderBy: { createdAt: 'desc' },
      include: { agent: { select: { id: true, name: true } } },
    });
    return rows.map((r) => this.toView(r));
  }

  async create(
    ownerId: string,
    dto: CreateSipEndpointDto,
  ): Promise<SipEndpointCreated> {
    await this.ensureAgentOwned(dto.agentId, ownerId);
    const provider = dto.provider ?? 'twilio_sip';
    return provider === 'xai_native'
      ? this.createXaiNative(ownerId, dto)
      : this.createTwilioSip(ownerId, dto);
  }

  /**
   * Provision a Twilio SIP Domain that routes inbound SIP calls (e.g. from a
   * Zoiper softphone or a customer PBX) to the agent via our Media Streams
   * bridge. We persist the row first so its id can go into the Voice URL the
   * webhook resolves; if Twilio provisioning fails we roll the row back.
   */
  private async createTwilioSip(
    ownerId: string,
    dto: CreateSipEndpointDto,
  ): Promise<SipEndpointCreated> {
    if (!this.cipher.available) {
      throw new BadRequestException(
        'Server is missing CREDENTIALS_ENC_KEY, so Twilio tokens cannot be stored securely. Set it and retry.',
      );
    }

    const creds = this.resolveTwilioCreds(dto);
    const domainName = `voicex-${randomHex(8)}.sip.twilio.com`;
    const username = `voicex${randomHex(5)}`;
    const password = randomPassword();

    const row = await this.prisma.sipEndpoint.create({
      data: {
        label: dto.label,
        provider: 'twilio_sip',
        sipUri: `sip:${username}@${domainName}`,
        twilioDomain: domainName,
        sipUsername: username,
        twilioAccountSid: creds.accountSid,
        twilioAuthToken: this.cipher.encrypt(creds.authToken),
        agentId: dto.agentId,
        ownerId,
      },
    });

    try {
      const provisioned = await this.twilio.provisionSipDomain(creds, {
        domainName,
        friendlyName: `VoiceX – ${dto.label}`.slice(0, 64),
        voiceUrl: this.twilio.sipVoiceWebhookUrl(row.id),
        username,
        password,
      });
      const updated = await this.prisma.sipEndpoint.update({
        where: { id: row.id },
        data: {
          twilioDomain: provisioned.domainName,
          twilioDomainSid: provisioned.domainSid,
          twilioCredentialListSid: provisioned.credentialListSid,
          sipUri: `sip:${username}@${provisioned.domainName}`,
        },
        include: { agent: { select: { id: true, name: true } } },
      });
      return { ...this.toView(updated), sipPassword: password };
    } catch (err) {
      // Roll back the local row so a failed provision doesn't leave an orphan.
      await this.prisma.sipEndpoint
        .delete({ where: { id: row.id } })
        .catch(() => undefined);
      throw err;
    }
  }

  /**
   * Record xAI's native SIP ingress URI for a DID. There's no relay here — a
   * carrier/PBX/SBC points a trunk straight at sip.voice.x.ai. Provided for
   * reference / production trunking; it bypasses our transcripts + per-agent
   * config (which is why the Twilio SIP path is the default).
   */
  private async createXaiNative(
    ownerId: string,
    dto: CreateSipEndpointDto,
  ): Promise<SipEndpointCreated> {
    if (!dto.sipNumber) {
      throw new BadRequestException(
        'sipNumber (E.164) is required for an xAI native SIP endpoint.',
      );
    }
    const sipUri = `sip:${dto.sipNumber}@${XAI_SIP_HOST};transport=tls`;
    const row = await this.prisma.sipEndpoint.create({
      data: {
        label: dto.label,
        provider: 'xai_native',
        sipUri,
        agentId: dto.agentId,
        ownerId,
      },
      include: { agent: { select: { id: true, name: true } } },
    });
    return this.toView(row);
  }

  /**
   * Re-sync a Twilio SIP endpoint and rotate its password. Repoints the domain's
   * Voice URL at the CURRENT public base URL (heals a rotated ngrok URL), ensures
   * the credential-list mapping exists, and issues fresh softphone credentials.
   * This is the "my SIP demo stopped working" repair button.
   */
  async repair(ownerId: string, id: string): Promise<SipEndpointCreated> {
    const row = await this.ensureOwned(id, ownerId);
    if (row.provider !== 'twilio_sip') {
      throw new BadRequestException(
        'Only Twilio SIP endpoints can be repaired.',
      );
    }
    if (
      !row.twilioDomainSid ||
      !row.twilioCredentialListSid ||
      !row.sipUsername ||
      !row.twilioAccountSid ||
      !row.twilioAuthToken
    ) {
      throw new BadRequestException(
        'This endpoint is missing Twilio details. Delete and recreate it.',
      );
    }

    const creds: TwilioCreds = {
      accountSid: row.twilioAccountSid,
      authToken: this.cipher.decrypt(row.twilioAuthToken),
    };
    const password = randomPassword();
    await this.twilio.repairSipDomain(creds, {
      domainSid: row.twilioDomainSid,
      credentialListSid: row.twilioCredentialListSid,
      voiceUrl: this.twilio.sipVoiceWebhookUrl(row.id),
      username: row.sipUsername,
      password,
    });

    const refreshed = await this.prisma.sipEndpoint.findUnique({
      where: { id },
      include: { agent: { select: { id: true, name: true } } },
    });
    return { ...this.toView(refreshed!), sipPassword: password };
  }

  /** Re-point an endpoint at a different agent. */
  async attach(
    ownerId: string,
    id: string,
    agentId: string,
  ): Promise<SipEndpointView> {
    await this.ensureOwned(id, ownerId);
    await this.ensureAgentOwned(agentId, ownerId);
    const updated = await this.prisma.sipEndpoint.update({
      where: { id },
      data: { agentId },
      include: { agent: { select: { id: true, name: true } } },
    });
    return this.toView(updated);
  }

  /** Remove the endpoint, tearing down the Twilio SIP Domain if we made one. */
  async remove(ownerId: string, id: string): Promise<{ id: string }> {
    const row = await this.ensureOwned(id, ownerId);
    if (row.twilioDomainSid && row.twilioAccountSid && row.twilioAuthToken) {
      const creds: TwilioCreds = {
        accountSid: row.twilioAccountSid,
        authToken: this.cipher.decrypt(row.twilioAuthToken),
      };
      await this.twilio.deleteSipDomain(creds, row.twilioDomainSid);
    }
    await this.prisma.sipEndpoint.delete({ where: { id } });
    return { id };
  }

  /**
   * Resolve an endpoint for the inbound SIP webhook: returns the agent to bridge
   * to and the decrypted Twilio token used to validate the webhook signature.
   * Returns null when the endpoint is missing or has no agent attached.
   */
  async resolveForWebhook(
    id: string,
  ): Promise<{ agentId: string; authToken: string | null } | null> {
    const row = await this.prisma.sipEndpoint.findUnique({ where: { id } });
    if (!row || !row.agentId) return null;
    const authToken =
      row.twilioAuthToken && this.cipher.available
        ? this.cipher.decrypt(row.twilioAuthToken)
        : null;
    return { agentId: row.agentId, authToken };
  }

  get validateSignature(): boolean {
    return this.config.get<boolean>('twilio.validateSignature') ?? true;
  }

  /**
   * Twilio credentials for SIP provisioning: the request's own credentials if
   * supplied, otherwise the dedicated SIP account from env (TWILIO_SIP_*). This
   * keeps the SIP flow off the per-number BYO credentials.
   */
  private resolveTwilioCreds(dto: CreateSipEndpointDto): TwilioCreds {
    if (dto.accountSid && dto.authToken) {
      return { accountSid: dto.accountSid, authToken: dto.authToken };
    }
    const accountSid = this.config.get<string>('twilio.sipAccountSid') ?? '';
    const authToken = this.config.get<string>('twilio.sipAuthToken') ?? '';
    if (!accountSid || !authToken) {
      throw new BadRequestException(
        'No Twilio credentials available. Set TWILIO_SIP_ACCOUNT_SID / TWILIO_SIP_AUTH_TOKEN on the server, or provide accountSid + authToken.',
      );
    }
    return { accountSid, authToken };
  }

  private toView(r: {
    id: string;
    label: string;
    provider: string;
    sipUri: string;
    twilioDomain: string | null;
    sipUsername: string | null;
    agentId: string | null;
    createdAt: Date;
    agent?: { id: string; name: string } | null;
  }): SipEndpointView {
    return {
      id: r.id,
      label: r.label,
      provider: r.provider,
      sipUri: r.sipUri,
      twilioDomain: r.twilioDomain,
      sipUsername: r.sipUsername,
      agentId: r.agentId,
      agentName: r.agent?.name ?? null,
      createdAt: r.createdAt,
    };
  }

  private async ensureOwned(id: string, ownerId: string) {
    const row = await this.prisma.sipEndpoint.findUnique({ where: { id } });
    if (!row || row.ownerId !== ownerId) {
      throw new NotFoundException(`SIP endpoint ${id} not found`);
    }
    return row;
  }

  private async ensureAgentOwned(agentId: string, ownerId: string): Promise<void> {
    const agent = await this.prisma.agent.findUnique({ where: { id: agentId } });
    if (!agent || agent.ownerId !== ownerId) {
      throw new NotFoundException(`Agent ${agentId} not found`);
    }
  }
}

function randomHex(bytes: number): string {
  return randomBytes(bytes).toString('hex').slice(0, bytes);
}

// URL-safe, no ambiguous characters; long enough for SIP digest auth.
function randomPassword(): string {
  return randomBytes(18)
    .toString('base64')
    .replace(/[+/=]/g, '')
    .slice(0, 20);
}
