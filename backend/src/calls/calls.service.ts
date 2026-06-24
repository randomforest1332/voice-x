import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Call, CallEvaluation, CallStatus } from '@prisma/client';
import { SupabaseService } from '../auth/supabase.service';
import { KnowledgeService } from '../knowledge/knowledge.service';
import { PrismaService } from '../prisma/prisma.service';
import { CallAnalysisService } from './call-analysis.service';
import { buildSessionTools, RealtimeTool } from '../tools/tool-definitions';
import { ToolExecutor } from '../tools/tool-executor.service';
import { ToolsService } from '../tools/tools.service';
import { XaiService } from '../xai/xai.service';

// Audio container types we accept for recordings, mapped to a file extension.
// MediaRecorder output varies by browser (webm/opus on Chrome, mp4 on Safari).
const RECORDING_CONTENT_TYPES: Record<string, string> = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'mp4',
  'audio/mpeg': 'mp3',
};

export interface RecordingUploadTarget {
  bucket: string;
  path: string;
  token: string;
  contentType: string;
}

export interface StartCallResult {
  callId: string;
  token: string;
  expiresAt: number;
  wsUrl: string;
  model: string;
  session: {
    voice: string;
    instructions: string;
    turn_detection: { type: string };
    firstMessage: string | null;
    tools: RealtimeTool[];
  };
}

export interface ToolCallResult {
  output: string;
}

export interface CallFilter {
  agentId?: string;
  criterionId?: string;
  minScore?: number;
  met?: boolean;
  minDuration?: number;
  maxDuration?: number;
}

export type CallListItem = Call & {
  agentName: string | null;
  evaluations: CallEvaluation[];
};

@Injectable()
export class CallsService {
  private readonly logger = new Logger(CallsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly xai: XaiService,
    private readonly supabase: SupabaseService,
    private readonly tools: ToolsService,
    private readonly toolExecutor: ToolExecutor,
    private readonly analysis: CallAnalysisService,
    private readonly knowledge: KnowledgeService,
  ) {}

  /**
   * Starts a call: looks up the agent, mints a short-lived ephemeral token from
   * xAI bound to the agent's session config, and persists a Call record. The
   * browser uses the returned token to connect directly to the xAI WS.
   */
  async startCall(agentId: string, ownerId: string): Promise<StartCallResult> {
    this.logger.log(
      `Web call requested: agent=${agentId.slice(0, 8)} owner=${ownerId.slice(0, 8)}`,
    );
    const agent = await this.prisma.agent.findUnique({ where: { id: agentId } });
    // 404 (not 403) for other users' agents so we don't leak their existence.
    if (!agent || agent.ownerId !== ownerId) {
      this.logger.warn(
        `Web call denied: agent ${agentId.slice(0, 8)} not found for owner ${ownerId.slice(0, 8)}`,
      );
      throw new NotFoundException(`Agent ${agentId} not found`);
    }

    const agentTools = await this.tools.getAgentTools(agent.id);
    const sessionTools = buildSessionTools(agentTools);
    // Append the agent's own knowledge base (file_search) if it has one.
    const fileSearch = await this.knowledge.getSessionFileSearch(agent.id);
    if (fileSearch) sessionTools.push(fileSearch);
    this.logger.log(
      `Assembled session for agent "${agent.name}": voice=${agent.voice} model=${agent.model} ` +
        `tools=[${agentTools.map((t) => t.kind).join(', ') || 'none'}]` +
        `${fileSearch ? ' +knowledge' : ''} (${sessionTools.length} session tools)`,
    );

    const session = {
      voice: agent.voice,
      instructions: agent.instructions,
      turn_detection: { type: 'server_vad' },
      firstMessage: agent.firstMessage,
      tools: sessionTools,
    };

    const token = await this.xai.createEphemeralToken({
      voice: agent.voice,
      instructions: agent.instructions,
      turn_detection: { type: 'server_vad' },
      model: agent.model,
    });

    const call = await this.prisma.call.create({
      data: {
        agentId: agent.id,
        status: CallStatus.created,
        startedAt: new Date(),
        ownerId,
      },
    });
    this.logger.log(
      `Web call ${call.id.slice(0, 8)} created (token minted, expires ${new Date(
        token.expiresAt * 1000,
      ).toISOString()})`,
    );

    return {
      callId: call.id,
      token: token.value,
      expiresAt: token.expiresAt,
      wsUrl: `${this.xai.realtimeWsUrl}?model=${encodeURIComponent(agent.model)}`,
      model: agent.model,
      session,
    };
  }

