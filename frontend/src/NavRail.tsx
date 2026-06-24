import { Icon } from './Icon';
import type { IconName } from './templates';

export type View = 'home' | 'agents' | 'numbers' | 'sip' | 'history' | 'settings';

interface NavItem {
  id: View;
  label: string;
  icon: IconName;
}

// Grouped like the xAI console: a primary group, then labelled sections.
const GROUPS: { label?: string; items: NavItem[] }[] = [
  {
    items: [{ id: 'home', label: 'Dashboard', icon: 'home' }],
  },
  {
    label: 'Build',
    items: [{ id: 'agents', label: 'Agents', icon: 'agents' }],
  },
  {
    label: 'Telephony',
    items: [
      { id: 'numbers', label: 'Phone Numbers', icon: 'phone' },
      { id: 'sip', label: 'SIP (Enterprise)', icon: 'phone' },
    ],
  },
  {
    label: 'Monitor',
    items: [{ id: 'history', label: 'Call History', icon: 'history' }],
  },
  {
    label: 'Account',
    items: [{ id: 'settings', label: 'Settings', icon: 'settings' }],
  },
];

export function NavRail({
  view,
  onChange,
  userEmail,
}: {
  view: View;
  onChange: (view: View) => void;
  userEmail?: string;
}) {
  return (
    <nav className="navrail">
      <div className="brand">
        <span className="brand-mark">X</span>
        <span className="brand-name">VoiceX</span>
      </div>
      <div className="nav-items">
        {GROUPS.map((group, i) => (
          <div className="nav-group" key={group.label ?? `group-${i}`}>
            {group.label && <span className="nav-group-label">{group.label}</span>}
            {group.items.map((item) => (
              <button
                key={item.id}
                type="button"
                data-tour={`nav-${item.id}`}
                className={`nav-item${view === item.id ? ' active' : ''}`}
                onClick={() => onChange(item.id)}
              >
                <Icon name={item.icon} size={18} />
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        ))}
      </div>
      {userEmail && (
        <div className="nav-footer" title={userEmail}>
          {userEmail}
        </div>
      )}
    </nav>
  );
}
