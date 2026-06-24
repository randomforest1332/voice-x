import {
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'crypto';

const ALGO = 'aes-256-gcm';
const IV_LEN = 12;
const TAG_LEN = 16;

/**
 * Encrypts small secrets (Twilio Auth Tokens) at rest with AES-256-GCM. The key
 * is derived from CREDENTIALS_ENC_KEY. Output is base64(iv | authTag | ciphertext).
 *
 * The plaintext token never leaves the server: it's used only to call Twilio and
 * to validate inbound webhook signatures, then re-encrypted for storage.
 */
@Injectable()
export class SecretCipher {
  private readonly logger = new Logger(SecretCipher.name);
  private readonly key: Buffer | null;

  constructor(config: ConfigService) {
    const raw = config.get<string>('credentialsEncKey') ?? '';
    // Hash to a fixed 32-byte key so any non-empty passphrase works.
    this.key = raw ? createHash('sha256').update(raw).digest() : null;
    if (!this.key) {
      this.logger.warn(
        'CREDENTIALS_ENC_KEY not set. Importing numbers (storing Twilio tokens) is disabled until it is configured.',
      );
    }
  }

  get available(): boolean {
    return this.key !== null;
  }

  encrypt(plaintext: string): string {
    const key = this.requireKey();
    const iv = randomBytes(IV_LEN);
    const cipher = createCipheriv(ALGO, key, iv);
    const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return Buffer.concat([iv, tag, enc]).toString('base64');
  }

  decrypt(payload: string): string {
    const key = this.requireKey();
    const buf = Buffer.from(payload, 'base64');
    const iv = buf.subarray(0, IV_LEN);
    const tag = buf.subarray(IV_LEN, IV_LEN + TAG_LEN);
    const enc = buf.subarray(IV_LEN + TAG_LEN);
    const decipher = createDecipheriv(ALGO, key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  }

  private requireKey(): Buffer {
    if (!this.key) {
      throw new InternalServerErrorException(
        'CREDENTIALS_ENC_KEY is not configured; cannot handle Twilio credentials.',
      );
    }
    return this.key;
  }
}