  async markActive(id: string, ownerId: string): Promise<Call> {
    await this.ensureOwned(id, ownerId);
    this.logger.log(`Call ${id.slice(0, 8)} → active (media connected)`);
    return this.prisma.call.update({
      where: { id },
      data: { status: CallStatus.active },
    });
  }

  async endCall(id: string, ownerId: string, transcript?: string): Promise<Call> {
    const call = await this.ensureOwned(id, ownerId);
    const endedAt = new Date();
    const startedAt = call.startedAt ?? call.createdAt;
    const durationSeconds = Math.max(
      0,
      Math.round((endedAt.getTime() - startedAt.getTime()) / 1000),
    );

    const updated = await this.prisma.call.update({
      where: { id },
      data: {
        status: CallStatus.ended,
        endedAt,
        durationSeconds,
        ...(transcript !== undefined ? { transcript } : {}),
      },
    });
    this.logger.log(
      `Call ${id.slice(0, 8)} ended (${durationSeconds}s, transcript ` +
        `${transcript ? `${transcript.length} chars` : 'none'}); queuing analysis`,
    );

    // Summarize + score in the background; don't block the response.
    void this.analysis.analyze(id);

    return updated;
  }

  /**
   * Mint a one-time signed upload URL for this call's recording. The object key
   * is namespaced by owner + call id so paths can't collide or be forged.
   */
  async createRecordingUploadUrl(
    id: string,
    ownerId: string,
    contentType: string,
  ): Promise<RecordingUploadTarget> {
    await this.ensureOwned(id, ownerId);

    const normalizedType = contentType.split(';')[0].trim().toLowerCase();
    const ext = RECORDING_CONTENT_TYPES[normalizedType];
    if (!ext) {
      throw new BadRequestException(
        `Unsupported recording content type: ${contentType}`,
      );
    }

    const path = this.recordingPath(ownerId, id, ext);
    const target = await this.supabase.createRecordingUploadUrl(path);
    this.logger.log(
      `Call ${id.slice(0, 8)}: minted recording upload URL (${normalizedType})`,
    );
    return { ...target, contentType: normalizedType };
  }

  /**
   * Attach an uploaded recording to the call. Validates the path is the one we
   * would have minted for this owner/call so a client can't point at arbitrary
   * objects.
   */
  async attachRecording(
    id: string,
    ownerId: string,
    path: string,
    mimeType?: string,
  ): Promise<Call> {
    await this.ensureOwned(id, ownerId);

    const expectedPrefix = `${ownerId}/${id}.`;
    if (!path.startsWith(expectedPrefix)) {
      throw new BadRequestException('Recording path does not match this call.');
    }

    this.logger.log(`Call ${id.slice(0, 8)}: recording attached (${path})`);
    return this.prisma.call.update({
      where: { id },
      data: {
        recordingPath: path,
        ...(mimeType ? { recordingMimeType: mimeType } : {}),
      },
    });
  }

