import { useEffect, useRef, useState } from 'react';
import { LIMITS } from '@nexus/shared';
import { Avatar } from './Avatar.jsx';
import { IconX, IconSearch } from './Icons.jsx';

/** Modal for starting a direct chat or creating a channel. */
export function NewChatDialog({ state, me, onClose, onCreate }) {
  const [tab, setTab] = useState('dm');
  const [query, setQuery] = useState('');
  const [name, setName] = useState('');
  const [selected, setSelected] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef(null);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    dialog.current?.querySelector('input')?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, tab]);

  const people = Object.values(state.users)
    .filter((u) => u.id !== me.id && !u.bot)
    .filter((u) => !query || u.name.toLowerCase().includes(query.toLowerCase()) || u.title.toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name, 'ru'));

  async function create(body) {
    setBusy(true);
    setError('');
    try {
      await onCreate(body);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Новый чат" ref={dialog}>
        <header className="modal-head">
          <div className="tabs" role="tablist">
            <button type="button" role="tab" aria-selected={tab === 'dm'} className={tab === 'dm' ? 'is-active' : ''} onClick={() => setTab('dm')}>
              Личный чат
            </button>
            <button type="button" role="tab" aria-selected={tab === 'channel'} className={tab === 'channel' ? 'is-active' : ''} onClick={() => setTab('channel')}>
              Канал
            </button>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Закрыть">
            <IconX size={18} />
          </button>
        </header>

        {tab === 'channel' && (
          <label className="field">
            <span>Название канала</span>
            <input value={name} maxLength={LIMITS.ROOM_NAME_MAX} placeholder="например, frontend-guild" onChange={(e) => setName(e.target.value)} />
          </label>
        )}

        <label className="search">
          <IconSearch size={16} />
          <input type="search" placeholder="Найти коллегу" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>

        <ul className="people">
          {people.map((u) => (
            <li key={u.id}>
              {tab === 'dm' ? (
                <button type="button" disabled={busy} onClick={() => create({ type: 'dm', userId: u.id })}>
                  <Avatar user={u} size={36} online={state.online.has(u.id)} />
                  <span>
                    <b>{u.name}</b>
                    <small>{u.title}</small>
                  </span>
                </button>
              ) : (
                <label className="person-check">
                  <input
                    type="checkbox"
                    checked={selected.has(u.id)}
                    onChange={() =>
                      setSelected((s) => {
                        const n = new Set(s);
                        if (n.has(u.id)) n.delete(u.id);
                        else n.add(u.id);
                        return n;
                      })
                    }
                  />
                  <Avatar user={u} size={36} online={state.online.has(u.id)} />
                  <span>
                    <b>{u.name}</b>
                    <small>{u.title}</small>
                  </span>
                </label>
              )}
            </li>
          ))}
        </ul>

        {error && <p className="form-error">{error}</p>}
        {tab === 'channel' && (
          <button type="button" className="btn-primary" disabled={busy || name.trim().length < 2} onClick={() => create({ type: 'channel', name, members: [...selected] })}>
            Создать канал{selected.size ? ` · ${selected.size + 1} участн.` : ''}
          </button>
        )}
      </div>
    </div>
  );
}
