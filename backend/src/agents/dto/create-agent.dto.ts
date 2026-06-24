import {
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

// Built-in xAI voices. Custom voice IDs are allowed too, so we don't hard-fail
// on unknown values for `voice` beyond basic string validation.
export const BUILT_IN_VOICES = ['eve', 'ara', 'rex', 'sal', 'leo'] as const;

export const SUPPORTED_MODELS = [
  'grok-voice-latest',
  'grok-voice-think-fast-1.0',
] as const;

export class CreateAgentDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(8000)
  instructions?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  firstMessage?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  voice?: string;

  @IsOptional()
  @IsIn(SUPPORTED_MODELS)
  model?: (typeof SUPPORTED_MODELS)[number];
}
