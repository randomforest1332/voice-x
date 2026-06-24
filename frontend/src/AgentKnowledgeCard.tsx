import { useEffect, useRef, useState } from 'react';
import { api, KnowledgeFile } from './api';
import { Icon } from './Icon';

function formatBytes(bytes: number | null): string {
  if (bytes == null) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const STATUS_LABEL: Record<KnowledgeFile['status'], string> = {
  processing: 'Processing…',
  processed: 'Ready',
  failed: 'Failed',
};

export function AgentKnowledgeCard({ agentId }: { agentId: string }) {
  const [files, setFiles] = useState<KnowledgeFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    try {
      setFiles(await api.listKnowledge(agentId));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setLoading(true);
    void load();
  }, [agentId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Poll while any file is still processing.
  useEffect(() => {
    if (!files.some((f) => f.status === 'processing')) return;
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [files]); // eslint-disable-line react-hooks/exhaustive-deps

  const onPick = () => inputRef.current?.click();

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow re-selecting the same file
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const created = await api.uploadKnowledge(agentId, file);
      setFiles((prev) => [created, ...prev]);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const remove = async (f: KnowledgeFile) => {
    if (!confirm(`Remove "${f.name}" from this agent's knowledge?`)) return;
    setBusyId(f.id);
    setError(null);
    try {
      await api.deleteKnowledge(agentId, f.id);
      setFiles((prev) => prev.filter((x) => x.id !== f.id));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="card" data-tour="knowledge">
      <div className="card-head">
        <h3>Knowledge base</h3>
        <div className="card-head-actions">
          <button className="ghost small" onClick={onPick} disabled={uploading}>
            {uploading ? 'Uploading…' : 'Upload file'}
          </button>
          <input
            ref={inputRef}
            type="file"
            hidden
            accept=".pdf,.txt,.md,.csv,.json,.html,.docx"
            onChange={(e) => void onFile(e)}
          />
        </div>
      </div>

      <p className="muted">
        Upload documents (PDF, text, CSV, etc.) this agent can search and answer
        from during calls. Files are private to this agent only.
      </p>

      {error && <div className="banner error">{error}</div>}

      {loading ? (
        <p className="muted">Loading…</p>
      ) : files.length === 0 ? (
        <button type="button" className="kb-dropzone" onClick={onPick}>
          <Icon name="clipboard" size={20} />
          <span>Upload a document to give this agent a knowledge base</span>
          <span className="muted">PDF, text, CSV, Markdown, and more</span>
        </button>
      ) : (
        <ul className="tool-list">
          {files.map((f) => (
            <li key={f.id} className="tool-item">
              <span className="kb-file">
                <Icon name="clipboard" size={15} />
                <span>
                  <span className="tool-name">{f.name}</span>
                  <span className="tool-kind">
                    {formatBytes(f.sizeBytes)}
                    {f.error ? ` · ${f.error}` : ''}
                  </span>
                </span>
              </span>
              <span className="kb-right">
                <span className={`kb-status ${f.status}`}>
                  {STATUS_LABEL[f.status]}
                </span>
                <button
                  className="ghost small danger-text"
                  disabled={busyId === f.id}
                  onClick={() => void remove(f)}
                >
                  Delete
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
