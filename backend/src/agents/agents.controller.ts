import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../auth/current-user.decorator';
import { AgentBuilderService } from './agent-builder.service';
import { AgentsService } from './agents.service';
import { CreateAgentDto } from './dto/create-agent.dto';
import { GenerateAgentDto } from './dto/generate-agent.dto';
import { ScaffoldAgentDto } from './dto/scaffold-agent.dto';
import { UpdateAgentDto } from './dto/update-agent.dto';

interface MulterFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

@Controller('agents')
export class AgentsController {
  constructor(
    private readonly agentsService: AgentsService,
    private readonly builder: AgentBuilderService,
  ) {}

  // Generate (but don't persist) an agent spec from a description. LLM-backed +
  // optional web search, so rate-limit more aggressively than CRUD.
  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  @Post('generate')
  generate(@Body() dto: GenerateAgentDto) {
    return this.builder.generate(dto.description, dto.websiteUrl);
  }

  // Persist a (possibly user-edited) generated spec as a real agent + its tools.
  @Post('scaffold')
  scaffold(@Body() dto: ScaffoldAgentDto, @CurrentUser('id') userId: string) {
    return this.builder.scaffold(dto, userId);
  }

  // Transcribe a spoken description for the builder's voice input (Grok STT).
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('transcribe')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: 20 * 1024 * 1024 } }),
  )
  async transcribe(@UploadedFile() file: MulterFile | undefined) {
    if (!file) throw new BadRequestException('No audio uploaded.');
    const text = await this.builder.transcribe(
      file.buffer,
      file.originalname || 'audio.wav',
      file.mimetype || 'audio/wav',
    );
    return { text };
  }

  @Post()
  create(@Body() dto: CreateAgentDto, @CurrentUser('id') userId: string) {
    return this.agentsService.create(dto, userId);
  }

  @Get()
  findAll(@CurrentUser('id') userId: string) {
    return this.agentsService.findAll(userId);
  }

  @Get(':id')
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.agentsService.findOne(id, userId);
  }

  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAgentDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.agentsService.update(id, userId, dto);
  }

  @Delete(':id')
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.agentsService.remove(id, userId);
  }
}
