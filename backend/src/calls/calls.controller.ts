import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../auth/current-user.decorator';
import { CallsService } from './calls.service';
import { AttachRecordingDto } from './dto/attach-recording.dto';
import { CreateCallDto } from './dto/create-call.dto';
import { EndCallDto } from './dto/end-call.dto';
import { ListCallsDto } from './dto/list-calls.dto';
import { RecordingUploadUrlDto } from './dto/recording-upload-url.dto';
import { ToolCallDto } from './dto/tool-call.dto';

@Controller('calls')
export class CallsController {
  constructor(private readonly callsService: CallsService) {}

  // Minting ephemeral tokens is billable + starts a session, so rate-limit it
  // more aggressively than the global default.
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post()
  start(@Body() dto: CreateCallDto, @CurrentUser('id') userId: string) {
    return this.callsService.startCall(dto.agentId, userId);
  }

  @Patch(':id/active')
  markActive(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.callsService.markActive(id, userId);
  }

  @Patch(':id/end')
  end(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EndCallDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.callsService.endCall(id, userId, dto.transcript);
  }

  // Returns a one-time signed URL the browser uploads the recording to.
  @Post(':id/recording-upload-url')
  recordingUploadUrl(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RecordingUploadUrlDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.callsService.createRecordingUploadUrl(
      id,
      userId,
      dto.contentType,
    );
  }

  // Persists the uploaded recording's storage path onto the call.
  @Patch(':id/recording')
  attachRecording(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AttachRecordingDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.callsService.attachRecording(id, userId, dto.path, dto.mimeType);
  }

  // Short-lived signed URL for playback (for a future call-history page).
  @Get(':id/recording-url')
  recordingUrl(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.callsService.getRecordingUrl(id, userId);
  }

  // Executes a custom-function tool call relayed from the browser mid-call and
  // returns the JSON output to send back to xAI as a function_call_output.
  @Post(':id/tool-calls')
  toolCall(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ToolCallDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.callsService.executeToolCall(id, userId, dto.name, dto.arguments);
  }

  @Get()
  findAll(@Query() filter: ListCallsDto, @CurrentUser('id') userId: string) {
    return this.callsService.findAll(userId, filter);
  }
}
