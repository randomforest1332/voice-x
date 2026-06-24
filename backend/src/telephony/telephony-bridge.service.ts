import { Injectable, Logger } from '@nestjs/common';
import { CallSource, CallStatus, Tool } from '@prisma/client';
import { IncomingMessage } from 'http';
import { WebSocket } from 'ws';
import { CallAnalysisService } from '../calls/call-analysis.service';
import { KnowledgeService } from '../knowledge/knowledge.service';
import { PrismaService } from '../prisma/prisma.service';
import { buildSessionTools, RealtimeTool } from '../tools/tool-definitions';
import { ToolExecutor } from '../tools/tool-executor.service';
import { ToolsService } from '../tools/tools.service';
import { XaiService } from '../xai/xai.service';

// --- Twilio Media Streams inbound message shapes (subset we use) ---
interface TwilioStartMessage {
  event: 'start';
  streamSid: string;
  start: {
    streamSid: string;
    callSid: string;
    customParameters?: Record<string, string>;
  };
}
interface TwilioMediaMessage {
  event: 'media';
  streamSid: string;
  media: { payload: string };
}
interface TwilioDtmfMessage {
  event: 'dtmf';
  streamSid: string;
  dtmf: { digit: string };
}
type TwilioMessage =
  | { event: 'connected' }
  | TwilioStartMessage
  | TwilioMediaMessage
  | TwilioDtmfMessage
  | { event: 'mark'; streamSid: string; mark: { name: string } }
  | { event: 'stop'; streamSid: string };

interface TranscriptTurn {
  role: 'user' | 'assistant';
  text: string;
}

/**
 * Bridges a single inbound phone call to a Grok Realtime session.
 *
 * Twilio hands us G.711 μ-law @ 8 kHz over a WebSocket (Media Streams). Grok's
 * Realtime API accepts the exact same codec (`audio/pcmu`), so the audio path is
 * a near-passthrough — base64 μ-law in both directions, no transcoding.
 *
 *   Caller ⇄ Twilio ⇄ [this bridge] ⇄ wss://api.x.ai/v1/realtime
 */
class CallBridge {
  private readonly logger = new Logger('CallBridge');
  private streamSid = '';
  private callDbId: string | null = null;
  private xaiWs: WebSocket | null = null;
  private xaiReady = false;
  // Inbound μ-law frames that arrive before the Grok socket is ready.
  private pendingAudio: string[] = [];
  private closed = false;

  // Transcript turns keyed by Grok's item_id, in arrival order.
  private readonly turns = new Map<string, TranscriptTurn>();

  // DTMF digits are buffered and flushed to the model as text, mirroring the
  // behaviour of Grok's native SIP ingress.
  private dtmfBuffer = '';
  private dtmfTimer: NodeJS.Timeout | null = null;

  // Tools attached to the agent answering this call (for the session config and
  // for executing custom-function calls).
  private tools: Tool[] = [];
  // The agent's knowledge-base search tool, if it has processed documents.
  private fileSearch: RealtimeTool | null = null;

  constructor(
    private readonly twilioWs: WebSocket,
    private readonly prisma: PrismaService,
    private readonly xai: XaiService,
    private readonly toolsService: ToolsService,
    private readonly toolExecutor: ToolExecutor,
    private readonly analysis: CallAnalysisService,
    private readonly knowledge: KnowledgeService,
  ) {}

  start(): void {
    this.twilioWs.on('message', (data) => {
      try {
        this.onTwilioMessage(JSON.parse(data.toString()) as TwilioMessage);
        // console.log('Twilio message received:', data.toString());
      } catch {
        // ignore non-JSON / partial frames
      }
    });
    this.twilioWs.on('close', () => void this.teardown());
    this.twilioWs.on('error', () => void this.teardown());
  }

  private onTwilioMessage(msg: TwilioMessage): void {
    switch (msg.event) {
      case 'start':
        this.streamSid = msg.streamSid;
        console.log('Twilio start message received:', msg);
        void this.onStart(msg);
        break;
      case 'media':
        this.forwardCallerAudio(msg.media.payload);
        break;
      case 'dtmf':
        this.onDtmf(msg.dtmf.digit);
        break;
      case 'stop':
        void this.teardown();
        break;
      default:
        break;
    }
  }

