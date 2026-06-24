import { useEffect, useState } from 'react';
import { api, SuccessCriterion } from './api';

export function AgentCriteriaCard({ agentId }: { agentId: string }) {
  const [criteria, setCriteria] = useState<SuccessCriterion[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [creating, setCreating] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setCriteria(await api.listCriteria(agentId));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [agentId]); // eslint-disable-line react-hooks/exhaustive-deps

  const create = async () => {
    if (!name.trim() || !description.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const c = await api.createCriterion(agentId, {
        name: name.trim(),
        description: description.trim(),
      });
      setCriteria((prev) => [...prev, c]);
      setName('');
      setDescription('');
      setShowForm(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCreating(false);
    }
  };

  const remove = async (c: SuccessCriterion) => {
    if (!confirm(`Delete success criterion "${c.name}"?`)) return;
    setBusyId(c.id);
    setError(null);
    try {
      await api.deleteCriterion(agentId, c.id);
      setCriteria((prev) => prev.filter((x) => x.id !== c.id));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="card" data-tour="criteria">
      <div className="card-head">
        <h3>Success criteria</h3>
        <div className="card-head-actions">
          <button
            className="ghost small"
            onClick={() => setShowForm((s) => !s)}
            disabled={creating}
          >
            {showForm ? 'Cancel' : 'Add criterion'}
          </button>
        </div>
      </div>

      <p className="muted">
        Goals each call is scored 1–10 against when it ends, so you can spot
        successful calls at a glance.
      </p>

      {error && <div className="banner error">{error}</div>}

      {showForm && (
        <div className="tool-form">
          <label>
            Name
            <input
              value={name}
              placeholder="e.g. Booking made"
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label>
            What does success look like?
            <textarea
              value={description}
              rows={2}
              placeholder="e.g. The caller successfully booked an appointment."
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>
          <button
            className="primary small"
            disabled={!name.trim() || !description.trim() || creating}
            onClick={() => void create()}
          >
            {creating ? 'Adding…' : 'Add criterion'}
          </button>
        </div>
      )}

      {loading ? (
        <p className="muted">Loading…</p>
      ) : criteria.length === 0 ? (
        <p className="muted">No success criteria yet.</p>
      ) : (
        <ul className="tool-list">
          {criteria.map((c) => (
            <li key={c.id} className="tool-item">
              <span>
                <span className="tool-name">{c.name}</span>
                <span className="tool-kind">{c.description}</span>
              </span>
              <button
                className="ghost small danger-text"
                disabled={busyId === c.id}
                onClick={() => void remove(c)}
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
