import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { ClientLoginScreen } from './components/ClientLoginScreen.tsx';
import type { ClientDashboardPayload } from './components/ClientDashboard.tsx';
import { apiFetch, ApiError } from './lib/api.ts';

const AdminAuthScreen = lazy(() =>
  import('./components/AdminAuthScreen.tsx').then((m) => ({ default: m.AdminAuthScreen })),
);
const AdminConsole = lazy(() =>
  import('./components/AdminConsole.tsx').then((m) => ({ default: m.AdminConsole })),
);
const ClientDashboard = lazy(() =>
  import('./components/ClientDashboard.tsx').then((m) => ({ default: m.ClientDashboard })),
);

interface SessionState {
  admin: { authenticated: boolean; email: string | null; expiresAt: string | null };
  adminSetupRequired: boolean;
  adminEnvManaged: boolean;
  client: { authenticated: boolean; slug: string | null; expiresAt: string | null };
  defaultClientSlug: string;
}

type ParsedRoute = { view: 'admin' } | { view: 'client'; slug: string | null };

function parseLocationRoute(pathname: string): ParsedRoute {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/admin' || clean.startsWith('/admin/')) {
    return { view: 'admin' };
  }
  const clientMatch = clean.match(/^\/c\/([a-z0-9-]+)$/i);
  if (clientMatch) {
    return { view: 'client', slug: clientMatch[1].toLowerCase() };
  }
  return { view: 'client', slug: null };
}

