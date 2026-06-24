import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import twilio, { Twilio } from 'twilio';

export interface TwilioCreds {
  accountSid: string;
  authToken: string;
}

export interface AvailableNumber {
  phoneNumber: string;
  friendlyName: string;
  locality: string | null;
  region: string | null;
}

export interface ProvisionedNumber {
  sid: string;
  phoneNumber: string;
}

export interface ProvisionedSipDomain {
  domainSid: string;
  domainName: string;
  credentialListSid: string;
}

const ACCOUNT_SID = /^AC[0-9a-fA-F]{32}$/;

/**
 * Wrapper around the Twilio REST API. Stateless w.r.t. credentials: import /
 * configure / release take the user's own {@link TwilioCreds}, while the
 * platform account (env) backs the buy flow. Auth Tokens are never persisted
 * here — callers store them encrypted (see {@link SecretCipher}).
 */
@Injectable()
export class TwilioService {
  private readonly logger = new Logger(TwilioService.name);

  constructor(private readonly config: ConfigService) {}

  /** Public HTTPS URL Twilio POSTs to when a call comes in. */
  get voiceWebhookUrl(): string {
    return `${this.requirePublicBaseUrl()}/api/telephony/voice`;
  }

  /** Secure WebSocket URL Twilio Media Streams connects to for the audio. */
  get mediaStreamUrl(): string {
    return `${this.requirePublicBaseUrl().replace(/^http/, 'ws')}/api/telephony/media`;
  }

  /**
   * Public HTTPS URL Twilio POSTs to when a call hits a provisioned SIP Domain.
   * The endpoint id is carried in the query so the webhook can resolve the agent
   * and validate the signature with that endpoint's stored token. The query
   * string is part of the URL Twilio signs, so it must match exactly.
   */
  sipVoiceWebhookUrl(sipEndpointId: string): string {
    return `${this.requirePublicBaseUrl()}/api/sip/voice?sipEndpointId=${encodeURIComponent(
      sipEndpointId,
    )}`;
  }

  /** Validate an inbound webhook's X-Twilio-Signature against an account token. */
  validateSignature(
    authToken: string,
    signature: string | undefined,
    url: string,
    params: Record<string, unknown>,
  ): boolean {
    if (!signature || !authToken) return false;
    return twilio.validateRequest(
      authToken,
      signature,
      url,
      params as Record<string, string>,
    );
  }

  /**
   * Import a number owned in the caller's Twilio account by repointing its Voice
   * webhook at us. Looks the number up by E.164 within that account.
   */
  async importExisting(
    creds: TwilioCreds,
    phoneNumber: string,
  ): Promise<ProvisionedNumber> {
    const client = this.clientFor(creds);
    try {
      const matches = await client.incomingPhoneNumbers.list({
        phoneNumber,
        limit: 1,
      });
      const existing = matches[0];
      if (!existing) {
        throw new NotFoundException(
          `${phoneNumber} is not owned by this Twilio account. Check the number and credentials.`,
        );
      }
      const updated = await client
        .incomingPhoneNumbers(existing.sid)
        .update({ voiceUrl: this.voiceWebhookUrl, voiceMethod: 'POST' });
      return { sid: updated.sid, phoneNumber: updated.phoneNumber };
    } catch (err) {
      if (err instanceof NotFoundException) throw err;
      throw this.translateError(err, 'import number');
    }
  }

  /** Re-point an existing Twilio number's Voice webhook at our endpoint. */
  async configureWebhook(creds: TwilioCreds, sid: string): Promise<void> {
    const client = this.clientFor(creds);
    try {
      await client
        .incomingPhoneNumbers(sid)
        .update({ voiceUrl: this.voiceWebhookUrl, voiceMethod: 'POST' });
    } catch (err) {
      throw this.translateError(err, 'configure webhook');
    }
  }

  /** Release a number back to Twilio. Best-effort (idempotent detach). */
  async release(creds: TwilioCreds, sid: string): Promise<void> {
    try {
      await this.clientFor(creds).incomingPhoneNumbers(sid).remove();
    } catch (err) {
      this.logger.warn(`Failed to release Twilio number ${sid}: ${String(err)}`);
    }
  }

