import { jsx as _jsx } from "react/jsx-runtime";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { portalApi } from '../services/dataProvider';
const INACTIVITY_TIMEOUT_MS = 60 * 60 * 1000; // 1 hour automatic session timeout
const WARNING_WINDOW_MS = 60 * 1000; // 60-second warning modal before auto-logout
const AuthContext = createContext(null);
export function AuthProvider({ children }) {
    const [user, setUser] = useState(null);
    const [loading, setLoading] = useState(true);
    const [needsInitialSetup, setNeedsInitialSetup] = useState(false);
    const [sessionNotice, setSessionNotice] = useState(null);
    const [timeoutWarningSeconds, setTimeoutWarningSeconds] = useState(null);
    const [idleRemainingSeconds, setIdleRemainingSeconds] = useState(Math.floor(INACTIVITY_TIMEOUT_MS / 1000));
    const lastActivityRef = useRef(Date.now());
    const logout = useCallback(async (reason) => {
        const logoutReason = reason && /timeout|inactivity/i.test(reason) ? 'timeout' : 'manual';
        await portalApi.logout(logoutReason);
        setUser(null);
        setTimeoutWarningSeconds(null);
        if (reason)
            setSessionNotice(reason);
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
                }
                else {
                    const status = await portalApi.getSetupStatus();
                    if (mounted)
                        setNeedsInitialSetup(status.needsInitialSetup);
                }
            }
            catch {
                portalApi.saveSession(null);
                if (mounted) {
                    setUser(null);
                    const status = await portalApi.getSetupStatus().catch(() => ({ needsInitialSetup: false }));
                    setNeedsInitialSetup(status.needsInitialSetup);
                }
            }
            finally {
                if (mounted)
                    setLoading(false);
            }
        };
        init();
        return () => {
            mounted = false;
        };
    }, []);
    // Inactivity monitor for automatic session timeout
    useEffect(() => {
        if (!user)
            return;
        const bumpActivity = () => {
            // Only reset silently if warning modal isn't open (when open, user explicitly clicks Stay Signed In)
            if (Date.now() - lastActivityRef.current < INACTIVITY_TIMEOUT_MS - WARNING_WINDOW_MS) {
                lastActivityRef.current = Date.now();
            }
        };
        const events = ['mousedown', 'keydown', 'scroll', 'touchstart'];
        events.forEach((ev) => window.addEventListener(ev, bumpActivity, { passive: true }));
        const timer = window.setInterval(() => {
            const elapsed = Date.now() - lastActivityRef.current;
            const remaining = Math.max(0, INACTIVITY_TIMEOUT_MS - elapsed);
            setIdleRemainingSeconds(Math.ceil(remaining / 1000));
            if (remaining <= 0) {
                logout('Your session timed out automatically due to inactivity.');
            }
            else if (remaining <= WARNING_WINDOW_MS) {
                setTimeoutWarningSeconds(Math.ceil(remaining / 1000));
            }
            else {
                setTimeoutWarningSeconds(null);
            }
        }, 1000);
        return () => {
            events.forEach((ev) => window.removeEventListener(ev, bumpActivity));
            window.clearInterval(timer);
        };
    }, [user, logout]);
    const login = async (email, password) => {
        setSessionNotice(null);
        const session = await portalApi.login(email, password);
        lastActivityRef.current = Date.now();
        setNeedsInitialSetup(false);
        setUser(session.user);
    };
    const setupInitialAdmin = async (payload) => {
        setSessionNotice(null);
        const session = await portalApi.setupInitialAdmin(payload);
        lastActivityRef.current = Date.now();
        setNeedsInitialSetup(false);
        setUser(session.user);
    };
    return (_jsx(AuthContext.Provider, { value: {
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
        }, children: children }));
}
export function useAuth() {
    const ctx = useContext(AuthContext);
    if (!ctx)
        throw new Error('useAuth must be used inside AuthProvider');
    return ctx;
}
