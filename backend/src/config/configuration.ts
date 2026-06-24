export interface AppConfig {
  port: number;
  allowedOrigin: string;
  supabase: {
    url: string;
    secretKey: string;
    recordingsBucket: string;
  };
  xai: {
    apiKey: string;
    baseUrl: string;
    realtimeWsUrl: string;
    model: string;
    // Text model used by the agent builder (spec generation + website research).
    textModel: string;
    ephemeralTokenTtlSeconds: number;
    // Management API key (separate from apiKey) for Collections / knowledge bases.
    // Needs the "AddFileToCollection" permission (+ collection create/delete).
    managementApiKey: string;
    managementBaseUrl: string;
  };
  twilio: {
    // Optional PLATFORM Twilio account, used only for the (inactive) buy flow.
    accountSid: string;
    authToken: string;
    validateSignature: boolean;
    // Dedicated Twilio account for the SIP (Enterprise) feature. Kept separate
    // from the per-number BYO credentials so the SIP flow can't disturb the
    // phone-number flow. When set, SIP endpoints provision against this account
    // without the user pasting credentials.
    sipAccountSid: string;
    sipAuthToken: string;
  };
  // Public HTTPS origin Twilio can reach (ngrok in dev). No trailing slash.
  publicBaseUrl: string;
  // Key for encrypting per-user Twilio Auth Tokens at rest (AES-256-GCM).
  credentialsEncKey: string;
  calendly: {
    // Personal Access Token from calendly.com/integrations/api_webhooks.
    // Server-side ONLY; used to read availability and create bookings/links.
    apiToken: string;
    apiBaseUrl: string;
    // Optional default event-type URI used when a Calendly tool has no
    // `eventTypeUri` configured. Resolve via GET /event_types.
    defaultEventTypeUri: string;
    // Fallback IANA timezone for bookings when the caller's isn't known.
    defaultTimezone: string;
  };
}

export default (): AppConfig => ({
  port: parseInt(process.env.PORT ?? '3001', 10),
  allowedOrigin: process.env.ALLOWED_ORIGIN ?? 'http://localhost:5173',
  supabase: {
    url: process.env.SUPABASE_URL ?? '',
    // Server-only key used to validate user access tokens. Never sent to the browser.
    secretKey: process.env.SUPABASE_SECRET_KEY ?? '',
    // Private Storage bucket where call recordings are uploaded.
    recordingsBucket: process.env.SUPABASE_RECORDINGS_BUCKET ?? 'call-recordings',
  },
  xai: {
    apiKey: process.env.XAI_API_KEY ?? '',
    baseUrl: process.env.XAI_BASE_URL ?? 'https://api.x.ai/v1',
    realtimeWsUrl: process.env.XAI_REALTIME_WS_URL ?? 'wss://api.x.ai/v1/realtime',
    model: process.env.XAI_REALTIME_MODEL ?? 'grok-voice-latest',
    textModel: process.env.XAI_TEXT_MODEL ?? 'grok-4-fast',
    ephemeralTokenTtlSeconds: parseInt(
      process.env.XAI_EPHEMERAL_TOKEN_TTL_SECONDS ?? '300',
      10,
    ),
    managementApiKey: process.env.XAI_MANAGEMENT_API_KEY ?? '',
    managementBaseUrl:
      process.env.XAI_MANAGEMENT_BASE_URL ?? 'https://management-api.x.ai/v1',
  },
  twilio: {
    accountSid: process.env.TWILIO_ACCOUNT_SID ?? '',
    authToken: process.env.TWILIO_AUTH_TOKEN ?? '',
    // Signature validation needs PUBLIC_BASE_URL to match Twilio's configured URL.
    validateSignature:
      (process.env.TWILIO_VALIDATE_SIGNATURE ?? 'true').toLowerCase() !==
      'false',
    sipAccountSid: process.env.TWILIO_SIP_ACCOUNT_SID ?? '',
    sipAuthToken: process.env.TWILIO_SIP_AUTH_TOKEN ?? '',
  },
  publicBaseUrl: (process.env.PUBLIC_BASE_URL ?? '').replace(/\/+$/, ''),
  credentialsEncKey: process.env.CREDENTIALS_ENC_KEY ?? '',
  calendly: {
    apiToken: process.env.CALENDLY_API_TOKEN ?? '',
    apiBaseUrl: process.env.CALENDLY_API_BASE_URL ?? 'https://api.calendly.com',
    defaultEventTypeUri: process.env.CALENDLY_EVENT_TYPE_URI ?? '',
    // Calendly requires an invitee timezone on bookings. Used when the caller's
    // timezone isn't captured during the call.
    defaultTimezone: process.env.CALENDLY_DEFAULT_TIMEZONE ?? 'America/Los_Angeles',
  },
});
