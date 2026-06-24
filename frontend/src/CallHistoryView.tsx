import { useEffect, useState } from 'react';
import type { MouseEvent } from 'react';
import { Agent, Call, CallEvaluation, SuccessCriterion, api } from './api';
import { CallDetailOverlay } from './CallDetailOverlay';
import { Icon } from './Icon';

function formatDuration(seconds: number | null): string {
  if (seconds == null) return '—';
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

// Click-to-copy call ID. Lives inside the clickable row, so it stops click
// propagation to avoid also opening the detail overlay.
function CallIdChip({ id }: { id: string }) {
  const [copied, setCopied] = useState(false);
  const copy = (e: MouseEvent) => {
    e.stopPropagation();
    void navigator.clipboard?.writeText(id);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };
  return (
    <span
      className="call-id"
      role="button"
      title="Click to copy full call ID"
      onClick={copy}
      style={{
        fontFamily: 'monospace',
        fontSize: 11,
        opacity: 0.7,
        cursor: 'pointer',
        display: 'block',
        marginTop: 2,
      }}
    >
      {copied ? 'Copied!' : `${id.slice(0, 8)}… ⧉`}
    </span>
  );
}

function scoreClass(score: number): string {
  if (score >= 8) return 'good';
  if (score >= 5) return 'ok';
  return 'bad';
}

function ScoreBadges({ evaluations }: { evaluations: CallEvaluation[] }) {
  if (!evaluations || evaluations.length === 0)
    return <span className="muted">—</span>;
  return (
    <span className="score-badges">
      {evaluations.map((e) => (
        <span
          key={e.id}
          className={`score-badge ${scoreClass(e.score)}`}
          title={`${e.criterionName}: ${e.score}/10${e.reasoning ? ` — ${e.reasoning}` : ''}`}
        >
          {e.criterionName} {e.score}
        </span>
      ))}
    </span>
  );
}

export function CallHistoryView({ agents }: { agents: Agent[] }) {
  const [calls, setCalls] = useState<Call[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Call | null>(null);

  // Filters.
  const [agentId, setAgentId] = useState('');
  const [criterionId, setCriterionId] = useState('');
  const [minScore, setMinScore] = useState('');
  const [minDuration, setMinDuration] = useState('');
  const [maxDuration, setMaxDuration] = useState('');
  const [criteria, setCriteria] = useState<SuccessCriterion[]>([]);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setCalls(
        await api.listCalls({
          agentId: agentId || undefined,
          criterionId: criterionId || undefined,
          minScore: minScore ? Number(minScore) : undefined,
          minDuration: minDuration ? Number(minDuration) : undefined,
          maxDuration: maxDuration ? Number(maxDuration) : undefined,
        }),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  // Reload whenever any filter changes.
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentId, criterionId, minScore, minDuration, maxDuration]);

  // Load the selected agent's criteria for the criterion filter.
  useEffect(() => {
    setCriterionId('');
    if (!agentId) {
      setCriteria([]);
      return;
    }
    let cancelled = false;
    api
      .listCriteria(agentId)
      .then((c) => {
        if (!cancelled) setCriteria(c);
      })
      .catch(() => {
        if (!cancelled) setCriteria([]);
      });
    return () => {
      cancelled = true;
    };
  }, [agentId]);

  const resetFilters = () => {
    setAgentId('');
    setCriterionId('');
    setMinScore('');
    setMinDuration('');
    setMaxDuration('');
  };

  const hasFilters =
    agentId || criterionId || minScore || minDuration || maxDuration;

  return (
    <div className="view">
      <div className="view-head">
        <h1>Call History</h1>
        <button className="ghost small" onClick={() => void load()}>
          Refresh
        </button>
      </div>

      <div className="call-filters">
        <label>
          Agent
          <select value={agentId} onChange={(e) => setAgentId(e.target.value)}>
            <option value="">All agents</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>

        <label>
          Criterion
          <select
            value={criterionId}
            disabled={!agentId || criteria.length === 0}
            onChange={(e) => setCriterionId(e.target.value)}
          >
            <option value="">{agentId ? 'Any criterion' : 'Pick an agent'}</option>
            {criteria.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>

        <label>
          Min score
          <select value={minScore} onChange={(e) => setMinScore(e.target.value)}>
            <option value="">Any</option>
            <option value="9">9+</option>
            <option value="8">8+</option>
            <option value="7">7+</option>
            <option value="6">6+</option>
            <option value="5">5+</option>
          </select>
        </label>

        <label>
          Min duration (s)
          <input
            type="number"
            min={0}
            value={minDuration}
            placeholder="0"
            onChange={(e) => setMinDuration(e.target.value)}
          />
        </label>

        <label>
          Max duration (s)
          <input
            type="number"
            min={0}
            value={maxDuration}
            placeholder="—"
            onChange={(e) => setMaxDuration(e.target.value)}
          />
        </label>

        {hasFilters && (
          <button className="ghost small" onClick={resetFilters}>
            Clear
          </button>
        )}
      </div>

      {error && <div className="banner error">{error}</div>}
      {loading && <div className="muted">Loading…</div>}

      {!loading && calls.length === 0 && (
        <div className="empty-state">
          <h2>No matching calls</h2>
          <p className="muted">
            {hasFilters
              ? 'Try loosening the filters.'
              : 'Start a call from the Agents tab to see it here.'}
          </p>
        </div>
      )}

      {!loading && calls.length > 0 && (
        <div className="call-table">
          <div className="call-row call-row-head">
            <span>Agent</span>
            <span>When</span>
            <span>Duration</span>
            <span>Success</span>
            <span>Status</span>
            <span></span>
          </div>
          {calls.map((c) => (
            <button
              key={c.id}
              type="button"
              className="call-row"
              onClick={() => setSelected(c)}
            >
              <span className="call-agent">
                {c.agentName ?? 'Unknown agent'}
                <CallIdChip id={c.id} />
              </span>
              <span className="muted">
                {new Date(c.createdAt).toLocaleString()}
              </span>
              <span>{formatDuration(c.durationSeconds)}</span>
              <span>
                <ScoreBadges evaluations={c.evaluations} />
              </span>
              <span>
                <span className={`status status-${c.status}`}>{c.status}</span>
              </span>
              <span className="call-icons">
                {c.recordingPath && (
                  <span title="Has recording">
                    <Icon name="phone" size={15} />
                  </span>
                )}
                {c.summary && (
                  <span title="Has summary">
                    <Icon name="clipboard" size={15} />
                  </span>
                )}
              </span>
            </button>
          ))}
        </div>
      )}

      {selected && (
        <CallDetailOverlay call={selected} onClose={() => setSelected(null)} />
      )}
    </div>
  );
}
