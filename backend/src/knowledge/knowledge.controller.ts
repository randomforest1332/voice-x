import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../auth/current-user.decorator';
import { KnowledgeService } from './knowledge.service';

// Minimal shape of a Multer in-memory file (avoids a @types/multer dependency).
interface MulterFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

const MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MB

@Controller('agents/:agentId/knowledge')
export class KnowledgeController {
  constructor(private readonly knowledge: KnowledgeService) {}

  @Get()
  list(
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.knowledge.list(agentId, userId);
  }

  // File uploads are billable (embedding) + slow, so rate-limit them.
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post()
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_FILE_BYTES } }),
  )
  upload(
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @UploadedFile() file: MulterFile | undefined,
    @CurrentUser('id') userId: string,
  ) {
    if (!file) throw new BadRequestException('No file uploaded.');
    return this.knowledge.upload(agentId, userId, {
      name: file.originalname,
      contentType: file.mimetype || 'application/octet-stream',
      data: file.buffer,
      size: file.size,
    });
  }

  @Delete(':fileId')
  remove(
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.knowledge.remove(agentId, fileId, userId);
  }
}
