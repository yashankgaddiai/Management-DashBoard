import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Archive,
  ExternalLink,
  Eye,
  EyeOff,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  VIDEO_STATUSES,
  type VideoRecord,
  type VideoStatus,
} from '../../../shared/types.ts';
import { apiFetch, ApiError } from '../../lib/api.ts';
import { getStatusColorClass, isValidSafeUrl } from '../../lib/format.ts';

interface AdminVideosTabProps {
  videos: VideoRecord[];
  sections: string[];
  showArchived: boolean;
  onToggleArchived: (show: boolean) => void;
  onChanged: () => void;
}

interface VideoFormState {
  id: string | null;
  serialNumber: string;
  videoName: string;
  videoUrl: string;
  status: VideoStatus;
  totalChanges: string;
  clientSuggestions: string;
  section: string;
  deliveryDate: string;
  clientVisible: boolean;
}

const EMPTY_FORM: VideoFormState = {
  id: null,
  serialNumber: '',
  videoName: '',
  videoUrl: '',
  status: 'In Progress',
  totalChanges: '',
  clientSuggestions: '',
  section: 'December Delivered Videos',
  deliveryDate: '',
  clientVisible: false,
};

export function AdminVideosTab({
  videos,
  sections,
  showArchived,
  onToggleArchived,
  onChanged,
}: AdminVideosTabProps) {
  const [search, setSearch] = useState('');
  const [sectionFilter, setSectionFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [visibilityFilter, setVisibilityFilter] = useState<'all' | 'visible' | 'hidden'>('all');
  const [groupBySheet, setGroupBySheet] = useState(true);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkStatus, setBulkStatus] = useState<VideoStatus>('Delivered');
  const [editing, setEditing] = useState<VideoFormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!editing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setEditing(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editing]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return videos.filter((v) => {
      if (sectionFilter !== 'all' && v.section !== sectionFilter) return false;
      if (statusFilter !== 'all' && v.status !== statusFilter) return false;
      if (visibilityFilter === 'visible' && !v.clientVisible) return false;
      if (visibilityFilter === 'hidden' && v.clientVisible) return false;
      if (q) {
        const hay = `${v.videoName} ${v.serialNumber} ${v.section} ${v.clientSuggestions ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [videos, search, sectionFilter, statusFilter, visibilityFilter]);

  const groupedSections = useMemo(() => {
    const map = new Map<string, VideoRecord[]>();
    for (const sec of sections) {
      map.set(sec, []);
    }
    for (const v of filtered) {
      const list = map.get(v.section);
      if (list) list.push(v);
      else map.set(v.section, [v]);
    }
    return Array.from(map.entries())
      .filter(([, items]) => items.length > 0)
      .map(([section, items]) => {
        const sortedItems = [...items].sort((a, b) => {
          const sa = Number.parseInt(a.serialNumber, 10);
          const sb = Number.parseInt(b.serialNumber, 10);
          if (!Number.isNaN(sa) && !Number.isNaN(sb) && sa !== sb) return sa - sb;
          return a.serialNumber.localeCompare(b.serialNumber);
        });
        const visibleCount = sortedItems.filter((v) => v.clientVisible).length;
        const missingLinks = sortedItems.filter((v) => !isValidSafeUrl(v.videoUrl)).length;
        return { section, items: sortedItems, visibleCount, missingLinks };
      });
  }, [sections, filtered]);

  function openEdit(v: VideoRecord) {
    setError(null);
    setEditing({
      id: v.id,
      serialNumber: v.serialNumber,
      videoName: v.videoName,
      videoUrl: v.videoUrl ?? '',
      status: v.status,
      totalChanges: v.totalChanges !== null ? String(v.totalChanges) : '',
      clientSuggestions: v.clientSuggestions ?? '',
      section: v.section,
      deliveryDate: v.deliveryDate ?? '',
      clientVisible: v.clientVisible,
    });
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setError(null);
    if (!editing.videoName.trim()) {
      setError('Video name is required.');
      return;
    }

    const parsedChanges =
      editing.totalChanges.trim() === '' ? null : Number.parseInt(editing.totalChanges.trim(), 10);
    if (parsedChanges !== null && (Number.isNaN(parsedChanges) || parsedChanges < 0)) {
      setError('Total changes must be a non-negative number.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        serialNumber: editing.serialNumber.trim(),
        videoName: editing.videoName.trim(),
        videoUrl: editing.videoUrl.trim() || null,
        status: editing.status,
        totalChanges: parsedChanges,
        clientSuggestions: editing.clientSuggestions.trim() || null,
        section: editing.section.trim() || 'General Deliverables',
        deliveryDate: editing.deliveryDate.trim() || null,
        clientVisible: editing.clientVisible,
      };
      if (editing.id) {
        await apiFetch(`/api/admin/videos/${encodeURIComponent(editing.id)}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      } else {
        await apiFetch('/api/admin/videos', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      setEditing(null);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save video record.');
    } finally {
      setSaving(false);
    }
  }

  async function toggleVisibility(v: VideoRecord) {
    try {
      await apiFetch(`/api/admin/videos/${encodeURIComponent(v.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ clientVisible: !v.clientVisible }),
      });
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update visibility.');
    }
  }

  async function toggleArchive(v: VideoRecord) {
    try {
      await apiFetch(`/api/admin/videos/${encodeURIComponent(v.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ archived: !v.archived }),
      });
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update archive status.');
    }
  }

  async function deleteVideo(v: VideoRecord) {
    try {
      await apiFetch(`/api/admin/videos/${encodeURIComponent(v.id)}`, { method: 'DELETE' });
      setSelectedIds((prev) => prev.filter((id) => id !== v.id));
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to delete record.');
    }
  }

  async function runBulk(
    action: 'publish' | 'unpublish' | 'setStatus' | 'archive' | 'unarchive' | 'delete',
  ) {
    if (selectedIds.length === 0) return;
    setError(null);
    try {
      await apiFetch('/api/admin/videos/bulk', {
        method: 'POST',
        body: JSON.stringify({
          ids: selectedIds,
          action,
          status: action === 'setStatus' ? bulkStatus : undefined,
        }),
      });
      setSelectedIds([]);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Bulk action failed.');
    }
  }

  function toggleRow(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function toggleAll(checked: boolean) {
    setSelectedIds(checked ? filtered.map((v) => v.id) : []);
  }

  return (
    <div className="space-y-5">
      {error && (
        <div
          role="alert"
          className="rounded-xl p-3.5 text-sm bg-[#FEF2F2] dark:bg-[#291114] border border-[#FECACA] dark:border-[#7F1D1D] text-[#991B1B] dark:text-[#FCA5A5] flex items-center justify-between"
        >
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Toolbar */}
      <div className="card-surface p-3.5 sm:p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5 sm:gap-3 flex-1 min-w-0">
          <div className="relative w-full sm:flex-1 sm:min-w-[200px] sm:max-w-xs">
            <Search className="h-4 w-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search videos…"
              aria-label="Search videos"
              className="w-full h-11 sm:h-9 pl-9 pr-3 rounded-xl border border-[#E5E7EB] dark:border-[#262C3A] bg-[#F9FAFB] dark:bg-[#0E1117] text-base sm:text-sm text-[#0B0D10] dark:text-white"
            />
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center gap-2 sm:gap-3">
            <select
              value={sectionFilter}
              onChange={(e) => setSectionFilter(e.target.value)}
              aria-label="Filter by section"
              className="w-full sm:w-auto h-10 sm:h-9 px-3 rounded-xl border border-[#E5E7EB] dark:border-[#262C3A] bg-[#F9FAFB] dark:bg-[#0E1117] text-xs text-[#0B0D10] dark:text-white"
            >
              <option value="all">All Sections</option>
              {sections.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter by status"
              className="w-full sm:w-auto h-10 sm:h-9 px-3 rounded-xl border border-[#E5E7EB] dark:border-[#262C3A] bg-[#F9FAFB] dark:bg-[#0E1117] text-xs text-[#0B0D10] dark:text-white"
            >
              <option value="all">All Statuses</option>
              {VIDEO_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>

            <select
              value={visibilityFilter}
              onChange={(e) => setVisibilityFilter(e.target.value as 'all' | 'visible' | 'hidden')}
              aria-label="Filter by client visibility"
              className="w-full sm:w-auto h-10 sm:h-9 px-3 rounded-xl border border-[#E5E7EB] dark:border-[#262C3A] bg-[#F9FAFB] dark:bg-[#0E1117] text-xs text-[#0B0D10] dark:text-white"
            >
              <option value="all">Any Visibility</option>
              <option value="visible">Visible to Client</option>
              <option value="hidden">Hidden from Client</option>
            </select>

            <label className="inline-flex items-center justify-center sm:justify-start gap-1.5 h-10 sm:h-9 px-3 sm:px-0 rounded-xl sm:rounded-none border sm:border-0 border-[#E5E7EB] dark:border-[#262C3A] text-xs text-[#5C6470] dark:text-[#9CA3AF] cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(e) => onToggleArchived(e.target.checked)}
                className="h-4 w-4 accent-[#2563EB]"
              />
              <span>Show Archived</span>
            </label>
          </div>

          <div className="inline-flex items-center p-1 rounded-xl bg-[#F3F4F6] dark:bg-[#1A1F29] shrink-0 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setGroupBySheet(true)}
              className={`min-h-[34px] sm:min-h-0 px-3 py-1.5 sm:py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                groupBySheet
                  ? 'bg-[#0F1115] dark:bg-[#2563EB] text-white'
                  : 'text-[#5C6470] dark:text-[#9CA3AF]'
              }`}
            >
              By Sheet Section
            </button>
            <button
              type="button"
              onClick={() => setGroupBySheet(false)}
              className={`min-h-[34px] sm:min-h-0 px-3 py-1.5 sm:py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                !groupBySheet
                  ? 'bg-[#0F1115] dark:bg-[#2563EB] text-white'
                  : 'text-[#5C6470] dark:text-[#9CA3AF]'
              }`}
            >
              Flat Table
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setError(null);
            setEditing({ ...EMPTY_FORM, section: sections[0] || 'December Delivered Videos' });
          }}
          className="h-11 sm:h-9 px-4 rounded-xl bg-[#0F1115] dark:bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#232833] dark:hover:bg-[#1D4ED8] inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0"
        >
          <Plus className="h-4 w-4" />
          <span>Add Video</span>
        </button>
      </div>

      {/* Bulk Action Bar */}
      {selectedIds.length > 0 && (
        <div className="rounded-2xl p-3.5 bg-[#0F1115] dark:bg-[#1E2534] text-white flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs font-medium font-mono tabular-nums pl-2">
            {selectedIds.length} selected
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void runBulk('publish')}
              className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-medium cursor-pointer"
            >
              Publish
            </button>
            <button
              type="button"
              onClick={() => void runBulk('unpublish')}
              className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-medium cursor-pointer"
            >
              Unpublish
            </button>
            <div className="inline-flex items-center gap-1.5">
              <select
                value={bulkStatus}
                onChange={(e) => setBulkStatus(e.target.value as VideoStatus)}
                aria-label="Bulk status"
                className="h-7 px-2 rounded-lg bg-white/15 text-white text-xs border border-white/20"
              >
                {VIDEO_STATUSES.map((s) => (
                  <option key={s} value={s} className="text-black">
                    {s}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => void runBulk('setStatus')}
                className="px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-xs font-medium cursor-pointer"
              >
                Apply Status
              </button>
            </div>
            <button
              type="button"
              onClick={() => void runBulk(showArchived ? 'unarchive' : 'archive')}
              className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-medium cursor-pointer"
            >
              {showArchived ? 'Restore' : 'Archive'}
            </button>
            <button
              type="button"
              onClick={() => void runBulk('delete')}
              className="px-3 py-1.5 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-xs font-medium cursor-pointer"
            >
              Delete
            </button>
          </div>
        </div>
      )}

      {/* Table(s) — Segregated by spreadsheet section by default */}
      {filtered.length === 0 ? (
        <div className="card-surface py-12 text-center text-sm text-[#5C6470] dark:text-[#9CA3AF]">
          No videos match the current filters.
        </div>
      ) : groupBySheet ? (
        <div className="space-y-6">
          {groupedSections.map((group) => {
            const sectionIds = group.items.map((v) => v.id);
            const allSelectedInSection =
              sectionIds.length > 0 && sectionIds.every((id) => selectedIds.includes(id));

            function toggleSectionAll(checked: boolean) {
              setSelectedIds((prev) => {
                if (checked) {
                  return Array.from(new Set([...prev, ...sectionIds]));
                }
                const drop = new Set(sectionIds);
                return prev.filter((id) => !drop.has(id));
              });
            }

            return (
              <section key={group.section} aria-label={group.section} className="space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1 px-1">
                  <h2 className="font-display text-base font-bold tracking-tight text-[#0B0D10] dark:text-white">
                    {group.section}
                  </h2>
                  <p className="text-xs font-mono tabular-nums text-[#5C6470] dark:text-[#9CA3AF]">
                    {group.items.length} video{group.items.length === 1 ? '' : 's'} · {group.visibleCount} visible
                    {group.missingLinks > 0 ? ` · ${group.missingLinks} pending link` : ''}
                  </p>
                </div>

                <div className="card-surface overflow-hidden">
                  {/* Mobile cards for section */}
                  <div className="md:hidden">
                    <div className="px-4 py-2.5 bg-[#F9FAFB] dark:bg-[#171B24] border-b border-[#ECEEF1] dark:border-[#232833] flex items-center justify-between text-xs text-[#5C6470] dark:text-[#9CA3AF]">
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          aria-label={`Select all videos in ${group.section}`}
                          checked={allSelectedInSection}
                          onChange={(e) => toggleSectionAll(e.target.checked)}
                          className="h-4 w-4 rounded accent-[#2563EB]"
                        />
                        <span>Select all in section</span>
                      </label>
                      <span className="font-mono tabular-nums">{group.items.length}</span>
                    </div>
                    <div className="divide-y divide-[#ECEEF1] dark:divide-[#232833]">
                      {group.items.map((v) => {
                        const hasLink = isValidSafeUrl(v.videoUrl);
                        return (
                          <div
                            key={v.id}
                            className={`p-4 space-y-2.5 ${v.archived ? 'opacity-60' : ''}`}
                          >
                            <div className="flex items-start gap-3">
                              <input
                                type="checkbox"
                                checked={selectedIds.includes(v.id)}
                                onChange={() => toggleRow(v.id)}
                                aria-label={`Select ${v.videoName}`}
                                className="mt-1 h-4 w-4 rounded accent-[#2563EB] shrink-0"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-[11px] font-mono tabular-nums text-[#6B7280] dark:text-[#9CA3AF]">
                                  <span>#{v.serialNumber}</span>
                                  <span>·</span>
                                  <span className={`font-sans font-semibold ${getStatusColorClass(v.status)}`}>
                                    {v.status}
                                  </span>
                                  {v.totalChanges !== null && (
                                    <>
                                      <span>·</span>
                                      <span>{v.totalChanges} cr</span>
                                    </>
                                  )}
                                </div>
                                <p className="text-sm font-medium text-[#0B0D10] dark:text-white mt-0.5 leading-snug">
                                  {v.videoName}
                                </p>
                                {v.clientSuggestions && (
                                  <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] line-clamp-2 mt-1">
                                    {v.clientSuggestions}
                                  </p>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center justify-between gap-2 pl-7">
                              <div className="flex items-center gap-3 text-xs">
                                <button
                                  type="button"
                                  onClick={() => void toggleVisibility(v)}
                                  className={`inline-flex items-center gap-1.5 min-h-[36px] font-medium cursor-pointer ${
                                    v.clientVisible
                                      ? 'text-[#15803D] dark:text-[#4ADE80]'
                                      : 'text-[#6B7280] dark:text-[#9CA3AF]'
                                  }`}
                                >
                                  {v.clientVisible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                                  <span>{v.clientVisible ? 'Visible' : 'Hidden'}</span>
                                </button>
                                {hasLink ? (
                                  <a
                                    href={v.videoUrl!}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 min-h-[36px] text-[#2563EB] font-medium"
                                  >
                                    <span>Link</span>
                                    <ExternalLink className="h-3 w-3" />
                                  </a>
                                ) : (
                                  <span className="text-[#9CA3AF]">Pending</span>
                                )}
                              </div>
                              <div className="inline-flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => openEdit(v)}
                                  aria-label={`Edit ${v.videoName}`}
                                  className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-[#5C6470] hover:text-[#0B0D10] dark:hover:text-white hover:bg-[#F3F4F6] dark:hover:bg-[#222734] cursor-pointer"
                                >
                                  <Pencil className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void toggleArchive(v)}
                                  aria-label={v.archived ? `Restore ${v.videoName}` : `Archive ${v.videoName}`}
                                  className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-[#5C6470] hover:text-[#0B0D10] dark:hover:text-white hover:bg-[#F3F4F6] dark:hover:bg-[#222734] cursor-pointer"
                                >
                                  <Archive className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void deleteVideo(v)}
                                  aria-label={`Delete ${v.videoName}`}
                                  className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-[#5C6470] hover:text-[#DC2626] hover:bg-[#FEF2F2] dark:hover:bg-[#291114] cursor-pointer"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Tablet / Desktop table */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-[#F9FAFB] dark:bg-[#171B24] border-b border-[#ECEEF1] dark:border-[#232833] text-xs font-medium text-[#5C6470] dark:text-[#9CA3AF]">
                          <th className="py-3 px-4 w-10">
                            <input
                              type="checkbox"
                              aria-label={`Select all videos in ${group.section}`}
                              checked={allSelectedInSection}
                              onChange={(e) => toggleSectionAll(e.target.checked)}
                              className="h-4 w-4 rounded accent-[#2563EB]"
                            />
                          </th>
                          <th className="py-3 px-3 w-14">#</th>
                          <th className="py-3 px-3">Video Name</th>
                          <th className="py-3 px-3">Status</th>
                          <th className="py-3 px-3 text-right">Changes</th>
                          <th className="py-3 px-3">Client Visible</th>
                          <th className="py-3 px-3">Link</th>
                          <th className="py-3 px-4 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#ECEEF1] dark:divide-[#232833] text-xs">
                        {group.items.map((v) => {
                          const hasLink = isValidSafeUrl(v.videoUrl);
                          return (
                            <tr
                              key={v.id}
                              className={`hover:bg-[#F9FAFB] dark:hover:bg-[#171B24]/50 transition-colors ${
                                v.archived ? 'opacity-60' : ''
                              }`}
                            >
                              <td className="py-3 px-4">
                                <input
                                  type="checkbox"
                                  checked={selectedIds.includes(v.id)}
                                  onChange={() => toggleRow(v.id)}
                                  aria-label={`Select ${v.videoName}`}
                                  className="h-4 w-4 rounded accent-[#2563EB]"
                                />
                              </td>
                              <td className="py-3 px-3 font-mono tabular-nums text-[#6B7280] dark:text-[#9CA3AF]">
                                {v.serialNumber}
                              </td>
                              <td className="py-3 px-3 font-medium text-[#0B0D10] dark:text-white min-w-[220px]">
                                <div>{v.videoName}</div>
                                {v.clientSuggestions && (
                                  <div className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF] truncate max-w-[320px] mt-0.5">
                                    {v.clientSuggestions}
                                  </div>
                                )}
                              </td>
                              <td className={`py-3 px-3 font-semibold whitespace-nowrap ${getStatusColorClass(v.status)}`}>
                                {v.status}
                              </td>
                              <td className="py-3 px-3 font-mono tabular-nums text-right text-[#0B0D10] dark:text-white">
                                {v.totalChanges ?? '—'}
                              </td>
                              <td className="py-3 px-3">
                                <button
                                  type="button"
                                  onClick={() => void toggleVisibility(v)}
                                  className={`inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer whitespace-nowrap ${
                                    v.clientVisible
                                      ? 'text-[#15803D] dark:text-[#4ADE80]'
                                      : 'text-[#6B7280] dark:text-[#9CA3AF]'
                                  }`}
                                >
                                  {v.clientVisible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                                  <span>{v.clientVisible ? 'Visible' : 'Hidden'}</span>
                                </button>
                              </td>
                              <td className="py-3 px-3 whitespace-nowrap">
                                {hasLink ? (
                                  <a
                                    href={v.videoUrl!}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-[#2563EB] hover:underline font-medium"
                                  >
                                    <span>Open</span>
                                    <ExternalLink className="h-3 w-3" />
                                  </a>
                                ) : (
                                  <span className="text-[#9CA3AF]">Pending</span>
                                )}
                              </td>
                              <td className="py-3 px-4 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => openEdit(v)}
                                    aria-label={`Edit ${v.videoName}`}
                                    className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-[#5C6470] hover:text-[#0B0D10] dark:hover:text-white hover:bg-[#F3F4F6] dark:hover:bg-[#222734] cursor-pointer"
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void toggleArchive(v)}
                                    aria-label={v.archived ? `Restore ${v.videoName}` : `Archive ${v.videoName}`}
                                    className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-[#5C6470] hover:text-[#0B0D10] dark:hover:text-white hover:bg-[#F3F4F6] dark:hover:bg-[#222734] cursor-pointer"
                                  >
                                    <Archive className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void deleteVideo(v)}
                                    aria-label={`Delete ${v.videoName}`}
                                    className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-[#5C6470] hover:text-[#DC2626] hover:bg-[#FEF2F2] dark:hover:bg-[#291114] cursor-pointer"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="card-surface overflow-hidden">
          {/* Mobile flat list */}
          <div className="md:hidden">
            <div className="px-4 py-2.5 bg-[#F9FAFB] dark:bg-[#171B24] border-b border-[#ECEEF1] dark:border-[#232833] flex items-center justify-between text-xs text-[#5C6470] dark:text-[#9CA3AF]">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  aria-label="Select all videos"
                  checked={filtered.length > 0 && selectedIds.length === filtered.length}
                  onChange={(e) => toggleAll(e.target.checked)}
                  className="h-4 w-4 rounded accent-[#2563EB]"
                />
                <span>Select all</span>
              </label>
              <span className="font-mono tabular-nums">{filtered.length}</span>
            </div>
            <div className="divide-y divide-[#ECEEF1] dark:divide-[#232833]">
              {filtered.map((v) => {
                const hasLink = isValidSafeUrl(v.videoUrl);
                return (
                  <div key={v.id} className={`p-4 space-y-2.5 ${v.archived ? 'opacity-60' : ''}`}>
                    <div className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(v.id)}
                        onChange={() => toggleRow(v.id)}
                        aria-label={`Select ${v.videoName}`}
                        className="mt-1 h-4 w-4 rounded accent-[#2563EB] shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-[11px] font-mono tabular-nums text-[#6B7280] dark:text-[#9CA3AF]">
                          <span>#{v.serialNumber}</span>
                          <span>·</span>
                          <span className={`font-sans font-semibold ${getStatusColorClass(v.status)}`}>
                            {v.status}
                          </span>
                          <span>·</span>
                          <span className="font-sans truncate max-w-[160px]">{v.section}</span>
                        </div>
                        <p className="text-sm font-medium text-[#0B0D10] dark:text-white mt-0.5 leading-snug">
                          {v.videoName}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 pl-7">
                      <div className="flex items-center gap-3 text-xs">
                        <button
                          type="button"
                          onClick={() => void toggleVisibility(v)}
                          className={`inline-flex items-center gap-1.5 min-h-[36px] font-medium cursor-pointer ${
                            v.clientVisible
                              ? 'text-[#15803D] dark:text-[#4ADE80]'
                              : 'text-[#6B7280] dark:text-[#9CA3AF]'
                          }`}
                        >
                          {v.clientVisible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                          <span>{v.clientVisible ? 'Visible' : 'Hidden'}</span>
                        </button>
                        {hasLink ? (
                          <a
                            href={v.videoUrl!}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 min-h-[36px] text-[#2563EB] font-medium"
                          >
                            <span>Link</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <span className="text-[#9CA3AF]">Pending</span>
                        )}
                      </div>
                      <div className="inline-flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEdit(v)}
                          aria-label={`Edit ${v.videoName}`}
                          className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-[#5C6470] hover:text-[#0B0D10] dark:hover:text-white hover:bg-[#F3F4F6] dark:hover:bg-[#222734] cursor-pointer"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void toggleArchive(v)}
                          aria-label={v.archived ? `Restore ${v.videoName}` : `Archive ${v.videoName}`}
                          className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-[#5C6470] hover:text-[#0B0D10] dark:hover:text-white hover:bg-[#F3F4F6] dark:hover:bg-[#222734] cursor-pointer"
                        >
                          <Archive className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteVideo(v)}
                          aria-label={`Delete ${v.videoName}`}
                          className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-[#5C6470] hover:text-[#DC2626] hover:bg-[#FEF2F2] dark:hover:bg-[#291114] cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#F9FAFB] dark:bg-[#171B24] border-b border-[#ECEEF1] dark:border-[#232833] text-xs font-medium text-[#5C6470] dark:text-[#9CA3AF]">
                  <th className="py-3 px-4 w-10">
                    <input
                      type="checkbox"
                      aria-label="Select all videos"
                      checked={filtered.length > 0 && selectedIds.length === filtered.length}
                      onChange={(e) => toggleAll(e.target.checked)}
                      className="h-4 w-4 rounded accent-[#2563EB]"
                    />
                  </th>
                  <th className="py-3 px-3">#</th>
                  <th className="py-3 px-3">Video Name</th>
                  <th className="py-3 px-3">Section</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3 text-right">Changes</th>
                  <th className="py-3 px-3">Client Visible</th>
                  <th className="py-3 px-3">Link</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECEEF1] dark:divide-[#232833] text-xs">
                {filtered.map((v) => {
                  const hasLink = isValidSafeUrl(v.videoUrl);
                  return (
                    <tr
                      key={v.id}
                      className={`hover:bg-[#F9FAFB] dark:hover:bg-[#171B24]/50 transition-colors ${
                        v.archived ? 'opacity-60' : ''
                      }`}
                    >
                      <td className="py-3 px-4">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(v.id)}
                          onChange={() => toggleRow(v.id)}
                          aria-label={`Select ${v.videoName}`}
                          className="h-4 w-4 rounded accent-[#2563EB]"
                        />
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-[#6B7280] dark:text-[#9CA3AF]">
                        {v.serialNumber}
                      </td>
                      <td className="py-3 px-3 font-medium text-[#0B0D10] dark:text-white min-w-[200px]">
                        <div>{v.videoName}</div>
                        {v.clientSuggestions && (
                          <div className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF] truncate max-w-[280px] mt-0.5">
                            {v.clientSuggestions}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-[#5C6470] dark:text-[#9CA3AF] whitespace-nowrap">
                        {v.section}
                      </td>
                      <td className={`py-3 px-3 font-semibold whitespace-nowrap ${getStatusColorClass(v.status)}`}>
                        {v.status}
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-right text-[#0B0D10] dark:text-white">
                        {v.totalChanges ?? '—'}
                      </td>
                      <td className="py-3 px-3">
                        <button
                          type="button"
                          onClick={() => void toggleVisibility(v)}
                          className={`inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer whitespace-nowrap ${
                            v.clientVisible
                              ? 'text-[#15803D] dark:text-[#4ADE80]'
                              : 'text-[#6B7280] dark:text-[#9CA3AF]'
                          }`}
                        >
                          {v.clientVisible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                          <span>{v.clientVisible ? 'Visible' : 'Hidden'}</span>
                        </button>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        {hasLink ? (
                          <a
                            href={v.videoUrl!}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[#2563EB] hover:underline font-medium"
                          >
                            <span>Open</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <span className="text-[#9CA3AF]">Pending</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEdit(v)}
                            aria-label={`Edit ${v.videoName}`}
                            className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-[#5C6470] hover:text-[#0B0D10] dark:hover:text-white hover:bg-[#F3F4F6] dark:hover:bg-[#222734] cursor-pointer"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void toggleArchive(v)}
                            aria-label={v.archived ? `Restore ${v.videoName}` : `Archive ${v.videoName}`}
                            className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-[#5C6470] hover:text-[#0B0D10] dark:hover:text-white hover:bg-[#F3F4F6] dark:hover:bg-[#222734] cursor-pointer"
                          >
                            <Archive className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteVideo(v)}
                            aria-label={`Delete ${v.videoName}`}
                            className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-[#5C6470] hover:text-[#DC2626] hover:bg-[#FEF2F2] dark:hover:bg-[#291114] cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add / Edit Modal — bottom sheet on mobile, centered card on tablet/desktop */}
      {editing && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/50 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="video-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setEditing(null);
          }}
        >
          <div className="card-surface w-full max-w-lg max-h-[92dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl rounded-b-none sm:rounded-b-2xl p-5 sm:p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:pb-6">
            <div className="w-10 h-1 rounded-full bg-[#D1D5DB] dark:bg-[#2C3342] mx-auto mb-3 sm:hidden" aria-hidden="true" />
            <div className="flex items-center justify-between mb-5">
              <h2 id="video-modal-title" className="font-display text-lg font-semibold text-[#0B0D10] dark:text-white">
                {editing.id ? 'Edit Video Record' : 'Add Video Record'}
              </h2>
              <button
                type="button"
                onClick={() => setEditing(null)}
                aria-label="Close dialog"
                className="h-9 w-9 inline-flex items-center justify-center rounded-xl hover:bg-[#F3F4F6] dark:hover:bg-[#222734] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#374151] dark:text-[#D1D5DB] mb-1">
                    Serial #
                  </label>
                  <input
                    type="text"
                    value={editing.serialNumber}
                    onChange={(e) => setEditing({ ...editing, serialNumber: e.target.value })}
                    className="w-full h-11 sm:h-10 rounded-xl border border-[#D1D5DB] dark:border-[#2C3342] bg-[#FAFAFB] dark:bg-[#0E1117] px-3 text-base sm:text-sm text-[#0B0D10] dark:text-white"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-xs font-medium text-[#374151] dark:text-[#D1D5DB] mb-1">
                    Video Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={editing.videoName}
                    onChange={(e) => setEditing({ ...editing, videoName: e.target.value })}
                    className="w-full h-11 sm:h-10 rounded-xl border border-[#D1D5DB] dark:border-[#2C3342] bg-[#FAFAFB] dark:bg-[#0E1117] px-3 text-base sm:text-sm text-[#0B0D10] dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#374151] dark:text-[#D1D5DB] mb-1">
                  Delivery URL (Frame.io or HTTPS link)
                </label>
                <input
                  type="url"
                  value={editing.videoUrl}
                  onChange={(e) => setEditing({ ...editing, videoUrl: e.target.value })}
                  placeholder="https://f.io/..."
                  className="w-full h-11 sm:h-10 rounded-xl border border-[#D1D5DB] dark:border-[#2C3342] bg-[#FAFAFB] dark:bg-[#0E1117] px-3 text-base sm:text-sm text-[#0B0D10] dark:text-white"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#374151] dark:text-[#D1D5DB] mb-1">
                    Status
                  </label>
                  <select
                    value={editing.status}
                    onChange={(e) => setEditing({ ...editing, status: e.target.value as VideoStatus })}
                    className="w-full h-11 sm:h-10 rounded-xl border border-[#D1D5DB] dark:border-[#2C3342] bg-[#FAFAFB] dark:bg-[#0E1117] px-3 text-base sm:text-sm text-[#0B0D10] dark:text-white"
                  >
                    {VIDEO_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#374151] dark:text-[#D1D5DB] mb-1">
                    Total Changes
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={editing.totalChanges}
                    onChange={(e) => setEditing({ ...editing, totalChanges: e.target.value })}
                    className="w-full h-11 sm:h-10 rounded-xl border border-[#D1D5DB] dark:border-[#2C3342] bg-[#FAFAFB] dark:bg-[#0E1117] px-3 text-base sm:text-sm text-[#0B0D10] dark:text-white font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#374151] dark:text-[#D1D5DB] mb-1">
                    Delivery Date
                  </label>
                  <input
                    type="date"
                    value={editing.deliveryDate}
                    onChange={(e) => setEditing({ ...editing, deliveryDate: e.target.value })}
                    className="w-full h-11 sm:h-10 rounded-xl border border-[#D1D5DB] dark:border-[#2C3342] bg-[#FAFAFB] dark:bg-[#0E1117] px-3 text-base sm:text-sm text-[#0B0D10] dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#374151] dark:text-[#D1D5DB] mb-1">
                  Section / Delivery Period
                </label>
                <input
                  type="text"
                  list="section-suggestions"
                  value={editing.section}
                  onChange={(e) => setEditing({ ...editing, section: e.target.value })}
                  className="w-full h-11 sm:h-10 rounded-xl border border-[#D1D5DB] dark:border-[#2C3342] bg-[#FAFAFB] dark:bg-[#0E1117] px-3 text-base sm:text-sm text-[#0B0D10] dark:text-white"
                />
                <datalist id="section-suggestions">
                  {sections.map((s) => (
                    <option key={s} value={s} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#374151] dark:text-[#D1D5DB] mb-1">
                  Client Suggestions / Change Request Notes
                </label>
                <textarea
                  rows={3}
                  value={editing.clientSuggestions}
                  onChange={(e) => setEditing({ ...editing, clientSuggestions: e.target.value })}
                  className="w-full rounded-xl border border-[#D1D5DB] dark:border-[#2C3342] bg-[#FAFAFB] dark:bg-[#0E1117] p-3 text-base sm:text-sm text-[#0B0D10] dark:text-white"
                />
              </div>

              <label className="flex items-center gap-2.5 text-sm text-[#0B0D10] dark:text-white cursor-pointer">
                <input
                  type="checkbox"
                  checked={editing.clientVisible}
                  onChange={(e) => setEditing({ ...editing, clientVisible: e.target.checked })}
                  className="h-4 w-4 accent-[#2563EB]"
                />
                <span>Visible to client (shown when status is Completed or Delivered)</span>
              </label>

              {error && (
                <p className="text-xs text-[#DC2626]">{error}</p>
              )}

              <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="h-11 sm:h-10 px-4 rounded-xl border border-[#D1D5DB] dark:border-[#2C3342] text-sm font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="h-11 sm:h-10 px-5 rounded-xl bg-[#0F1115] dark:bg-[#2563EB] text-white text-sm font-semibold hover:bg-[#232833] dark:hover:bg-[#1D4ED8] cursor-pointer disabled:opacity-50"
                >
                  {saving ? 'Saving…' : 'Save Video'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
