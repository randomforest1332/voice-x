import {
  Body,
  Controller,
  ForbiddenException,
  Header,
  Headers,
  HttpCode,
  Logger,
  Post,
  Query,
} from '@nestjs/common';
import { Public } from '../auth/public.decorator';
import { TwilioService } from '../telephony/twilio.service';
import { SipService } from './sip.service';

// Twilio posts application/x-www-form-urlencoded for SIP Domain voice calls.
interface SipVoiceWebhookBody {
  To?: string;
  From?: string;
  CallSid?: string;
}

/**
 * Inbound webhook for calls that hit a provisioned Twilio SIP Domain. Twilio
 * authenticates the caller against the domain's credential list, then requests
 * this URL. We resolve the endpoint (carried in `sipEndpointId`) → agent and
 * return the same <Connect><Stream> TwiML the phone-number flow uses, so the
 * call rides the existing Media Streams ⇄ Grok bridge unchanged.
 */
@Controller('sip')
export class SipVoiceController {
  private readonly logger = new Logger(SipVoiceController.name);

  constructor(
    private readonly sip: SipService,
    private readonly twilio: TwilioService,
  ) {}

  @Public()
  @Post('voice')
  @HttpCode(200)
  @Header('Content-Type', 'text/xml')
  async voice(
    @Query('sipEndpointId') sipEndpointId: string | undefined,
    @Body() body: SipVoiceWebhookBody,
    @Headers('x-twilio-signature') signature?: string,
  ): Promise<string> {
    this.logger.log(
      `Inbound SIP webhook: endpoint=${sipEndpointId ?? 'none'} ` +
        `From=${body.From ?? '?'} To=${body.To ?? '?'} CallSid=${body.CallSid ?? '?'} ` +
        `signature=${signature ? 'present' : 'absent'}`,
    );

    if (!sipEndpointId) return sayHangup('Missing SIP endpoint.');

    const resolved = await this.sip.resolveForWebhook(sipEndpointId);
    if (!resolved) {
      this.logger.warn(
        `Inbound SIP call to unmapped endpoint ${sipEndpointId}.`,
      );
      return sayHangup(
        'This SIP endpoint is not connected to an agent yet. Goodbye.',
      );
    }

    this.verifySignature(sipEndpointId, signature, body, resolved.authToken);

    this.logger.log(
      `SIP call accepted → bridging to agent ${resolved.agentId}`,
    );
    return this.connectStream(resolved.agentId, body.From ?? '');
  }

  private verifySignature(
    sipEndpointId: string,
    signature: string | undefined,
    body: SipVoiceWebhookBody,
    authToken: string | null,
  ): void {
    if (!this.sip.validateSignature) return;
    if (!authToken) {
      this.logger.warn(
        'No stored Twilio token for this SIP endpoint; skipping signature validation.',
      );
      return;
    }
    const url = this.twilio.sipVoiceWebhookUrl(sipEndpointId);
    const ok = this.twilio.validateSignature(
      authToken,
      signature,
      url,
      body as Record<string, unknown>,
    );
    if (!ok) {
      this.logger.warn('Rejected inbound SIP webhook: invalid Twilio signature.');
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
}

function sayHangup(message: string): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Response>',
    `  <Say>${esc(message)}</Say>`,
    '  <Hangup />',
    '</Response>',
  ].join('\n');
}

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
