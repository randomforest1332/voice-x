import {
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { SUPPORTED_MODELS } from './create-agent.dto';

export class UpdateAgentDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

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