  private async onStart(msg: TwilioStartMessage): Promise<void> {
    const params = msg.start.customParameters ?? {};
    const agentId = params.agentId;
    const fromNumber = params.from ?? null;

    if (!agentId) {
      this.logger.warn('Media stream started without an agentId; closing.');
      return this.closeTwilio();
    }

    const agent = await this.prisma.agent.findUnique({ where: { id: agentId } });
    if (!agent) {
      this.logger.warn(`Agent ${agentId} not found for inbound call; closing.`);
      return this.closeTwilio();
    }

    const call = await this.prisma.call.create({
      data: {
        agentId: agent.id,
        ownerId: agent.ownerId,
        source: CallSource.phone,
        fromNumber,
        status: CallStatus.active,
        startedAt: new Date(),
      },
    });
    this.callDbId = call.id;
    this.logger.log(
      `Inbound call ${call.id.slice(0, 8)} → agent "${agent.name}" from ${fromNumber ?? 'unknown'}`,
    );

    this.tools = await this.toolsService.getAgentTools(agent.id);
    this.fileSearch = await this.knowledge.getSessionFileSearch(agent.id);
    this.logger.log(
      `Call ${call.id.slice(0, 8)}: tools=[${this.tools.map((t) => t.kind).join(', ') || 'none'}]` +
        `${this.fileSearch ? ' +knowledge' : ''}; connecting to Grok`,
    );
    this.connectGrok(agent);
  }

