import { Injectable, NotFoundException } from '@nestjs/common';
import { Agent } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateAgentDto } from './dto/create-agent.dto';
import { UpdateAgentDto } from './dto/update-agent.dto';

// Agent plus capability counts, surfaced in the list so the UI can show what
// each agent is equipped with at a glance.
export type AgentListItem = Agent & {
  toolCount: number;
  knowledgeCount: number;
  criteriaCount: number;
};

@Injectable()
export class AgentsService {
  constructor(private readonly prisma: PrismaService) {}

  create(dto: CreateAgentDto, ownerId: string): Promise<Agent> {
    return this.prisma.agent.create({
      data: {
        name: dto.name,
        instructions: dto.instructions,
        voice: dto.voice,
        model: dto.model,
        firstMessage: dto.firstMessage,
        ownerId,
      },
    });
  }

  async findAll(ownerId: string): Promise<AgentListItem[]> {
    const agents = await this.prisma.agent.findMany({
      where: { ownerId },
      orderBy: { createdAt: 'desc' },
      include: {
        _count: {
          select: { tools: true, knowledgeFiles: true, successCriteria: true },
        },
      },
    });
    return agents.map(({ _count, ...agent }) => ({
      ...agent,
      toolCount: _count.tools,
      knowledgeCount: _count.knowledgeFiles,
      criteriaCount: _count.successCriteria,
    }));
  }

  async findOne(id: string, ownerId: string): Promise<Agent> {
    const agent = await this.prisma.agent.findUnique({ where: { id } });
    // Return 404 (not 403) for agents owned by someone else so we don't leak
    // the existence of other users' agents.
    if (!agent || agent.ownerId !== ownerId) {
      throw new NotFoundException(`Agent ${id} not found`);
    }
    return agent;
  }

  async update(
    id: string,
    ownerId: string,
    dto: UpdateAgentDto,
  ): Promise<Agent> {
    // Ownership check (throws 404 if not owned by this user).
    await this.findOne(id, ownerId);
    return this.prisma.agent.update({
      where: { id },
      data: {
        name: dto.name,
        instructions: dto.instructions,
        firstMessage: dto.firstMessage,
        voice: dto.voice,
        model: dto.model,
      },
    });
  }

  async remove(id: string, ownerId: string): Promise<{ id: string }> {
    await this.findOne(id, ownerId);
    await this.prisma.agent.delete({ where: { id } });
    return { id };
  }
}
