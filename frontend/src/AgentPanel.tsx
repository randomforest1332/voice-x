import { useEffect, useState } from 'react';
import { AgentCriteriaCard } from './AgentCriteriaCard';
import { AgentKnowledgeCard } from './AgentKnowledgeCard';
import { AgentToolsCard } from './AgentToolsCard';
import { Agent, api } from './api';
import { Icon } from './Icon';
import type { IconName } from './templates';
import type { useVoiceCall } from './useVoiceCall';

const VOICES = ['eve', 'ara', 'rex', 'sal', 'leo'];
const MODELS = ['grok-voice-latest', 'grok-voice-think-fast-1.0'];
// Rotates which pro tip is shown first, so they vary across visits.
const PROTIP_ROTATION_KEY = 'voicex:protip:rotation';

interface ProTip {
  id: string;
  icon: IconName;
  title: string;
  text: string;
  cta: string;
  onCta: () => void;
}

function scrollToCard(selector: string): void {
  document
    .querySelector(selector)
    ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

type Call = ReturnType<typeof useVoiceCall>;

export function AgentPanel({
  agent,
  call,
  onUpdated,
  onDeleted,
  onGoToNumbers,
}: {
  agent: Agent;
  call: Call;
  onUpdated: (agent: Agent) => void;
  onDeleted: (id: string) => void;
  onGoToNumbers?: () => void;
}) {
  const [name, setName] = useState(agent.name);
  const [instructions, setInstructions] = useState(agent.instructions);
  const [firstMessage, setFirstMessage] = useState(agent.firstMessage ?? '');
  const [voice, setVoice] = useState(agent.voice);
  const [model, setModel] = useState(agent.model);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Rotating "pro tips" that nudge users to self-serve (attach a number, add
  // knowledge, set success criteria, add tools). One at a time; the relevant
  // ones keep resurfacing across visits until the user completes them.
  const [phoneAttached, setPhoneAttached] = useState<boolean | null>(null);
  const [tipDismissed, setTipDismissed] = useState(false);
  const [tipIndex, setTipIndex] = useState(0);

  // Reset the form whenever a different agent is selected.
  useEffect(() => {
    setName(agent.name);
    setInstructions(agent.instructions);
    setFirstMessage(agent.firstMessage ?? '');
    setVoice(agent.voice);
    setModel(agent.model);
    setError(null);

    // Rotate which tip shows first on each agent open, then bump the counter.
    setTipDismissed(false);
    const rot = Number(localStorage.getItem(PROTIP_ROTATION_KEY) ?? '0') || 0;
    setTipIndex(rot);
    localStorage.setItem(PROTIP_ROTATION_KEY, String(rot + 1));
  }, [agent.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Check whether any phone number routes to this agent.
  useEffect(() => {
    let cancelled = false;
    setPhoneAttached(null);
    api
      .listPhoneNumbers()
      .then((numbers) => {
        if (!cancelled) {
          setPhoneAttached(numbers.some((n) => n.agentId === agent.id));
        }
      })
      .catch(() => {
        if (!cancelled) setPhoneAttached(true); // fail closed: don't nag on error
      });
    return () => {
      cancelled = true;
    };
  }, [agent.id]);

  // Candidate tips, filtered to the ones still relevant for this agent.
  const tips: ProTip[] = [];
  if (phoneAttached === false) {
    tips.push({
      id: 'phone',
      icon: 'phone',
      title: 'Take real phone calls',
      text: 'Attach a phone number so people can call this agent directly.',
      cta: 'Attach a number',
      onCta: () => onGoToNumbers?.(),
    });
  }
  if ((agent.knowledgeCount ?? 0) === 0) {
    tips.push({
      id: 'knowledge',
      icon: 'clipboard',
      title: 'Give it a knowledge base',
      text: 'Upload documents so this agent can answer from your own content.',
      cta: 'Add documents',
      onCta: () => scrollToCard('[data-tour="knowledge"]'),
    });
  }
  if ((agent.criteriaCount ?? 0) === 0) {
    tips.push({
      id: 'criteria',
      icon: 'heart',
      title: 'Score every call',
      text: 'Add success criteria to auto-grade calls 1–10 and spot wins at a glance.',
      cta: 'Add criteria',
      onCta: () => scrollToCard('[data-tour="criteria"]'),
    });
  }
  if ((agent.toolCount ?? 0) === 0) {
    tips.push({
      id: 'tools',
      icon: 'star',
      title: 'Add superpowers',
      text: 'Give it tools like web search or Calendly booking.',
      cta: 'Add a tool',
      onCta: () => scrollToCard('[data-tour="tools"]'),
    });
  }

  const activeTip = tips.length > 0 ? tips[tipIndex % tips.length] : null;

  const dismissTip = () => setTipDismissed(true);

  const dirty =
    name !== agent.name ||
    instructions !== agent.instructions ||
    (firstMessage || '') !== (agent.firstMessage ?? '') ||
    voice !== agent.voice ||
    model !== agent.model;

  const inCall = call.status === 'active' || call.status === 'connecting';

  const save = async (): Promise<Agent | null> => {
    setSaving(true);
    setError(null);
    try {
      const updated = await api.updateAgent(agent.id, {
        name,
        instructions,
        voice,
        model,
        firstMessage,
      });
      onUpdated(updated);
      return updated;
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setSaving(false);
    }
  };

  const startCall = async () => {
    // Persist any pending edits so the call uses the latest configuration.
    if (dirty) {
      const ok = await save();
      if (!ok) return;
    }
    void call.start(agent.id);
  };

  const remove = async () => {
    if (!confirm(`Delete "${agent.name}"? This cannot be undone.`)) return;
    try {
      await api.deleteAgent(agent.id);
      onDeleted(agent.id);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="panel">
      <div className="panel-head">
        <div>
          <h2 className="panel-title">{agent.name}</h2>
          <span className="panel-sub">grok · {agent.voice}</span>
        </div>
        <div className="panel-actions">
          <span className={`status status-${call.status}`}>{call.status}</span>
          {!inCall ? (
            <button
              className="primary"
              data-tour="start-call"
              onClick={() => void startCall()}
            >
              Start call
            </button>
          ) : (
            <button className="danger" onClick={() => void call.stop()}>
              End call
            </button>
          )}
        </div>
      </div>

      {call.error && <div className="banner error">{call.error}</div>}
      {error && <div className="banner error">{error}</div>}

      <div className="panel-body">
        {activeTip && !tipDismissed && !inCall && (
          <div className="protip" key={activeTip.id}>
            <span className="protip-icon">
              <Icon name={activeTip.icon} size={16} />
            </span>
            <div className="protip-text">
              <strong>Pro tip · {activeTip.title}</strong>
              <span>{activeTip.text}</span>
              <button
                className="protip-link"
                onClick={() => {
                  activeTip.onCta();
                  dismissTip();
                }}
              >
                {activeTip.cta} →
              </button>
            </div>
            <button className="protip-close" title="Dismiss" onClick={dismissTip}>
              <Icon name="plus" size={14} />
            </button>
          </div>
        )}

        <section className="card">
          <div className="card-head">
            <h3>Configuration</h3>
            <div className="card-head-actions">
              {dirty && <span className="dirty">Unsaved changes</span>}
              <button
                className="primary small"
                disabled={!dirty || saving}
                onClick={() => void save()}
              >
                {saving ? 'Saving…' : 'Save'}
              </button>
              <button className="ghost small danger-text" onClick={() => void remove()}>
                Delete
              </button>
            </div>
          </div>

          <label>
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            System prompt / instructions
            <textarea
              value={instructions}
              rows={6}
              onChange={(e) => setInstructions(e.target.value)}
            />
          </label>
          <label>
            First message (optional)
            <textarea
              value={firstMessage}
              rows={2}
              placeholder="Leave blank to let the assistant open on its own"
              onChange={(e) => setFirstMessage(e.target.value)}
            />
          </label>
          <div className="row-2">
            <label>
              Voice
              <select value={voice} onChange={(e) => setVoice(e.target.value)}>
                {VOICES.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Model
              <select value={model} onChange={(e) => setModel(e.target.value)}>
                {MODELS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </section>

        <AgentToolsCard agentId={agent.id} />

        <AgentKnowledgeCard agentId={agent.id} />

        <AgentCriteriaCard agentId={agent.id} />

        <section className="card">
          <h3>Transcript</h3>
          <pre className="transcript">{call.transcript || '—'}</pre>
        </section>

        <section className="card">
          <h3>Event log</h3>
          <div className="log">
            {call.log.length === 0 && <div className="muted">No events yet.</div>}
            {call.log.map((entry, i) => (
              <div key={i} className="log-entry">
                <span className="log-time">{entry.time}</span> {entry.text}
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
