import { driver, type DriveStep } from 'driver.js';
import 'driver.js/dist/driver.css';

// Separate from the welcome flag: tracks whether the guided tour has ever been
// shown, so we can auto-launch it once on the first agent detail view.
export const TOUR_SEEN_KEY = 'voicex:tour-seen';

// Ordered tour steps. Steps with an `element` are skipped if that element isn't
// currently on screen (e.g. agent-panel steps when no agent is selected), so the
// same tour adapts to brand-new and established accounts.
const STEPS: DriveStep[] = [
  {
    popover: {
      title: 'Welcome to VoiceX 👋',
      description:
        "Let's take 30 seconds to see how to build, equip, and call your voice agents.",
    },
  },
  {
    element: '[data-tour="nav-agents"]',
    popover: {
      title: 'Your agents',
      description:
        'Build and manage voice agents here — each one is a Grok-powered assistant.',
      side: 'right',
    },
  },
  {
    element: '[data-tour="create-agent"]',
    popover: {
      title: 'Create in seconds',
      description:
        'Just describe your business (or speak it!) and Grok writes the prompt, picks a voice, and wires up tools.',
      side: 'right',
    },
  },
  {
    element: '[data-tour="start-call"]',
    popover: {
      title: 'Talk to it live',
      description: 'Press Start call to have a real spoken conversation with your agent.',
      side: 'bottom',
    },
  },
  {
    element: '[data-tour="tools"]',
    popover: {
      title: 'Give it superpowers',
      description:
        'Add tools like web search, X search, or Calendly booking — per agent.',
      side: 'top',
    },
  },
  {
    element: '[data-tour="knowledge"]',
    popover: {
      title: 'Its own knowledge base',
      description:
        'Upload documents this agent can search and answer from during calls.',
      side: 'top',
    },
  },
  {
    element: '[data-tour="nav-history"]',
    popover: {
      title: 'Review every call',
      description:
        'Recordings, transcripts, AI summaries, and success scores — filterable at a glance.',
      side: 'right',
    },
  },
  {
    element: '[data-tour="nav-home"]',
    popover: {
      title: 'Your dashboard',
      description: 'Analytics on calls, agents, and outcomes live here. That’s it — enjoy!',
      side: 'right',
    },
  },
];

export function hasSeenTour(): boolean {
  return localStorage.getItem(TOUR_SEEN_KEY) === '1';
}

export function startProductTour(onDone?: () => void): void {
  // Mark seen as soon as it starts so the auto-launch never double-fires.
  localStorage.setItem(TOUR_SEEN_KEY, '1');
  const steps = STEPS.filter(
    (s) => !s.element || document.querySelector(s.element as string),
  );
  const d = driver({
    showProgress: true,
    allowClose: true,
    nextBtnText: 'Next',
    prevBtnText: 'Back',
    doneBtnText: 'Done',
    onDestroyed: () => onDone?.(),
    steps,
  });
  d.drive();
}
