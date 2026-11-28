import { useMemo, useState } from 'react';
import { listStamp } from '@nexus/shared';
import { Avatar, ChannelIcon } from './Avatar.jsx';
import { IconEdit, IconSearch, IconCheck } from './Icons.jsx';
import { roomView } from '../state/chat.jsx';

/** Short preview of a room's last message, as in messengers. */
function preview(room, users, selfId) {
  const m = room.lastMessage;
  if (!m) return 'Нет сообщений';
  const body = m.text || (m.attachment ? `📎 ${m.attachment.name}` : '');
  if (room.type === 'dm') return m.userId === selfId ? `Вы: ${body}` : body;
  const author = m.userId === selfId ? 'Вы' : (users[m.userId]?.name || '').split(' ')[0];
  return author ? `${author}: ${body}` : body;
}

export function ChatList({ state, me, activeId, onOpen, onNewChat }) {
  const [query, setQuery] = useState('');
  const { rooms, users, online, typing } = state;

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const activity = (r) => (r.lastMessage ? r.lastMessage.ts : r.createdAt);
    return Object.values(rooms)
      .map((r) => ({ room: r, view: roomView(r, users, me.id) }))
      .filter(({ room, view }) => !q || view.title.toLowerCase().includes(q) || (room.lastMessage?.text || '').toLowerCase().includes(q))
      .sort((a, b) => activity(b.room) - activity(a.room));
  }, [rooms, users, me.id, query]);

  return (
    <aside className="chatlist">
      <header className="chatlist-head">
        <h1>Чаты</h1>
        <button type="button" className="icon-btn boxed" title="Новый чат" onClick={onNewChat}>
          <IconEdit size={17} />
        </button>
      </header>
      <label className="search">
        <IconSearch size={16} />
        <input type="search" placeholder="Поиск" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Поиск по чатам" />
      </label>
      <ul className="chatlist-items" role="list">
        {list.map(({ room, view }) => {
          const typers = Object.entries(typing[room.id] || {}).filter(([uid, exp]) => exp > Date.now() && uid !== me.id);
          const lastMine = room.lastMessage?.userId === me.id;
          return (
            <li key={room.id}>
              <button type="button" className={`chat-row${room.id === activeId ? ' is-active' : ''}`} onClick={() => onOpen(room.id)}>
                {view.isDm ? <Avatar user={view.peer} size={44} online={online.has(view.peer.id)} /> : <ChannelIcon size={44} />}
                <span className="chat-row-main">
                  <span className="chat-row-top">
                    <span className="chat-row-title">{view.title}</span>
                    <span className="chat-row-time">{room.lastMessage ? listStamp(room.lastMessage.ts) : ''}</span>
                  </span>
                  <span className="chat-row-bottom">
                    {typers.length ? (
                      <span className="chat-row-typing">
                        {view.isDm ? 'печатает…' : `${(users[typers[0][0]]?.name || '').split(' ')[0]} печатает…`}
                      </span>
                    ) : (
                      <span className="chat-row-preview">
                        {preview(room, users, me.id)}
                        {lastMine && <IconCheck size={13} className="chat-row-tick" />}
                      </span>
                    )}
                    {room.unread > 0 && <span className="badge">{room.unread > 99 ? '99+' : room.unread}</span>}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
        {!list.length && <li className="chatlist-empty">{state.loaded ? 'Ничего не найдено' : 'Загрузка…'}</li>}
      </ul>
    </aside>
  );
}
