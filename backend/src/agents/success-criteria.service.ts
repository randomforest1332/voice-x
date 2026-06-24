import { Injectable, NotFoundException } from '@nestjs/common';
import { SuccessCriterion } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateSuccessCriterionDto,
  UpdateSuccessCriterionDto,
} from './dto/success-criterion.dto';

@Injectable()
export class SuccessCriteriaService {
  constructor(private readonly prisma: PrismaService) {}

  /** Criteria for an agent. No ownership check — internal callers gate access. */
  getForAgent(agentId: string): Promise<SuccessCriterion[]> {
    return this.prisma.successCriterion.findMany({
      where: { agentId },
      orderBy: { sortOrder: 'asc' },
    });
  }

  async list(agentId: string, ownerId: string): Promise<SuccessCriterion[]> {
    await this.ensureAgentOwned(agentId, ownerId);
    return this.getForAgent(agentId);
  }

  async create(
    agentId: string,
    ownerId: string,
    dto: CreateSuccessCriterionDto,
  ): Promise<SuccessCriterion> {
    await this.ensureAgentOwned(agentId, ownerId);
    const count = await this.prisma.successCriterion.count({ where: { agentId } });
    return this.prisma.successCriterion.create({
      data: {
        agentId,
        name: dto.name,
        description: dto.description,
        sortOrder: dto.sortOrder ?? count,
      },
    });
  }

  /** Bulk-create criteria for a freshly scaffolded agent (builder flow). */
  async createMany(
    agentId: string,
    items: { name: string; description: string }[],
  ): Promise<void> {
    if (items.length === 0) return;
    await this.prisma.successCriterion.createMany({
      data: items.map((c, i) => ({
        agentId,
        name: c.name,
        description: c.description,
        sortOrder: i,
      })),
    });
  }

  async update(
    agentId: string,
    id: string,
    ownerId: string,
    dto: UpdateSuccessCriterionDto,
  ): Promise<SuccessCriterion> {
    await this.ensureAgentOwned(agentId, ownerId);
    await this.ensureCriterion(id, agentId);
    return this.prisma.successCriterion.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
      },
    });
  }

  async remove(
    agentId: string,
    id: string,
    ownerId: string,
  ): Promise<{ id: string }> {
    await this.ensureAgentOwned(agentId, ownerId);
    await this.ensureCriterion(id, agentId);
    await this.prisma.successCriterion.delete({ where: { id } });
    return { id };
  }

  private async ensureAgentOwned(agentId: string, ownerId: string): Promise<void> {
    const agent = await this.prisma.agent.findUnique({ where: { id: agentId } });
    if (!agent || agent.ownerId !== ownerId) {
      throw new NotFoundException(`Agent ${agentId} not found`);
    }
  }

  private async ensureCriterion(id: string, agentId: string): Promise<void> {
    const c = await this.prisma.successCriterion.findUnique({ where: { id } });
    if (!c || c.agentId !== agentId) {
      throw new NotFoundException(`Criterion ${id} not found`);
    }
  }
}
