import { Agent } from './api';
import { Icon } from './Icon';

export function Sidebar({
  agents,
  selectedAgentId,
  onSelect,
  onCreate,
}: {
  agents: Agent[];
  selectedAgentId: string;
  onSelect: (id: string) => void;
  onCreate: () => void;
}) {
  return (
    <aside className="sidebar">
      <div className="sidebar-head">
        <span className="sidebar-title">Assistants</span>
        <button
          type="button"
          className="create-btn"
          data-tour="create-agent"
          onClick={onCreate}
          title="Create assistant"
        >
          <Icon name="plus" size={16} />
          Create
        </button>
      </div>

      <div className="agent-list">
        {agents.length === 0 && (
          <div className="muted empty-list">
            No assistants yet. Click <strong>Create</strong> to add one.
          </div>
        )}
        {agents.map((a) => (
          <button
            key={a.id}
            type="button"
            className={`agent-item${a.id === selectedAgentId ? ' active' : ''}`}
            onClick={() => onSelect(a.id)}
          >
            <span className="agent-name">{a.name}</span>
            <span className="agent-sub">grok · {a.voice}</span>
            {!!(a.knowledgeCount || a.toolCount || a.criteriaCount) && (
              <span className="agent-badges">
                {!!a.knowledgeCount && (
                  <span className="agent-badge" title="Knowledge documents">
                    <Icon name="clipboard" size={11} /> {a.knowledgeCount}
                  </span>
                )}
                {!!a.toolCount && (
                  <span className="agent-badge" title="Tools">
                    <Icon name="star" size={11} /> {a.toolCount}
                  </span>
                )}
                {!!a.criteriaCount && (
                  <span className="agent-badge" title="Success criteria">
                    <Icon name="heart" size={11} /> {a.criteriaCount}
                  </span>
                )}
              </span>
            )}
          </button>
        ))}
      </div>
    </aside>
  );
}
