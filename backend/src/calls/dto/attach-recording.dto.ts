import { IsOptional, IsString, MaxLength } from 'class-validator';

export class AttachRecordingDto {
  // Storage object key returned by the upload-url endpoint.
  @IsString()
  @MaxLength(512)
  path!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  mimeType?: string;
}
