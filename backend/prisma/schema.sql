-- Raw SQL equivalent of the Prisma schema.
-- Run this in the Supabase SQL editor if you prefer not to use `prisma migrate`.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

DO $$ BEGIN
  CREATE TYPE "CallStatus" AS ENUM ('created', 'active', 'ended', 'error');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "CallSource" AS ENUM ('web', 'phone');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "Agent" (
  "id"           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "name"         TEXT NOT NULL,
  "instructions" TEXT NOT NULL DEFAULT 'You are a helpful assistant.',
  "voice"        TEXT NOT NULL DEFAULT 'eve',
  "model"        TEXT NOT NULL DEFAULT 'grok-voice-latest',
  "firstMessage" TEXT,
  "ownerId"      UUID,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT now(),
  "updatedAt"    TIMESTAMP(3) NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "Agent_ownerId_idx" ON "Agent" ("ownerId");

CREATE TABLE IF NOT EXISTS "Call" (
  "id"              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "agentId"         UUID NOT NULL REFERENCES "Agent" ("id") ON DELETE CASCADE,
  "status"          "CallStatus" NOT NULL DEFAULT 'created',
  "source"          "CallSource" NOT NULL DEFAULT 'web',
  "fromNumber"      TEXT,
  "startedAt"       TIMESTAMP(3),
  "endedAt"         TIMESTAMP(3),
  "durationSeconds"   INTEGER,
  "transcript"        TEXT,
  "recordingPath"     TEXT,
  "recordingMimeType" TEXT,
  "ownerId"           UUID,
  "createdAt"       TIMESTAMP(3) NOT NULL DEFAULT now(),
  "updatedAt"       TIMESTAMP(3) NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "Call_agentId_idx" ON "Call" ("agentId");
CREATE INDEX IF NOT EXISTS "Call_ownerId_idx" ON "Call" ("ownerId");

CREATE TABLE IF NOT EXISTS "PhoneNumber" (
  "id"               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "e164"             TEXT NOT NULL UNIQUE,
  "twilioSid"        TEXT,
  -- Owning Twilio account + its Auth Token (encrypted at rest, AES-256-GCM).
  "twilioAccountSid" TEXT,
  "twilioAuthToken"  TEXT,
  "agentId"          UUID REFERENCES "Agent" ("id") ON DELETE SET NULL,
  "ownerId"          UUID,
  "createdAt"        TIMESTAMP(3) NOT NULL DEFAULT now(),
  "updatedAt"        TIMESTAMP(3) NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "PhoneNumber_ownerId_idx" ON "PhoneNumber" ("ownerId");
CREATE INDEX IF NOT EXISTS "PhoneNumber_agentId_idx" ON "PhoneNumber" ("agentId");

-- A capability attachable to agents. `kind` is 'web_search' | 'x_search' (xAI
-- server-side tools) or 'calendly' (a custom-function tool executed by our
-- backend). `config` holds kind-specific, non-secret settings.
CREATE TABLE IF NOT EXISTS "Tool" (
  "id"        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "name"      TEXT NOT NULL,
  "kind"      TEXT NOT NULL,
  "config"    JSONB,
  "ownerId"   UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "Tool_ownerId_idx" ON "Tool" ("ownerId");

-- Many-to-many between agents and tools.
CREATE TABLE IF NOT EXISTS "AgentTool" (
  "agentId"   UUID NOT NULL REFERENCES "Agent" ("id") ON DELETE CASCADE,
  "toolId"    UUID NOT NULL REFERENCES "Tool" ("id") ON DELETE CASCADE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT now(),
  PRIMARY KEY ("agentId", "toolId")
);

CREATE INDEX IF NOT EXISTS "AgentTool_toolId_idx" ON "AgentTool" ("toolId");

-- A measurable goal a call is scored against, per agent.
CREATE TABLE IF NOT EXISTS "SuccessCriterion" (
  "id"          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "agentId"     UUID NOT NULL REFERENCES "Agent" ("id") ON DELETE CASCADE,
  "name"        TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "sortOrder"   INTEGER NOT NULL DEFAULT 0,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT now(),
  "updatedAt"   TIMESTAMP(3) NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "SuccessCriterion_agentId_idx" ON "SuccessCriterion" ("agentId");

-- Add the AI-generated call summary.
ALTER TABLE "Call" ADD COLUMN IF NOT EXISTS "summary" TEXT;

-- Per-criterion score for a call. criterionName is snapshotted for history.
CREATE TABLE IF NOT EXISTS "CallEvaluation" (
  "id"            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "callId"        UUID NOT NULL REFERENCES "Call" ("id") ON DELETE CASCADE,
  "criterionId"   UUID REFERENCES "SuccessCriterion" ("id") ON DELETE SET NULL,
  "criterionName" TEXT NOT NULL,
  "score"         INTEGER NOT NULL,
  "met"           BOOLEAN NOT NULL DEFAULT false,
  "reasoning"     TEXT,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "CallEvaluation_callId_idx" ON "CallEvaluation" ("callId");
CREATE INDEX IF NOT EXISTS "CallEvaluation_criterionId_idx" ON "CallEvaluation" ("criterionId");

-- Per-agent knowledge base (xAI Collection).
ALTER TABLE "Agent" ADD COLUMN IF NOT EXISTS "knowledgeCollectionId" TEXT;

CREATE TABLE IF NOT EXISTS "KnowledgeFile" (
  "id"          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "agentId"     UUID NOT NULL REFERENCES "Agent" ("id") ON DELETE CASCADE,
  "xaiFileId"   TEXT NOT NULL,
  "name"        TEXT NOT NULL,
  "contentType" TEXT,
  "sizeBytes"   INTEGER,
  "status"      TEXT NOT NULL DEFAULT 'processing',
  "error"       TEXT,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT now(),
  "updatedAt"   TIMESTAMP(3) NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "KnowledgeFile_agentId_idx" ON "KnowledgeFile" ("agentId");

-- An enterprise SIP endpoint (Twilio SIP Domain with digest-auth credentials, or
-- xAI native SIP ingress) that routes inbound SIP calls to an agent. The SIP
-- password is shown once on creation and never stored.
CREATE TABLE IF NOT EXISTS "SipEndpoint" (
  "id"               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "label"            TEXT NOT NULL,
  "provider"         TEXT NOT NULL DEFAULT 'twilio_sip',
  "sipUri"           TEXT NOT NULL,
  "twilioDomain"            TEXT,
  "twilioDomainSid"         TEXT,
  "twilioCredentialListSid" TEXT,
  "sipUsername"             TEXT,
  -- Owning Twilio account + its Auth Token (encrypted at rest, AES-256-GCM).
  "twilioAccountSid" TEXT,
  "twilioAuthToken"  TEXT,
  "agentId"          UUID REFERENCES "Agent" ("id") ON DELETE SET NULL,
  "ownerId"          UUID,
  "createdAt"        TIMESTAMP(3) NOT NULL DEFAULT now(),
  "updatedAt"        TIMESTAMP(3) NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "SipEndpoint_ownerId_idx" ON "SipEndpoint" ("ownerId");
CREATE INDEX IF NOT EXISTS "SipEndpoint_agentId_idx" ON "SipEndpoint" ("agentId");
