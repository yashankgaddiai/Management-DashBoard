import { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Film,
  LayoutGrid,
  List,
  LogOut,
  RefreshCw,
  Search,
  Clock,
  MessageSquare,
} from 'lucide-react';
import type { PublicClientVideo } from '../../shared/types.ts';
import {
  formatDateTime,
  formatShortDate,
  getStatusColorClass,
  getStatusDotColor,
  getVideoHostLabel,
  isValidSafeUrl,
} from '../lib/format.ts';
import { BrandMark, ThemeToggle } from './BrandMark.tsx';

export interface ClientDashboardPayload {
  client: {
    name: string;
    studioName: string;
    slug: string;
    logoUrl: string | null;
    lastUpdatedAt: string;
    contactMessage: string;
    sheetConnected?: boolean;
  };
  summary: {
    totalVideos: number;
    delivered: number;
    completed: number;
    totalChangeRequests: number;
    latestDeliveryDate: string | null;
    sections: string[];
  };
  videos: PublicClientVideo[];
}

interface ClientDashboardProps {
  data: ClientDashboardPayload;
  isDark?: boolean;
  onToggleTheme?: () => void;
  onLogout?: () => void;
  onSyncFromSheet?: () => void;
  syncingFromSheet?: boolean;
  syncNotice?: { kind: 'ok' | 'error'; text: string } | null;
  previewMode?: boolean;
}

type SortOption = 'sheet' | 'newest' | 'oldest' | 'name' | 'changes';

