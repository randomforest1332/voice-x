import { IsString, MaxLength } from 'class-validator';

export class RecordingUploadUrlDto {
  // Browser MediaRecorder mime type, e.g. "audio/webm;codecs=opus".
  @IsString()
  @MaxLength(120)
  contentType!: string;
}