  /**
   * Mint a short-lived signed URL to play back this call's recording. Intended
   * for a future call-history page; not surfaced in the current dashboard.
   */
  async getRecordingUrl(
    id: string,
    ownerId: string,
  ): Promise<{ url: string; mimeType: string | null }> {
    const call = await this.ensureOwned(id, ownerId);
    if (!call.recordingPath) {
      throw new NotFoundException(`Call ${id} has no recording.`);
    }
    const url = await this.supabase.createRecordingDownloadUrl(
      call.recordingPath,
    );
    return { url, mimeType: call.recordingMimeType };
  }

  /**
   * Execute a custom-function tool call for a web call. The browser relays the
   * model's `function_call_arguments.done` here so secrets (Calendly token) and
   * tool logic stay server-side; the result is sent back to xAI over the WS by
   * the browser. Server-side tools (web/X search) never hit this path.
   */
  async executeToolCall(
    callId: string,
    ownerId: string,
    name: string,
    args: unknown,
  ): Promise<ToolCallResult> {
    const call = await this.ensureOwned(callId, ownerId);

    if (!ToolExecutor.handles(name)) {
      this.logger.warn(
        `Call ${callId.slice(0, 8)}: model requested unknown tool "${name}"`,
      );
      return { output: JSON.stringify({ error: `Unknown tool: ${name}` }) };
    }

    const parsedArgs = this.parseToolArgs(args);
    this.logger.log(
      `Call ${callId.slice(0, 8)}: tool "${name}" requested ` +
        `(args: ${Object.keys(parsedArgs).join(', ') || 'none'})`,
    );
    const agentTools = await this.tools.getAgentTools(call.agentId);
    const result = await this.toolExecutor.execute(name, parsedArgs, agentTools);
    this.logger.log(
      `Call ${callId.slice(0, 8)}: tool "${name}" → ` +
        `${'error' in result ? `error: ${String(result.error)}` : 'ok'}`,
    );
    return { output: JSON.stringify(result) };
  }

  // xAI delivers function arguments as a JSON string; tolerate objects too.
  private parseToolArgs(args: unknown): Record<string, unknown> {
    if (args && typeof args === 'object') return args as Record<string, unknown>;
    if (typeof args === 'string' && args.trim()) {
      try {
        return JSON.parse(args) as Record<string, unknown>;
      } catch {
        return {};
      }
    }
    return {};
  }

  private recordingPath(ownerId: string, callId: string, ext: string): string {
    return `${ownerId}/${callId}.${ext}`;
  }

  async findAll(ownerId: string, filter: CallFilter = {}): Promise<CallListItem[]> {
    // Per-criterion / score / met filters map to "has an evaluation matching…".
    const evalWhere: Record<string, unknown> = {};
    if (filter.criterionId) evalWhere.criterionId = filter.criterionId;
    if (filter.minScore !== undefined) evalWhere.score = { gte: filter.minScore };
    if (filter.met !== undefined) evalWhere.met = filter.met;
    const hasEvalFilter = Object.keys(evalWhere).length > 0;

    const duration: Record<string, number> = {};
    if (filter.minDuration !== undefined) duration.gte = filter.minDuration;
    if (filter.maxDuration !== undefined) duration.lte = filter.maxDuration;

    const calls = await this.prisma.call.findMany({
      where: {
        ownerId,
        ...(filter.agentId ? { agentId: filter.agentId } : {}),
        ...(Object.keys(duration).length ? { durationSeconds: duration } : {}),
        ...(hasEvalFilter ? { evaluations: { some: evalWhere } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        agent: { select: { name: true } },
        evaluations: { orderBy: { criterionName: 'asc' } },
      },
    });
    return calls.map(({ agent, ...call }) => ({
      ...call,
      agentName: agent?.name ?? null,
    }));
  }

  private async ensureOwned(id: string, ownerId: string): Promise<Call> {
    const call = await this.prisma.call.findUnique({ where: { id } });
    // 404 (not 403) for other users' calls so we don't leak their existence.
    if (!call || call.ownerId !== ownerId) {
      throw new NotFoundException(`Call ${id} not found`);
    }
    return call;
  }
}
