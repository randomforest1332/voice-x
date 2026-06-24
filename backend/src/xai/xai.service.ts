import {
  Injectable,
  InternalServerErrorException,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface RealtimeSessionConfig {
  voice?: string;
  instructions?: string;
  model?: string;
  turn_detection?: { type: string };
}

export interface EphemeralToken {
  value: string;
  expiresAt: number;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatCompletionOptions {
  messages: ChatMessage[];
  model?: string;
  // OpenAI-compatible response_format (e.g. json_schema for structured output).
  responseFormat?: Record<string, unknown>;
  temperature?: number;
}

/**
 * Thin wrapper around the xAI REST API. This is the ONLY place the real
 * XAI_API_KEY is used. Browser clients never see it — they receive a
 * short-lived ephemeral token minted here.
 */
@Injectable()
export class XaiService implements OnModuleInit {
  private readonly logger = new Logger(XaiService.name);

  constructor(private readonly config: ConfigService) {}

  onModuleInit(): void {
    if (!this.config.get<string>('xai.apiKey')) {
      this.logger.warn(
        'XAI_API_KEY is not set. Call creation will fail until it is configured in .env.',
      );
    }
  }

  get model(): string {
    return this.config.get<string>('xai.model')!;
  }

  get realtimeWsUrl(): string {
    return this.config.get<string>('xai.realtimeWsUrl')!;
  }

  /**
   * The real xAI API key. Server-side ONLY. Used by the telephony bridge to open
   * an authenticated Realtime WebSocket on behalf of an inbound caller (there is
   * no browser in the loop to hold an ephemeral token).
   */
  get apiKey(): string | undefined {
    return this.config.get<string>('xai.apiKey') || undefined;
  }

  /**
   * Create an ephemeral client secret for browser-side realtime connections.
   * See https://docs.x.ai/developers/rest-api-reference/inference/voice
   */
  async createEphemeralToken(
    session?: RealtimeSessionConfig,
  ): Promise<EphemeralToken> {
    const apiKey = this.config.get<string>('xai.apiKey');
    if (!apiKey) {
      throw new InternalServerErrorException('XAI_API_KEY is not configured.');
    }

    const baseUrl = this.config.get<string>('xai.baseUrl');
    const ttl = this.config.get<number>('xai.ephemeralTokenTtlSeconds')!;
    const model = session?.model ?? this.model;
    this.logger.log(`Minting ephemeral token (model=${model}, ttl=${ttl}s)`);

    let response: Response;
    try {
      response = await fetch(`${baseUrl}/realtime/client_secrets`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          expires_after: { seconds: ttl },
          model,
          ...(session ? { session } : {}),
        }),
      });
    } catch (err) {
      this.logger.error(`Failed to reach xAI: ${(err as Error).message}`);
      throw new InternalServerErrorException('Failed to reach the xAI API.');
    }

    if (!response.ok) {
      // Never log the response if it might contain sensitive data; log status only.
      this.logger.error(
        `xAI client_secrets request failed with status ${response.status}`,
      );
      throw new InternalServerErrorException(
        'Failed to create realtime session token.',
      );
    }

    const data = (await response.json()) as {
      value: string;
      expires_at: number;
    };
    this.logger.log('Ephemeral token minted successfully');

    return { value: data.value, expiresAt: data.expires_at };
  }

  /**
   * Call the text chat-completions endpoint and return the assistant message
   * content. Used by the agent builder for spec generation and website research.
   * See https://docs.x.ai/developers/rest-api-reference/inference/chat
   */
  async chatCompletion(options: ChatCompletionOptions): Promise<string> {
    const apiKey = this.config.get<string>('xai.apiKey');
    if (!apiKey) {
      throw new InternalServerErrorException('XAI_API_KEY is not configured.');
    }
    const baseUrl = this.config.get<string>('xai.baseUrl');
    const chatModel = options.model ?? this.config.get<string>('xai.textModel');
    this.logger.log(
      `Chat completion (model=${chatModel}, ${options.messages.length} msgs` +
        `${options.responseFormat ? ', structured' : ''})`,
    );
    const chatStartedAt = Date.now();

    let response: Response;
    try {
      response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: chatModel,
          messages: options.messages,
          ...(options.responseFormat
            ? { response_format: options.responseFormat }
            : {}),
          ...(options.temperature !== undefined
            ? { temperature: options.temperature }
            : {}),
        }),
      });
    } catch (err) {
      this.logger.error(`Failed to reach xAI chat: ${(err as Error).message}`);
      throw new InternalServerErrorException('Failed to reach the xAI API.');
    }

    if (!response.ok) {
      this.logger.error(`xAI chat request failed with status ${response.status}`);
      throw new InternalServerErrorException('xAI chat completion failed.');
    }

    const data = (await response.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const content = data.choices?.[0]?.message?.content ?? '';
    this.logger.log(
      `Chat completion done in ${Date.now() - chatStartedAt}ms (${content.length} chars)`,
    );
    return content;
  }

  /**
   * Run a prompt through the Responses API with the server-side web_search tool
   * enabled (xAI executes the search itself). Returns the final text. Used by the
   * agent builder to research a business from its website.
   * See https://docs.x.ai/developers/tools
   */
  async webSearch(messages: ChatMessage[], model?: string): Promise<string> {
    const apiKey = this.config.get<string>('xai.apiKey');
    if (!apiKey) {
      throw new InternalServerErrorException('XAI_API_KEY is not configured.');
    }
    const baseUrl = this.config.get<string>('xai.baseUrl');
    this.logger.log('Web search (Responses API with web_search tool)');

    let response: Response;
    try {
      response = await fetch(`${baseUrl}/responses`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: model ?? this.config.get<string>('xai.textModel'),
          input: messages,
          tools: [{ type: 'web_search' }],
        }),
      });
    } catch (err) {
      this.logger.error(`Failed to reach xAI responses: ${(err as Error).message}`);
      throw new InternalServerErrorException('Failed to reach the xAI API.');
    }

    if (!response.ok) {
      this.logger.error(`xAI responses request failed with status ${response.status}`);
      throw new InternalServerErrorException('xAI web search failed.');
    }

    const data = (await response.json()) as {
      output?: { type: string; content?: { type: string; text?: string }[] }[];
    };
    const message = data.output?.find((o) => o.type === 'message');
    return (message?.content ?? [])
      .map((c) => c.text ?? '')
      .join('')
      .trim();
  }

  /**
   * Transcribe an audio file with Grok Speech-to-Text.
   * See https://docs.x.ai/developers/model-capabilities/audio/speech-to-text
   */
  async transcribe(
    data: Buffer,
    filename: string,
    contentType: string,
  ): Promise<string> {
    const apiKey = this.config.get<string>('xai.apiKey');
    if (!apiKey) {
      throw new InternalServerErrorException('XAI_API_KEY is not configured.');
    }
    const baseUrl = this.config.get<string>('xai.baseUrl');
    this.logger.log(
      `Transcribing audio "${filename}" (${contentType}, ${data.length} bytes)`,
    );

    const form = new FormData();
    form.append('model', 'grok-stt');
    form.append('language', 'en');
    form.append('format', 'true');
    // The audio file MUST be the last field in the multipart form.
    form.append(
      'file',
      new Blob([new Uint8Array(data)], { type: contentType }),
      filename,
    );

    let response: Response;
    try {
      response = await fetch(`${baseUrl}/stt`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
      });
    } catch (err) {
      this.logger.error(`Failed to reach xAI STT: ${(err as Error).message}`);
      throw new InternalServerErrorException('Failed to reach the xAI API.');
    }

    if (!response.ok) {
      this.logger.error(`xAI STT request failed with status ${response.status}`);
      throw new InternalServerErrorException('Transcription failed.');
    }

    const result = (await response.json()) as { text?: string };
    return result.text ?? '';
  }
}
