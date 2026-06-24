import { Module } from '@nestjs/common';
import { CalendlyService } from './calendly.service';
import { ToolExecutor } from './tool-executor.service';
import { AgentToolsController, ToolsController } from './tools.controller';
import { ToolsService } from './tools.service';

@Module({
  controllers: [ToolsController, AgentToolsController],
  providers: [ToolsService, ToolExecutor, CalendlyService],
  exports: [ToolsService, ToolExecutor],
})
export class ToolsModule {}
