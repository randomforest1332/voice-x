import { IsOptional, IsString, IsUrl, MaxLength, MinLength } from 'class-validator';

export class GenerateAgentDto {
  @IsString()
  @MinLength(8)
  @MaxLength(4000)
  description!: string;

  @IsOptional()
  @IsUrl({ require_protocol: false })
  @MaxLength(300)
  websiteUrl?: string;
}
