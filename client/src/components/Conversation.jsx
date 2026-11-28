import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { dayLabel, sameDay, plural } from '@nexus/shared';
import { Avatar, ChannelIcon } from './Avatar.jsx';
import { MessageGroup } from './Message.jsx';
import { Composer } from './Composer.jsx';
import { IconSearch, IconUsers, IconInfo, IconBack, IconArrowDown, IconX } from './Icons.jsx';
import { cmpId } from '../state/chat.jsx';

const GROUP_GAP_MS = 5 * 60 * 1000;

/**
 * Builds render rows: day separators, the "new messages" marker and author groups.
 * Pending (unsent) messages of the current user are appended at the end.
 */
function buildRows(items, pending, firstUnreadId, selfId) {
  const rows = [];
  let group = null;
  let prev = null;
  const all = items.concat(pending.map((p) => ({ ...p, pending: true, userId: selfId, ts: p.ts })));
  for (const m of all) {
    if (!prev || !sameDay(prev.ts, m.ts)) {
      rows.push({ kind: 'day', key: `day-${m.ts}`, label: dayLabel(m.ts) });
      group = null;
    }
    if (firstUnreadId && m.id === firstUnreadId) {
      rows.push({ kind: 'unread', key: 'unread' });
      group = null;
    }
    if (!group || group.userId !== m.userId || m.ts - group.lastTs > GROUP_GAP_MS) {
      group = { kind: 'group', key: `g-${m.id || m.clientId}`, userId: m.userId, items: [], lastTs: m.ts };
      rows.push(group);
    }
    group.items.push(m);
    group.lastTs = m.ts;
    prev = m;
  }
  return rows;
}

