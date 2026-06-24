import { useRef, useState } from 'react';
import { Agent, AgentSpec, api, ToolKind } from './api';
import { MicWavRecorder } from './audio';
import { Icon } from './Icon';
import {
  AgentTemplate,
  BLANK_TEMPLATE,
  QUICKSTART_TEMPLATES,
} from './templates';

type Mode = 'describe' | 'template';

const TOOL_LABELS: Record<ToolKind, string> = {
  web_search: 'Web search',
  x_search: 'X search',
  calendly: 'Calendly booking',
};

const EXAMPLES = [
  'I run a dental clinic and want a receptionist that books appointments and answers insurance questions.',
  'A real-estate assistant that qualifies buyers and schedules viewings.',
  'A support line for my SaaS that troubleshoots login issues and escalates bugs.',
];

export function CreateAssistantModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (agent: Agent) => void;
}) {
  const [mode, setMode] = useState<Mode>('describe');
  const [error, setError] = useState<string | null>(null);

  // Template mode.
  const [name, setName] = useState('New Assistant');
  const [selectedId, setSelectedId] = useState<string>(QUICKSTART_TEMPLATES[0].id);
  const [creating, setCreating] = useState(false);

  // Describe (builder) mode.
  const [description, setDescription] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [generating, setGenerating] = useState(false);
  const [spec, setSpec] = useState<AgentSpec | null>(null);
  const [specName, setSpecName] = useState('');

  // Voice input (speak your description -> Grok STT).
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const recorderRef = useRef<MicWavRecorder | null>(null);

  const toggleMic = async () => {
    if (recording) {
      const recorder = recorderRef.current;
      recorderRef.current = null;
      setRecording(false);
      if (!recorder) return;
      setTranscribing(true);
      try {
        const blob = await recorder.stop();
        const { text } = await api.transcribeAudio(blob);
        if (text.trim()) {
          setDescription((prev) => (prev ? `${prev.trim()} ${text.trim()}` : text.trim()));
        } else {
          setError("Didn't catch that — try speaking again.");
        }
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setTranscribing(false);
      }
      return;
    }

    setError(null);
    try {
      const recorder = new MicWavRecorder();
      await recorder.start();
      recorderRef.current = recorder;
      setRecording(true);
    } catch {
      setError('Could not access the microphone. Check browser permissions.');
    }
  };

  const allTemplates = [BLANK_TEMPLATE, ...QUICKSTART_TEMPLATES];
  const selected = allTemplates.find((t) => t.id === selectedId) ?? BLANK_TEMPLATE;

  const createFromTemplate = async () => {
    if (!name.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const agent = await api.createAgent({
        name: name.trim(),
        instructions: selected.config.instructions,
        voice: selected.config.voice,
        firstMessage: selected.config.firstMessage || undefined,
      });
      onCreated(agent);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCreating(false);
    }
  };

  const generate = async () => {
    if (description.trim().length < 8) return;
    setGenerating(true);
    setError(null);
    try {
      const result = await api.generateAgent({
        description: description.trim(),
        websiteUrl: websiteUrl.trim() || undefined,
      });
      setSpec(result);
      setSpecName(result.name);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setGenerating(false);
    }
  };

  const scaffold = async () => {
    if (!spec) return;
    setCreating(true);
    setError(null);
    try {
      const agent = await api.scaffoldAgent({
        ...spec,
        name: specName.trim() || spec.name,
      });
      onCreated(agent);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCreating(false);
    }
  };

  const renderCard = (t: AgentTemplate) => (
    <button
      key={t.id}
      type="button"
      className={`template-card${selectedId === t.id ? ' selected' : ''}`}
      onClick={() => setSelectedId(t.id)}
    >
      <span className="template-icon">
        <Icon name={t.icon} />
      </span>
      <span className="template-title">{t.title}</span>
      <span className="template-desc">{t.description}</span>
    </button>
  );

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <Icon name="user" size={22} />
          <h2>Create Assistant</h2>
        </div>

        <div className="builder-tabs">
          <button
            type="button"
            className={`builder-tab${mode === 'describe' ? ' active' : ''}`}
            onClick={() => setMode('describe')}
          >
            <Icon name="star" size={15} /> Describe it
          </button>
          <button
            type="button"
            className={`builder-tab${mode === 'template' ? ' active' : ''}`}
            onClick={() => setMode('template')}
          >
            <Icon name="clipboard" size={15} /> Templates
          </button>
        </div>

        <div className="modal-body">
          {mode === 'describe' && !spec && (
            <>
              <h3>Describe your assistant</h3>
              <p className="muted">
                Tell us about your business and what you want the assistant to do.
                Grok designs the prompt, picks a voice, and sets up the right tools.
              </p>
              <label className="modal-name">
                <span className="builder-label-row">
                  What should it do?
                  <button
                    type="button"
                    className={`mic-btn${recording ? ' recording' : ''}`}
                    onClick={() => void toggleMic()}
                    disabled={transcribing}
                  >
                    <Icon name="phone" size={14} />
                    {recording
                      ? 'Stop & transcribe'
                      : transcribing
                        ? 'Transcribing…'
                        : 'Speak'}
                  </button>
                </span>
                <textarea
                  value={description}
                  rows={4}
                  autoFocus
                  placeholder={EXAMPLES[0]}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </label>
              {recording && (
                <p className="mic-hint">
                  <span className="mic-dot" /> Listening… describe your agent, then
                  tap “Stop &amp; transcribe”.
                </p>
              )}
              <div className="builder-examples">
                {EXAMPLES.map((ex) => (
                  <button
                    key={ex}
                    type="button"
                    className="builder-chip"
                    onClick={() => setDescription(ex)}
                  >
                    {ex}
                  </button>
                ))}
              </div>
              <label className="modal-name">
                Website <span className="hint">(optional — we'll read it for tone & FAQs)</span>
                <input
                  value={websiteUrl}
                  placeholder="https://your-business.com"
                  onChange={(e) => setWebsiteUrl(e.target.value)}
                />
              </label>
            </>
          )}

          {mode === 'describe' && spec && (
            <div className="spec-preview">
              <h3>Here's your assistant</h3>
              {spec.summary && <p className="muted">{spec.summary}</p>}

              <label className="modal-name">
                Name
                <input
                  value={specName}
                  onChange={(e) => setSpecName(e.target.value)}
                />
              </label>

              <div className="spec-meta">
                <span className="spec-badge">
                  <Icon name="user" size={13} /> Voice: {spec.voice}
                </span>
                {spec.tools.map((t) => (
                  <span key={t.kind} className="spec-badge tool">
                    {TOOL_LABELS[t.kind]}
                  </span>
                ))}
                {spec.tools.length === 0 && (
                  <span className="spec-badge muted-badge">No tools</span>
                )}
              </div>

              {spec.firstMessage && (
                <div className="spec-section">
                  <span className="spec-label">Greeting</span>
                  <p className="spec-greeting">“{spec.firstMessage}”</p>
                </div>
              )}

              {spec.successCriteria && spec.successCriteria.length > 0 && (
                <div className="spec-section">
                  <span className="spec-label">Success criteria</span>
                  <ul className="spec-criteria">
                    {spec.successCriteria.map((c) => (
                      <li key={c.name}>
                        <strong>{c.name}</strong> — {c.description}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="spec-section">
                <span className="spec-label">System prompt</span>
                <pre className="spec-instructions">{spec.instructions}</pre>
              </div>
            </div>
          )}

          {mode === 'template' && (
            <>
              <h3>Choose a template</h3>
              <p className="muted">
                Start from a ready-made template or a blank assistant and customize
                everything yourself.
              </p>

              <label className="modal-name">
                Assistant Name{' '}
                <span className="hint">(This can be adjusted at any time.)</span>
                <input value={name} onChange={(e) => setName(e.target.value)} />
              </label>

              <button
                type="button"
                className={`template-card blank${
                  selectedId === BLANK_TEMPLATE.id ? ' selected' : ''
                }`}
                onClick={() => setSelectedId(BLANK_TEMPLATE.id)}
              >
                <span className="template-icon">
                  <Icon name="plus" />
                </span>
                <span>
                  <span className="template-title">{BLANK_TEMPLATE.title}</span>
                  <span className="template-desc">{BLANK_TEMPLATE.description}</span>
                </span>
              </button>

              <div className="quickstart">
                <span className="quickstart-label">QUICKSTART</span>
                <div className="template-grid">
                  {QUICKSTART_TEMPLATES.map(renderCard)}
                </div>
              </div>
            </>
          )}

          {error && <div className="banner error">{error}</div>}
        </div>

        <div className="modal-footer">
          <button type="button" className="link" onClick={onClose}>
            Close
          </button>

          {mode === 'describe' && !spec && (
            <button
              type="button"
              className="primary"
              disabled={generating || description.trim().length < 8}
              onClick={() => void generate()}
            >
              {generating ? 'Designing…' : 'Generate assistant'}
            </button>
          )}

          {mode === 'describe' && spec && (
            <>
              <button
                type="button"
                className="ghost small"
                disabled={creating}
                onClick={() => setSpec(null)}
              >
                Start over
              </button>
              <button
                type="button"
                className="primary"
                disabled={creating}
                onClick={() => void scaffold()}
              >
                {creating ? 'Creating…' : 'Create assistant'}
              </button>
            </>
          )}

          {mode === 'template' && (
            <button
              type="button"
              className="primary"
              disabled={creating || !name.trim()}
              onClick={() => void createFromTemplate()}
            >
              {creating ? 'Creating…' : 'Create Assistant'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
