import { IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';

// E.164: a leading + and up to 15 digits (first digit non-zero).
const E164 = /^\+[1-9]\d{1,14}$/;
// Twilio Account SID: "AC" + 32 hex chars.
const ACCOUNT_SID = /^AC[0-9a-fA-F]{32}$/;

/** Import a number from the user's OWN Twilio account (BYO credentials). */
export class ImportNumberDto {
  @Matches(E164, { message: 'phoneNumber must be E.164, e.g. +16292836793' })
  phoneNumber!: string;

  @IsUUID()
  agentId!: string;

  @Matches(ACCOUNT_SID, {
    message: 'accountSid must be a Twilio Account SID (34 chars, starts with "AC")',
  })
  accountSid!: string;

  @IsString()
  @MinLength(10)
  @MaxLength(100)
  authToken!: string;
}

/** Buy a number from the platform Twilio account (no user credentials). */
export class BuyNumberDto {
  @Matches(E164, { message: 'phoneNumber must be E.164, e.g. +16292836793' })
  phoneNumber!: string;

  @IsUUID()
  agentId!: string;
}

export class AttachNumberDto {
  @IsUUID()
  agentId!: string;
}
