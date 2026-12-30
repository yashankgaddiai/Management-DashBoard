import { useCallback, useEffect, useState } from 'react';
import {
  Eye,
  Film,
  History,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Upload,
  X,
  Copy,
  Check,
} from 'lucide-react';
import type {
  ClientRecord,
  DashboardSummary,
  ImportRecord,
  VideoRecord,
} from '../../shared/types.ts';
import { apiFetch } from '../lib/api.ts';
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
  const [client, setClient] = useState<ClientRecord | null>(null);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [videos, setVideos] = useState<VideoRecord[]>([]);
  const [sections, setSections] = useState<string[]>([]);
  const [imports, setImports] = useState<ImportRecord[]>([]);
  const [previewData, setPreviewData] = useState<ClientDashboardPayload | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);

  const loadAll = useCallback(async (archivedFlag = showArchived) => {
    setLoading(true);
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
    } finally {
      setLoading(false);
    }
  }, [showArchived]);

  useEffect(() => {
    void loadAll(showArchived);
  }, [loadAll, showArchived]);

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
        className={`fixed lg:sticky top-0 left-0 z-40 h-screen w-[256px] shrink-0 bg-white dark:bg-[#101319] border-r border-[#E5E7EB] dark:border-[#1E232D] flex flex-col transition-transform duration-200 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="h-16 px-5 flex items-center justify-between border-b border-[#ECEEF1] dark:border-[#1E232D]">
          <BrandMark label={client?.studioName || 'S Labs Studio'} logoUrl={client?.logoUrl} />
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close navigation"
            className="lg:hidden h-8 w-8 inline-flex items-center justify-center rounded-lg text-[#5C6470]"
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
                className={`w-full h-10 px-3 rounded-xl text-sm font-medium flex items-center gap-2.5 transition-colors cursor-pointer whitespace-nowrap ${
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

        <div className="p-4 border-t border-[#ECEEF1] dark:border-[#1E232D] space-y-3">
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
            className="w-full h-9 px-3 rounded-xl border border-[#E5E7EB] dark:border-[#262C3A] text-xs font-medium text-[#4B5563] dark:text-[#D1D5DB] hover:bg-[#F3F4F6] dark:hover:bg-[#1A1F29] flex items-center justify-center gap-2 cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 h-16 px-5 lg:px-8 bg-[#F2F3F5]/90 dark:bg-[#0B0D12]/90 backdrop-blur-md border-b border-[#E5E7EB]/80 dark:border-[#1E232D] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden h-9 w-9 inline-flex items-center justify-center rounded-xl border border-[#E5E7EB] dark:border-[#262C3A] bg-white dark:bg-[#13161D] cursor-pointer"
            >
              <Menu className="h-4 w-4" />
            </button>
            <h1 className="font-display text-xl lg:text-2xl font-bold tracking-tight text-[#0B0D10] dark:text-white truncate">
              {pageTitle}
            </h1>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {client && (
              <button
                type="button"
                onClick={handleCopyShareUrl}
                className="hidden sm:inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full border border-[#E5E7EB] dark:border-[#262C3A] bg-white dark:bg-[#13161D] text-xs font-medium text-[#0B0D10] dark:text-white hover:bg-[#F9FAFB] dark:hover:bg-[#1A1F29] cursor-pointer whitespace-nowrap"
              >
                {copiedShare ? <Check className="h-3.5 w-3.5 text-[#16A34A]" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedShare ? 'Link copied' : 'Copy Client URL'}</span>
              </button>
            )}
            <ThemeToggle isDark={isDark} onToggle={onToggleTheme} />
            <button
              type="button"
              onClick={() => setActiveTab('import')}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-[#0F1115] dark:bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#232833] dark:hover:bg-[#1D4ED8] cursor-pointer whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Import Sheet</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-5 lg:p-8 max-w-[1380px] w-full mx-auto">
          {loading && !summary ? (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              <div className="lg:col-span-2 h-[320px] rounded-2xl bg-white dark:bg-[#13161D] animate-pulse" />
              <div className="h-[320px] rounded-2xl bg-white dark:bg-[#13161D] animate-pulse" />
            </div>
          ) : activeTab === 'overview' && summary && client ? (
            <div className="space-y-6">
              {/* Top Bento Row — matches reference composition */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
                <div className="lg:col-span-2">
                  <DeliveryPipelineChart sections={summary.sectionBreakdown} />
                </div>
                <div>
                  <DeliveryBreakdownCard summary={summary} />
                </div>
              </div>

              {/* Bottom Bento Row */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
                <div className="lg:col-span-2 flex flex-col gap-5">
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
              <div className="card-surface p-6">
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
            <AdminImportTab onImportCommitted={() => void loadAll(showArchived)} />
          ) : activeTab === 'history' ? (
            <div className="card-surface overflow-hidden">
              <div className="overflow-x-auto">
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
              <div className="rounded-xl p-3.5 bg-[#EFF6FF] dark:bg-[#172554]/50 border border-[#BFDBFE] dark:border-[#1E3A8A] text-xs text-[#1E40AF] dark:text-[#93C5FD] flex items-center justify-between gap-3">
                <span>Live preview of the exact records visible to your authenticated client.</span>
                {client && (
                  <button
                    type="button"
                    onClick={() => onOpenClientPortal(client.slug)}
                    className="font-semibold underline cursor-pointer whitespace-nowrap"
                  >
                    Open client login page
                  </button>
                )}
              </div>
              <ClientDashboard data={previewData} previewMode />
            </div>
          ) : null}
        </main>
      </div>
    </div>
  );
}
