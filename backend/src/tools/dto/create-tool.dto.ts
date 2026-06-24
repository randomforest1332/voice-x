import {
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { TOOL_KINDS } from '../tool-definitions';

export class CreateToolDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @IsIn(TOOL_KINDS)
  kind!: (typeof TOOL_KINDS)[number];

  // Kind-specific, non-secret settings:
  //   calendly  → { eventTypeUri?: string }
  //   x_search  → { allowedXHandles?: string[] }
  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;
}
