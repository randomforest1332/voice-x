import { useEffect, useState } from 'react';
import { Call, api } from './api';

function formatDuration(seconds: number | null): string {
  if (seconds == null) return '—';
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function scoreClass(score: number): string {
  if (score >= 8) return 'good';
  if (score >= 5) return 'ok';
  return 'bad';
}

export function CallDetailOverlay({
  call,
  onClose,
}: {
  call: Call;
  onClose: () => void;
}) {
  const [recordingUrl, setRecordingUrl] = useState<string | null>(null);
  const [recordingError, setRecordingError] = useState<string | null>(null);
  const [loadingRecording, setLoadingRecording] = useState(false);

  useEffect(() => {
    if (!call.recordingPath) return;
    let cancelled = false;
    setLoadingRecording(true);
    setRecordingError(null);
    api
      .getRecordingUrl(call.id)
      .then((res) => {
        if (!cancelled) setRecordingUrl(res.url);
      })
      .catch((e: Error) => {
        if (!cancelled) setRecordingError(e.message);
      })
      .finally(() => {
        if (!cancelled) setLoadingRecording(false);
      });
    return () => {
      cancelled = true;
    };
  }, [call.id, call.recordingPath]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal call-detail" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2>{call.agentName ?? 'Call'}</h2>
            <span className="panel-sub">
              {new Date(call.createdAt).toLocaleString()} ·{' '}
              {formatDuration(call.durationSeconds)} · {call.status}
            </span>
          </div>
          <button type="button" className="link" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="modal-body">
          {call.summary && (
            <section className="detail-section">
              <h3>Summary</h3>
              <p className="call-summary">{call.summary}</p>
            </section>
          )}

          {call.evaluations && call.evaluations.length > 0 && (
            <section className="detail-section">
              <h3>Success criteria</h3>
              <ul className="eval-list">
                {call.evaluations.map((e) => (
                  <li key={e.id} className="eval-item">
                    <span className={`eval-score ${scoreClass(e.score)}`}>
                      {e.score}
                    </span>
                    <span className="eval-text">
                      <strong>{e.criterionName}</strong>
                      {e.reasoning && (
                        <span className="muted"> — {e.reasoning}</span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="detail-section">
            <h3>Recording</h3>
            {!call.recordingPath && (
              <div className="muted">No recording was saved for this call.</div>
            )}
            {loadingRecording && <div className="muted">Loading recording…</div>}
            {recordingError && (
              <div className="banner error">{recordingError}</div>
            )}
            {recordingUrl && (
              <audio controls src={recordingUrl} className="audio-player" />
            )}
          </section>

          <section className="detail-section">
            <h3>Transcript</h3>
            <pre className="transcript">{call.transcript || '—'}</pre>
          </section>
        </div>
      </div>
    </div>
  );
}
