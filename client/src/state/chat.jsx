/**
 * Chat state: users, presence, rooms, message history, typing, receipts and the
 * outgoing queue.
 *
 * Sending is optimistic: a message shows up immediately as "pending" with a clientId.
 * When the server acknowledges it, the pending entry is replaced by the stored message.
 * If the connection drops, pending messages are resent on reconnect with the SAME
 * clientId, and the server's idempotent store guarantees no duplicates.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef } from 'react';
import { LIMITS } from '@nexus/shared';
import { api } from '../api/index.js';
import { useSession } from './session.jsx';

const ChatContext = createContext(null);

const cmpId = (a, b) => {
  const [am, as] = String(a).split('-').map(Number);
  const [bm, bs] = String(b).split('-').map(Number);
  return am - bm || as - bs;
};

const initial = {
  status: 'connecting',
  users: {},
  online: new Set(),
  rooms: {},
  loaded: false,
  messages: {}, // roomId → { items, hasMore, loaded, loading }
  reads: {}, // roomId → { userId: lastReadId }
  typing: {}, // roomId → { userId: expiresAt }
  pending: {}, // roomId → [{ clientId, text, attachment, file, status, error, ts }]
  activeRoomId: null,
};

/** Inserts messages into a sorted list, skipping ids that are already there. */
function merge(items, incoming) {
  const seen = new Set(items.map((m) => m.id));
  const out = items.concat(incoming.filter((m) => !seen.has(m.id)));
  return out.sort((a, b) => cmpId(a.id, b.id));
}

function reducer(state, action) {
  switch (action.type) {
    case 'init': {
      const users = Object.fromEntries(action.users.map((u) => [u.id, u]));
      const rooms = Object.fromEntries(action.rooms.map((r) => [r.id, r]));
      const online = new Set(action.users.filter((u) => u.online).map((u) => u.id));
      return { ...state, users, rooms, online, loaded: true };
    }
    case 'status':
      return { ...state, status: action.status };
    case 'online':
      return { ...state, online: new Set(action.ids) };
    case 'presence': {
      const online = new Set(state.online);
      if (action.online) online.add(action.userId);
      else online.delete(action.userId);
      return { ...state, online };
    }
    case 'rooms': {
      const rooms = { ...state.rooms };
      for (const r of action.rooms) rooms[r.id] = { ...rooms[r.id], ...r, unread: r.id === state.activeRoomId ? 0 : r.unread };
      return { ...state, rooms };
    }
    case 'room':
      return { ...state, rooms: { ...state.rooms, [action.room.id]: action.room } };
    case 'active': {
      const room = state.rooms[action.roomId];
      const rooms = room ? { ...state.rooms, [room.id]: { ...room, unread: 0 } } : state.rooms;
      return { ...state, activeRoomId: action.roomId, rooms };
    }
    case 'history:loading':
      return { ...state, messages: { ...state.messages, [action.roomId]: { items: [], hasMore: false, loaded: false, ...state.messages[action.roomId], loading: true } } };
    case 'history': {
      const cur = state.messages[action.roomId] || { items: [] };
      const items = merge(cur.items, action.messages);
      const hasMore = action.older || !cur.loaded ? action.hasMore : cur.hasMore;
      return {
        ...state,
        messages: { ...state.messages, [action.roomId]: { items, hasMore, loaded: true, loading: false } },
        reads: { ...state.reads, [action.roomId]: { ...state.reads[action.roomId], ...action.read } },
      };
    }
    case 'history:error':
      return { ...state, messages: { ...state.messages, [action.roomId]: { ...state.messages[action.roomId], loading: false } } };
    case 'message': {
      const m = action.message;
      const room = state.rooms[m.roomId];
      const list = state.messages[m.roomId];
      const messages = list?.loaded ? { ...state.messages, [m.roomId]: { ...list, items: merge(list.items, [m]) } } : state.messages;
      const pending = state.pending[m.roomId]
        ? { ...state.pending, [m.roomId]: state.pending[m.roomId].filter((p) => p.clientId !== m.clientId || m.userId !== action.selfId) }
        : state.pending;
      let rooms = state.rooms;
      if (room) {
        const isNewer = !room.lastMessage || cmpId(m.id, room.lastMessage.id) >= 0;
        const known = list?.items.some((x) => x.id === m.id);
        const countIt = !known && m.userId !== action.selfId && state.activeRoomId !== m.roomId && isNewer;
        rooms = {
          ...state.rooms,
          [m.roomId]: { ...room, lastMessage: isNewer ? m : room.lastMessage, unread: countIt ? Math.min(100, (room.unread || 0) + 1) : room.unread },
        };
      }
      // The author has obviously read their own message.
      const reads = { ...state.reads, [m.roomId]: { ...state.reads[m.roomId], [m.userId]: m.id } };
      const typing = state.typing[m.roomId]?.[m.userId]
        ? { ...state.typing, [m.roomId]: { ...state.typing[m.roomId], [m.userId]: 0 } }
        : state.typing;
      return { ...state, messages, pending, rooms, reads, typing };
    }
    case 'typing': {
      const roomTyping = { ...state.typing[action.roomId], [action.userId]: action.typing ? Date.now() + LIMITS.TYPING_TTL_MS : 0 };
      return { ...state, typing: { ...state.typing, [action.roomId]: roomTyping } };
    }
    case 'typing:sweep': {
      const now = Date.now();
      let changed = false;
      const typing = {};
      for (const [roomId, users] of Object.entries(state.typing)) {
        typing[roomId] = {};
        for (const [uid, exp] of Object.entries(users)) {
          if (exp > now) typing[roomId][uid] = exp;
          else if (exp) changed = true;
        }
      }
      return changed ? { ...state, typing } : state;
    }
    case 'read': {
      const cur = state.reads[action.roomId]?.[action.userId];
      if (cur && cmpId(action.messageId, cur) <= 0) return state;
      const reads = { ...state.reads, [action.roomId]: { ...state.reads[action.roomId], [action.userId]: action.messageId } };
      let rooms = state.rooms;
      if (action.userId === action.selfId && state.rooms[action.roomId]) {
        rooms = { ...state.rooms, [action.roomId]: { ...state.rooms[action.roomId], unread: 0, lastReadId: action.messageId } };
      }
      return { ...state, reads, rooms };
    }
    case 'pending:add': {
      const list = state.pending[action.roomId] || [];
      return { ...state, pending: { ...state.pending, [action.roomId]: list.concat(action.item) } };
    }
    case 'pending:update': {
      const list = (state.pending[action.roomId] || []).map((p) => (p.clientId === action.clientId ? { ...p, ...action.patch } : p));
      return { ...state, pending: { ...state.pending, [action.roomId]: list } };
    }
    case 'pending:remove': {
      const list = (state.pending[action.roomId] || []).filter((p) => p.clientId !== action.clientId);
      return { ...state, pending: { ...state.pending, [action.roomId]: list } };
    }
    case 'reset':
      return initial;
    default:
      return state;
  }
}

