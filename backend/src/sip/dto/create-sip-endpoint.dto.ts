import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

// E.164: a leading + and up to 15 digits (first digit non-zero).
const E164 = /^\+[1-9]\d{1,14}$/;
// Twilio Account SID: "AC" + 32 hex chars.
const ACCOUNT_SID = /^AC[0-9a-fA-F]{32}$/;

export type SipProvider = 'twilio_sip' | 'xai_native';

/**
 * Create a SIP endpoint. `twilio_sip` provisions a Twilio SIP Domain (requires
 * the caller's Twilio credentials) that bridges into the agent. `xai_native`
 * just records xAI's native SIP ingress URI for a DID (no relay) for reference.
 */
export class CreateSipEndpointDto {
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  label!: string;

  @IsUUID()
  agentId!: string;

  @IsOptional()
  @IsIn(['twilio_sip', 'xai_native'])
  provider?: SipProvider;

  // --- twilio_sip only ---
  @IsOptional()
  @Matches(ACCOUNT_SID, {
    message: 'accountSid must be a Twilio Account SID (34 chars, starts with "AC")',
  })
  accountSid?: string;

  @IsOptional()
  @IsString()
  @MinLength(10)
  @MaxLength(100)
  authToken?: string;

  // --- xai_native only ---
  @IsOptional()
  @Matches(E164, { message: 'sipNumber must be E.164, e.g. +16292836793' })
  sipNumber?: string;
}

export class AttachSipEndpointDto {
  @IsUUID()
  agentId!: string;
}
