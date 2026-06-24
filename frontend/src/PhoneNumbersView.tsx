import { useEffect, useState } from 'react';
import { Agent, PhoneNumber, api } from './api';
import { Icon } from './Icon';

export function PhoneNumbersView({ agents }: { agents: Agent[] }) {
  const [numbers, setNumbers] = useState<PhoneNumber[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const firstAgentId = agents[0]?.id ?? '';

  // Import form state (bring-your-own Twilio credentials).
  const [importE164, setImportE164] = useState('');
  const [importAgentId, setImportAgentId] = useState(firstAgentId);
  const [accountSid, setAccountSid] = useState('');
  const [authToken, setAuthToken] = useState('');
  const [importing, setImporting] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setNumbers(await api.listPhoneNumbers());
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
    if (!importAgentId) setImportAgentId(firstAgentId);
  }, [firstAgentId]); // eslint-disable-line react-hooks/exhaustive-deps

  const noAgents = agents.length === 0;

  const canImport =
    !!importE164.trim() &&
    !!importAgentId &&
    !!accountSid.trim() &&
    !!authToken.trim();

  const importNumber = async () => {
    if (!canImport) return;
    setImporting(true);
    setError(null);
    setNotice(null);
    try {
      const created = await api.importNumber({
        phoneNumber: importE164.trim(),
        agentId: importAgentId,
        accountSid: accountSid.trim(),
        authToken: authToken.trim(),
      });
      setNumbers((prev) => [created, ...prev.filter((n) => n.id !== created.id)]);
      setImportE164('');
      setAuthToken('');
      setNotice(`${created.e164} is now connected. Call it to talk to your agent.`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setImporting(false);
    }
  };

  const reattach = async (id: string, agentId: string) => {
    setError(null);
    try {
      const updated = await api.attachNumber(id, agentId);
      setNumbers((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const remove = async (n: PhoneNumber) => {
    if (!confirm(`Disconnect ${n.e164} from this app? (The number stays in Twilio.)`))
      return;
    setError(null);
    try {
      await api.removeNumber(n.id, false);
      setNumbers((prev) => prev.filter((x) => x.id !== n.id));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="view">
      <div className="view-head">
        <h1>Phone Numbers</h1>
        <button className="ghost small" onClick={() => void load()}>
          Refresh
        </button>
      </div>

      <p className="muted">
        Connect a Twilio number to an agent, then call it from any phone to talk to
        the agent live.
      </p>

      {error && <div className="banner error">{error}</div>}
      {notice && <div className="banner">{notice}</div>}
      {noAgents && (
        <div className="banner">
          Create an agent first — you need one to attach a number to.
        </div>
      )}

      <section className="card">
        <h3>Your numbers</h3>
        {loading && <div className="muted">Loading…</div>}
        {!loading && numbers.length === 0 && (
          <div className="muted">
            No numbers connected yet. Import a number you own below, or buy one.
          </div>
        )}
        {numbers.length > 0 && (
          <div className="number-list">
            {numbers.map((n) => (
              <div key={n.id} className="number-row">
                <span className="number-e164">
                  <Icon name="phone" size={15} /> {n.e164}
                </span>
                <label className="number-agent">
                  Agent
                  <select
                    value={n.agentId ?? ''}
                    onChange={(e) => void reattach(n.id, e.target.value)}
                    disabled={noAgents}
                  >
                    {agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  className="ghost small danger-text"
                  onClick={() => void remove(n)}
                >
                  Disconnect
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card">
        <h3>Connect a number from your Twilio account</h3>
        <p className="muted">
          Enter a number you own in Twilio (a trial number works) along with your
          Account SID and Auth Token from the{' '}
          <a
            href="https://console.twilio.com"
            target="_blank"
            rel="noreferrer"
          >
            Twilio Console
          </a>
          . We point its Voice webhook at this app and store your token encrypted.
        </p>
        <div className="row-2">
          <label>
            Number (E.164)
            <input
              value={importE164}
              placeholder="+16292836793"
              onChange={(e) => setImportE164(e.target.value)}
            />
          </label>
          <label>
            Attach to agent
            <select
              value={importAgentId}
              onChange={(e) => setImportAgentId(e.target.value)}
              disabled={noAgents}
            >
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="row-2">
          <label>
            Twilio Account SID
            <input
              value={accountSid}
              placeholder="ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
              autoComplete="off"
              onChange={(e) => setAccountSid(e.target.value)}
            />
          </label>
          <label>
            Twilio Auth Token
            <input
              type="password"
              value={authToken}
              placeholder="your auth token"
              autoComplete="off"
              onChange={(e) => setAuthToken(e.target.value)}
            />
          </label>
        </div>
        <button
          className="primary"
          disabled={importing || noAgents || !canImport}
          onClick={() => void importNumber()}
        >
          {importing ? 'Connecting…' : 'Connect number'}
        </button>
      </section>

      <section className="card">
        <h3>Buy a new number</h3>
        <p className="muted">
          Purchasing numbers directly from the platform isn&apos;t enabled yet.
          For now, buy a number in your own Twilio account and connect it above.
        </p>
      </section>
    </div>
  );
}
