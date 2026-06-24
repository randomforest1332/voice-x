import {
  Body,
  Controller,
  ForbiddenException,
  Header,
  Headers,
  HttpCode,
  Logger,
  Post,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Public } from '../auth/public.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { SecretCipher } from './secret-cipher.service';
import { TwilioService } from './twilio.service';

// Twilio posts application/x-www-form-urlencoded; only a few fields matter.
interface TwilioVoiceWebhookBody {
  To?: string;
  From?: string;
  CallSid?: string;
}

@Controller('telephony')
export class TelephonyController {
  private readonly logger = new Logger(TelephonyController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly twilio: TwilioService,
    private readonly cipher: SecretCipher,
    private readonly config: ConfigService,
  ) {}

  /**
   * Inbound call webhook. Twilio requests this when someone dials a number we
   * manage. We resolve the number → agent and return TwiML that opens a
   * bidirectional Media Stream to our WebSocket bridge.
   */
  @Public()
  @Post('voice')
  @HttpCode(200)
  @Header('Content-Type', 'text/xml')
  async voice(
    @Body() body: TwilioVoiceWebhookBody,
    @Headers('x-twilio-signature') signature?: string,
  ): Promise<string> {
    const to = body.To;
    if (!to) return this.sayHangup('Missing destination number.');

    const number = await this.prisma.phoneNumber.findUnique({
      where: { e164: to },
    });
    if (!number || !number.agentId) {
      this.logger.warn(`Inbound call to unmapped number ${to}.`);
      return this.sayHangup(
        'This number is not connected to an agent yet. Goodbye.',
      );
    }

    // Validate the signature with the token of the account that owns this
    // number, so each tenant's webhooks are authenticated independently.
    this.verifySignature(signature, body, number.twilioAuthToken);

    return this.connectStream(number.agentId, body.From ?? '');
  }

  private verifySignature(
    signature: string | undefined,
    body: TwilioVoiceWebhookBody,
    encryptedAuthToken: string | null,
  ): void {
    if (!this.config.get<boolean>('twilio.validateSignature')) return;
    if (!encryptedAuthToken) {
      this.logger.warn(
        'No stored Twilio token for this number; skipping signature validation.',
      );
      return;
    }
    const baseUrl = this.config.get<string>('publicBaseUrl') ?? '';
    const url = `${baseUrl}/api/telephony/voice`;
    const ok = this.twilio.validateSignature(
      this.cipher.decrypt(encryptedAuthToken),
      signature,
      url,
      body as Record<string, unknown>,
    );
    if (!ok) {
      this.logger.warn('Rejected inbound webhook: invalid Twilio signature.');
      throw new ForbiddenException('Invalid Twilio signature.');
    }
  }

  private connectStream(agentId: string, from: string): string {
    const streamUrl = this.twilio.mediaStreamUrl;
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<Response>',
      '  <Connect>',
      `    <Stream url="${esc(streamUrl)}">`,
      `      <Parameter name="agentId" value="${esc(agentId)}" />`,
      `      <Parameter name="from" value="${esc(from)}" />`,
      '    </Stream>',
      '  </Connect>',
      '</Response>',
    ].join('\n');
  }

  private sayHangup(message: string): string {
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<Response>',
      `  <Say>${esc(message)}</Say>`,
      '  <Hangup />',
      '</Response>',
    ].join('\n');
  }
}

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
