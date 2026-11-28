import { useCallback, useEffect, useRef, useState } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { SessionProvider, useSession } from './state/session.jsx';
import { ChatProvider, useChat } from './state/chat.jsx';
import { Login } from './pages/Login.jsx';
import { ChatPage } from './pages/ChatPage.jsx';
import { Ops } from './pages/Ops.jsx';
import { Rail } from './components/Rail.jsx';

/** Small toast stack for errors and confirmations. */
function useToasts() {
  const [toasts, setToasts] = useState([]);
  const id = useRef(0);
  const push = useCallback((text) => {
    const t = { id: ++id.current, text };
    setToasts((list) => [...list.slice(-2), t]);
    setTimeout(() => setToasts((list) => list.filter((x) => x.id !== t.id)), 4000);
  }, []);
  return [toasts, push];
}

function ConnectionBanner() {
  const { state } = useChat();
  const [show, setShow] = useState(false);
  // Only show the banner if the problem lasts more than a moment.
  useEffect(() => {
    if (state.status === 'online') {
      setShow(false);
      return undefined;
    }
    const t = setTimeout(() => setShow(true), 1200);
    return () => clearTimeout(t);
  }, [state.status]);
  if (!show) return null;
  return <div className="conn-banner">Нет соединения с сервером — переподключаемся… Сообщения отправятся автоматически.</div>;
}

function Shell() {
  const { user, logout } = useSession();
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [toasts, toast] = useToasts();
  return (
    <ChatProvider>
      <div className="app">
        <Rail me={user} onNewChat={() => setNewChatOpen(true)} onLogout={logout} />
        <ConnectionBanner />
        <Routes>
          <Route path="/" element={<ChatPage newChatOpen={newChatOpen} setNewChatOpen={setNewChatOpen} toast={toast} />} />
          <Route path="/c/:roomId" element={<ChatPage newChatOpen={newChatOpen} setNewChatOpen={setNewChatOpen} toast={toast} />} />
          <Route path="/ops" element={user.role === 'admin' ? <Ops /> : <Navigate to="/" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        <div className="toasts" aria-live="assertive">
          {toasts.map((t) => (
            <div key={t.id} className="toast">
              {t.text}
            </div>
          ))}
        </div>
      </div>
    </ChatProvider>
  );
}

function Gate() {
  const { user, ready } = useSession();
  if (!ready) return <div className="boot">Nexus</div>;
  return user ? <Shell /> : <Login />;
}

export function App() {
  return (
    <HashRouter>
      <SessionProvider>
        <Gate />
      </SessionProvider>
    </HashRouter>
  );
}
