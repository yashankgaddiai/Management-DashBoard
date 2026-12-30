import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Eye,
  Film,
  History,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  RefreshCw,
  Upload,
  X,
  Copy,
  Check,
} from 'lucide-react';
import type {
  ClientRecord,
  DashboardSummary,
  ImportRecord,
  SheetSyncConfig,
  SheetSyncResult,
  VideoRecord,
} from '../../shared/types.ts';
import { apiFetch, ApiError } from '../lib/api.ts';
import { formatDateTime } from '../lib/format.ts';
import {
  DeliveryBreakdownCard,
  DeliveryPipelineChart,
  DeliverySpotlightCard,
  DotMetricCard,
} from './BentoCharts.tsx';
import { BrandMark, ThemeToggle } from './BrandMark.tsx';
import { ClientDashboard, type ClientDashboardPayload } from './ClientDashboard.tsx';
import { AdminAccessTab } from './admin/AdminAccessTab.tsx';
import { AdminImportTab } from './admin/AdminImportTab.tsx';
import { AdminVideosTab } from './admin/AdminVideosTab.tsx';

type AdminTab = 'overview' | 'videos' | 'import' | 'history' | 'access' | 'preview';

const NAV_ITEMS: Array<{ id: AdminTab; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'videos', label: 'Videos', icon: Film },
  { id: 'import', label: 'Import & Sync', icon: Upload },
  { id: 'history', label: 'Import History', icon: History },
  { id: 'access', label: 'Client Access', icon: KeyRound },
  { id: 'preview', label: 'Client Preview', icon: Eye },
];

interface AdminConsoleProps {
  adminEmail: string | null;
  isDark: boolean;
  onToggleTheme: () => void;
  onLogout: () => void;
  onOpenClientPortal: (slug: string) => void;
}

