import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useChat, roomView } from '../state/chat.jsx';
import { ChatList } from '../components/ChatList.jsx';
import { Conversation } from '../components/Conversation.jsx';
import { Details } from '../components/Details.jsx';
import { NewChatDialog } from '../components/NewChatDialog.jsx';
import { IconChat } from '../components/Icons.jsx';
import { isDemo } from '../api/index.js';

/** Chats screen: list, open conversation and the optional details panel. */
export function ChatPage({ newChatOpen, setNewChatOpen, toast }) {
  const chat = useChat();
  const { state, me } = chat;
  const { roomId } = useParams();
  const navigate = useNavigate();
  const [detailsOpen, setDetailsOpen] = useState(() => window.innerWidth > 1280);

  const room = roomId ? state.rooms[roomId] : null;

  useEffect(() => {
    chat.openRoom(room ? room.id : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room?.id]);

  // Unknown room in the URL (e.g. after sign-in as another user): go back to the list.
  useEffect(() => {
    if (state.loaded && roomId && !state.rooms[roomId]) navigate('/', { replace: true });
  }, [state.loaded, roomId, state.rooms, navigate]);

  // Unread total in the tab title.
  useEffect(() => {
    const total = Object.values(state.rooms).reduce((a, r) => a + (r.unread || 0), 0);
    document.title = total ? `(${total}) Nexus` : 'Nexus';
  }, [state.rooms]);

  const openDm = useCallback(
    async (userId) => {
      try {
        const r = await chat.createRoom({ type: 'dm', userId });
        navigate(`/c/${r.id}`);
      } catch (err) {
        toast(err.message);
      }
    },
    [chat, navigate, toast],
  );

  const view = room ? roomView(room, state.users, me.id) : null;

  return (
    <div className={`chat-layout${room ? ' has-room' : ''}${room && detailsOpen ? ' has-details' : ''}`}>
      <ChatList state={state} me={me} activeId={room?.id} onOpen={(id) => navigate(`/c/${id}`)} onNewChat={() => setNewChatOpen(true)} />
      {room && view ? (
        <>
          <Conversation
            key={room.id}
            room={room}
            view={view}
            state={state}
            me={me}
            chat={chat}
            onBack={() => navigate('/')}
            detailsOpen={detailsOpen}
            onToggleDetails={() => setDetailsOpen((v) => !v)}
            onError={toast}
          />
          {detailsOpen && <Details room={room} view={view} state={state} me={me} onClose={() => setDetailsOpen(false)} onOpenDm={openDm} />}
        </>
      ) : (
        <section className="empty-state">
          <span className="empty-logo">
            <IconChat size={34} />
          </span>
          <h2>Выберите чат</h2>
          <p>Сообщения доставляются через Socket.io, история хранится в Redis Streams.</p>
          {isDemo && <p className="empty-tip">Совет: откройте эту страницу во второй вкладке и войдите как Анна — переписка пойдёт в реальном времени.</p>}
        </section>
      )}
      {newChatOpen && (
        <NewChatDialog
          state={state}
          me={me}
          onClose={() => setNewChatOpen(false)}
          onCreate={async (body) => {
            const r = await chat.createRoom(body);
            setNewChatOpen(false);
            navigate(`/c/${r.id}`);
          }}
        />
      )}
    </div>
  );
}
