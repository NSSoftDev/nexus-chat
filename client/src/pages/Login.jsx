import { useState } from 'react';
import { DEMO_PASSWORD, DEMO_USER } from '@nexus/shared';
import { api, isDemo } from '../api/index.js';
import { DEMO_ACCOUNTS } from '../api/demo.js';
import { useSession } from '../state/session.jsx';
import { Avatar } from '../components/Avatar.jsx';
import { IconChat } from '../components/Icons.jsx';

export function Login() {
  const { login } = useSession();
  const [username, setUsername] = useState(isDemo ? DEMO_USER : '');
  const [password, setPassword] = useState(isDemo ? DEMO_PASSWORD : '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e?.preventDefault();
    setBusy(true);
    setError('');
    try {
      await login(username, password);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <main className="login">
      <div className="login-card">
        <div className="login-brand">
          <span className="rail-logo">
            <IconChat size={22} />
          </span>
          <div>
            <h1>Nexus</h1>
            <p>Командный чат в реальном времени</p>
          </div>
        </div>

        {isDemo && (
          <>
            <p className="login-hint">
              Демо работает прямо в браузере. Войдите под разными людьми в двух вкладках — сообщения, «печатает…» и отметки о прочтении будут
              синхронизироваться в реальном времени.
            </p>
            <div className="login-accounts" role="list">
              {DEMO_ACCOUNTS.map((u) => (
                <button
                  type="button"
                  key={u.id}
                  role="listitem"
                  className={`login-account${username === u.id ? ' is-active' : ''}`}
                  onClick={() => {
                    setUsername(u.id);
                    setPassword(DEMO_PASSWORD);
                  }}
                  title={`${u.name} · ${u.title}${u.role === 'admin' ? ' · доступ к мониторингу' : ''}`}
                >
                  <Avatar user={u} size={40} />
                  <span>{u.name.split(' ')[0]}</span>
                </button>
              ))}
            </div>
          </>
        )}

        <form onSubmit={submit} className="login-form">
          <label className="field">
            <span>Логин</span>
            <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required />
          </label>
          <label className="field">
            <span>Пароль</span>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
          </label>
          {error && <p className="form-error">{error}</p>}
          <button className="btn-primary" disabled={busy}>
            {busy ? 'Вход…' : 'Войти'}
          </button>
        </form>

        {isDemo && (
          <button
            type="button"
            className="link-btn"
            onClick={() => {
              api.reset();
              setError('');
            }}
          >
            Сбросить демо-данные
          </button>
        )}
      </div>
      <p className="login-foot">
        Node.js · Socket.io · Redis — <a href="https://github.com/NSSoftDev/nexus-chat" target="_blank" rel="noopener noreferrer">исходный код</a>
      </p>
    </main>
  );
}