export function Conversation({ room, view, state, me, chat, onBack, detailsOpen, onToggleDetails, onError }) {
  const list = state.messages[room.id] || { items: [], loaded: false, hasMore: false };
  const pending = state.pending[room.id] || [];
  const reads = state.reads[room.id] || {};
  const scroller = useRef(null);
  const [atBottom, setAtBottom] = useState(true);
  const [missed, setMissed] = useState(0);
  const [search, setSearch] = useState(null);
  const [dropped, setDropped] = useState(null);
  const [dragging, setDragging] = useState(false);

  // Remember where unread messages started when the chat was opened.
  const [firstUnreadId, setFirstUnreadId] = useState(null);
  const unreadSnapshot = useRef({ roomId: null, lastRead: null });
  useEffect(() => {
    unreadSnapshot.current = { roomId: room.id, lastRead: room.unread > 0 ? room.lastReadId : null, done: false };
    setFirstUnreadId(null);
    setMissed(0);
    setSearch(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room.id]);
  useEffect(() => {
    const snap = unreadSnapshot.current;
    if (snap.done || !list.loaded || snap.roomId !== room.id) return;
    snap.done = true;
    if (!snap.lastRead) return;
    const first = list.items.find((m) => cmpId(m.id, snap.lastRead) > 0 && m.userId !== me.id);
    setFirstUnreadId(first?.id || null);
  }, [list.loaded, list.items, room.id, me.id]);

  const visibleItems = useMemo(() => {
    if (!search?.trim()) return list.items;
    const q = search.trim().toLowerCase();
    return list.items.filter((m) => m.text.toLowerCase().includes(q) || m.attachment?.name.toLowerCase().includes(q));
  }, [list.items, search]);

  const rows = useMemo(() => buildRows(visibleItems, search ? [] : pending, search ? null : firstUnreadId, me.id), [visibleItems, pending, firstUnreadId, me.id, search]);

  /** A message is "read" when any other member's read marker reached it. */
  const readOf = (id) => Object.entries(reads).some(([uid, rid]) => uid !== me.id && rid && cmpId(rid, id) >= 0);

  // ── Scrolling ──────────────────────────────────────────────────────────
  const prevHeight = useRef(0);
  const prevFirst = useRef(null);
  const prevCount = useRef(0);
  const initialScrollDone = useRef(null);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !list.loaded) return;
    const first = list.items[0]?.id;
    const count = list.items.length + pending.length;

    if (initialScrollDone.current !== room.id) {
      // First render of this chat: jump to the unread marker or to the bottom.
      const marker = el.querySelector('.unread-sep');
      if (marker) el.scrollTop = marker.offsetTop - 80;
      else el.scrollTop = el.scrollHeight;
      stickToBottom.current = !marker;
      initialScrollDone.current = room.id;
    } else if (prevFirst.current && first !== prevFirst.current && el.scrollHeight > prevHeight.current) {
      // Older page prepended: keep the visible message in place.
      el.scrollTop += el.scrollHeight - prevHeight.current;
    } else if (count > prevCount.current) {
      const newest = pending.length ? pending[pending.length - 1] : list.items[list.items.length - 1];
      const mine = pending.length > 0 || newest?.userId === me.id;
      if (atBottom || mine) {
        // Instant, not smooth: a smooth scroll is still "not at the bottom" while it
        // animates, and a picture loading meanwhile would leave the view short.
        stickToBottom.current = true;
        el.scrollTop = el.scrollHeight;
      } else setMissed((n) => n + (count - prevCount.current));
    }
    prevHeight.current = el.scrollHeight;
    prevFirst.current = first;
    prevCount.current = count;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, list.loaded, room.id]);

  // Content can grow without new rows: pictures finish loading, a pending message is
  // replaced by the stored one, the composer shrinks after a file chip is removed.
  // While the user is at the bottom, keep them there whenever sizes change.
  const stickToBottom = useRef(true);
  const content = useRef(null);
  useEffect(() => {
    const el = scroller.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const pin = () => {
      if (stickToBottom.current) el.scrollTop = el.scrollHeight;
    };
    const ro = new ResizeObserver(pin);
    ro.observe(el);
    if (content.current) ro.observe(content.current);
    return () => ro.disconnect();
  }, []);

  function onScroll() {
    const el = scroller.current;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    stickToBottom.current = bottom;
    setAtBottom(bottom);
    if (bottom) setMissed(0);
    if (el.scrollTop < 120 && list.hasMore && !list.loading && !search) chat.loadOlder(room.id);
  }

  // Mark as read while the newest messages are on screen and the tab is visible.
  useEffect(() => {
    if (!list.loaded || !atBottom) return undefined;
    const run = () => document.visibilityState === 'visible' && chat.markRead(room.id);
    run();
    document.addEventListener('visibilitychange', run);
    return () => document.removeEventListener('visibilitychange', run);
  }, [list.items, list.loaded, atBottom, room.id, chat]);

  // ── Header ─────────────────────────────────────────────────────────────
  const members = room.members.length;
  const onlineCount = room.members.filter((m) => state.online.has(m)).length;
  const typers = Object.entries(state.typing[room.id] || {})
    .filter(([uid, exp]) => uid !== me.id && exp > Date.now())
    .map(([uid]) => state.users[uid])
    .filter(Boolean);

  let subtitle;
  if (view.isDm) {
    subtitle = typers.length ? <span className="is-accent">печатает…</span> : state.online.has(view.peer.id) ? <span className="is-online">в сети</span> : view.peer.title || 'не в сети';
  } else {
    subtitle = `${members} ${plural(members, ['участник', 'участника', 'участников'])} · ${onlineCount} в сети`;
  }

  const typingLine = typers.length
    ? typers.length === 1
      ? `${typers[0].name.split(' ')[0]} печатает`
      : `${typers.map((u) => u.name.split(' ')[0]).slice(0, 2).join(' и ')} печатают`
    : null;

  return (
    <section
      className={`conversation${dragging ? ' is-dragging' : ''}`}
      onDragOver={(e) => {
        if ([...e.dataTransfer.types].includes('Files')) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const f = e.dataTransfer.files?.[0];
        if (f) setDropped(f);
      }}
    >
      <header className="conv-head">
        <button type="button" className="icon-btn conv-back" onClick={onBack} aria-label="Назад к чатам">
          <IconBack size={22} />
        </button>
        {view.isDm ? <Avatar user={view.peer} size={44} online={state.online.has(view.peer.id)} /> : <ChannelIcon size={44} />}
        <div className="conv-title">
          <h2>{view.title}</h2>
          <p>{subtitle}</p>
        </div>
        <div className="conv-actions">
          {search !== null ? (
            <label className="conv-search">
              <IconSearch size={15} />
              <input autoFocus value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Поиск в чате" aria-label="Поиск в чате" />
              <button type="button" className="icon-btn" onClick={() => setSearch(null)} aria-label="Закрыть поиск">
                <IconX size={15} />
              </button>
            </label>
          ) : (
            <button type="button" className="icon-btn" title="Поиск в чате" onClick={() => setSearch('')}>
              <IconSearch size={20} />
            </button>
          )}
          <button type="button" className={`icon-btn${detailsOpen ? ' is-on' : ''}`} title={view.isDm ? 'Профиль' : 'Участники'} onClick={onToggleDetails}>
            {view.isDm ? <IconInfo size={20} /> : <IconUsers size={20} />}
          </button>
        </div>
      </header>

      <div className="messages" ref={scroller} onScroll={onScroll} role="log" aria-live="polite">
        <div className="messages-inner" ref={content}>
        {list.loading && list.items.length > 0 && <div className="loading-older">Загрузка истории…</div>}
        {!list.loaded && <div className="messages-empty">Загрузка сообщений…</div>}
        {list.loaded && !rows.length && <div className="messages-empty">{search ? 'Ничего не найдено' : 'Сообщений пока нет — напишите первым 👋'}</div>}
        {rows.map((row, i) => {
          if (row.kind === 'day') return <div key={row.key} className="day-sep"><span>{row.label}</span></div>;
          if (row.kind === 'unread') return <div key={row.key} className="unread-sep"><span>Новые сообщения</span></div>;
          const prevRow = rows[i - 1];
          return (
            <MessageGroup
              key={row.key}
              author={state.users[row.userId]}
              mine={row.userId === me.id}
              items={row.items}
              showName={!view.isDm && (!prevRow || prevRow.kind !== 'group' || prevRow.userId !== row.userId)}
              readOf={readOf}
              highlight={search?.trim()}
              onRetry={(cid) => chat.retry(room.id, cid)}
              onDiscard={(cid) => chat.discard(room.id, cid)}
            />
          );
        })}
        </div>
      </div>

      {missed > 0 && (
        <button type="button" className="missed-pill" onClick={() => scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' })}>
          <IconArrowDown size={15} /> {missed} {plural(missed, ['новое', 'новых', 'новых'])}
        </button>
      )}

      <div className="typing-line" aria-live="polite">
        {typingLine && (
          <>
            <Avatar user={typers[0]} size={22} />
            <span>{typingLine}</span>
            <span className="typing-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          </>
        )}
      </div>

      <Composer
        roomId={room.id}
        onSend={(text, file) => chat.send(room.id, text, file)}
        onTyping={(on) => chat.typing(room.id, on)}
        droppedFile={dropped}
        onDropConsumed={() => setDropped(null)}
        onError={onError}
      />
    </section>
  );
}
