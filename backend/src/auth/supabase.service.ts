import {
  Injectable,
  InternalServerErrorException,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, SupabaseClient, User } from '@supabase/supabase-js';

/**
 * Wraps a Supabase admin client used purely to validate user access tokens
 * server-side. The secret key lives only here (and in backend/.env) and is
 * never exposed to the browser.
 */
@Injectable()
export class SupabaseService implements OnModuleInit {
  private readonly logger = new Logger(SupabaseService.name);
  // Null when not configured. createClient throws on an empty URL, so we only
  // build it when both values are present and surface a clear error otherwise.
  private readonly client: SupabaseClient | null;

  private readonly recordingsBucket: string;

  constructor(private readonly config: ConfigService) {
    const url = this.config.get<string>('supabase.url') ?? '';
    const secretKey = this.config.get<string>('supabase.secretKey') ?? '';
    this.recordingsBucket =
      this.config.get<string>('supabase.recordingsBucket') ?? 'call-recordings';

    this.client =
      url && secretKey
        ? createClient(url, secretKey, {
            auth: { autoRefreshToken: false, persistSession: false },
          })
        : null;
  }

  async onModuleInit(): Promise<void> {
    if (!this.client) {
      this.logger.warn(
        'SUPABASE_URL / SUPABASE_SECRET_KEY are not set. Authenticated requests will fail until they are configured in .env.',
      );
      return;
    }
    await this.ensureRecordingsBucket();
  }

  get recordingsBucketName(): string {
    return this.recordingsBucket;
  }

  /**
   * Creates the private recordings bucket if it doesn't already exist. Safe to
   * call repeatedly. Logs (but doesn't throw) on failure so the app still boots.
   */
  private async ensureRecordingsBucket(): Promise<void> {
    if (!this.client) return;
    try {
      const { data, error } = await this.client.storage.getBucket(
        this.recordingsBucket,
      );
      if (data) return;
      // Only attempt creation when the bucket is genuinely missing.
      if (error && !/not found|does not exist/i.test(error.message)) {
        this.logger.warn(
          `Could not verify recordings bucket: ${error.message}`,
        );
      }
      const { error: createError } = await this.client.storage.createBucket(
        this.recordingsBucket,
        { public: false },
      );
      if (createError && !/already exists/i.test(createError.message)) {
        this.logger.warn(
          `Could not create recordings bucket "${this.recordingsBucket}": ${createError.message}`,
        );
      } else if (!createError) {
        this.logger.log(`Created private recordings bucket "${this.recordingsBucket}".`);
      }
    } catch (err) {
      this.logger.warn(
        `Recordings bucket setup failed: ${(err as Error).message}`,
      );
    }
  }

  /**
   * Mint a one-time signed URL the browser can upload a recording to without
   * ever seeing the secret key. Returns the object path + upload token.
   */
  async createRecordingUploadUrl(
    path: string,
  ): Promise<{ bucket: string; path: string; token: string }> {
    const client = this.requireClient();
    const { data, error } = await client.storage
      .from(this.recordingsBucket)
      .createSignedUploadUrl(path);
    if (error || !data) {
      throw new InternalServerErrorException(
        `Failed to create upload URL: ${error?.message ?? 'unknown error'}`,
      );
    }
    return { bucket: this.recordingsBucket, path: data.path, token: data.token };
  }

  /**
   * Mint a short-lived signed URL for downloading/playing a stored recording.
   */
  async createRecordingDownloadUrl(
    path: string,
    expiresInSeconds = 3600,
  ): Promise<string> {
    const client = this.requireClient();
    const { data, error } = await client.storage
      .from(this.recordingsBucket)
      .createSignedUrl(path, expiresInSeconds);
    if (error || !data) {
      throw new InternalServerErrorException(
        `Failed to create download URL: ${error?.message ?? 'unknown error'}`,
      );
    }
    return data.signedUrl;
  }

  private requireClient(): SupabaseClient {
    if (!this.client) {
      throw new InternalServerErrorException('Supabase is not configured.');
    }
    return this.client;
  }

  /**
   * Validate a user access token (the Supabase session JWT sent by the browser)
   * and return the authenticated user, or null if invalid/expired.
   */
  async getUserFromToken(accessToken: string): Promise<User | null> {
    if (!this.client) {
      throw new InternalServerErrorException('Supabase auth is not configured.');
    }
    const { data, error } = await this.client.auth.getUser(accessToken);
    if (error || !data.user) {
      return null;
    }
    return data.user;
  }
}
