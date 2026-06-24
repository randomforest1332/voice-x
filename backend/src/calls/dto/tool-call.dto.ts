import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class ToolCallDto {
  // The function name the model invoked (e.g. "book_appointment").
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  // Raw JSON arguments string from the model. Optional for zero-arg tools.
  @IsOptional()
  @IsString()
  @MaxLength(8000)
  arguments?: string;
}
