import { NavLink } from 'react-router-dom';
import { Avatar } from './Avatar.jsx';
import { IconChat, IconActivity, IconLogout, IconPlus } from './Icons.jsx';

/**
 * Left rail: app logo, workspace switcher (one real workspace in this build),
 * Ops dashboard for admins, profile and sign-out.
 */
export function Rail({ me, onNewChat, onLogout }) {
  return (
    <nav className="rail" aria-label="Навигация">
      <NavLink to="/" end className="rail-logo" title="Nexus — чаты">
        <IconChat size={22} />
      </NavLink>
      <span className="rail-sep" />
      <div className="rail-workspaces">
        <span className="rail-ws is-active" title="Nexus Dev — рабочее пространство">ND</span>
        <span className="rail-ws is-muted" title="Design — нет доступа в демо">DS</span>
        <span className="rail-ws is-muted" title="QA — нет доступа в демо">QA</span>
        <span className="rail-ws is-muted" title="Marketing — нет доступа в демо">MK</span>
        <button type="button" className="rail-ws rail-add" title="Новый чат" onClick={onNewChat}>
          <IconPlus size={18} />
        </button>
      </div>
      <div className="rail-bottom">
        {me.role === 'admin' && (
          <NavLink to="/ops" className={({ isActive }) => `rail-btn${isActive ? ' is-active' : ''}`} title="Nexus Ops — мониторинг кластера">
            <IconActivity size={20} />
          </NavLink>
        )}
        <button type="button" className="rail-btn" title="Выйти" onClick={onLogout}>
          <IconLogout size={20} />
        </button>
        <span className="rail-me" title={`${me.name} · ${me.title}`}>
          <Avatar user={me} size={36} online />
        </span>
      </div>
    </nav>
  );
}
