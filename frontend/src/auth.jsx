import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { api, getToken, setToken, API_BASE } from './api.js';
import { useToast } from './ui.jsx';

const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(!!getToken());
  const [unread, setUnread] = useState(0);
  const toast = useToast();

  const refresh = useCallback(async () => { const { data } = await api.get('/auth/me'); setUser(data.user); return data.user; }, []);
  useEffect(() => {
    if (!getToken()) return;
    refresh().catch(() => setToken(null)).finally(() => setLoading(false));
  }, [refresh]);
  useEffect(() => { const h = () => setUser(null); window.addEventListener('safebite:logout', h); return () => window.removeEventListener('safebite:logout', h); }, []);

  const refreshUnread = useCallback(() => api.get('/notifications?limit=1').then((r) => setUnread(r.data.unread)).catch(() => {}), []);
  const token = getToken();
  useEffect(() => {
    if (!user) { setUnread(0); return undefined; }
    refreshUnread();
    const socket = io(API_BASE || undefined, { auth: { token }, transports: ['websocket', 'polling'] });
    socket.on('notification', (n) => { setUnread((c) => c + 1); toast.info(`${n.title}: ${n.message}`); window.dispatchEvent(new CustomEvent('safebite:notification', { detail: n })); });
    return () => socket.close();
  }, [user?.id || user?._id, token]); // eslint-disable-line react-hooks/exhaustive-deps

  const login = async (email, password) => { const { data } = await api.post('/auth/login', { email, password }); setToken(data.token); return refresh(); };
  const register = async (payload) => { const { data } = await api.post('/auth/register', payload); setToken(data.token); return refresh(); };
  const logout = () => { setToken(null); setUser(null); };
  return <AuthCtx.Provider value={{ user, loading, login, register, logout, refresh, unread, setUnread, refreshUnread }}>{children}</AuthCtx.Provider>;
}
