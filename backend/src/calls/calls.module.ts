import { Module } from '@nestjs/common';
import { KnowledgeModule } from '../knowledge/knowledge.module';
import { ToolsModule } from '../tools/tools.module';
import { XaiModule } from '../xai/xai.module';
import { CallAnalysisService } from './call-analysis.service';
import { CallsController } from './calls.controller';
import { CallsService } from './calls.service';

@Module({
  imports: [XaiModule, ToolsModule, KnowledgeModule],
  controllers: [CallsController],
  providers: [CallsService, CallAnalysisService],
  exports: [CallAnalysisService],
})
export class CallsModule {}
