import { IsOptional, IsString, MaxLength } from 'class-validator';

export class EndCallDto {
  @IsOptional()
  @IsString()
  @MaxLength(200_000)
  transcript?: string;
}
