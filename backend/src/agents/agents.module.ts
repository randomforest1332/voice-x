import { Module } from '@nestjs/common';
import { ToolsModule } from '../tools/tools.module';
import { XaiModule } from '../xai/xai.module';
import { AgentBuilderService } from './agent-builder.service';
import { AgentsController } from './agents.controller';
import { AgentsService } from './agents.service';
import { SuccessCriteriaController } from './success-criteria.controller';
import { SuccessCriteriaService } from './success-criteria.service';

@Module({
  imports: [XaiModule, ToolsModule],
  controllers: [AgentsController, SuccessCriteriaController],
  providers: [AgentsService, AgentBuilderService, SuccessCriteriaService],
  exports: [AgentsService],
})
export class AgentsModule {}
