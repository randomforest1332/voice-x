import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export type DocumentStatus = 'processing' | 'processed' | 'failed';

/**
 * Wrapper around xAI's Collections (knowledge base) management API. This lives on
 * a SEPARATE host (management-api.x.ai) and needs a Management API key with the
 * `AddFileToCollection` permission — distinct from the inference XAI_API_KEY.
 *
 * See https://docs.x.ai/developers/rest-api-reference/collections
 */
@Injectable()
export class XaiCollectionsService {
  private readonly logger = new Logger(XaiCollectionsService.name);

  constructor(private readonly config: ConfigService) {}

  get configured(): boolean {
    return Boolean(this.config.get<string>('xai.managementApiKey'));
  }

  private get key(): string {
    return this.config.get<string>('xai.managementApiKey') ?? '';
  }

  private get baseUrl(): string {
    return this.config.get<string>('xai.managementBaseUrl')!;
  }

  private authHeader(): Record<string, string> {
    return { Authorization: `Bearer ${this.key}` };
  }

  async createCollection(name: string): Promise<string> {
    const res = await fetch(`${this.baseUrl}/collections`, {
      method: 'POST',
      headers: { ...this.authHeader(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ collection_name: name }),
    });
    if (!res.ok) {
      throw new Error(`Failed to create collection (${res.status}).`);
    }
    const data = (await res.json()) as { collection_id: string };
    return data.collection_id;
  }

  /** Upload a document (single-step multipart) and return its file_id. */
  async uploadDocument(
    collectionId: string,
    name: string,
    contentType: string,
    data: Buffer,
  ): Promise<string> {
    const form = new FormData();
    form.append('name', name);
    form.append('content_type', contentType);
    form.append(
      'data',
      new Blob([new Uint8Array(data)], { type: contentType }),
      name,
    );

    const res = await fetch(
      `${this.baseUrl}/collections/${collectionId}/documents`,
      { method: 'POST', headers: this.authHeader(), body: form },
    );
    if (!res.ok) {
      const body = await res.text();
      this.logger.warn(`Upload failed ${res.status}: ${body.slice(0, 200)}`);
      throw new Error(`Failed to upload document (${res.status}).`);
    }
    const json = (await res.json()) as {
      file_metadata?: { file_id?: string };
      file_id?: string;
    };
    const fileId = json.file_metadata?.file_id ?? json.file_id;
    if (!fileId) throw new Error('Upload succeeded but no file_id was returned.');
    return fileId;
  }

  async getDocumentStatus(
    collectionId: string,
    fileId: string,
  ): Promise<DocumentStatus> {
    const res = await fetch(
      `${this.baseUrl}/collections/${collectionId}/documents/${fileId}`,
      { headers: this.authHeader() },
    );
    if (!res.ok) return 'processing';
    const data = (await res.json()) as { status?: string };
    return mapStatus(data.status);
  }

  async deleteDocument(collectionId: string, fileId: string): Promise<void> {
    await fetch(`${this.baseUrl}/collections/${collectionId}/documents/${fileId}`, {
      method: 'DELETE',
      headers: this.authHeader(),
    }).catch(() => undefined);
  }

  async deleteCollection(collectionId: string): Promise<void> {
    await fetch(`${this.baseUrl}/collections/${collectionId}`, {
      method: 'DELETE',
      headers: this.authHeader(),
    }).catch(() => undefined);
  }
}

function mapStatus(status?: string): DocumentStatus {
  switch (status) {
    case 'DOCUMENT_STATUS_PROCESSED':
      return 'processed';
    case 'DOCUMENT_STATUS_FAILED':
      return 'failed';
    default:
      return 'processing';
  }
}
