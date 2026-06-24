import {
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateSuccessCriterionDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(600)
  description!: string;

  @IsOptional()
  @IsInt()
  sortOrder?: number;
}

export class UpdateSuccessCriterionDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(600)
  description?: string;

  @IsOptional()
  @IsInt()
  sortOrder?: number;
}