  // --- SIP Domains (enterprise "bring your own PBX / softphone" path) ---

  /**
   * Provision a Twilio SIP Domain backed by a digest-auth credential list, so a
   * softphone (Zoiper) or a customer PBX/SBC can send INVITEs to it. Inbound
   * calls are authenticated against the credential list, then Twilio fetches the
   * Voice URL — which returns the same <Connect><Stream> TwiML the phone-number
   * flow uses, bridging the call to the agent. Steps:
   *   1. Create the SIP Domain (Voice URL → our webhook).
   *   2. Create a credential list and add one username/password credential.
   *   3. Map the credential list to the domain for inbound call authentication.
   */
  async provisionSipDomain(
    creds: TwilioCreds,
    opts: {
      domainName: string;
      friendlyName: string;
      voiceUrl: string;
      username: string;
      password: string;
    },
  ): Promise<ProvisionedSipDomain> {
    const client = this.clientFor(creds);
    try {
      const domain = await client.sip.domains.create({
        domainName: opts.domainName,
        friendlyName: opts.friendlyName,
        voiceUrl: opts.voiceUrl,
        voiceMethod: 'POST',
      });

      const credentialList = await client.sip.credentialLists.create({
        friendlyName: opts.friendlyName,
      });

      await client.sip
        .credentialLists(credentialList.sid)
        .credentials.create({ username: opts.username, password: opts.password });

      // Authenticate inbound INVITEs (calls terminating on the domain) against
      // the credential list. This is the canonical CredentialListMapping on the
      // domain — without it Twilio rejects every INVITE with a 403 before the
      // Voice URL is ever fetched.
      await client.sip
        .domains(domain.sid)
        .credentialListMappings.create({ credentialListSid: credentialList.sid });

      // Verify the mapping actually landed — a missing mapping is a silent
      // call-killer, so fail loudly here instead of shipping a broken domain.
      const mappings = await client.sip
        .domains(domain.sid)
        .credentialListMappings.list({ limit: 5 });
      if (!mappings.some((m) => m.sid === credentialList.sid)) {
        throw new InternalServerErrorException(
          'SIP domain was created but the credential list mapping did not persist.',
        );
      }

      return {
        domainSid: domain.sid,
        domainName: domain.domainName,
        credentialListSid: credentialList.sid,
      };
    } catch (err) {
      if (err instanceof InternalServerErrorException) throw err;
      throw this.translateError(err, 'provision SIP domain');
    }
  }

  /**
   * Re-sync a provisioned SIP Domain so it stays dialable, and rotate the SIP
   * password (the only credential we never persist). Idempotently:
   *   1. Repoints the domain's Voice URL at the current public base URL (fixes a
   *      rotated ngrok URL — the #1 reason a SIP demo silently stops working).
   *   2. Ensures the credential list is still mapped for call auth.
   *   3. Replaces the credential with a fresh username/password.
   * Returns the new username + password to hand to the softphone.
   */
  async repairSipDomain(
    creds: TwilioCreds,
    opts: {
      domainSid: string;
      credentialListSid: string;
      voiceUrl: string;
      username: string;
      password: string;
    },
  ): Promise<{ username: string; password: string }> {
    const client = this.clientFor(creds);
    try {
      await client.sip
        .domains(opts.domainSid)
        .update({ voiceUrl: opts.voiceUrl, voiceMethod: 'POST' });

      const mappings = await client.sip
        .domains(opts.domainSid)
        .credentialListMappings.list({ limit: 5 });
      if (!mappings.some((m) => m.sid === opts.credentialListSid)) {
        await client.sip
          .domains(opts.domainSid)
          .credentialListMappings.create({
            credentialListSid: opts.credentialListSid,
          });
      }

      // Drop existing credentials and create a fresh one. Twilio never returns a
      // stored password, so rotating is the only way to recover usable creds.
      const existing = await client.sip
        .credentialLists(opts.credentialListSid)
        .credentials.list({ limit: 20 });
      for (const cred of existing) {
        await client.sip
          .credentialLists(opts.credentialListSid)
          .credentials(cred.sid)
          .remove()
          .catch(() => undefined);
      }
      await client.sip
        .credentialLists(opts.credentialListSid)
        .credentials.create({ username: opts.username, password: opts.password });

      return { username: opts.username, password: opts.password };
    } catch (err) {
      throw this.translateError(err, 'repair SIP domain');
    }
  }

