import { useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { Agent, api } from './api';
import { AgentPanel } from './AgentPanel';
import { CallHistoryView } from './CallHistoryView';
import { CreateAssistantModal } from './CreateAssistantModal';
import { HomeView } from './HomeView';
import { NavRail, View } from './NavRail';
import { PhoneNumbersView } from './PhoneNumbersView';
import { SettingsView } from './SettingsView';
import { SipView } from './SipView';
import { Sidebar } from './Sidebar';
import { hasSeenTour, startProductTour } from './tour';
import { useVoiceCall } from './useVoiceCall';
import { WelcomeOverlay } from './WelcomeOverlay';

const ONBOARDED_KEY = 'voicex:onboarded';

export function App({ user }: { user: User }) {
  const [view, setView] = useState<View>('home');
  const [agents, setAgents] = useState<Agent[]>([]);
  const [selectedAgentId, setSelectedAgentId] = useState<string>('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showWelcome, setShowWelcome] = useState(false);
  const [showCreate, setShowCreate] = useState(false);

  const call = useVoiceCall();

  const refreshAgents = async () => {
    try {
      const list = await api.listAgents();
      setAgents(list);
      setSelectedAgentId((prev) => {
        if (prev && list.some((a) => a.id === prev)) return prev;
        return list[0]?.id ?? '';
      });
      // First-run onboarding: greet new users and guide them to build an agent.
      if (!localStorage.getItem(ONBOARDED_KEY)) setShowWelcome(true);
    } catch (e) {
      setLoadError((e as Error).message);
    }
  };

  const completeOnboarding = () => localStorage.setItem(ONBOARDED_KEY, '1');

  const launchTour = () => {
    completeOnboarding();
    setShowWelcome(false);
    setView('agents');
    // Let the agents view (sidebar / panel) mount so tour targets exist.
    window.setTimeout(() => startProductTour(), 350);
  };

  const startBuilding = () => {
    completeOnboarding();
    setShowWelcome(false);
    setView('agents');
    setShowCreate(true);
  };

  useEffect(() => {
    void refreshAgents();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedAgent = agents.find((a) => a.id === selectedAgentId) ?? null;

  // Auto-launch the guided tour the first time an agent detail page is shown —
  // whether the user arrived via "Build my first agent" or any other path. Runs
  // once ever (gated by its own key), and not while a modal/welcome is open.
  useEffect(() => {
    if (
      view === 'agents' &&
      selectedAgentId &&
      !showCreate &&
      !showWelcome &&
      !hasSeenTour()
    ) {
      const t = window.setTimeout(() => startProductTour(), 600);
      return () => window.clearTimeout(t);
    }
  }, [view, selectedAgentId, showCreate, showWelcome]);

  const handleCreated = (agent: Agent) => {
    setShowCreate(false);
    setAgents((prev) => [agent, ...prev]);
    setSelectedAgentId(agent.id);
    setView('agents');
  };

  const handleUpdated = (agent: Agent) => {
    setAgents((prev) => prev.map((a) => (a.id === agent.id ? agent : a)));
  };

  const handleDeleted = (id: string) => {
    setAgents((prev) => {
      const next = prev.filter((a) => a.id !== id);
      setSelectedAgentId((cur) => (cur === id ? next[0]?.id ?? '' : cur));
      return next;
    });
  };

  return (
    <div className="app-shell">
      <NavRail view={view} onChange={setView} userEmail={user.email} />

      <div className="content">
        {loadError && <div className="banner error">{loadError}</div>}

        {view === 'home' && (
          <HomeView
            user={user}
            agentCount={agents.length}
            onNavigate={setView}
            onStartTour={launchTour}
          />
        )}

        {view === 'numbers' && <PhoneNumbersView agents={agents} />}

        {view === 'sip' && <SipView agents={agents} />}

        {view === 'history' && <CallHistoryView agents={agents} />}

        {view === 'settings' && <SettingsView user={user} />}

        {view === 'agents' && (
          <div className="agents-layout">
            <Sidebar
              agents={agents}
              selectedAgentId={selectedAgentId}
              onSelect={setSelectedAgentId}
              onCreate={() => setShowCreate(true)}
            />
            <main className="main">
              {selectedAgent ? (
                <AgentPanel
                  key={selectedAgent.id}
                  agent={selectedAgent}
                  call={call}
                  onUpdated={handleUpdated}
                  onDeleted={handleDeleted}
                  onGoToNumbers={() => setView('numbers')}
                />
              ) : (
                <div className="empty-state">
                  <h2>No assistant selected</h2>
                  <p className="muted">
                    Create your first assistant to start building a voice agent.
                  </p>
                  <button
                    className="primary"
                    onClick={() => setShowCreate(true)}
                  >
                    Create Assistant
                  </button>
                </div>
              )}
            </main>
          </div>
        )}
      </div>

      {showCreate && (
        <CreateAssistantModal
          onClose={() => setShowCreate(false)}
          onCreated={handleCreated}
        />
      )}

      {showWelcome && (
        <WelcomeOverlay
          name={(user.email ?? 'there').split('@')[0]}
          onBuild={startBuilding}
          onTour={launchTour}
          onSkip={() => {
            completeOnboarding();
            setShowWelcome(false);
          }}
        />
      )}
    </div>
  );
}
