import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { portalApi } from '../services/dataProvider';
import type { AuthSession, UserProfile } from '../types/portal';

const INACTIVITY_TIMEOUT_MS = 60 * 60 * 1000; // 1 hour automatic session timeout
const WARNING_WINDOW_MS = 60 * 1000; // 60-second warning modal before auto-logout

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
  needsInitialSetup: boolean;
  mode: 'supabase' | 'local-sqlite';
  timeoutWarningSeconds: number | null;
  idleRemainingSeconds: number;
  login: (email: string, password: string) => Promise<void>;
  setupInitialAdmin: (payload: { full_name: string; email: string; password: string; phone?: string }) => Promise<void>;
  logout: (reason?: string) => Promise<void>;
  refreshUser: () => Promise<void>;
  extendSession: () => void;
  sessionNotice: string | null;
  clearSessionNotice: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [needsInitialSetup, setNeedsInitialSetup] = useState(false);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [timeoutWarningSeconds, setTimeoutWarningSeconds] = useState<number | null>(null);
  const [idleRemainingSeconds, setIdleRemainingSeconds] = useState(Math.floor(INACTIVITY_TIMEOUT_MS / 1000));
  const lastActivityRef = useRef<number>(Date.now());

  const logout = useCallback(async (reason?: string) => {
    const logoutReason = reason && /timeout|inactivity/i.test(reason) ? 'timeout' : 'manual';
    await portalApi.logout(logoutReason);
    setUser(null);
    setTimeoutWarningSeconds(null);
    if (reason) setSessionNotice(reason);
  }, []);

  const extendSession = useCallback(() => {
    lastActivityRef.current = Date.now();
    setTimeoutWarningSeconds(null);
    setIdleRemainingSeconds(Math.floor(INACTIVITY_TIMEOUT_MS / 1000));
  }, []);

  const refreshUser = useCallback(async () => {
    const profile = await portalApi.getCurrentUser();
    setUser(profile);
  }, []);

  useEffect(() => {
    let mounted = true;
    const init = async () => {
      try {
        const stored = portalApi.loadStoredSession();
        if (stored) {
          const fresh = await portalApi.getCurrentUser();
          if (mounted) {
            setUser(fresh);
            setNeedsInitialSetup(false);
            lastActivityRef.current = Date.now();
          }
        } else {
          const status = await portalApi.getSetupStatus();
          if (mounted) setNeedsInitialSetup(status.needsInitialSetup);
        }
      } catch {
        portalApi.saveSession(null);
        if (mounted) {
          setUser(null);
          const status = await portalApi.getSetupStatus().catch(() => ({ needsInitialSetup: false }));
          setNeedsInitialSetup(status.needsInitialSetup);
        }
      } finally {
        if (mounted) setLoading(false);
      }
    };
    init();
    return () => {
      mounted = false;
    };
  }, []);

  // Inactivity monitor for automatic session timeout
  useEffect(() => {
    if (!user) return;

    const bumpActivity = () => {
      // Only reset silently if warning modal isn't open (when open, user explicitly clicks Stay Signed In)
      if (Date.now() - lastActivityRef.current < INACTIVITY_TIMEOUT_MS - WARNING_WINDOW_MS) {
        lastActivityRef.current = Date.now();
      }
    };

    const events = ['mousedown', 'keydown', 'scroll', 'touchstart'] as const;
    events.forEach((ev) => window.addEventListener(ev, bumpActivity, { passive: true }));

    const timer = window.setInterval(() => {
      const elapsed = Date.now() - lastActivityRef.current;
      const remaining = Math.max(0, INACTIVITY_TIMEOUT_MS - elapsed);
      setIdleRemainingSeconds(Math.ceil(remaining / 1000));

      if (remaining <= 0) {
        logout('Your session timed out automatically due to inactivity.');
      } else if (remaining <= WARNING_WINDOW_MS) {
        setTimeoutWarningSeconds(Math.ceil(remaining / 1000));
      } else {
        setTimeoutWarningSeconds(null);
      }
    }, 1000);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, bumpActivity));
      window.clearInterval(timer);
    };
  }, [user, logout]);

  const login = async (email: string, password: string) => {
    setSessionNotice(null);
    const session: AuthSession = await portalApi.login(email, password);
    lastActivityRef.current = Date.now();
    setNeedsInitialSetup(false);
    setUser(session.user);
  };

  const setupInitialAdmin = async (payload: { full_name: string; email: string; password: string; phone?: string }) => {
    setSessionNotice(null);
    const session: AuthSession = await portalApi.setupInitialAdmin(payload);
    lastActivityRef.current = Date.now();
    setNeedsInitialSetup(false);
    setUser(session.user);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        needsInitialSetup,
        mode: portalApi.getMode(),
        timeoutWarningSeconds,
        idleRemainingSeconds,
        login,
        setupInitialAdmin,
        logout,
        refreshUser,
        extendSession,
        sessionNotice,
        clearSessionNotice: () => setSessionNotice(null),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
