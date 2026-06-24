import { useEffect, useState } from 'react';
import { api, Tool, ToolKind } from './api';

const KIND_LABELS: Record<ToolKind, string> = {
  web_search: 'Web search',
  x_search: 'X search',
  calendly: 'Calendly booking',
};

const KIND_HELP: Record<ToolKind, string> = {
  web_search: 'Lets Grok search the web for current info. Runs on xAI — no setup.',
  x_search: 'Lets Grok search posts on X. Optionally limit to specific handles.',
  calendly: 'Lets the agent check availability and book appointments via Calendly.',
};

export function AgentToolsCard({ agentId }: { agentId: string }) {
  const [tools, setTools] = useState<Tool[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // New-tool form.
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<ToolKind>('calendly');
  const [eventTypeUri, setEventTypeUri] = useState('');
  const [xHandles, setXHandles] = useState('');
  const [creating, setCreating] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      // Only this agent's tools — tools are per-agent, not a shared library.
      setTools(await api.listAgentTools(agentId));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [agentId]); // eslint-disable-line react-hooks/exhaustive-deps

  const deleteTool = async (tool: Tool) => {
    if (!confirm(`Remove the "${tool.name}" tool from this agent?`)) return;
    setBusyId(tool.id);
    setError(null);
    try {
      await api.deleteTool(tool.id);
      setTools((prev) => prev.filter((t) => t.id !== tool.id));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const resetForm = () => {
    setName('');
    setKind('calendly');
    setEventTypeUri('');
    setXHandles('');
    setShowForm(false);
  };

  const create = async () => {
    if (!name.trim()) return;
    setCreating(true);
    setError(null);
    try {
      let config: Record<string, unknown> | undefined;
      if (kind === 'calendly' && eventTypeUri.trim()) {
        config = { eventTypeUri: eventTypeUri.trim() };
      } else if (kind === 'x_search' && xHandles.trim()) {
        config = {
          allowedXHandles: xHandles
            .split(',')
            .map((h) => h.trim().replace(/^@/, ''))
            .filter(Boolean),
        };
      }
      const tool = await api.createTool({ name: name.trim(), kind, config });
      await api.attachTool(agentId, tool.id);
      setTools((prev) => [tool, ...prev]);
      resetForm();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCreating(false);
    }
  };

  return (
    <section className="card" data-tour="tools">
      <div className="card-head">
        <h3>Tools</h3>
        <div className="card-head-actions">
          <button
            className="ghost small"
            onClick={() => setShowForm((s) => !s)}
            disabled={creating}
          >
            {showForm ? 'Cancel' : 'Add tool'}
          </button>
        </div>
      </div>

      {error && <div className="banner error">{error}</div>}

      {showForm && (
        <div className="tool-form">
          <label>
            Name
            <input
              value={name}
              placeholder="e.g. Book a consultation"
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label>
            Type
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as ToolKind)}
            >
              {(Object.keys(KIND_LABELS) as ToolKind[]).map((k) => (
                <option key={k} value={k}>
                  {KIND_LABELS[k]}
                </option>
              ))}
            </select>
          </label>
          <p className="muted">{KIND_HELP[kind]}</p>

          {kind === 'calendly' && (
            <label>
              Calendly event-type URI (optional)
              <input
                value={eventTypeUri}
                placeholder="https://api.calendly.com/event_types/XXXX — blank = first active type"
                onChange={(e) => setEventTypeUri(e.target.value)}
              />
            </label>
          )}
          {kind === 'x_search' && (
            <label>
              Limit to X handles (optional, comma-separated)
              <input
                value={xHandles}
                placeholder="xai, elonmusk"
                onChange={(e) => setXHandles(e.target.value)}
              />
            </label>
          )}

          <button
            className="primary small"
            disabled={!name.trim() || creating}
            onClick={() => void create()}
          >
            {creating ? 'Creating…' : 'Create & attach'}
          </button>
        </div>
      )}

      {loading ? (
        <p className="muted">Loading tools…</p>
      ) : tools.length === 0 ? (
        <p className="muted">
          No tools yet. Add one to let this agent search the web/X or book on Calendly.
        </p>
      ) : (
        <ul className="tool-list">
          {tools.map((tool) => (
            <li key={tool.id} className="tool-item">
              <span>
                <span className="tool-name">{tool.name}</span>
                <span className="tool-kind">{KIND_LABELS[tool.kind]}</span>
              </span>
              <button
                className="ghost small danger-text"
                disabled={busyId === tool.id}
                onClick={() => void deleteTool(tool)}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