const newClientId = () =>
  typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `c-${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function ChatProvider({ children }) {
  const { user, logout } = useSession();
  const [state, dispatch] = useReducer(reducer, initial);
  const conn = useRef(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const readyOnce = useRef(false);

  // Connect when signed in; tear everything down on sign-out.
  useEffect(() => {
    if (!user) return undefined;
    let cancelled = false;
    readyOnce.current = false;

    Promise.all([api.users(), api.rooms()])
      .then(([users, rooms]) => !cancelled && dispatch({ type: 'init', users, rooms }))
      .catch((err) => err.status === 401 && logout());

    conn.current = api.connect({
      onStatus: (status) => dispatch({ type: 'status', status }),
      onReady: ({ online }) => {
        dispatch({ type: 'online', ids: online });
        if (readyOnce.current) resync();
        readyOnce.current = true;
        flushPending();
      },
      onMessage: (message) => dispatch({ type: 'message', message, selfId: user.id }),
      onTyping: (t) => dispatch({ type: 'typing', ...t }),
      onRead: (r) => dispatch({ type: 'read', ...r, selfId: user.id }),
      onPresence: (p) => dispatch({ type: 'presence', ...p }),
      onRoom: (room) => dispatch({ type: 'room', room }),
      onUnauthorized: () => logout(),
    });

    const sweep = setInterval(() => dispatch({ type: 'typing:sweep' }), 1000);
    return () => {
      cancelled = true;
      clearInterval(sweep);
      conn.current?.close();
      conn.current = null;
      dispatch({ type: 'reset' });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  /** After a reconnect: refresh rooms and the open conversation to catch missed events. */
  async function resync() {
    try {
      dispatch({ type: 'rooms', rooms: await api.rooms() });
      const active = stateRef.current.activeRoomId;
      if (active) {
        const page = await api.history(active);
        dispatch({ type: 'history', roomId: active, ...page, older: false });
      }
    } catch {
      /* next reconnect will try again */
    }
  }

  /** Sends one pending entry; keeps it queued when the connection is not available. */
  const deliver = useCallback(async (roomId, item) => {
    const c = conn.current;
    if (!c) return;
    dispatch({ type: 'pending:update', roomId, clientId: item.clientId, patch: { status: 'sending', error: null } });
    let attachment = item.attachment;
    try {
      if (item.file && !attachment) {
        attachment = await api.upload(item.file);
        dispatch({ type: 'pending:update', roomId, clientId: item.clientId, patch: { attachment } });
      }
    } catch (err) {
      dispatch({ type: 'pending:update', roomId, clientId: item.clientId, patch: { status: 'failed', error: err.message } });
      return;
    }
    const res = await c.send({ roomId, clientId: item.clientId, text: item.text, attachment: attachment ? { id: attachment.id } : undefined });
    if (res?.ok) {
      dispatch({ type: 'message', message: res.message, selfId: user.id });
      dispatch({ type: 'pending:remove', roomId, clientId: item.clientId });
    } else {
      dispatch({ type: 'pending:update', roomId, clientId: item.clientId, patch: { status: res?.retry ? 'queued' : 'failed', error: res?.retry ? null : res?.error } });
    }
  }, [user]);

  function flushPending() {
    for (const [roomId, list] of Object.entries(stateRef.current.pending)) {
      for (const item of list) if (item.status !== 'failed') deliver(roomId, item);
    }
  }

  const send = useCallback((roomId, text, file) => {
    const item = { clientId: newClientId(), text: text.trim(), file: file || null, attachment: null, status: 'sending', ts: Date.now() };
    if (file) item.preview = { name: file.name, size: file.size, mime: file.type };
    dispatch({ type: 'pending:add', roomId, item });
    deliver(roomId, item);
  }, [deliver]);

  const retry = useCallback((roomId, clientId) => {
    const item = (stateRef.current.pending[roomId] || []).find((p) => p.clientId === clientId);
    if (item) deliver(roomId, item);
  }, [deliver]);

  const discard = useCallback((roomId, clientId) => dispatch({ type: 'pending:remove', roomId, clientId }), []);

  const openRoom = useCallback(async (roomId) => {
    dispatch({ type: 'active', roomId });
    if (!roomId) return;
    const cur = stateRef.current.messages[roomId];
    if (cur?.loaded || cur?.loading) return;
    dispatch({ type: 'history:loading', roomId });
    try {
      const page = await api.history(roomId);
      dispatch({ type: 'history', roomId, ...page, older: false });
    } catch {
      dispatch({ type: 'history:error', roomId });
    }
  }, []);

  const loadOlder = useCallback(async (roomId) => {
    const cur = stateRef.current.messages[roomId];
    if (!cur?.hasMore || cur.loading || !cur.items.length) return;
    dispatch({ type: 'history:loading', roomId });
    try {
      const page = await api.history(roomId, cur.items[0].id);
      dispatch({ type: 'history', roomId, ...page, older: true });
    } catch {
      dispatch({ type: 'history:error', roomId });
    }
  }, []);

  /** Marks the newest message of a room as read (only moves forward). */
  const markRead = useCallback((roomId) => {
    const s = stateRef.current;
    const items = s.messages[roomId]?.items;
    const last = items?.[items.length - 1];
    if (!last || !user) return;
    const mine = s.reads[roomId]?.[user.id];
    if (mine && cmpId(last.id, mine) <= 0) return;
    dispatch({ type: 'read', roomId, userId: user.id, messageId: last.id, selfId: user.id });
    conn.current?.read(roomId, last.id);
  }, [user]);

  // Typing: announce at most every 2.5 s while typing, and stop after 3 s of silence.
  const typingState = useRef({});
  const typing = useCallback((roomId, active) => {
    const t = (typingState.current[roomId] ||= { last: 0, timer: null, on: false });
    clearTimeout(t.timer);
    if (!active) {
      if (t.on) conn.current?.typing(roomId, false);
      t.on = false;
      return;
    }
    const now = Date.now();
    if (!t.on || now - t.last > 2500) {
      conn.current?.typing(roomId, true);
      t.last = now;
      t.on = true;
    }
    t.timer = setTimeout(() => {
      conn.current?.typing(roomId, false);
      t.on = false;
    }, 3000);
  }, []);

  const createRoom = useCallback(async (body) => {
    const room = await api.createRoom(body);
    dispatch({ type: 'room', room });
    return room;
  }, []);

  const ping = useCallback(() => conn.current?.ping() ?? Promise.resolve(null), []);

  const value = useMemo(
    () => ({ state, me: user, send, retry, discard, openRoom, loadOlder, markRead, typing, createRoom, ping }),
    [state, user, send, retry, discard, openRoom, loadOlder, markRead, typing, createRoom, ping],
  );
  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}

export const useChat = () => useContext(ChatContext);

/** Display name / avatar data for a room from the current user's point of view. */
export function roomView(room, users, selfId) {
  if (!room) return null;
  if (room.type === 'dm') {
    const peer = users[room.peerId || room.members.find((m) => m !== selfId)] || { id: room.peerId, name: 'Пользователь' };
    return { title: peer.name, peer, isDm: true };
  }
  return { title: room.name, peer: null, isDm: false };
}

export { cmpId };