export function ClientDashboard({
  data,
  isDark = false,
  onToggleTheme,
  onLogout,
  onSyncFromSheet,
  syncingFromSheet = false,
  syncNotice = null,
  previewMode = false,
}: ClientDashboardProps) {
  const [search, setSearch] = useState('');
  const [sectionFilter, setSectionFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'Delivered' | 'Completed'>('all');
  const [sortBy, setSortBy] = useState<SortOption>('sheet');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const filteredVideos = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = data.videos.filter((v) => {
      if (sectionFilter !== 'all' && v.section !== sectionFilter) return false;
      if (statusFilter !== 'all' && v.status !== statusFilter) return false;
      if (q) {
        const hay = `${v.videoName} ${v.section} ${v.serialNumber} ${v.clientSuggestions ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortBy === 'sheet') {
        const serialA = Number.parseInt(a.serialNumber, 10);
        const serialB = Number.parseInt(b.serialNumber, 10);
        if (!Number.isNaN(serialA) && !Number.isNaN(serialB) && serialA !== serialB) {
          return serialA - serialB;
        }
        return a.serialNumber.localeCompare(b.serialNumber);
      }
      if (sortBy === 'name') return a.videoName.localeCompare(b.videoName);
      if (sortBy === 'changes') return (b.totalChanges ?? 0) - (a.totalChanges ?? 0);
      const dateA = a.deliveryDate ? Date.parse(a.deliveryDate) : 0;
      const dateB = b.deliveryDate ? Date.parse(b.deliveryDate) : 0;
      if (dateA !== dateB) {
        return sortBy === 'newest' ? dateB - dateA : dateA - dateB;
      }
      const serialA = Number.parseInt(a.serialNumber, 10) || 0;
      const serialB = Number.parseInt(b.serialNumber, 10) || 0;
      return sortBy === 'newest' ? serialB - serialA : serialA - serialB;
    });
    return sorted;
  }, [data.videos, search, sectionFilter, statusFilter, sortBy]);

  const sectionCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const v of data.videos) {
      counts.set(v.section, (counts.get(v.section) ?? 0) + 1);
    }
    return counts;
  }, [data.videos]);

  // Segregate filtered videos strictly according to the spreadsheet section order
  const groupedSections = useMemo(() => {
    const buckets = new Map<string, PublicClientVideo[]>();
    for (const sec of data.summary.sections) {
      buckets.set(sec, []);
    }
    for (const video of filteredVideos) {
      const list = buckets.get(video.section);
      if (list) {
        list.push(video);
      } else {
        buckets.set(video.section, [video]);
      }
    }
    return Array.from(buckets.entries())
      .filter(([, items]) => items.length > 0)
      .map(([section, items]) => {
        const delivered = items.filter((v) => v.status === 'Delivered').length;
        const completed = items.filter((v) => v.status === 'Completed').length;
        const pendingLinks = items.filter((v) => !isValidSafeUrl(v.videoUrl)).length;
        const changes = items.reduce((acc, v) => acc + (v.totalChanges ?? 0), 0);
        return { section, items, delivered, completed, pendingLinks, changes };
      });
  }, [data.summary.sections, filteredVideos]);

  async function handleCopyLink(video: PublicClientVideo) {
    if (!isValidSafeUrl(video.videoUrl)) return;
    try {
      await navigator.clipboard.writeText(video.videoUrl);
      setCopiedId(video.id);
      window.setTimeout(() => setCopiedId((prev) => (prev === video.id ? null : prev)), 1800);
    } catch {
      // Clipboard unavailable in restricted context
    }
  }

  const readyRatio =
    data.summary.totalVideos > 0
      ? Math.round((data.summary.delivered / data.summary.totalVideos) * 100)
      : 0;

  return (
    <div className={previewMode ? '' : 'min-h-screen bg-[#F2F3F5] dark:bg-[#0B0D12]'}>
      {!previewMode && (
        <header className="sticky top-0 z-20 bg-[#F2F3F5]/90 dark:bg-[#0B0D12]/90 backdrop-blur-md border-b border-[#E5E7EB]/80 dark:border-[#1E232D]">
          <div className="max-w-[1320px] mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-3 sm:gap-6">
            <div className="min-w-0">
              <BrandMark label={data.client.studioName} logoUrl={data.client.logoUrl} />
            </div>
            <div className="flex items-center gap-2 sm:gap-3 shrink-0">
              {onToggleTheme && <ThemeToggle isDark={isDark} onToggle={onToggleTheme} />}
              {onLogout && (
                <button
                  type="button"
                  onClick={onLogout}
                  className="inline-flex items-center gap-1.5 sm:gap-2 h-10 sm:h-9 px-3 sm:px-4 rounded-full bg-[#0F1115] dark:bg-[#1E232E] text-white text-xs font-semibold hover:bg-[#232833] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Log out</span>
                </button>
              )}
            </div>
          </div>
        </header>
      )}

      <main className={previewMode ? 'space-y-6' : 'max-w-[1320px] mx-auto px-4 sm:px-6 py-5 sm:py-8 space-y-6 sm:space-y-8'}>
        {/* Editorial Title Row */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-[#5C6470] dark:text-[#9CA3AF]">
              {data.client.studioName} · Private Delivery Portal
            </p>
            <h1 className="font-display text-2xl sm:text-4xl font-bold tracking-tight text-[#0B0D10] dark:text-white mt-1 [text-wrap:balance]">
              {data.client.name} Video Deliveries
            </h1>
          </div>
          <div className="flex flex-col sm:items-end gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <div className="text-xs text-[#5C6470] dark:text-[#9CA3AF] font-mono tabular-nums">
                Last updated {formatDateTime(data.client.lastUpdatedAt)}
              </div>
              {!previewMode && data.client.sheetConnected && onSyncFromSheet && (
                <button
                  type="button"
                  onClick={onSyncFromSheet}
                  disabled={syncingFromSheet}
                  className="h-9 px-3.5 rounded-xl bg-[#0F1115] dark:bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#232833] dark:hover:bg-[#1D4ED8] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncingFromSheet ? 'animate-spin' : ''}`} />
                  <span>{syncingFromSheet ? 'Updating…' : 'Update from Sheet'}</span>
                </button>
              )}
            </div>
            {syncNotice && (
              <p
                className={`text-xs ${
                  syncNotice.kind === 'error'
                    ? 'text-[#DC2626] dark:text-[#F87171]'
                    : 'text-[#15803D] dark:text-[#4ADE80]'
                }`}
              >
                {syncNotice.text}
              </p>
            )}
          </div>
        </div>

        {/* Summary Cards — Bento style */}
        <section
          aria-label="Delivery summary"
          className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4"
        >
          <div className="card-surface p-4 sm:p-5">
            <p className="text-xs font-medium text-[#5C6470] dark:text-[#9CA3AF]">Total Videos</p>
            <p className="font-display text-2xl sm:text-3xl font-bold tabular-nums text-[#0B0D10] dark:text-white mt-2">
              {data.summary.totalVideos}
            </p>
            <div className="h-1.5 w-full rounded-full bg-[#F3F4F6] dark:bg-[#1E222D] mt-3 sm:mt-4 overflow-hidden">
              <div className="h-full w-full hatch-blue rounded-full" />
            </div>
          </div>

          <div className="card-surface p-4 sm:p-5">
            <p className="text-xs font-medium text-[#5C6470] dark:text-[#9CA3AF]">Delivered</p>
            <p className="font-display text-2xl sm:text-3xl font-bold tabular-nums text-[#0B0D10] dark:text-white mt-2">
              {data.summary.delivered}
            </p>
            <div className="h-1.5 w-full rounded-full bg-[#F3F4F6] dark:bg-[#1E222D] mt-3 sm:mt-4 overflow-hidden">
              <div
                className="h-full hatch-emerald rounded-full"
                style={{ width: `${Math.max(data.summary.delivered > 0 ? 12 : 0, readyRatio)}%` }}
              />
            </div>
          </div>

          <div className="card-surface p-4 sm:p-5">
            <p className="text-xs font-medium text-[#5C6470] dark:text-[#9CA3AF]">Completed</p>
            <p className="font-display text-2xl sm:text-3xl font-bold tabular-nums text-[#0B0D10] dark:text-white mt-2">
              {data.summary.completed}
            </p>
            <p className="text-xs text-[#1D4ED8] dark:text-[#60A5FA] mt-2.5 sm:mt-3 font-medium">
              Approved masters
            </p>
          </div>

          <div className="card-surface p-4 sm:p-5">
            <p className="text-xs font-medium text-[#5C6470] dark:text-[#9CA3AF]">Change Requests</p>
            <p className="font-display text-2xl sm:text-3xl font-bold tabular-nums text-[#0B0D10] dark:text-white mt-2">
              {data.summary.totalChangeRequests}
            </p>
            <p className="text-xs text-[#5C6470] dark:text-[#9CA3AF] mt-2.5 sm:mt-3">Total logged revisions</p>
          </div>

          <div className="card-surface p-4 sm:p-5 col-span-2 sm:col-span-1">
            <p className="text-xs font-medium text-[#5C6470] dark:text-[#9CA3AF]">Latest Delivery</p>
            <p className="font-display text-xl sm:text-2xl font-bold tabular-nums text-[#0B0D10] dark:text-white mt-2 sm:mt-2.5">
              {formatShortDate(data.summary.latestDeliveryDate)}
            </p>
            <p className="text-xs text-[#5C6470] dark:text-[#9CA3AF] mt-2.5 sm:mt-3">
              {data.summary.sections.length} section{data.summary.sections.length === 1 ? '' : 's'}
            </p>
          </div>
        </section>

        {/* Controls Bar */}
        <section className="card-surface p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1 min-w-0">
            <div className="relative flex-1 sm:max-w-sm">
              <Search className="h-4 w-4 text-[#9CA3AF] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by video name…"
                aria-label="Search videos by name"
                className="w-full h-11 sm:h-10 pl-10 pr-4 rounded-xl border border-[#E5E7EB] dark:border-[#262C3A] bg-[#F9FAFB] dark:bg-[#0E1117] text-base sm:text-sm text-[#0B0D10] dark:text-white placeholder:text-[#9CA3AF] focus:bg-white dark:focus:bg-[#13161D] transition-colors"
              />
            </div>

            <div className="grid grid-cols-2 sm:flex sm:items-center gap-2.5 sm:gap-3">
              <select
                value={sectionFilter}
                onChange={(e) => setSectionFilter(e.target.value)}
                aria-label="Filter by delivery period or section"
                className="w-full sm:w-auto h-11 sm:h-10 px-3 rounded-xl border border-[#E5E7EB] dark:border-[#262C3A] bg-[#F9FAFB] dark:bg-[#0E1117] text-sm text-[#0B0D10] dark:text-white cursor-pointer truncate"
              >
                <option value="all">All Sections</option>
                {data.summary.sections.map((sec) => (
                  <option key={sec} value={sec}>
                    {sec}
                  </option>
                ))}
              </select>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortOption)}
                aria-label="Sort videos"
                className="sm:hidden w-full h-11 px-3 rounded-xl border border-[#E5E7EB] dark:border-[#262C3A] bg-[#F9FAFB] dark:bg-[#0E1117] text-sm text-[#0B0D10] dark:text-white cursor-pointer"
              >
                <option value="sheet">Sheet Order</option>
                <option value="newest">Newest</option>
                <option value="oldest">Oldest</option>
                <option value="name">Name (A–Z)</option>
                <option value="changes">Most Changes</option>
              </select>
            </div>
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-2.5 sm:gap-3 shrink-0">
            <div className="inline-flex flex-1 sm:flex-none items-center p-1 rounded-xl bg-[#F3F4F6] dark:bg-[#1A1F29]">
              {(['all', 'Delivered', 'Completed'] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setStatusFilter(status)}
                  className={`flex-1 sm:flex-none min-h-[36px] sm:min-h-0 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    statusFilter === status
                      ? 'bg-[#0F1115] dark:bg-[#2563EB] text-white'
                      : 'text-[#4B5563] dark:text-[#9CA3AF] hover:text-[#0B0D10] dark:hover:text-white'
                  }`}
                >
                  {status === 'all' ? 'All' : status}
                </button>
              ))}
            </div>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              aria-label="Sort videos"
              className="hidden sm:block h-10 px-3 rounded-xl border border-[#E5E7EB] dark:border-[#262C3A] bg-[#F9FAFB] dark:bg-[#0E1117] text-sm text-[#0B0D10] dark:text-white cursor-pointer"
            >
              <option value="sheet">Sort: Sheet Order</option>
              <option value="newest">Sort: Newest</option>
              <option value="oldest">Sort: Oldest</option>
              <option value="name">Sort: Name (A–Z)</option>
              <option value="changes">Sort: Most Changes</option>
            </select>

            <div className="inline-flex items-center p-1 rounded-xl bg-[#F3F4F6] dark:bg-[#1A1F29] shrink-0">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                aria-label="Grid view"
                aria-pressed={viewMode === 'grid'}
                className={`h-9 w-9 sm:h-8 sm:w-8 inline-flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                  viewMode === 'grid'
                    ? 'bg-white dark:bg-[#262C3A] text-[#0B0D10] dark:text-white shadow-sm'
                    : 'text-[#6B7280] hover:text-[#0B0D10] dark:hover:text-white'
                }`}
              >
                <LayoutGrid className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                aria-label="List view"
                aria-pressed={viewMode === 'list'}
                className={`h-9 w-9 sm:h-8 sm:w-8 inline-flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                  viewMode === 'list'
                    ? 'bg-white dark:bg-[#262C3A] text-[#0B0D10] dark:text-white shadow-sm'
                    : 'text-[#6B7280] hover:text-[#0B0D10] dark:hover:text-white'
                }`}
              >
                <List className="h-4 w-4" />
              </button>
            </div>
          </div>
        </section>

        {/* Spreadsheet Section Tabs — single-row horizontal scroll on mobile */}
        {data.summary.sections.length > 1 && (
          <nav
            aria-label="Spreadsheet sections"
            className="flex flex-nowrap sm:flex-wrap items-center gap-2 overflow-x-auto no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0 snap-x"
          >
            <button
              type="button"
              onClick={() => setSectionFilter('all')}
              className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-medium transition-colors whitespace-nowrap shrink-0 snap-start cursor-pointer ${
                sectionFilter === 'all'
                  ? 'bg-[#0F1115] dark:bg-[#2563EB] text-white'
                  : 'bg-white dark:bg-[#13161D] border border-[#E5E7EB] dark:border-[#232833] text-[#4B5563] dark:text-[#9CA3AF] hover:text-[#0B0D10] dark:hover:text-white'
              }`}
            >
              All Sections ({data.videos.length})
            </button>
            {data.summary.sections.map((sec) => (
              <button
                key={sec}
                type="button"
                onClick={() => setSectionFilter(sec)}
                className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-medium transition-colors whitespace-nowrap shrink-0 snap-start cursor-pointer ${
                  sectionFilter === sec
                    ? 'bg-[#0F1115] dark:bg-[#2563EB] text-white'
                    : 'bg-white dark:bg-[#13161D] border border-[#E5E7EB] dark:border-[#232833] text-[#4B5563] dark:text-[#9CA3AF] hover:text-[#0B0D10] dark:hover:text-white'
                }`}
              >
                {sec} ({sectionCounts.get(sec) ?? 0})
              </button>
            ))}
          </nav>
        )}

        {/* Results Count */}
        <div className="flex items-center justify-between text-xs text-[#5C6470] dark:text-[#9CA3AF]">
          <span className="font-mono tabular-nums">
            Showing {filteredVideos.length} of {data.videos.length} videos across {groupedSections.length} section{groupedSections.length === 1 ? '' : 's'}
          </span>
        </div>

        {/* Empty State */}
        {filteredVideos.length === 0 ? (
          <div className="card-surface p-12 text-center">
            <Film className="h-8 w-8 text-[#9CA3AF] mx-auto mb-3" />
            <h2 className="font-display text-lg font-semibold text-[#0B0D10] dark:text-white">
              No matching videos
            </h2>
            <p className="text-sm text-[#5C6470] dark:text-[#9CA3AF] mt-1">
              Try adjusting your search query, section filter, or status toggle.
            </p>
            {(search || sectionFilter !== 'all' || statusFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setSectionFilter('all');
                  setStatusFilter('all');
                }}
                className="mt-4 px-4 py-2 rounded-xl bg-[#0F1115] dark:bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
              >
                Clear filters
              </button>
            )}
          </div>
        ) : viewMode === 'grid' ? (
          <div className="space-y-10">
            {groupedSections.map((group) => (
              <section key={group.section} aria-label={group.section} className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 pb-3 border-b border-[#E5E7EB] dark:border-[#232833]">
                  <h2 className="font-display text-xl font-bold tracking-tight text-[#0B0D10] dark:text-white">
                    {group.section}
                  </h2>
                  <p className="text-xs text-[#5C6470] dark:text-[#9CA3AF] font-mono tabular-nums">
                    {group.items.length} video{group.items.length === 1 ? '' : 's'}
                    {group.delivered > 0 ? ` · ${group.delivered} delivered` : ''}
                    {group.completed > 0 ? ` · ${group.completed} completed` : ''}
                    {group.changes > 0 ? ` · ${group.changes} changes` : ''}
                    {group.pendingLinks > 0 ? ` · ${group.pendingLinks} link pending` : ''}
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
                  {group.items.map((video) => {
                    const hasLink = isValidSafeUrl(video.videoUrl);
                    return (
                      <article
                        key={video.id}
                        className="card-surface overflow-hidden flex flex-col justify-between group transition-shadow hover:shadow-[0_6px_20px_rgba(11,13,16,0.06)]"
                      >
                        <div>
                          {/* Neutral Editorial Video Frame */}
                          <div className="relative h-32 sm:h-36 bg-[#F8F9FB] dark:bg-[#181C26] border-b border-[#ECEEF1] dark:border-[#232833] flex flex-col justify-between p-4 overflow-hidden">
                            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#6B7280] dark:text-[#9CA3AF]">
                              <span>#{video.serialNumber}</span>
                              <span>{getVideoHostLabel(video.videoUrl)}</span>
                            </div>
                            <div className="flex items-end justify-between">
                              <div className="flex items-center gap-2 text-xs font-medium">
                                <span className={`h-2 w-2 rounded-full ${getStatusDotColor(video.status)}`} />
                                <span className={getStatusColorClass(video.status)}>{video.status}</span>
                              </div>
                              <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-white dark:bg-[#11141B] border border-[#E5E7EB] dark:border-[#262C3A] text-[#0B0D10] dark:text-white">
                                <Film className="h-4 w-4" />
                              </span>
                            </div>
                          </div>

                          <div className="p-4 sm:p-5">
                            {video.deliveryDate && (
                              <p className="text-xs text-[#5C6470] dark:text-[#9CA3AF] truncate">
                                {formatShortDate(video.deliveryDate)}
                              </p>
                            )}
                            <h3 className="font-display text-base sm:text-lg font-semibold text-[#0B0D10] dark:text-white mt-1 leading-snug">
                              {video.videoName}
                            </h3>

                            <div className="mt-2.5 sm:mt-3 flex items-center gap-3 text-xs font-mono tabular-nums text-[#5C6470] dark:text-[#9CA3AF]">
                              <span>
                                {video.totalChanges !== null
                                  ? `${video.totalChanges} change${video.totalChanges === 1 ? '' : 's'}`
                                  : 'Changes: —'}
                              </span>
                            </div>

                            {video.clientSuggestions && (
                              <div className="mt-3 pt-3 border-t border-[#ECEEF1] dark:border-[#232833] flex items-start gap-2 text-xs text-[#4B5563] dark:text-[#CBD5E1] leading-relaxed">
                                <MessageSquare className="h-3.5 w-3.5 mt-0.5 shrink-0 text-[#9CA3AF]" />
                                <p className="line-clamp-3">{video.clientSuggestions}</p>
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="px-4 pb-4 sm:px-5 sm:pb-5 pt-1 sm:pt-2 flex items-center gap-2">
                          {hasLink ? (
                            <>
                              <a
                                href={video.videoUrl!}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex-1 h-11 sm:h-10 px-4 rounded-xl bg-[#0F1115] dark:bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#232833] dark:hover:bg-[#1D4ED8] transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap"
                              >
                                <span>View Final Video</span>
                                <ExternalLink className="h-3.5 w-3.5" />
                              </a>
                              <button
                                type="button"
                                onClick={() => handleCopyLink(video)}
                                aria-label={`Copy link for ${video.videoName}`}
                                title="Copy delivery link"
                                className="h-11 w-11 sm:h-10 sm:w-10 rounded-xl border border-[#E5E7EB] dark:border-[#262C3A] bg-white dark:bg-[#171B24] text-[#4B5563] dark:text-[#D1D5DB] hover:bg-[#F3F4F6] dark:hover:bg-[#222734] inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
                              >
                                {copiedId === video.id ? (
                                  <Check className="h-4 w-4 text-[#16A34A]" />
                                ) : (
                                  <Copy className="h-4 w-4" />
                                )}
                              </button>
                            </>
                          ) : (
                            <div className="flex-1 h-11 sm:h-10 px-4 rounded-xl bg-[#F3F4F6] dark:bg-[#1A1F29] text-[#5C6470] dark:text-[#9CA3AF] text-xs font-medium inline-flex items-center justify-center gap-2">
                              <Clock className="h-3.5 w-3.5" />
                              <span>Final link pending</span>
                            </div>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <div className="space-y-8">
            {groupedSections.map((group) => (
              <section key={group.section} aria-label={group.section} className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 pb-2 border-b border-[#E5E7EB] dark:border-[#232833]">
                  <h2 className="font-display text-lg font-bold tracking-tight text-[#0B0D10] dark:text-white">
                    {group.section}
                  </h2>
                  <p className="text-xs text-[#5C6470] dark:text-[#9CA3AF] font-mono tabular-nums">
                    {group.items.length} video{group.items.length === 1 ? '' : 's'}
                    {group.delivered > 0 ? ` · ${group.delivered} delivered` : ''}
                    {group.completed > 0 ? ` · ${group.completed} completed` : ''}
                    {group.pendingLinks > 0 ? ` · ${group.pendingLinks} link pending` : ''}
                  </p>
                </div>

                <div className="card-surface overflow-hidden">
                  {/* Compact mobile stacked list */}
                  <div className="sm:hidden divide-y divide-[#ECEEF1] dark:divide-[#232833]">
                    {group.items.map((video) => {
                      const hasLink = isValidSafeUrl(video.videoUrl);
                      return (
                        <div key={video.id} className="p-4 space-y-2.5">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-[#6B7280] dark:text-[#9CA3AF]">
                                <span>#{video.serialNumber}</span>
                                <span>·</span>
                                <span className={`font-sans font-semibold ${getStatusColorClass(video.status)}`}>
                                  {video.status}
                                </span>
                                {video.totalChanges !== null && (
                                  <>
                                    <span>·</span>
                                    <span>{video.totalChanges} cr</span>
                                  </>
                                )}
                              </div>
                              <h3 className="text-sm font-semibold text-[#0B0D10] dark:text-white mt-0.5 leading-snug">
                                {video.videoName}
                              </h3>
                            </div>
                          </div>

                          {video.clientSuggestions && (
                            <p className="text-xs text-[#5C6470] dark:text-[#9CA3AF] line-clamp-2 leading-relaxed">
                              {video.clientSuggestions}
                            </p>
                          )}

                          <div className="flex items-center gap-2 pt-0.5">
                            {hasLink ? (
                              <>
                                <a
                                  href={video.videoUrl!}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="flex-1 h-10 px-3.5 rounded-xl bg-[#0F1115] dark:bg-[#2563EB] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                                >
                                  <span>View Final Video</span>
                                  <ExternalLink className="h-3.5 w-3.5" />
                                </a>
                                <button
                                  type="button"
                                  onClick={() => handleCopyLink(video)}
                                  aria-label={`Copy link for ${video.videoName}`}
                                  className="h-10 w-10 rounded-xl border border-[#E5E7EB] dark:border-[#262C3A] text-[#5C6470] dark:text-[#D1D5DB] inline-flex items-center justify-center cursor-pointer shrink-0"
                                >
                                  {copiedId === video.id ? (
                                    <Check className="h-4 w-4 text-[#16A34A]" />
                                  ) : (
                                    <Copy className="h-4 w-4" />
                                  )}
                                </button>
                              </>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 text-xs text-[#6B7280] dark:text-[#9CA3AF] h-9">
                                <Clock className="h-3.5 w-3.5" />
                                Final link pending
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Tablet / Desktop table */}
                  <div className="hidden sm:block overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[#ECEEF1] dark:border-[#232833] text-xs font-medium text-[#5C6470] dark:text-[#9CA3AF] bg-[#F9FAFB] dark:bg-[#171B24]">
                          <th className="py-3 px-4 w-16">#</th>
                          <th className="py-3 px-4">Video Name</th>
                          <th className="py-3 px-4">Status</th>
                          <th className="py-3 px-4 text-right">Changes</th>
                          <th className="py-3 px-4 hidden md:table-cell">Notes</th>
                          <th className="py-3 px-4 text-right">Final Link</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#ECEEF1] dark:divide-[#232833] text-sm">
                        {group.items.map((video) => {
                          const hasLink = isValidSafeUrl(video.videoUrl);
                          return (
                            <tr
                              key={video.id}
                              className="hover:bg-[#F9FAFB] dark:hover:bg-[#171B24]/60 transition-colors"
                            >
                              <td className="py-3.5 px-4 font-mono text-xs tabular-nums text-[#6B7280] dark:text-[#9CA3AF]">
                                {video.serialNumber}
                              </td>
                              <td className="py-3.5 px-4 font-medium text-[#0B0D10] dark:text-white min-w-[200px]">
                                {video.videoName}
                              </td>
                              <td className={`py-3.5 px-4 text-xs font-semibold whitespace-nowrap ${getStatusColorClass(video.status)}`}>
                                {video.status}
                              </td>
                              <td className="py-3.5 px-4 font-mono text-xs tabular-nums text-right text-[#0B0D10] dark:text-white">
                                {video.totalChanges ?? '—'}
                              </td>
                              <td className="py-3.5 px-4 hidden md:table-cell text-xs text-[#5C6470] dark:text-[#9CA3AF] max-w-[260px] truncate" title={video.clientSuggestions ?? ''}>
                                {video.clientSuggestions ?? '—'}
                              </td>
                              <td className="py-3.5 px-4 text-right whitespace-nowrap">
                                {hasLink ? (
                                  <div className="inline-flex items-center gap-1.5">
                                    <a
                                      href={video.videoUrl!}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F1115] dark:bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#232833] dark:hover:bg-[#1D4ED8] transition-colors"
                                    >
                                      <span>View</span>
                                      <ExternalLink className="h-3 w-3" />
                                    </a>
                                    <button
                                      type="button"
                                      onClick={() => handleCopyLink(video)}
                                      aria-label={`Copy link for ${video.videoName}`}
                                      className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-[#E5E7EB] dark:border-[#262C3A] text-[#5C6470] hover:text-[#0B0D10] dark:hover:text-white cursor-pointer"
                                    >
                                      {copiedId === video.id ? (
                                        <Check className="h-3.5 w-3.5 text-[#16A34A]" />
                                      ) : (
                                        <Copy className="h-3.5 w-3.5" />
                                      )}
                                    </button>
                                  </div>
                                ) : (
                                  <span className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                                    Final link pending
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </section>
            ))}
          </div>
        )}

        <footer className="pt-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] border-t border-[#E5E7EB] dark:border-[#232833] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
          <span>{data.client.contactMessage}</span>
          <span>{data.client.studioName}</span>
        </footer>
      </main>
    </div>
  );
}
