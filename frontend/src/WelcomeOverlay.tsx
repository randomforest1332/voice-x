import { Icon } from './Icon';

export function WelcomeOverlay({
  name,
  onBuild,
  onTour,
  onSkip,
}: {
  name: string;
  onBuild: () => void;
  onTour: () => void;
  onSkip: () => void;
}) {
  return (
    <div className="modal-backdrop welcome-backdrop">
      <div className="welcome-card">
        <span className="brand-mark lg">X</span>
        <h1>Welcome to VoiceX, {name}</h1>
        <p className="welcome-sub">
          Build production voice agents powered by Grok — and call them in under a
          minute. Here&apos;s what you can do:
        </p>

        <div className="welcome-features">
          <div className="welcome-feature">
            <span className="welcome-ic">
              <Icon name="star" size={18} />
            </span>
            <div>
              <strong>Describe it, don&apos;t configure it</strong>
              <span>Type or speak your need; Grok builds the whole agent.</span>
            </div>
          </div>
          <div className="welcome-feature">
            <span className="welcome-ic">
              <Icon name="phone" size={18} />
            </span>
            <div>
              <strong>Call it live or by phone</strong>
              <span>Talk in the browser, or connect a real phone number.</span>
            </div>
          </div>
          <div className="welcome-feature">
            <span className="welcome-ic">
              <Icon name="clipboard" size={18} />
            </span>
            <div>
              <strong>Tools, knowledge & scoring</strong>
              <span>Booking, web search, your docs, and per-call success scores.</span>
            </div>
          </div>
        </div>

        <div className="welcome-actions">
          <button className="primary" onClick={onBuild}>
            Build my first agent
          </button>
          <button className="ghost" onClick={onTour}>
            Take a quick tour
          </button>
        </div>
        <button className="link welcome-skip" onClick={onSkip}>
          Skip for now
        </button>
      </div>
    </div>
  );
}
