import { createContext, useContext, useEffect, useState } from 'react';
import { systemApi } from '../services/endpoints.js';
import { useAuth } from './AuthContext.jsx';
import { setClockOffset } from '../lib/dates.js';

const SystemContext = createContext({ mode: null, simulated: true, loaded: false });

/** Loads the notification mode once from /api/health so every screen can say clearly whether WhatsApp is simulated. */
export function SystemProvider({ children }) {
  const { user } = useAuth();
  const [state, setState] = useState({ mode: null, simulated: true, loaded: false, online: true });

  useEffect(() => {
    if (!user) return undefined;
    let cancelled = false;
    const load = () => {
      const asked = Date.now();
      systemApi.health()
        .then((h) => {
          if (cancelled) return;
          // compare the server clock with ours (half the round trip is the best estimate of the network delay)
          if (h.serverTime) setClockOffset(Date.parse(h.serverTime) - (asked + (Date.now() - asked) / 2));
          setState({ mode: h.notifications, simulated: h.notifications === 'simulated', loaded: true, online: true, schoolDate: h.schoolDate ?? null, timezone: h.timezone ?? null });
        })
        .catch(() => { if (!cancelled) setState((s) => ({ ...s, loaded: true, online: false })); });
    };
    load();
    const timer = setInterval(load, 10 * 60 * 1000); // re-sync, and notice when the server comes back
    return () => { cancelled = true; clearInterval(timer); };
  }, [user]);

  return <SystemContext.Provider value={state}>{children}</SystemContext.Provider>;
}

export const useSystem = () => useContext(SystemContext);
