import { Module } from '@nestjs/common';
import { KnowledgeController } from './knowledge.controller';
import { KnowledgeService } from './knowledge.service';
import { XaiCollectionsService } from './xai-collections.service';

@Module({
  controllers: [KnowledgeController],
  providers: [KnowledgeService, XaiCollectionsService],
  exports: [KnowledgeService],
})
export class KnowledgeModule {}
