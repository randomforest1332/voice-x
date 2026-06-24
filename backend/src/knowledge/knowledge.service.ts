import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Agent, KnowledgeFile } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { fileSearchTool, RealtimeTool } from '../tools/tool-definitions';
import { XaiCollectionsService } from './xai-collections.service';

export interface UploadInput {
  name: string;
  contentType: string;
  data: Buffer;
  size: number;
}

// Poll the document's processing status for up to ~3 minutes.
const POLL_INTERVAL_MS = 4000;
const POLL_MAX_ATTEMPTS = 45;

@Injectable()
export class KnowledgeService {
  private readonly logger = new Logger(KnowledgeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly collections: XaiCollectionsService,
  ) {}

  get available(): boolean {
    return this.collections.configured;
  }

  async list(agentId: string, ownerId: string): Promise<KnowledgeFile[]> {
    await this.ensureAgentOwned(agentId, ownerId);
    return this.prisma.knowledgeFile.findMany({
      where: { agentId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async upload(
    agentId: string,
    ownerId: string,
    input: UploadInput,
  ): Promise<KnowledgeFile> {
    const agent = await this.ensureAgentOwned(agentId, ownerId);
    if (!this.collections.configured) {
      throw new BadRequestException(
        'Knowledge base is not configured. Set XAI_MANAGEMENT_API_KEY on the server.',
      );
    }

    const collectionId = await this.ensureCollection(agent);

    const fileId = await this.collections.uploadDocument(
      collectionId,
      input.name,
      input.contentType,
      input.data,
    );

    const record = await this.prisma.knowledgeFile.create({
      data: {
        agentId,
        xaiFileId: fileId,
        name: input.name,
        contentType: input.contentType,
        sizeBytes: input.size,
        status: 'processing',
      },
    });

    // Poll for processing completion in the background.
    void this.pollStatus(collectionId, record.id, fileId);

    return record;
  }

  async remove(
    agentId: string,
    fileId: string,
    ownerId: string,
  ): Promise<{ id: string }> {
    const agent = await this.ensureAgentOwned(agentId, ownerId);
    const file = await this.prisma.knowledgeFile.findUnique({ where: { id: fileId } });
    if (!file || file.agentId !== agentId) {
      throw new NotFoundException(`File ${fileId} not found`);
    }
    if (agent.knowledgeCollectionId) {
      await this.collections.deleteDocument(agent.knowledgeCollectionId, file.xaiFileId);
    }
    await this.prisma.knowledgeFile.delete({ where: { id: fileId } });
    return { id: fileId };
  }

  /**
   * The file_search session entry for an agent — only if it has a collection with
   * at least one processed document. Returns null otherwise (keeps sessions lean).
   */
  async getSessionFileSearch(agentId: string): Promise<RealtimeTool | null> {
    const agent = await this.prisma.agent.findUnique({ where: { id: agentId } });
    if (!agent?.knowledgeCollectionId) return null;
    const processed = await this.prisma.knowledgeFile.count({
      where: { agentId, status: 'processed' },
    });
    if (processed === 0) return null;
    return fileSearchTool(agent.knowledgeCollectionId);
  }

  private async ensureCollection(agent: Agent): Promise<string> {
    if (agent.knowledgeCollectionId) return agent.knowledgeCollectionId;
    const collectionId = await this.collections.createCollection(
      `agent-${agent.id}`,
    );
    await this.prisma.agent.update({
      where: { id: agent.id },
      data: { knowledgeCollectionId: collectionId },
    });
    return collectionId;
  }

  private async pollStatus(
    collectionId: string,
    recordId: string,
    fileId: string,
  ): Promise<void> {
    for (let attempt = 0; attempt < POLL_MAX_ATTEMPTS; attempt++) {
      await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
      let status;
      try {
        status = await this.collections.getDocumentStatus(collectionId, fileId);
      } catch {
        continue;
      }
      if (status === 'processing') continue;

      await this.prisma.knowledgeFile
        .update({
          where: { id: recordId },
          data: {
            status,
            error: status === 'failed' ? 'Processing failed on xAI.' : null,
          },
        })
        .catch(() => undefined);
      return;
    }
    this.logger.warn(`Document ${fileId} still processing after max attempts.`);
  }

  private async ensureAgentOwned(agentId: string, ownerId: string): Promise<Agent> {
    const agent = await this.prisma.agent.findUnique({ where: { id: agentId } });
    if (!agent || agent.ownerId !== ownerId) {
      throw new NotFoundException(`Agent ${agentId} not found`);
    }
    return agent;
  }
}
