import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { XaiService } from '../xai/xai.service';

interface AnalysisResult {
  summary: string;
  evaluations: { score: number; met: boolean; reasoning: string }[];
}

const MIN_TRANSCRIPT_CHARS = 20;

/**
 * Post-call analysis: generates a summary and scores the call against the
 * agent's success criteria, in a single structured Grok call. Best-effort and
 * fire-and-forget — never blocks or fails the call-end path.
 */
@Injectable()
export class CallAnalysisService {
  private readonly logger = new Logger(CallAnalysisService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly xai: XaiService,
  ) {}

  /** Run analysis for a finished call. Swallows errors (logs them). */
  async analyze(callId: string): Promise<void> {
    try {
      await this.run(callId);
    } catch (err) {
      this.logger.warn(`Analysis failed for call ${callId}: ${(err as Error).message}`);
    }
  }

  private async run(callId: string): Promise<void> {
    const call = await this.prisma.call.findUnique({ where: { id: callId } });
    if (!call?.transcript || call.transcript.trim().length < MIN_TRANSCRIPT_CHARS) {
      this.logger.log(
        `Skipping analysis for call ${callId.slice(0, 8)}: transcript too short`,
      );
      return;
    }

    const criteria = await this.prisma.successCriterion.findMany({
      where: { agentId: call.agentId },
      orderBy: { sortOrder: 'asc' },
    });
    this.logger.log(
      `Analyzing call ${callId.slice(0, 8)}: ${call.transcript.length} chars, ` +
        `${criteria.length} success criteria`,
    );

    const result = await this.generate(call.transcript, criteria);

    // Persist summary + replace any prior evaluations for idempotency.
    await this.prisma.$transaction([
      this.prisma.call.update({
        where: { id: callId },
        data: { summary: result.summary || null },
      }),
      this.prisma.callEvaluation.deleteMany({ where: { callId } }),
      ...(criteria.length > 0
        ? [
            this.prisma.callEvaluation.createMany({
              data: criteria.map((c, i) => {
                const ev = result.evaluations[i];
                return {
                  callId,
                  criterionId: c.id,
                  criterionName: c.name,
                  score: clampScore(ev?.score),
                  met: Boolean(ev?.met),
                  reasoning: ev?.reasoning?.slice(0, 1000) ?? null,
                };
              }),
            }),
          ]
        : []),
    ]);
    this.logger.log(
      `Analysis complete for call ${callId.slice(0, 8)}: summary ` +
        `${result.summary ? 'written' : 'empty'}, ${result.evaluations.length} evaluation(s) saved`,
    );
  }

  private async generate(
    transcript: string,
    criteria: { name: string; description: string }[],
  ): Promise<AnalysisResult> {
    const criteriaList = criteria
      .map((c, i) => `${i + 1}. ${c.name}: ${c.description}`)
      .join('\n');

    const schema = {
      type: 'json_schema',
      json_schema: {
        name: 'call_analysis',
        strict: true,
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            summary: {
              type: 'string',
              description: '2-4 sentence summary of what happened on the call.',
            },
            evaluations: {
              type: 'array',
              description:
                'One entry per success criterion, in the same order they were listed. Empty if none.',
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  score: {
                    type: 'integer',
                    description: 'How well the criterion was met, 1 (not at all) to 10 (fully).',
                  },
                  met: {
                    type: 'boolean',
                    description: 'Whether the criterion was satisfied overall.',
                  },
                  reasoning: {
                    type: 'string',
                    description: 'One short sentence justifying the score.',
                  },
                },
                required: ['score', 'met', 'reasoning'],
              },
            },
          },
          required: ['summary', 'evaluations'],
        },
      },
    };

    const criteriaBlock = criteria.length
      ? `\n\nScore the call against these success criteria, in order:\n${criteriaList}`
      : '\n\nThere are no success criteria; return an empty evaluations array.';

    const content = await this.xai.chatCompletion({
      responseFormat: schema,
      temperature: 0.2,
      messages: [
        {
          role: 'system',
          content:
            'You analyze a finished voice-agent call transcript. Write a concise, ' +
            'factual summary and, if criteria are provided, score each one. Base ' +
            'everything strictly on the transcript.',
        },
        {
          role: 'user',
          content: `Transcript:\n"""\n${transcript}\n"""${criteriaBlock}`,
        },
      ],
    });

    try {
      return JSON.parse(content) as AnalysisResult;
    } catch {
      return { summary: '', evaluations: [] };
    }
  }
}

function clampScore(score: unknown): number {
  const n = Math.round(Number(score));
  if (!Number.isFinite(n)) return 0;
  return Math.max(1, Math.min(10, n));
}
