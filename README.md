# VoiceX

A minimal, security-first platform for building and running voice agents on the
[xAI Voice Agent API](https://docs.x.ai/developers/model-capabilities/audio/voice-agent).

- **backend/** — NestJS API. Mints short-lived xAI *ephemeral tokens* (so your real
  `XAI_API_KEY` never reaches the browser) and persists agents/calls to Postgres via Prisma.
  Every API route (except `/health`) requires a valid Supabase user session.
- **frontend/** — React + Vite app. Handles sign-up / sign-in (email + Google) via
  Supabase Auth, then starts a browser → Grok realtime voice call over WebSocket using
  PCM16 audio.

## Architecture

```
Browser (React)  --POST /api/calls-->  NestJS  --client_secrets-->  xAI
       |                                  |
       |  WS (ephemeral token)            +--> Postgres (Supabase)
       +------------------------------------------> xAI realtime WS
```

The browser only ever receives a ~5 minute ephemeral token. The real API key stays
server-side. See `backend/src/xai/xai.service.ts`.

## Prerequisites

- Node 20+ (tested on Node 22)
- A Supabase Postgres database
- An xAI API key

## Setup

### 1. Backend

```bash
cd backend
npm install
cp .env.example .env   # then edit .env with your secrets
```

Edit `backend/.env`:

```bash
XAI_API_KEY=xai-...                # your xAI API key
DATABASE_URL=postgresql://postgres.<project-ref>:YOUR_DB_PASSWORD@aws-1-us-east-2.pooler.supabase.com:5432/postgres
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_SECRET_KEY=sb_secret_...  # Dashboard -> Project Settings -> API Keys (server-only!)
PORT=3001
ALLOWED_ORIGIN=http://localhost:5173
```

> Connection string notes:
> - The direct host (`db.<ref>.supabase.co`) is **IPv6-only** for many projects. If
>   your machine has no IPv6 egress you'll get `P1001: Can't reach database server`.
>   Use the **IPv4 pooler** host instead (`aws-1-us-east-2.pooler.supabase.com` for this
>   project), with username `postgres.<project-ref>`. Port `5432` = session pooler
>   (works for migrations), port `6543` = transaction pooler (runtime).
> - URL-encode special characters in the password (e.g. `@` becomes `%40`).
> - Grab the exact string from Supabase: Project Settings -> Database -> Connection string.

Create the database tables:

```bash
npm run prisma:migrate    # runs prisma migrate dev (creates Agent + Call tables)
```

Run the backend:

```bash
npm run start:dev         # http://localhost:3001
```

### 2. Frontend

```bash
cd frontend
npm install
cp .env.example .env      # then set the Supabase values below
npm run dev               # http://localhost:5173
```

Edit `frontend/.env`:

```bash
VITE_API_URL=http://localhost:3001/api
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...   # browser-safe
```

Open http://localhost:5173, sign in, create an agent, and click **Start Call**.

### 3. Auth (Supabase)

Authentication is handled by [Supabase Auth](https://supabase.com/docs/guides/auth).
The frontend signs users in with email/password or Google; the backend validates the
resulting access token on every request and scopes all agents/calls to the signed-in user.

- **Email/password** works out of the box.
- **Google login** requires enabling the provider:
  1. Supabase Dashboard → **Authentication → Providers → Google** → enable it and paste
     your Google OAuth **Client ID** and **Client Secret**
     (create them in the [Google Cloud Console](https://console.cloud.google.com/apis/credentials)).
  2. In Google Cloud, add Supabase's callback URL as an **Authorized redirect URI**:
     `https://<project-ref>.supabase.co/auth/v1/callback`.
  3. Supabase Dashboard → **Authentication → URL Configuration** → add
     `http://localhost:5173` to **Redirect URLs** (and your production URL later).

> Keys: the **publishable** key (`sb_publishable_...`) is safe in the browser; the
> **secret** key (`sb_secret_...`) is server-only and lives in `backend/.env`.

## Raw SQL (alternative to Prisma migrate)

If you'd rather create tables manually in the Supabase SQL editor, run the SQL in
[`backend/prisma/schema.sql`](backend/prisma/schema.sql).

## Security notes

- Real `XAI_API_KEY` and Supabase **secret** key live only in `backend/.env` (gitignored)
  and are used server-side.
- Browser receives only a short-lived ephemeral token (default 300s) and the Supabase
  **publishable** key.
- Every API route except `/api/health` requires a valid Supabase access token
  (`Authorization: Bearer <token>`), enforced by a global `AuthGuard`.
- Agents and calls are scoped to their owner; cross-user access returns `404`.
- CORS locked to `ALLOWED_ORIGIN`; `helmet` enabled; all request bodies validated.
- `POST /api/calls` is rate-limited (it mints billable tokens).

## Call recordings

Each call is recorded in the browser (mixed mic + assistant audio via `MediaRecorder`)
and stored in a **private** Supabase Storage bucket (`call-recordings`, auto-created on
boot). The flow keeps the secret key server-side:

1. On call end, the backend mints a one-time **signed upload URL**
   (`POST /api/calls/:id/recording-upload-url`).
2. The browser uploads the audio blob directly to Storage at `<userId>/<callId>.<ext>`.
3. The backend records the object path on the `Call` (`PATCH /api/calls/:id/recording`).

Playback is available via `GET /api/calls/:id/recording-url` (a short-lived signed URL),
ready for a future call-history page. Recordings are intentionally **not** surfaced in the
current dashboard.

## Telephony (call your agent from a real phone)

Inbound phone calls are bridged to Grok using **Twilio Media Streams**. Twilio
sends the call audio (G.711 μ-law @ 8 kHz) to a WebSocket on this backend, which
relays it to the xAI Realtime API. Grok natively accepts the same μ-law codec
(`audio/pcmu`), so the bridge is a near-passthrough — no transcoding.

```
Caller's phone ──PSTN──> Twilio number ──TwiML <Connect><Stream>──>
   wss://<public>/api/telephony/media (NestJS bridge) ──> wss://api.x.ai/v1/realtime
```

Per-agent config (instructions, voice, first message) is applied from *your*
database, and the call lands in Call History with a transcript, just like web
calls (`source = phone`).

**Bring-your-own Twilio:** users connect their *own* Twilio account when
importing a number — the Account SID + Auth Token are entered in the UI and
stored **encrypted** (AES-256-GCM). The platform Twilio account (env) is only
used by the (currently inactive) "buy a number" flow.

### 1. Configure keys

Add to `backend/.env` (see `.env.example`):

```bash
# ngrok token — lets `npm run dev` open the tunnel and set PUBLIC_BASE_URL for you.
NGROK_AUTHTOKEN=<your-ngrok-authtoken>
# Encrypts stored Twilio Auth Tokens at rest. Generate with:
#   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
CREDENTIALS_ENC_KEY=<base64 32-byte key>
TWILIO_VALIDATE_SIGNATURE=true

# Leave blank — set automatically by `npm run dev` (only set manually if you run
# your own tunnel via `npm run start:dev`).
PUBLIC_BASE_URL=

# Optional: platform Twilio account for the (inactive) buy flow. Leave blank.
TWILIO_ACCOUNT_SID=
TWILIO_AUTH_TOKEN=
```

> `PUBLIC_BASE_URL` is the HTTPS origin Twilio reaches — the webhook
> (`/api/telephony/voice`) and media socket (`/api/telephony/media`) derive from
> it. Each number's stored Auth Token validates that number's inbound webhook
> signatures.

### 2. Run the backend with a public tunnel (one command)

Twilio needs to reach your local server. Set `NGROK_AUTHTOKEN` in `backend/.env`
(get one at [dashboard.ngrok.com](https://dashboard.ngrok.com)) and run:

```bash
cd backend
npm run dev
```

This opens an ngrok tunnel, injects its public URL as `PUBLIC_BASE_URL`, and
starts the app in watch mode — no manual `PUBLIC_BASE_URL` step. It also clears
any stray ngrok agents first (the free tier allows one session). The tunnel is
torn down when you stop the process (Ctrl-C).

> Plain `npm run start:dev` still works if you'd rather manage the tunnel and
> `PUBLIC_BASE_URL` yourself. If your ngrok URL changes between restarts, just
> re-import the number (step 3).

### 3. Connect a number to an agent

In the app, open **Phone Numbers** → **Connect a number from your Twilio
account**:

- Enter the number in E.164 (e.g. `+16292836793`), pick an agent, and paste your
  Twilio **Account SID** (starts with `AC`) and **Auth Token** (both on the
  [Twilio Console](https://console.twilio.com) dashboard), then **Connect
  number**. This repoints the number's Voice webhook at this backend and stores
  your token encrypted.
- A Twilio **trial** number works for this. The "buy a number" flow (platform-
  side purchasing) is intentionally inactive for now.

### 4. Call it

Dial the number from any phone and the agent answers. On a Twilio **trial**
account, inbound calls work fine (you'll hear a short trial preamble first); the
verified-caller restriction only applies to *outbound* trial calls. Keypad
(DTMF) presses are buffered and delivered to the model as text (flushed on `#` or
after 2.5s idle), mirroring Grok's native SIP behavior.

> **Productionizing:** xAI also exposes a native SIP ingress (`sip.voice.x.ai`)
> you can point a Twilio trunk at directly (zero relay code). We use the Media
> Streams relay here because it's the only path that lets the backend inject
> per-agent config and capture transcripts/recordings into your own data model.

## SIP (Enterprise) — dial an agent from a softphone or PBX

Beyond DID phone numbers, agents can be reached over **SIP** so an enterprise can
point a softphone (e.g. Zoiper) or a customer PBX/SBC straight at an agent. Open
**SIP (Enterprise)** in the app. Two providers are supported:

- **Twilio SIP Domain (recommended, bridged).** We provision a SIP Domain with a
  digest-auth credential and a **credential-list mapping** (this mapping is what
  authorises inbound INVITEs — without it Twilio 403s every call), then route the
  domain's Voice URL at this backend. Authenticated calls ride the **same Media
  Streams ⇄ Grok bridge** as phone numbers — so transcripts, recordings and
  per-agent config all work. Creating an endpoint returns a dialable URI plus a
  one-time username/password. Provisioning uses the server's `TWILIO_SIP_*`
  account by default.

  _Connect Zoiper:_ Settings → Accounts → add a **SIP** account with
  **host/domain** = the returned `…sip.twilio.com` domain and the
  **username/password** shown on creation; set **transport** to TLS (or UDP), and
  **turn registration OFF** — Twilio SIP domains don't accept `REGISTER`; Zoiper
  authenticates per-call, so the account stays "unregistered" but can still dial.
  Then dial the SIP URI to reach the agent (no PSTN charges).

  _If a demo stops working_ (e.g. your ngrok URL rotated, or you lost the
  password), hit **Repair / reset password** on the endpoint: it repoints the
  domain's Voice URL at the current `PUBLIC_BASE_URL`, re-ensures the credential
  mapping, and issues fresh softphone credentials.

- **xAI native SIP (reference, zero relay).** Records the native ingress URI
  `sip:{number}@sip.voice.x.ai;transport=tls` for a DID you trunk from a carrier.
  DTMF is handled natively by xAI on SIP. This bypasses this app's transcripts and
  per-agent config (xAI binds the number → agent on its side), so it's for
  production carrier trunking rather than the in-app demo.

Requires `PUBLIC_BASE_URL` (the Twilio path reuses it for the SIP Voice webhook
and the media WebSocket), `CREDENTIALS_ENC_KEY` (to store the Twilio token
encrypted, same as phone numbers), and `TWILIO_SIP_ACCOUNT_SID` /
`TWILIO_SIP_AUTH_TOKEN` (the dedicated Twilio account SIP Domains are provisioned
in — kept separate from the phone-number flow). The SIP password is never stored;
use **Repair / reset password** to issue a new one.

> Note: on a Twilio **trial** account, SIP Domain termination generally works but
> can carry trial limitations. If a correctly-configured softphone still can't
> connect, that's the next thing to check (upgrade, or geographic permissions).

## Roadmap (intentionally deferred)

- Richer agent entity (tools, function calling, knowledge).
- WebRTC transport, polished UI.
- Row-Level Security policies in Postgres as a second layer of ownership enforcement.
- Recordings for phone calls (web calls are recorded in-browser; phone calls
  currently capture transcript only — server-side or Twilio recording is TODO).
- Outbound calls (agent dials the user).