export function AdminConsole({
  adminEmail,
  isDark,
  onToggleTheme,
  onLogout,
  onOpenClientPortal,
}: AdminConsoleProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [client, setClient] = useState<ClientRecord | null>(null);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [videos, setVideos] = useState<VideoRecord[]>([]);
  const [sections, setSections] = useState<string[]>([]);
  const [imports, setImports] = useState<ImportRecord[]>([]);
  const [previewData, setPreviewData] = useState<ClientDashboardPayload | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);
  const [syncingNow, setSyncingNow] = useState(false);
  const [syncBanner, setSyncBanner] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const loadAll = useCallback(async (archivedFlag = showArchived) => {
    setLoading(true);
    setLoadError(null);
    try {
      const [overviewRes, videosRes, importsRes, previewRes] = await Promise.all([
        apiFetch<{
          client: ClientRecord;
          summary: DashboardSummary;
          recentImports: ImportRecord[];
        }>('/api/admin/overview'),
        apiFetch<{ videos: VideoRecord[]; sections: string[] }>(
          `/api/admin/videos?archived=${archivedFlag ? 'true' : 'false'}`,
        ),
        apiFetch<{ imports: ImportRecord[] }>('/api/admin/imports'),
        apiFetch<ClientDashboardPayload>('/api/admin/client-preview'),
      ]);
      setClient(overviewRes.client);
      setSummary(overviewRes.summary);
      setVideos(videosRes.videos);
      setSections(videosRes.sections);
      setImports(importsRes.imports);
      setPreviewData(previewRes);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Unable to load dashboard data.');
    } finally {
      setLoading(false);
    }
  }, [showArchived]);

  useEffect(() => {
    void loadAll(showArchived);
  }, [loadAll, showArchived]);

  // Silently check for server-side auto-sync updates while the admin console is visible
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      void apiFetch<{
        client: ClientRecord;
        summary: DashboardSummary;
      }>('/api/admin/overview')
        .then((res) => {
          setClient((prev) => {
            const changed =
              prev &&
              (prev.lastUpdatedAt !== res.client.lastUpdatedAt ||
                prev.syncConfig?.lastCheckedAt !== res.client.syncConfig?.lastCheckedAt);
            if (changed && prev.lastUpdatedAt !== res.client.lastUpdatedAt) {
              void loadAll(showArchived);
            }
            return res.client;
          });
          setSummary(res.summary);
        })
        .catch(() => {
          // Ignore transient poll errors
        });
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [loadAll, showArchived]);

  async function handleRunSyncNow() {
    if (!client?.syncConfig?.googleSheetUrl || syncingNow) return;
    setSyncingNow(true);
    setSyncBanner(null);
    try {
      const res = await apiFetch<{
        syncConfig: Omit<SheetSyncConfig, 'lastContentHash'>;
        result: SheetSyncResult;
      }>('/api/admin/sync/run', {
        method: 'POST',
        body: JSON.stringify({ force: false }),
      });
      setClient((prev) => (prev ? { ...prev, syncConfig: res.syncConfig } : prev));
      setSyncBanner({ kind: 'ok', text: res.result.message });
      if (res.result.changed) {
        await loadAll(showArchived);
      }
    } catch (err) {
      setSyncBanner({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to check Google Sheet.',
      });
    } finally {
      setSyncingNow(false);
    }
  }

  useEffect(() => {
    if (!sidebarOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSidebarOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [sidebarOpen]);

  async function handleCopyShareUrl() {
    if (!client) return;
    const url = `${window.location.origin}/c/${client.slug}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedShare(true);
      window.setTimeout(() => setCopiedShare(false), 1800);
    } catch {
      // ignore
    }
  }

  const pageTitle = NAV_ITEMS.find((i) => i.id === activeTab)?.label ?? 'Overview';

  const deliveryBuckets = summary?.sectionBreakdown.map((s) => s.delivered) ?? [];
  const completedBuckets = summary?.sectionBreakdown.map((s) => s.completed) ?? [];

  return (
    <div className="min-h-screen flex bg-[#F2F3F5] dark:bg-[#0B0D12]">
      {/* Mobile Sidebar Overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Responsive Sidebar */}
      <aside
        aria-label="Manager sidebar"
        className={`fixed lg:sticky top-0 left-0 z-40 h-dvh w-[264px] shrink-0 bg-white dark:bg-[#101319] border-r border-[#E5E7EB] dark:border-[#1E232D] flex flex-col transition-transform duration-200 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="h-14 sm:h-16 px-5 flex items-center justify-between border-b border-[#ECEEF1] dark:border-[#1E232D]">
          <BrandMark label={client?.studioName || 'S Labs Studio'} logoUrl={client?.logoUrl} />
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close navigation"
            className="lg:hidden h-10 w-10 inline-flex items-center justify-center rounded-xl text-[#5C6470] hover:bg-[#F3F4F6] dark:hover:bg-[#1A1F29] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto" aria-label="Manager navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setSidebarOpen(false);
                }}
                aria-current={active ? 'page' : undefined}
                className={`w-full h-11 lg:h-10 px-3 rounded-xl text-sm font-medium flex items-center gap-2.5 transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#0F1115] dark:bg-[#2563EB] text-white'
                    : 'text-[#4B5563] dark:text-[#9CA3AF] hover:bg-[#F3F4F6] dark:hover:bg-[#1A1F29] hover:text-[#0B0D10] dark:hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] lg:pb-4 border-t border-[#ECEEF1] dark:border-[#1E232D] space-y-3">
          {client && (
            <div className="text-xs">
              <p className="font-medium text-[#0B0D10] dark:text-white truncate">{client.name}</p>
              <p className="text-[#6B7280] dark:text-[#9CA3AF] truncate mt-0.5">
                {adminEmail || 'Manager'}
              </p>
            </div>
          )}
          <button
            type="button"
            onClick={onLogout}
            className="w-full h-11 lg:h-9 px-3 rounded-xl border border-[#E5E7EB] dark:border-[#262C3A] text-xs font-medium text-[#4B5563] dark:text-[#D1D5DB] hover:bg-[#F3F4F6] dark:hover:bg-[#1A1F29] flex items-center justify-center gap-2 cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 h-14 sm:h-16 px-4 sm:px-5 lg:px-8 bg-[#F2F3F5]/90 dark:bg-[#0B0D12]/90 backdrop-blur-md border-b border-[#E5E7EB]/80 dark:border-[#1E232D] flex items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden h-10 w-10 inline-flex items-center justify-center rounded-xl border border-[#E5E7EB] dark:border-[#262C3A] bg-white dark:bg-[#13161D] cursor-pointer shrink-0"
            >
              <Menu className="h-4 w-4" />
            </button>
            <h1 className="font-display text-lg sm:text-xl lg:text-2xl font-bold tracking-tight text-[#0B0D10] dark:text-white truncate">
              {pageTitle}
            </h1>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {client && (
              <button
                type="button"
                onClick={handleCopyShareUrl}
                aria-label={copiedShare ? 'Client link copied' : 'Copy Client URL'}
                className="hidden sm:inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full border border-[#E5E7EB] dark:border-[#262C3A] bg-white dark:bg-[#13161D] text-xs font-medium text-[#0B0D10] dark:text-white hover:bg-[#F9FAFB] dark:hover:bg-[#1A1F29] cursor-pointer whitespace-nowrap"
              >
                {copiedShare ? <Check className="h-3.5 w-3.5 text-[#16A34A]" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedShare ? 'Link copied' : 'Copy Client URL'}</span>
              </button>
            )}
            <ThemeToggle isDark={isDark} onToggle={onToggleTheme} />
            {client?.syncConfig?.googleSheetUrl && (
              <button
                type="button"
                onClick={() => void handleRunSyncNow()}
                disabled={syncingNow}
                aria-label="Update from Sheet"
                className="inline-flex items-center justify-center gap-1.5 h-10 w-10 sm:w-auto sm:h-9 sm:px-3.5 rounded-full border border-[#E5E7EB] dark:border-[#262C3A] bg-white dark:bg-[#13161D] text-xs font-semibold text-[#0B0D10] dark:text-white hover:bg-[#F9FAFB] dark:hover:bg-[#1A1F29] cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingNow ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">
                  {syncingNow ? 'Updating…' : 'Update from Sheet'}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setActiveTab('import')}
              aria-label="Import Sheet"
              className="inline-flex items-center justify-center gap-1.5 h-10 w-10 sm:w-auto sm:h-9 sm:px-4 rounded-full bg-[#0F1115] dark:bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#232833] dark:hover:bg-[#1D4ED8] cursor-pointer whitespace-nowrap shrink-0"
            >
              <Upload className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Import Sheet</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-5 lg:p-8 pb-[calc(5.5rem+env(safe-area-inset-bottom))] lg:pb-8 max-w-[1380px] w-full mx-auto">
          {loadError && (
            <div
              role="alert"
              className="mb-5 rounded-2xl p-4 bg-[#FEF2F2] dark:bg-[#291114] border border-[#FECACA] dark:border-[#7F1D1D] text-sm text-[#991B1B] dark:text-[#FCA5A5] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                <span>{loadError}</span>
              </div>
              <button
                type="button"
                onClick={() => void loadAll(showArchived)}
                className="self-start sm:self-auto h-9 px-3.5 rounded-xl bg-[#991B1B] dark:bg-[#DC2626] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                Retry
              </button>
            </div>
          )}

          {loading && !summary ? (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-5">
              <div className="lg:col-span-2 h-[300px] sm:h-[320px] rounded-2xl bg-white dark:bg-[#13161D] animate-pulse" />
              <div className="h-[260px] sm:h-[320px] rounded-2xl bg-white dark:bg-[#13161D] animate-pulse" />
            </div>
          ) : activeTab === 'overview' && summary && client ? (
            <div className="space-y-5 sm:space-y-6">
              {/* Connected Google Sheet Auto-Sync Bar */}
              <div className="card-surface p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-xs">
                    <span className="font-semibold text-[#0B0D10] dark:text-white">
                      Google Sheet Sync
                    </span>
                    <span className="text-[#9CA3AF]">·</span>
                    <span
                      className={
                        client.syncConfig?.googleSheetUrl
                          ? client.syncConfig.autoSyncEnabled
                            ? 'text-[#15803D] dark:text-[#4ADE80] font-medium'
                            : 'text-[#5C6470] dark:text-[#9CA3AF] font-medium'
                          : 'text-[#6B7280] dark:text-[#9CA3AF]'
                      }
                    >
                      {client.syncConfig?.googleSheetUrl
                        ? client.syncConfig.autoSyncEnabled
                          ? `Auto-checking every ${client.syncConfig.intervalMinutes} min`
                          : 'Connected (manual check)'
                        : 'No sheet connected yet'}
                    </span>
                  </div>
                  <p
                    className={`text-xs font-mono tabular-nums truncate ${
                      syncBanner?.kind === 'error' ||
                      (!syncBanner && client.syncConfig?.lastStatus === 'error')
                        ? 'text-[#DC2626] dark:text-[#F87171]'
                        : 'text-[#5C6470] dark:text-[#9CA3AF]'
                    }`}
                  >
                    {syncBanner
                      ? syncBanner.text
                      : client.syncConfig?.lastCheckedAt
                        ? `Last checked ${formatDateTime(client.syncConfig.lastCheckedAt)}${client.syncConfig.lastMessage ? ` · ${client.syncConfig.lastMessage}` : ''}`
                        : 'Connect a Google Sheets URL in Import & Sync to automatically update this dashboard.'}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {client.syncConfig?.googleSheetUrl ? (
                    <button
                      type="button"
                      onClick={() => void handleRunSyncNow()}
                      disabled={syncingNow}
                      className="h-10 sm:h-9 px-3.5 rounded-xl bg-[#0F1115] dark:bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#232833] dark:hover:bg-[#1D4ED8] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${syncingNow ? 'animate-spin' : ''}`} />
                      <span>{syncingNow ? 'Checking…' : 'Check & Update Now'}</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setActiveTab('import')}
                    className="h-10 sm:h-9 px-3.5 rounded-xl border border-[#E5E7EB] dark:border-[#262C3A] bg-white dark:bg-[#13161D] text-xs font-medium text-[#0B0D10] dark:text-white hover:bg-[#F9FAFB] dark:hover:bg-[#1A1F29] cursor-pointer whitespace-nowrap"
                  >
                    {client.syncConfig?.googleSheetUrl ? 'Settings' : 'Connect Sheet'}
                  </button>
                </div>
              </div>

              {/* Top Bento Row — matches reference composition */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6 items-stretch">
                <div className="lg:col-span-2 min-w-0">
                  <DeliveryPipelineChart sections={summary.sectionBreakdown} />
                </div>
                <div className="min-w-0">
                  <DeliveryBreakdownCard summary={summary} />
                </div>
              </div>

              {/* Bottom Bento Row */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6 items-stretch">
                <div className="lg:col-span-2 flex flex-col gap-4 sm:gap-5 min-w-0">
                  <DotMetricCard
                    title="Delivered to Client"
                    value={summary.delivered}
                    subLabel="Client Visible"
                    subValue={`${summary.visibleToClient} total`}
                    accent="emerald"
                    buckets={deliveryBuckets.length > 0 ? deliveryBuckets : [0, 0, 0]}
                  />
                  <DotMetricCard
                    title="Completed Masters"
                    value={summary.completed}
                    subLabel="Total Changes"
                    subValue={`${summary.totalChangeRequests} CR`}
                    accent="blue"
                    buckets={completedBuckets.length > 0 ? completedBuckets : [0, 0, 0]}
                  />
                </div>
                <DeliverySpotlightCard summary={summary} />
              </div>

              {/* Sync Status & Recent Imports */}
              <div className="card-surface p-4 sm:p-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
                  <div>
                    <h2 className="font-display text-base font-semibold text-[#0B0D10] dark:text-white">
                      Recent Synchronization Activity
                    </h2>
                    <p className="text-xs text-[#5C6470] dark:text-[#9CA3AF] mt-0.5 font-mono tabular-nums">
                      Last import: {formatDateTime(summary.lastImportAt)} · {summary.lastImportStatus}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('history')}
                    className="text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer self-start sm:self-auto"
                  >
                    View all history
                  </button>
                </div>

                {imports.length === 0 ? (
                  <p className="text-xs text-[#5C6470] dark:text-[#9CA3AF]">
                    No spreadsheet imports recorded yet.
                  </p>
                ) : (
                  <div className="divide-y divide-[#ECEEF1] dark:divide-[#232833] text-xs">
                    {imports.slice(0, 4).map((imp) => (
                      <div key={imp.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <span className="font-medium text-[#0B0D10] dark:text-white">
                            {imp.sourceName}
                          </span>
                          <span className="text-[#5C6470] dark:text-[#9CA3AF] ml-2">
                            {imp.mode} · {imp.importedRows} imported · {imp.skippedRows} skipped
                          </span>
                        </div>
                        <span className="font-mono tabular-nums text-[#6B7280] dark:text-[#9CA3AF]">
                          {formatDateTime(imp.importedAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : activeTab === 'videos' ? (
            <AdminVideosTab
              videos={videos}
              sections={sections}
              showArchived={showArchived}
              onToggleArchived={setShowArchived}
              onChanged={() => void loadAll(showArchived)}
            />
          ) : activeTab === 'import' ? (
            <AdminImportTab
              initialSyncConfig={client?.syncConfig}
              onImportCommitted={() => void loadAll(showArchived)}
              onSyncConfigUpdated={(nextCfg) =>
                setClient((prev) => (prev ? { ...prev, syncConfig: nextCfg } : prev))
              }
            />
          ) : activeTab === 'history' ? (
            <div className="card-surface overflow-hidden">
              {/* Mobile History Cards */}
              <div className="md:hidden divide-y divide-[#ECEEF1] dark:divide-[#232833]">
                {imports.length === 0 ? (
                  <p className="py-10 text-center text-xs text-[#5C6470] dark:text-[#9CA3AF]">
                    No import records yet.
                  </p>
                ) : (
                  imports.map((imp) => (
                    <div key={imp.id} className="p-4 space-y-2 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-semibold text-[#0B0D10] dark:text-white leading-snug">
                          {imp.sourceName}
                        </span>
                        <span className="font-mono tabular-nums text-[11px] text-[#6B7280] dark:text-[#9CA3AF] shrink-0">
                          {imp.mode}
                        </span>
                      </div>
                      <p className="font-mono tabular-nums text-[11px] text-[#5C6470] dark:text-[#9CA3AF]">
                        {formatDateTime(imp.importedAt)} · {imp.sourceType.replace('_', ' ')}
                      </p>
                      <div className="grid grid-cols-4 gap-2 pt-1 font-mono tabular-nums text-[11px]">
                        <div>
                          <span className="block text-[#6B7280] dark:text-[#9CA3AF]">Imported</span>
                          <span className="font-semibold text-[#15803D] dark:text-[#4ADE80]">{imp.importedRows}</span>
                        </div>
                        <div>
                          <span className="block text-[#6B7280] dark:text-[#9CA3AF]">Skipped</span>
                          <span className="font-semibold text-[#0B0D10] dark:text-white">{imp.skippedRows}</span>
                        </div>
                        <div>
                          <span className="block text-[#6B7280] dark:text-[#9CA3AF]">Dupes</span>
                          <span className="font-semibold text-[#B45309] dark:text-[#FBBF24]">{imp.duplicatesFound}</span>
                        </div>
                        <div>
                          <span className="block text-[#6B7280] dark:text-[#9CA3AF]">Missing</span>
                          <span className="font-semibold text-[#5C6470] dark:text-[#9CA3AF]">{imp.missingLinks}</span>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Tablet / Desktop History Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-[#F9FAFB] dark:bg-[#171B24] border-b border-[#ECEEF1] dark:border-[#232833] text-xs font-medium text-[#5C6470] dark:text-[#9CA3AF]">
                      <th className="py-3 px-4">Timestamp</th>
                      <th className="py-3 px-4">Source</th>
                      <th className="py-3 px-4">Type</th>
                      <th className="py-3 px-4">Mode</th>
                      <th className="py-3 px-4 text-right">Imported</th>
                      <th className="py-3 px-4 text-right">Skipped</th>
                      <th className="py-3 px-4 text-right">Duplicates</th>
                      <th className="py-3 px-4 text-right">Missing Links</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ECEEF1] dark:divide-[#232833] text-xs">
                    {imports.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-10 text-center text-[#5C6470] dark:text-[#9CA3AF]">
                          No import records yet.
                        </td>
                      </tr>
                    ) : (
                      imports.map((imp) => (
                        <tr key={imp.id} className="hover:bg-[#F9FAFB] dark:hover:bg-[#171B24]/50">
                          <td className="py-3 px-4 font-mono tabular-nums text-[#5C6470] dark:text-[#9CA3AF] whitespace-nowrap">
                            {formatDateTime(imp.importedAt)}
                          </td>
                          <td className="py-3 px-4 font-medium text-[#0B0D10] dark:text-white">
                            {imp.sourceName}
                          </td>
                          <td className="py-3 px-4 text-[#5C6470] dark:text-[#9CA3AF] whitespace-nowrap">
                            {imp.sourceType.replace('_', ' ')}
                          </td>
                          <td className="py-3 px-4 text-[#5C6470] dark:text-[#9CA3AF] capitalize">
                            {imp.mode}
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-right text-[#15803D] dark:text-[#4ADE80] font-semibold">
                            {imp.importedRows}
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-right text-[#0B0D10] dark:text-white">
                            {imp.skippedRows}
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-right text-[#B45309] dark:text-[#FBBF24]">
                            {imp.duplicatesFound}
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-right text-[#5C6470] dark:text-[#9CA3AF]">
                            {imp.missingLinks}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : activeTab === 'access' && client ? (
            <AdminAccessTab
              client={client}
              onUpdated={(updated) => {
                setClient(updated);
                void loadAll(showArchived);
              }}
              onOpenClientPortal={onOpenClientPortal}
            />
          ) : activeTab === 'preview' && previewData ? (
            <div className="space-y-4">
              <div className="rounded-xl p-3.5 bg-[#EFF6FF] dark:bg-[#172554]/50 border border-[#BFDBFE] dark:border-[#1E3A8A] text-xs text-[#1E40AF] dark:text-[#93C5FD] flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3">
                <span>Live preview of the exact records visible to your authenticated client.</span>
                {client && (
                  <button
                    type="button"
                    onClick={() => onOpenClientPortal(client.slug)}
                    className="self-start sm:self-auto font-semibold underline cursor-pointer whitespace-nowrap"
                  >
                    Open client login page
                  </button>
                )}
              </div>
              <ClientDashboard data={previewData} previewMode />
            </div>
          ) : null}
        </main>

        {/* Compact Mobile Bottom Navigation Bar (56px + safe area) */}
        <nav
          aria-label="Quick navigation"
          className="lg:hidden fixed bottom-0 inset-x-0 z-20 bg-white/95 dark:bg-[#101319]/95 backdrop-blur-md border-t border-[#E5E7EB] dark:border-[#1E232D] pb-[env(safe-area-inset-bottom)]"
        >
          <div className="grid grid-cols-5 h-14">
            {([
              { id: 'overview', label: 'Overview', icon: LayoutDashboard },
              { id: 'videos', label: 'Videos', icon: Film },
              { id: 'import', label: 'Import', icon: Upload },
              { id: 'access', label: 'Access', icon: KeyRound },
            ] as const).map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    active
                      ? 'text-[#0B0D10] dark:text-[#60A5FA]'
                      : 'text-[#6B7280] dark:text-[#9CA3AF]'
                  }`}
                >
                  <Icon className={`h-4 w-4 ${active ? 'stroke-[2.25]' : ''}`} />
                  <span>{item.label}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="More navigation options"
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                activeTab === 'history' || activeTab === 'preview'
                  ? 'text-[#0B0D10] dark:text-[#60A5FA]'
                  : 'text-[#6B7280] dark:text-[#9CA3AF]'
              }`}
            >
              <Menu className="h-4 w-4" />
              <span>More</span>
            </button>
          </div>
        </nav>
      </div>
    </div>
  );
}
