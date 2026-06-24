import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Tool } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateToolDto } from './dto/create-tool.dto';
import { UpdateToolDto } from './dto/update-tool.dto';

@Injectable()
export class ToolsService {
  constructor(private readonly prisma: PrismaService) {}

  create(dto: CreateToolDto, ownerId: string): Promise<Tool> {
    return this.prisma.tool.create({
      data: {
        name: dto.name,
        kind: dto.kind,
        config: (dto.config ?? null) as Prisma.InputJsonValue,
        ownerId,
      },
    });
  }

  findAll(ownerId: string): Promise<Tool[]> {
    return this.prisma.tool.findMany({
      where: { ownerId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(id: string, ownerId: string): Promise<Tool> {
    const tool = await this.prisma.tool.findUnique({ where: { id } });
    if (!tool || tool.ownerId !== ownerId) {
      throw new NotFoundException(`Tool ${id} not found`);
    }
    return tool;
  }

  async update(id: string, ownerId: string, dto: UpdateToolDto): Promise<Tool> {
    await this.findOne(id, ownerId);
    return this.prisma.tool.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.config !== undefined
          ? { config: dto.config as Prisma.InputJsonValue }
          : {}),
      },
    });
  }

  async remove(id: string, ownerId: string): Promise<{ id: string }> {
    await this.findOne(id, ownerId);
    await this.prisma.tool.delete({ where: { id } });
    return { id };
  }

  /** Tools attached to an agent. No ownership check — callers gate access. */
  async getAgentTools(agentId: string): Promise<Tool[]> {
    const links = await this.prisma.agentTool.findMany({
      where: { agentId },
      include: { tool: true },
      orderBy: { createdAt: 'asc' },
    });
    return links.map((l) => l.tool);
  }

  async listAgentTools(agentId: string, ownerId: string): Promise<Tool[]> {
    await this.ensureAgentOwned(agentId, ownerId);
    return this.getAgentTools(agentId);
  }

  async attach(agentId: string, toolId: string, ownerId: string): Promise<Tool[]> {
    await this.ensureAgentOwned(agentId, ownerId);
    await this.findOne(toolId, ownerId);
    await this.prisma.agentTool.upsert({
      where: { agentId_toolId: { agentId, toolId } },
      create: { agentId, toolId },
      update: {},
    });
    return this.getAgentTools(agentId);
  }

  async detach(agentId: string, toolId: string, ownerId: string): Promise<Tool[]> {
    await this.ensureAgentOwned(agentId, ownerId);
    await this.prisma.agentTool
      .delete({ where: { agentId_toolId: { agentId, toolId } } })
      .catch(() => undefined);
    return this.getAgentTools(agentId);
  }

  private async ensureAgentOwned(agentId: string, ownerId: string): Promise<void> {
    const agent = await this.prisma.agent.findUnique({ where: { id: agentId } });
    if (!agent || agent.ownerId !== ownerId) {
      throw new NotFoundException(`Agent ${agentId} not found`);
    }
  }
}