  private connectGrok(agent: {
    voice: string;
    instructions: string;
    model: string;
    firstMessage: string | null;
  }): void {
    const apiKey = this.xai.apiKey;
    if (!apiKey) {
      this.logger.error('XAI_API_KEY not configured; cannot bridge call.');
      return this.closeTwilio();
    }

    const url = `${this.xai.realtimeWsUrl}?model=${encodeURIComponent(agent.model)}`;
    const ws = new WebSocket(url, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    this.xaiWs = ws;

    ws.on('open', () => {
      // Telephony codec on both legs: G.711 μ-law @ 8 kHz (no transcoding).
      ws.send(
        JSON.stringify({
          type: 'session.update',
          session: {
            voice: agent.voice,
            instructions: agent.instructions,
            turn_detection: { type: 'server_vad' },
            tools: [
              ...buildSessionTools(this.tools),
              ...(this.fileSearch ? [this.fileSearch] : []),
            ],
            audio: {
              input: {
                format: { type: 'audio/pcmu' },
                transcription: { model: 'grok-transcribe' },
              },
              output: { format: { type: 'audio/pcmu' } },
            },
          },
        }),
      );

      // Scripted greeting (verbatim TTS, no model round-trip) — same xAI
      // `force_message` extension the web client uses.
      const greeting = agent.firstMessage?.trim();
      if (greeting) {
        ws.send(
          JSON.stringify({
            type: 'conversation.item.create',
            item: {
              type: 'force_message',
              role: 'assistant',
              interruptible: true,
              content: [{ type: 'output_text', text: greeting }],
            },
          }),
        );
      }

      this.xaiReady = true;
      this.logger.log(
        `Call ${this.callDbId?.slice(0, 8)}: Grok session ready` +
          `${greeting ? ' (greeting sent)' : ''}; flushing ${this.pendingAudio.length} buffered frame(s)`,
      );
      // Flush any caller audio captured during the connection handshake.
      for (const payload of this.pendingAudio) {
        ws.send(JSON.stringify({ type: 'input_audio_buffer.append', audio: payload }));
      }
      this.pendingAudio = [];
    });

    ws.on('message', (data) => {
      try {
        this.onGrokEvent(JSON.parse(data.toString()) as Record<string, unknown>);
      } catch {
        // ignore non-JSON frames
      }
    });
    ws.on('close', () => void this.teardown());
    ws.on('error', (err) => {
      this.logger.warn(`Grok socket error: ${(err as Error).message}`);
      void this.teardown();
    });
  }

  private forwardCallerAudio(payload: string): void {
    if (this.xaiReady && this.xaiWs?.readyState === WebSocket.OPEN) {
      this.xaiWs.send(
        JSON.stringify({ type: 'input_audio_buffer.append', audio: payload }),
      );
    } else {
      // Cap the buffer so a stuck handshake can't grow memory unbounded (~10s).
      if (this.pendingAudio.length < 500) this.pendingAudio.push(payload);
    }
  }

  private onGrokEvent(event: Record<string, unknown>): void {
    const type = event.type as string;
    const itemId = (event.item_id as string) ?? type;

    switch (type) {
      case 'response.output_audio.delta': {
        // μ-law base64 → straight back to Twilio as outbound call audio.
        const delta = event.delta as string | undefined;
        if (delta) this.sendToTwilio({ event: 'media', media: { payload: delta } });
        break;
      }
      case 'input_audio_buffer.speech_started':
        // Barge-in: caller started talking — drop audio already queued at Twilio.
        this.sendToTwilio({ event: 'clear' });
        break;

      // Assistant transcript (streamed deltas + authoritative final).
      case 'response.output_audio_transcript.delta':
      case 'response.audio_transcript.delta': {
        const delta = event.delta as string | undefined;
        if (delta) this.appendTurn(itemId, 'assistant', delta);
        break;
      }
      case 'response.output_audio_transcript.done':
      case 'response.audio_transcript.done': {
        const t = event.transcript as string | undefined;
        if (typeof t === 'string') this.setTurn(itemId, 'assistant', t);
        break;
      }

      // Caller transcript (requires audio.input.transcription.model).
      case 'conversation.item.input_audio_transcription.updated':
      case 'conversation.item.input_audio_transcription.completed': {
        const t = event.transcript as string | undefined;
        if (typeof t === 'string') this.setTurn(itemId, 'user', t);
        break;
      }

      // Custom-function tool call: execute server-side, return the result, then
      // ask the model to continue. Server-side tools (web/X search) never emit
      // this — xAI runs those itself.
      case 'response.function_call_arguments.done':
        void this.handleFunctionCall(event);
        break;

      case 'error':
        this.logger.warn(`Grok error event: ${JSON.stringify(event.error ?? event)}`);
        break;
      default:
        break;
    }
  }

  private async handleFunctionCall(event: Record<string, unknown>): Promise<void> {
    const name = event.name as string;
    const callId = event.call_id as string;
    if (!this.xaiWs || this.xaiWs.readyState !== WebSocket.OPEN) return;

    let result: Record<string, unknown>;
    if (!ToolExecutor.handles(name)) {
      this.logger.warn(
        `Call ${this.callDbId?.slice(0, 8)}: model requested unknown tool "${name}"`,
      );
      result = { error: `Unknown tool: ${name}` };
    } else {
      const args = this.parseArgs(event.arguments);
      this.logger.log(
        `Call ${this.callDbId?.slice(0, 8)}: tool "${name}" requested ` +
          `(args: ${Object.keys(args).join(', ') || 'none'})`,
      );
      result = await this.toolExecutor.execute(name, args, this.tools);
      this.logger.log(
        `Call ${this.callDbId?.slice(0, 8)}: tool "${name}" → ` +
          `${'error' in result ? `error: ${String(result.error)}` : 'ok'}`,
      );
    }

    this.xaiWs.send(
      JSON.stringify({
        type: 'conversation.item.create',
        item: {
          type: 'function_call_output',
          call_id: callId,
          output: JSON.stringify(result),
        },
      }),
    );
    this.xaiWs.send(JSON.stringify({ type: 'response.create' }));
  }

  private parseArgs(raw: unknown): Record<string, unknown> {
    if (raw && typeof raw === 'object') return raw as Record<string, unknown>;
    if (typeof raw === 'string' && raw.trim()) {
      try {
        return JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return {};
      }
    }
    return {};
  }

  private onDtmf(digit: string): void {
    // Mirror Grok's SIP DTMF semantics: buffer digits, flush as a text turn on
    // '#', or after 2.5s of keypad silence.
    if (this.dtmfTimer) clearTimeout(this.dtmfTimer);
    if (digit === '#') {
      this.flushDtmf();
      return;
    }
    this.dtmfBuffer += digit;
    this.dtmfTimer = setTimeout(() => this.flushDtmf(), 2500);
  }

  private flushDtmf(): void {
    if (this.dtmfTimer) {
      clearTimeout(this.dtmfTimer);
      this.dtmfTimer = null;
    }
    const digits = this.dtmfBuffer;
    this.dtmfBuffer = '';
    if (!digits || !this.xaiWs || this.xaiWs.readyState !== WebSocket.OPEN) return;
    this.logger.log(`Call ${this.callDbId?.slice(0, 8)}: caller pressed "${digits}"`);

    this.xaiWs.send(
      JSON.stringify({
        type: 'conversation.item.create',
        item: {
          type: 'message',
          role: 'user',
          content: [{ type: 'input_text', text: `The caller pressed: ${digits}` }],
        },
      }),
    );
    this.xaiWs.send(JSON.stringify({ type: 'response.create' }));
  }

  private setTurn(itemId: string, role: TranscriptTurn['role'], text: string): void {
    this.turns.set(itemId, { role, text });
  }

  private appendTurn(itemId: string, role: TranscriptTurn['role'], delta: string): void {
    const existing = this.turns.get(itemId);
    this.turns.set(itemId, { role, text: (existing?.text ?? '') + delta });
  }

  private composeTranscript(): string {
    const lines: string[] = [];
    for (const turn of this.turns.values()) {
      const text = turn.text.trim();
      if (text) lines.push(`${turn.role === 'user' ? 'Caller' : 'Assistant'}: ${text}`);
    }
    return lines.join('\n');
  }

  private sendToTwilio(payload: Record<string, unknown>): void {
    if (this.twilioWs.readyState !== WebSocket.OPEN || !this.streamSid) return;
    this.twilioWs.send(JSON.stringify({ ...payload, streamSid: this.streamSid }));
  }

  private closeTwilio(): void {
    if (this.twilioWs.readyState === WebSocket.OPEN) this.twilioWs.close();
  }

  private async teardown(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.dtmfTimer) clearTimeout(this.dtmfTimer);

    if (this.xaiWs && this.xaiWs.readyState <= WebSocket.OPEN) {
      this.xaiWs.close();
    }
    this.closeTwilio();

    if (this.callDbId) {
      const transcript = this.composeTranscript();
      try {
        const call = await this.prisma.call.findUnique({
          where: { id: this.callDbId },
        });
        const startedAt = call?.startedAt ?? call?.createdAt ?? new Date();
        const durationSeconds = Math.max(
          0,
          Math.round((Date.now() - startedAt.getTime()) / 1000),
        );
        await this.prisma.call.update({
          where: { id: this.callDbId },
          data: {
            status: CallStatus.ended,
            endedAt: new Date(),
            durationSeconds,
            ...(transcript ? { transcript } : {}),
          },
        });
        this.logger.log(`Call ${this.callDbId.slice(0, 8)} ended (${durationSeconds}s).`);
        // Summarize + score in the background.
        void this.analysis.analyze(this.callDbId);
      } catch (err) {
        this.logger.warn(`Failed to finalize call: ${(err as Error).message}`);
      }
    }
  }
}

/**
 * Owns the lifecycle of inbound telephony WebSocket connections, spawning a
 * dedicated {@link CallBridge} per call.
 */
@Injectable()
export class TelephonyBridgeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly xai: XaiService,
    private readonly toolsService: ToolsService,
    private readonly toolExecutor: ToolExecutor,
    private readonly analysis: CallAnalysisService,
    private readonly knowledge: KnowledgeService,
  ) {}

  handleConnection(socket: WebSocket, _req: IncomingMessage): void {
    const bridge = new CallBridge(
      socket,
      this.prisma,
      this.xai,
      this.toolsService,
      this.toolExecutor,
      this.analysis,
      this.knowledge,
    );
    bridge.start();
  }
}