export default function App() {
  const [route, setRoute] = useState<ParsedRoute>(() => parseLocationRoute(window.location.pathname));
  const [session, setSession] = useState<SessionState | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [clientData, setClientData] = useState<ClientDashboardPayload | null>(null);
  const [loadingDashboard, setLoadingDashboard] = useState(false);
  const [syncingClientSheet, setSyncingClientSheet] = useState(false);
  const [clientSyncNotice, setClientSyncNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [isDark, setIsDark] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('vdd_theme') === 'dark';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      window.localStorage.setItem('vdd_theme', isDark ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [isDark]);

  useEffect(() => {
    const onPop = () => {
      setRoute(parseLocationRoute(window.location.pathname));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((path: string) => {
    if (window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
    setRoute(parseLocationRoute(path));
  }, []);

  const refreshSession = useCallback(async () => {
    try {
      setSessionError(null);
      const res = await apiFetch<SessionState>('/api/auth/session');
      setSession(res);
      return res;
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : 'Unable to reach the server. Please refresh or try again shortly.';
      setSessionError(message);
      return null;
    }
  }, []);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  const activeClientSlug =
    route.view === 'client' ? route.slug || session?.defaultClientSlug || 'kixoff' : null;

  const isClientAuthedForSlug =
    Boolean(
      session?.client.authenticated &&
        activeClientSlug &&
        session.client.slug?.toLowerCase() === activeClientSlug.toLowerCase(),
    );

  // Never fetch protected client video records until authentication succeeds
  useEffect(() => {
    if (route.view !== 'client' || !activeClientSlug || !isClientAuthedForSlug) {
      setClientData(null);
      return;
    }
    let active = true;
    setLoadingDashboard(true);
    apiFetch<ClientDashboardPayload>(
      `/api/client/${encodeURIComponent(activeClientSlug)}/dashboard`,
    )
      .then((payload) => {
        if (active) setClientData(payload);
      })
      .catch((err) => {
        if (active && err instanceof ApiError && err.status === 401) {
          setClientData(null);
          void refreshSession();
        }
      })
      .finally(() => {
        if (active) setLoadingDashboard(false);
      });
    const interval = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      apiFetch<ClientDashboardPayload>(
        `/api/client/${encodeURIComponent(activeClientSlug)}/dashboard`,
      )
        .then((payload) => {
          if (!active) return;
          setClientData((prev) =>
            !prev || prev.client.lastUpdatedAt !== payload.client.lastUpdatedAt ? payload : prev,
          );
        })
        .catch(() => {
          // Ignore transient background refresh errors
        });
    }, 60_000);

    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [route.view, activeClientSlug, isClientAuthedForSlug, refreshSession]);

  const toggleTheme = useCallback(() => setIsDark((d) => !d), []);

  async function handleClientLogout() {
    try {
      await apiFetch('/api/auth/client/logout', { method: 'POST' });
    } catch {
      // Proceed to refresh session state even if network dropped
    }
    setClientData(null);
    setClientSyncNotice(null);
    await refreshSession();
  }

  async function handleClientSyncFromSheet() {
    if (!activeClientSlug || syncingClientSheet) return;
    setSyncingClientSheet(true);
    setClientSyncNotice(null);
    try {
      const res = await apiFetch<ClientDashboardPayload & { syncResult?: { message?: string } }>(
        `/api/client/${encodeURIComponent(activeClientSlug)}/sync`,
        { method: 'POST' },
      );
      const { syncResult, ...payload } = res;
      setClientData(payload);
      setClientSyncNotice({
        kind: 'ok',
        text: syncResult?.message || 'Dashboard updated from Google Sheet.',
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setClientData(null);
        void refreshSession();
        return;
      }
      setClientSyncNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to fetch latest data from the sheet.',
      });
    } finally {
      setSyncingClientSheet(false);
    }
  }

  async function handleAdminLogout() {
    try {
      await apiFetch('/api/auth/admin/logout', { method: 'POST' });
    } catch {
      // Proceed to refresh session state even if network dropped
    }
    await refreshSession();
  }

  if (sessionError && !session) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-[#F2F3F5] dark:bg-[#0B0D12]">
        <div className="card-surface w-full max-w-md p-8 text-center space-y-4">
          <h1 className="font-display text-2xl font-bold text-[#0B0D10] dark:text-white">
            Unable to connect to server
          </h1>
          <p className="text-sm text-[#5C6470] dark:text-[#9CA3AF] leading-relaxed">
            {sessionError} Make sure the application server is running and try again.
          </p>
          <button
            type="button"
            onClick={() => void refreshSession()}
            className="h-11 px-6 rounded-xl bg-[#0F1115] dark:bg-[#2563EB] text-white text-sm font-semibold hover:bg-[#232833] dark:hover:bg-[#1D4ED8] transition-colors cursor-pointer"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  const loadingSpinner = (
    <div className="min-h-screen flex items-center justify-center bg-[#F2F3F5] dark:bg-[#0B0D12]">
      <div className="h-8 w-8 rounded-full border-2 border-[#D1D5DB] border-t-[#2563EB] animate-spin" />
    </div>
  );

  if (!session) {
    return loadingSpinner;
  }

  if (route.view === 'admin') {
    if (!session.admin.authenticated) {
      return (
        <Suspense fallback={loadingSpinner}>
          <AdminAuthScreen
            setupRequired={session.adminSetupRequired}
            isDark={isDark}
            onToggleTheme={toggleTheme}
            onAuthenticated={() => void refreshSession()}
            onBackToClient={() => navigate(`/c/${session.defaultClientSlug}`)}
          />
        </Suspense>
      );
    }

    return (
      <Suspense fallback={loadingSpinner}>
        <AdminConsole
          adminEmail={session.admin.email}
          isDark={isDark}
          onToggleTheme={toggleTheme}
          onLogout={() => void handleAdminLogout()}
          onOpenClientPortal={(slug) => navigate(`/c/${slug}`)}
        />
      </Suspense>
    );
  }

  if (isClientAuthedForSlug) {
    if (loadingDashboard || !clientData) {
      return loadingSpinner;
    }
    return (
      <Suspense fallback={loadingSpinner}>
        <ClientDashboard
          data={clientData}
          isDark={isDark}
          onToggleTheme={toggleTheme}
          onLogout={() => void handleClientLogout()}
          onSyncFromSheet={() => void handleClientSyncFromSheet()}
          syncingFromSheet={syncingClientSheet}
          syncNotice={clientSyncNotice}
        />
      </Suspense>
    );
  }

  return (
    <ClientLoginScreen
      slug={activeClientSlug || session.defaultClientSlug}
      isDark={isDark}
      onToggleTheme={toggleTheme}
      onAuthenticated={() => void refreshSession()}
      onOpenAdmin={() => navigate('/admin')}
    />
  );
}
