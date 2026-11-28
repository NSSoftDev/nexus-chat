/**
 * Session: signed-in user and token. The token is kept in localStorage for the real API
 * and in sessionStorage for the demo (so every tab can be a different person).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../api/index.js';

const TOKEN_KEY = 'nexus-token';
const SessionContext = createContext(null);

export function SessionProvider({ children }) {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const token = api.storage?.getItem(TOKEN_KEY);
    if (!token) {
      setReady(true);
      return;
    }
    api.setToken(token);
    api
      .me()
      .then(setUser)
      .catch(() => api.storage?.removeItem(TOKEN_KEY))
      .finally(() => setReady(true));
  }, []);

  const login = useCallback(async (username, password) => {
    const res = await api.login(username, password);
    api.storage?.setItem(TOKEN_KEY, res.token);
    api.setToken(res.token);
    setUser(res.user);
    return res.user;
  }, []);

  const logout = useCallback(() => {
    api.storage?.removeItem(TOKEN_KEY);
    api.setToken(null);
    setUser(null);
  }, []);

  const value = useMemo(() => ({ user, ready, login, logout }), [user, ready, login, logout]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export const useSession = () => useContext(SessionContext);
