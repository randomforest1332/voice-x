import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { TOOL_KINDS } from '../../tools/tool-definitions';

export class SpecToolDto {
  @IsIn(TOOL_KINDS)
  kind!: (typeof TOOL_KINDS)[number];

  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class SpecCriterionDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(600)
  description!: string;
}

export class ScaffoldAgentDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @IsString()
  @MaxLength(120)
  voice!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  firstMessage?: string;

  @IsString()
  @MaxLength(8000)
  instructions!: string;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  summary?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SpecToolDto)
  tools!: SpecToolDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SpecCriterionDto)
  successCriteria?: SpecCriterionDto[];
}
