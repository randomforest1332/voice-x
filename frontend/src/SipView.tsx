import { useEffect, useState } from 'react';
import { Agent, api, SipEndpoint, SipEndpointCreated, SipProvider } from './api';
import { Icon } from './Icon';

export function SipView({ agents }: { agents: Agent[] }) {
  const [endpoints, setEndpoints] = useState<SipEndpoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Credentials returned once on create/repair (the SIP password is shown here
  // and never again, so we surface it until the user dismisses it).
  const [created, setCreated] = useState<SipEndpointCreated | null>(null);

  const firstAgentId = agents[0]?.id ?? '';

  const [provider, setProvider] = useState<SipProvider>('twilio_sip');
  const [label, setLabel] = useState('');
  const [agentId, setAgentId] = useState(firstAgentId);
  const [sipNumber, setSipNumber] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setEndpoints(await api.listSipEndpoints());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (!agentId) setAgentId(firstAgentId);
  }, [firstAgentId]); // eslint-disable-line react-hooks/exhaustive-deps

  const noAgents = agents.length === 0;

  const canSubmit =
    !!label.trim() &&
    !!agentId &&
    (provider === 'twilio_sip' ? true : !!sipNumber.trim());

  const submit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    setCreated(null);
    try {
      const result = await api.createSipEndpoint({
        label: label.trim(),
        agentId,
        provider,
        ...(provider === 'xai_native' ? { sipNumber: sipNumber.trim() } : {}),
      });
      setEndpoints((prev) => [result, ...prev.filter((e) => e.id !== result.id)]);
      setCreated(result);
      setLabel('');
      setSipNumber('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const repair = async (e: SipEndpoint) => {
    setBusyId(e.id);
    setError(null);
    setCreated(null);
    try {
      const result = await api.repairSipEndpoint(e.id);
      setEndpoints((prev) => prev.map((x) => (x.id === result.id ? result : x)));
      setCreated(result);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const reattach = async (id: string, nextAgentId: string) => {
    setError(null);
    try {
      const updated = await api.attachSipEndpoint(id, nextAgentId);
      setEndpoints((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const remove = async (e: SipEndpoint) => {
    const extra =
      e.provider === 'twilio_sip'
        ? ' (the Twilio SIP Domain will be deleted)'
        : '';
    if (!confirm(`Remove "${e.label}"?${extra}`)) return;
    setError(null);
    try {
      await api.removeSipEndpoint(e.id);
      setEndpoints((prev) => prev.filter((x) => x.id !== e.id));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="view">
      <div className="view-head">
        <h1>SIP (Enterprise)</h1>
        <button className="ghost small" onClick={() => void load()}>
          Refresh
        </button>
      </div>

      <p className="muted">
        Reach an agent over SIP — point a softphone (e.g. Zoiper) or a customer
        PBX/SBC at a dialable SIP URI. The <strong>Twilio</strong> path provisions
        a SIP Domain that bridges the call through this app (so transcripts,
        recordings and per-agent config all work). The <strong>xAI native</strong>
        path just records the zero-relay <code>sip.voice.x.ai</code> URI for
        carrier trunking.
      </p>

      {error && <div className="banner error">{error}</div>}
      {noAgents && (
        <div className="banner">
          Create an agent first — you need one to attach a SIP endpoint to.
        </div>
      )}

      {created && <CreatedPanel created={created} onDismiss={() => setCreated(null)} />}

      <section className="card">
        <h3>Your SIP endpoints</h3>
        {loading && <div className="muted">Loading…</div>}
        {!loading && endpoints.length === 0 && (
          <div className="muted">No SIP endpoints yet. Create one below.</div>
        )}
        {endpoints.length > 0 && (
          <div className="number-list">
            {endpoints.map((e) => (
              <div key={e.id} className="number-row">
                <span className="number-e164" style={{ minWidth: 0, flex: 1 }}>
                  <Icon name="phone" size={15} />{' '}
                  <span>
                    <strong>{e.label}</strong>
                    <br />
                    <code style={{ wordBreak: 'break-all' }}>{e.sipUri}</code>
                    <br />
                    <span className="muted" style={{ fontSize: 12 }}>
                      {e.provider === 'twilio_sip'
                        ? `Twilio SIP Domain · user ${e.sipUsername}`
                        : 'xAI native SIP ingress'}
                    </span>
                  </span>
                </span>
                <label className="number-agent">
                  Agent
                  <select
                    value={e.agentId ?? ''}
                    onChange={(ev) => void reattach(e.id, ev.target.value)}
                    disabled={noAgents}
                  >
                    {agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>
                {e.provider === 'twilio_sip' && (
                  <button
                    className="ghost small"
                    disabled={busyId === e.id}
                    title="Re-sync the webhook URL and issue a fresh SIP password"
                    onClick={() => void repair(e)}
                  >
                    {busyId === e.id ? 'Repairing…' : 'Repair / reset password'}
                  </button>
                )}
                <button
                  className="ghost small danger-text"
                  onClick={() => void remove(e)}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card">
        <h3>Create a SIP endpoint</h3>

        <div className="row-2">
          <label>
            Provider
            <select
              value={provider}
              onChange={(e) => setProvider(e.target.value as SipProvider)}
            >
              <option value="twilio_sip">
                Twilio SIP Domain (bridged — recommended)
              </option>
              <option value="xai_native">xAI native SIP (reference only)</option>
            </select>
          </label>
          <label>
            Label
            <input
              value={label}
              placeholder="Acme support desk"
              onChange={(e) => setLabel(e.target.value)}
            />
          </label>
        </div>

        <div className="row-2">
          <label>
            Attach to agent
            <select
              value={agentId}
              onChange={(e) => setAgentId(e.target.value)}
              disabled={noAgents}
            >
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <span />
        </div>

        {provider === 'twilio_sip' ? (
          <p className="muted">
            We provision a SIP Domain in the server&apos;s configured Twilio
            account (with a digest-auth credential) and point its Voice URL at this
            app. You&apos;ll get a dialable SIP URI plus a one-time username and
            password for your softphone.
          </p>
        ) : (
          <>
            <p className="muted">
              Records the native xAI SIP URI{' '}
              <code>sip:&lt;number&gt;@sip.voice.x.ai;transport=tls</code> for a DID
              you route from a carrier/PBX trunk. There&apos;s no relay, so this
              bypasses this app&apos;s transcripts and per-agent config — xAI binds
              the number → agent on its side.
            </p>
            <div className="row-2">
              <label>
                DID / number (E.164)
                <input
                  value={sipNumber}
                  placeholder="+18455769991"
                  onChange={(e) => setSipNumber(e.target.value)}
                />
              </label>
              <span />
            </div>
          </>
        )}

        <button
          className="primary"
          disabled={submitting || noAgents || !canSubmit}
          onClick={() => void submit()}
        >
          {submitting ? 'Creating…' : 'Create SIP endpoint'}
        </button>
      </section>
    </div>
  );
}

function CreatedPanel({
  created,
  onDismiss,
}: {
  created: SipEndpointCreated;
  onDismiss: () => void;
}) {
  const isTwilio = created.provider === 'twilio_sip';
  return (
    <section className="card">
      <div className="view-head">
        <h3>
          {isTwilio
            ? 'SIP endpoint ready — configure your softphone'
            : 'xAI native SIP URI recorded'}
        </h3>
        <button className="ghost small" onClick={onDismiss}>
          Dismiss
        </button>
      </div>

      {isTwilio ? (
        <>
          <p className="muted">
            Add a new SIP account in Zoiper with these details, then dial the SIP
            URI to reach the agent. This password is shown <strong>only once</strong>
            {' '}— use <em>Repair / reset password</em> later if you lose it.
          </p>
          <CredRow label="SIP URI to dial" value={created.sipUri} />
          <CredRow label="Domain / host" value={created.twilioDomain ?? ''} />
          <CredRow label="Username (auth)" value={created.sipUsername ?? ''} />
          <CredRow label="Password" value={created.sipPassword ?? ''} mono />
          <CredRow label="Transport" value="TLS (recommended) or UDP" />
          <ol className="muted" style={{ marginTop: 12, lineHeight: 1.6 }}>
            <li>Zoiper → Settings → Accounts → Add account → SIP.</li>
            <li>
              <strong>Domain/Host</strong> = the domain above,{' '}
              <strong>Username</strong> + <strong>Password</strong> as shown.
            </li>
            <li>
              Turn <strong>registration OFF</strong> (Twilio SIP domains don&apos;t
              accept REGISTER — Zoiper authenticates the call instead). Leave the
              account &quot;unregistered&quot;; it can still place calls.
            </li>
            <li>
              Dial the SIP URI above. The agent answers and the call shows up in
              Call History.
            </li>
          </ol>
        </>
      ) : (
        <>
          <p className="muted">
            Point a carrier/PBX SIP trunk at this URI. DTMF is handled natively by
            xAI on SIP sessions.
          </p>
          <CredRow label="SIP URI" value={created.sipUri} />
        </>
      )}
    </section>
  );
}

function CredRow({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  const copy = () => {
    void navigator.clipboard?.writeText(value);
  };
  return (
    <div className="row-2" style={{ alignItems: 'center', marginBottom: 8 }}>
      <label style={{ margin: 0 }}>
        {label}
        <input
          readOnly
          value={value}
          onFocus={(e) => e.currentTarget.select()}
          style={mono ? { fontFamily: 'monospace' } : undefined}
        />
      </label>
      <button className="ghost small" type="button" onClick={copy}>
        Copy
      </button>
    </div>
  );
}
