import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '../auth/current-user.decorator';
import { AttachToolDto } from './dto/attach-tool.dto';
import { CreateToolDto } from './dto/create-tool.dto';
import { UpdateToolDto } from './dto/update-tool.dto';
import { ToolsService } from './tools.service';

@Controller('tools')
export class ToolsController {
  constructor(private readonly tools: ToolsService) {}

  @Post()
  create(@Body() dto: CreateToolDto, @CurrentUser('id') userId: string) {
    return this.tools.create(dto, userId);
  }

  @Get()
  findAll(@CurrentUser('id') userId: string) {
    return this.tools.findAll(userId);
  }

  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateToolDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.tools.update(id, userId, dto);
  }

  @Delete(':id')
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.tools.remove(id, userId);
  }
}

@Controller('agents/:agentId/tools')
export class AgentToolsController {
  constructor(private readonly tools: ToolsService) {}

  @Get()
  list(
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.tools.listAgentTools(agentId, userId);
  }

  @Post()
  attach(
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Body() dto: AttachToolDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.tools.attach(agentId, dto.toolId, userId);
  }

  @Delete(':toolId')
  detach(
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Param('toolId', ParseUUIDPipe) toolId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.tools.detach(agentId, toolId, userId);
  }
}