  /** Tear down a provisioned SIP Domain. Best-effort (idempotent cleanup). */
  async deleteSipDomain(creds: TwilioCreds, domainSid: string): Promise<void> {
    try {
      await this.clientFor(creds).sip.domains(domainSid).remove();
    } catch (err) {
      this.logger.warn(`Failed to delete SIP domain ${domainSid}: ${String(err)}`);
    }
  }

  // --- Platform account (env) — only used for the buy flow ---

  get platformConfigured(): boolean {
    return ACCOUNT_SID.test(this.config.get<string>('twilio.accountSid') ?? '');
  }

  get platformCreds(): TwilioCreds {
    const accountSid = this.config.get<string>('twilio.accountSid') ?? '';
    const authToken = this.config.get<string>('twilio.authToken') ?? '';
    if (!ACCOUNT_SID.test(accountSid) || !authToken) {
      throw new BadRequestException(
        'Buying numbers is not enabled: the platform Twilio account is not configured. Import your own number instead.',
      );
    }
    return { accountSid, authToken };
  }

  async searchAvailable(opts: {
    areaCode?: number;
    contains?: string;
    country?: string;
    limit?: number;
  }): Promise<AvailableNumber[]> {
    const client = this.clientFor(this.platformCreds);
    const country = opts.country ?? 'US';
    try {
      const results = await client.availablePhoneNumbers(country).local.list({
        areaCode: opts.areaCode,
        contains: opts.contains,
        voiceEnabled: true,
        limit: opts.limit ?? 20,
      });
      return results.map((n) => ({
        phoneNumber: n.phoneNumber,
        friendlyName: n.friendlyName,
        locality: n.locality ?? null,
        region: n.region ?? null,
      }));
    } catch (err) {
      throw this.translateError(err, 'search available numbers');
    }
  }

  async purchase(phoneNumber: string): Promise<ProvisionedNumber> {
    const client = this.clientFor(this.platformCreds);
    try {
      const created = await client.incomingPhoneNumbers.create({
        phoneNumber,
        voiceUrl: this.voiceWebhookUrl,
        voiceMethod: 'POST',
      });
      return { sid: created.sid, phoneNumber: created.phoneNumber };
    } catch (err) {
      throw this.translateError(err, 'purchase number');
    }
  }

  // --- internals ---

  /** Build a client from explicit credentials, validating the SID shape. */
  private clientFor(creds: TwilioCreds): Twilio {
    if (!ACCOUNT_SID.test(creds.accountSid)) {
      throw new BadRequestException(
        'Invalid Twilio Account SID — it must be 34 characters starting with "AC".',
      );
    }
    if (!creds.authToken) {
      throw new BadRequestException('Twilio Auth Token is required.');
    }
    try {
      return twilio(creds.accountSid, creds.authToken);
    } catch (err) {
      throw new BadRequestException(
        `Could not initialize Twilio client: ${(err as Error).message}`,
      );
    }
  }

  private requirePublicBaseUrl(): string {
    const url = this.config.get<string>('publicBaseUrl') ?? '';
    if (!url) {
      throw new InternalServerErrorException(
        'PUBLIC_BASE_URL is not set. Point it at your public HTTPS origin (ngrok in dev) so Twilio can reach the webhook.',
      );
    }
    return url;
  }

  private translateError(err: unknown, action: string): Error {
    const message = err instanceof Error ? err.message : String(err);
    this.logger.error(`Twilio failed to ${action}: ${message}`);
    const status = (err as { status?: number })?.status;
    if (status && status >= 400 && status < 500) {
      return new BadRequestException(`Twilio: ${message}`);
    }
    return new InternalServerErrorException(`Failed to ${action}.`);
  }
}
