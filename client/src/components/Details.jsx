import { useMemo } from 'react';
import { isImageMime, gradientFor, plural } from '@nexus/shared';
import { api } from '../api/index.js';
import { Avatar } from './Avatar.jsx';
import { IconChat, IconBell, IconX, IconFile, IconMail, IconGlobe } from './Icons.jsx';

/** Local time of a user given a "UTC+5" style zone string. */
function localTime(tz) {
  const m = /^UTC([+-]\d{1,2})?$/.exec(tz || '');
  if (!m) return null;
  const offset = Number(m[1] || 0);
  const d = new Date(Date.now() + offset * 3600000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

function MediaGrid({ items }) {
  if (!items.length) return <p className="details-muted">Файлов пока нет</p>;
  return (
    <div className="media-grid">
      {items.slice(0, 9).map((a) => {
        const url = api.fileUrl(a);
        const [c1, c2] = gradientFor(a.id);
        return (
          <a key={a.id} className="media-tile" href={url} target="_blank" rel="noopener noreferrer" title={a.name} style={{ background: `linear-gradient(135deg, ${c1}, ${c2})` }}>
            {isImageMime(a.mime) && url ? <img src={url} alt={a.name} loading="lazy" /> : <IconFile size={22} />}
          </a>
        );
      })}
    </div>
  );
}

/** Right panel: profile for a direct chat, member list for a channel; both show shared media. */
export function Details({ room, view, state, me, onClose, onOpenDm }) {
  const media = useMemo(
    () => (state.messages[room.id]?.items || []).filter((m) => m.attachment).map((m) => m.attachment).reverse(),
    [state.messages, room.id],
  );

  if (view.isDm) {
    const peer = view.peer;
    const time = localTime(peer.tz);
    return (
      <aside className="details">
        <button type="button" className="icon-btn details-close" onClick={onClose} aria-label="Закрыть панель">
          <IconX size={18} />
        </button>
        <div className="profile">
          <Avatar user={peer} size={96} />
          <h3>{peer.name}</h3>
          <p>{peer.title}</p>
          <div className="profile-actions">
            <span className="profile-chip" title="Личный чат">
              <IconChat size={17} />
            </span>
            <span className={`profile-chip${state.online.has(peer.id) ? ' is-online' : ''}`} title={state.online.has(peer.id) ? 'В сети' : 'Не в сети'}>
              <span className="dot" />
            </span>
            <span className="profile-chip" title="Уведомления включены">
              <IconBell size={17} />
            </span>
          </div>
        </div>
        <div className="info-card">
          <div>
            <span className="info-label">
              <IconGlobe size={13} /> Часовой пояс
            </span>
            <span>
              {peer.tz}
              {time ? ` · ${time}` : ''}
            </span>
          </div>
          <div>
            <span className="info-label">
              <IconMail size={13} /> Email
            </span>
            <a href={`mailto:${peer.email}`}>{peer.email}</a>
          </div>
        </div>
        <div className="details-section">
          <h4>
            Медиа и файлы <span>{media.length}</span>
          </h4>
          <MediaGrid items={media} />
        </div>
      </aside>
    );
  }

  const members = room.members.map((id) => state.users[id]).filter(Boolean);
  members.sort((a, b) => Number(state.online.has(b.id)) - Number(state.online.has(a.id)) || a.name.localeCompare(b.name, 'ru'));
  return (
    <aside className="details">
      <button type="button" className="icon-btn details-close" onClick={onClose} aria-label="Закрыть панель">
        <IconX size={18} />
      </button>
      <div className="details-section">
        <h3 className="details-title"># {room.name}</h3>
        {room.topic && <p className="details-muted">{room.topic}</p>}
      </div>
      <div className="details-section">
        <h4>
          {members.length} {plural(members.length, ['участник', 'участника', 'участников'])}
        </h4>
        <ul className="member-list">
          {members.map((u) => (
            <li key={u.id}>
              <button type="button" disabled={u.id === me.id || u.bot} onClick={() => onOpenDm(u.id)} title={u.id === me.id || u.bot ? '' : 'Написать лично'}>
                <Avatar user={u} size={34} online={state.online.has(u.id)} />
                <span>
                  <b>
                    {u.name}
                    {u.id === me.id ? ' (вы)' : ''}
                  </b>
                  <small>{u.title}</small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="details-section">
        <h4>
          Медиа и файлы <span>{media.length}</span>
        </h4>
        <MediaGrid items={media} />
      </div>
    </aside>
  );
}
