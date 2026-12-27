import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { authApi } from '../services/endpoints.js';
import { TOKEN_KEY, USER_KEY, readToken } from '../services/api.js';

const AuthContext = createContext(null);

const readStoredUser = () => { try { return JSON.parse(localStorage.getItem(USER_KEY)); } catch { return null; } };
const clearStorage = () => { try { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY); } catch { /* storage unavailable */ } };
const store = (token, user) => { try { localStorage.setItem(TOKEN_KEY, token); localStorage.setItem(USER_KEY, JSON.stringify(user)); } catch { /* storage unavailable */ } };

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => (readToken() ? readStoredUser() : null));
  // `ready` is false while a stored session is being verified with the server, so a revoked token never flashes protected pages.
  const [ready, setReady] = useState(() => !readToken());
  const [notice, setNotice] = useState('');

  // Local sign-out only (used when the server already ended the session).
  const endLocal = useCallback((message = '') => {
    clearStorage();
    setUser(null);
    setNotice(message);
  }, []);

  // User-initiated sign-out: ask the server to revoke this session first (best effort: if the network is down the local
  // sign-out still happens and the token simply expires on its own), then forget everything locally.
  const logout = useCallback(async ({ everywhere = false } = {}) => {
    try { await (everywhere ? authApi.logoutAll() : authApi.logout()); } catch { /* offline or already ended */ }
    endLocal('');
  }, [endLocal]);

  // verify a stored session once on load
  useEffect(() => {
    if (!readToken()) return undefined;
    let cancelled = false;
    authApi.me()
      .then(({ user: fresh }) => { if (!cancelled) { setUser((u) => ({ ...(u || {}), ...fresh })); store(readToken(), { ...(readStoredUser() || {}), ...fresh }); } })
      .catch(() => { /* a 401 is handled by the auth:expired listener below */ })
      .finally(() => { if (!cancelled) setReady(true); });
    return () => { cancelled = true; };
  }, []);

  // any API call that comes back 401 (expired token, account deactivated) ends the session cleanly
  useEffect(() => {
    const expired = () => endLocal('Your session has ended. Please sign in again.');
    const mustChange = () => setUser((u) => (u ? { ...u, mustChangePassword: true } : u));
    window.addEventListener('auth:expired', expired);
    window.addEventListener('auth:password-change-required', mustChange);
    return () => { window.removeEventListener('auth:expired', expired); window.removeEventListener('auth:password-change-required', mustChange); };
  }, [endLocal]);

  const login = useCallback(async (username, password) => {
    const data = await authApi.login(username, password);
    store(data.token, data.user);
    setNotice('');
    setUser(data.user);
    return data.user;
  }, []);

  const markPasswordChanged = useCallback(() => {
    setUser((u) => { const next = u ? { ...u, mustChangePassword: false, warnings: (u.warnings || []).filter((w) => w !== 'DEFAULT_DEMO_PASSWORD') } : u; if (next) store(readToken(), next); return next; });
  }, []);

  const value = useMemo(() => ({ user, ready, notice, login, logout, markPasswordChanged }), [user, ready, notice, login, logout, markPasswordChanged]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
