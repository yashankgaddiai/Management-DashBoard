import { useRef, useState, type DragEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Link2,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react';
import type {
  ColumnMapping,
  ImportPreviewResult,
  SheetSyncConfig,
  SheetSyncResult,
} from '../../../shared/types.ts';
import { apiFetch, ApiError } from '../../lib/api.ts';
import { formatDateTime, getStatusColorClass } from '../../lib/format.ts';

interface AdminImportTabProps {
  initialSyncConfig?: Omit<SheetSyncConfig, 'lastContentHash'>;
  onImportCommitted: () => void;
  onSyncConfigUpdated?: (config: Omit<SheetSyncConfig, 'lastContentHash'>) => void;
}

const MAPPING_FIELDS: Array<{ key: keyof ColumnMapping; label: string }> = [
  { key: 'serialNumber', label: 'Serial Number (S NO)' },
  { key: 'videoName', label: 'Video Name' },
  { key: 'videoUrl', label: 'Delivery Link (URL)' },
  { key: 'status', label: 'Progress / Status' },
  { key: 'totalChanges', label: 'Total Changes Made' },
  { key: 'clientSuggestions', label: 'Client Suggestions / CR' },
  { key: 'section', label: 'Section (optional col)' },
  { key: 'deliveryDate', label: 'Delivery Date (optional col)' },
];

export function AdminImportTab({
  initialSyncConfig,
  onImportCommitted,
  onSyncConfigUpdated,
}: AdminImportTabProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [sheetUrl, setSheetUrl] = useState(initialSyncConfig?.googleSheetUrl ?? '');
  const [sheetTabName, setSheetTabName] = useState(initialSyncConfig?.sheetName ?? 'Task ');
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(initialSyncConfig?.autoSyncEnabled ?? false);
  const [intervalMinutes, setIntervalMinutes] = useState(initialSyncConfig?.intervalMinutes ?? 15);
  const [syncMode, setSyncMode] = useState<'merge' | 'replace'>(initialSyncConfig?.mode ?? 'merge');
  const [syncConfig, setSyncConfig] = useState<Omit<SheetSyncConfig, 'lastContentHash'> | undefined>(
    initialSyncConfig,
  );
  const [savingSync, setSavingSync] = useState(false);
  const [runningSync, setRunningSync] = useState(false);
  const [loading, setLoading] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImportPreviewResult | null>(null);
  const [commitMode, setCommitMode] = useState<'merge' | 'replace'>('merge');
  const [showMapping, setShowMapping] = useState(false);

  async function uploadFile(file: File) {
    setError(null);
    setSuccessMsg(null);
    const ext = file.name.toLowerCase();
    if (!ext.endsWith('.csv') && !ext.endsWith('.xlsx') && !ext.endsWith('.xls')) {
      setError('Please upload a .csv, .xlsx, or .xls spreadsheet file.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('File size must be under 5 MB.');
      return;
    }

    const formData = new FormData();
    formData.append('file', file);

    setLoading(true);
    try {
      const res = await apiFetch<{ preview: ImportPreviewResult }>('/api/admin/import/upload', {
        method: 'POST',
        body: formData,
      });
      setPreview(res.preview);
      setShowMapping(res.preview.mapping.videoName === null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to parse spreadsheet.');
    } finally {
      setLoading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void uploadFile(file);
  }

  async function handleGoogleSheetSync(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    if (!sheetUrl.trim()) {
      setError('Paste a Google Sheets URL to synchronize.');
      return;
    }

    setLoading(true);
    try {
      const res = await apiFetch<{ preview: ImportPreviewResult }>('/api/admin/import/google-sheet', {
        method: 'POST',
        body: JSON.stringify({
          url: sheetUrl.trim(),
          sheetName: sheetTabName.trim() || undefined,
        }),
      });
      setPreview(res.preview);
      setShowMapping(res.preview.mapping.videoName === null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to synchronize Google Sheet.');
    } finally {
      setLoading(false);
    }
  }

  async function handleSaveAutoSync() {
    setError(null);
    setSuccessMsg(null);
    const trimmed = sheetUrl.trim();
    if (autoSyncEnabled && !trimmed) {
      setError('Paste a Google Sheets URL before enabling auto-sync.');
      return;
    }
    setSavingSync(true);
    try {
      const res = await apiFetch<{ syncConfig: Omit<SheetSyncConfig, 'lastContentHash'> }>(
        '/api/admin/sync',
        {
          method: 'PUT',
          body: JSON.stringify({
            googleSheetUrl: trimmed || null,
            sheetName: sheetTabName.trim() || 'Task ',
            autoSyncEnabled: Boolean(trimmed) && autoSyncEnabled,
            intervalMinutes,
            mode: syncMode,
          }),
        },
      );
      setSyncConfig(res.syncConfig);
      setAutoSyncEnabled(res.syncConfig.autoSyncEnabled);
      onSyncConfigUpdated?.(res.syncConfig);
      setSuccessMsg(
        res.syncConfig.autoSyncEnabled
          ? `Saved! The server will check this Google Sheet every ${res.syncConfig.intervalMinutes} minute(s) and update the dashboard automatically.`
          : 'Google Sheet connection settings saved.',
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save auto-sync settings.');
    } finally {
      setSavingSync(false);
    }
  }

  async function handleCheckAndSyncNow() {
    setError(null);
    setSuccessMsg(null);
    const trimmed = sheetUrl.trim();
    if (!trimmed) {
      setError('Paste a Google Sheets URL to check and update the dashboard.');
      return;
    }
    setRunningSync(true);
    try {
      // Persist current URL/tab/mode/interval first so "Check & Update Now" always runs against what the manager sees
      const saveRes = await apiFetch<{ syncConfig: Omit<SheetSyncConfig, 'lastContentHash'> }>(
        '/api/admin/sync',
        {
          method: 'PUT',
          body: JSON.stringify({
            googleSheetUrl: trimmed,
            sheetName: sheetTabName.trim() || 'Task ',
            autoSyncEnabled,
            intervalMinutes,
            mode: syncMode,
          }),
        },
      );
      setSyncConfig(saveRes.syncConfig);
      onSyncConfigUpdated?.(saveRes.syncConfig);

      const res = await apiFetch<{
        syncConfig: Omit<SheetSyncConfig, 'lastContentHash'>;
        result: SheetSyncResult;
      }>('/api/admin/sync/run', {
        method: 'POST',
        body: JSON.stringify({ force: false }),
      });
      setSyncConfig(res.syncConfig);
      onSyncConfigUpdated?.(res.syncConfig);
      setSuccessMsg(res.result.message);
      if (res.result.changed) {
        onImportCommitted();
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to check the Google Sheet.');
    } finally {
      setRunningSync(false);
    }
  }

  async function handleMappingChange(field: keyof ColumnMapping, rawVal: string) {
    if (!preview) return;
    const nextIdx = rawVal === '' ? null : Number.parseInt(rawVal, 10);
    const nextMapping: ColumnMapping = {
      ...preview.mapping,
      [field]: Number.isNaN(nextIdx as number) ? null : nextIdx,
    };
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ preview: ImportPreviewResult }>('/api/admin/import/reparse', {
        method: 'POST',
        body: JSON.stringify({
          rawMatrix: preview.rawMatrix,
          sourceType: preview.sourceType,
          sourceName: preview.sourceName,
          sourceUrl: preview.sourceUrl,
          sheetName: preview.sheetName,
          availableSheets: preview.availableSheets,
          headerRowIndex: preview.headerRowIndex,
          mapping: nextMapping,
        }),
      });
      setPreview(res.preview);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to apply column mapping.');
    } finally {
      setLoading(false);
    }
  }

  function toggleRowSelected(tempId: string) {
    if (!preview) return;
    setPreview({
      ...preview,
      rows: preview.rows.map((r) => (r.tempId === tempId ? { ...r, selected: !r.selected } : r)),
    });
  }

  function toggleSelectAll(checked: boolean) {
    if (!preview) return;
    setPreview({
      ...preview,
      rows: preview.rows.map((r) => ({ ...r, selected: checked })),
    });
  }

  async function handleCommit() {
    if (!preview) return;
    const selectedRows = preview.rows.filter((r) => r.selected);
    if (selectedRows.length === 0) {
      setError('Select at least one row to publish.');
      return;
    }

    setCommitting(true);
    setError(null);
    try {
      const res = await apiFetch<{ totalVideos: number }>('/api/admin/import/commit', {
        method: 'POST',
        body: JSON.stringify({
          mode: commitMode,
          sourceType: preview.sourceType,
          sourceName: preview.sourceName,
          sourceUrl: preview.sourceUrl,
          skippedRows: preview.stats.rowsSkipped + (preview.rows.length - selectedRows.length),
          duplicatesFound: preview.stats.duplicatesFound,
          missingLinks: selectedRows.filter((r) => r.hasMissingLink).length,
          errorSummary: selectedRows.flatMap((r) => r.validationErrors),
          rows: selectedRows.map((r) => ({
            serialNumber: r.serialNumber,
            videoName: r.videoName,
            videoUrl: r.videoUrl,
            status: r.status,
            totalChanges: r.totalChanges,
            clientSuggestions: r.clientSuggestions,
            section: r.section,
            deliveryDate: r.deliveryDate,
            sourceRow: r.sourceRow,
          })),
        }),
      });
      setPreview(null);
      setSuccessMsg(
        `Published ${selectedRows.length} row(s) using ${commitMode} mode. Database now holds ${res.totalVideos} active video(s).`,
      );
      onImportCommitted();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save imported rows.');
    } finally {
      setCommitting(false);
    }
  }

  const selectedCount = preview ? preview.rows.filter((r) => r.selected).length : 0;

  return (
    <div className="space-y-6">
      {successMsg && (
        <div
          role="status"
          className="flex items-start justify-between gap-3 rounded-2xl p-4 bg-[#F0FDF4] dark:bg-[#0D2318] border border-[#BBF7D0] dark:border-[#14532D] text-[#166534] dark:text-[#86EFAC] text-sm"
        >
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" />
            <span>{successMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessMsg(null)}
            aria-label="Dismiss notification"
            className="cursor-pointer opacity-75 hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-2xl p-4 bg-[#FEF2F2] dark:bg-[#291114] border border-[#FECACA] dark:border-[#7F1D1D] text-[#991B1B] dark:text-[#FCA5A5] text-sm"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label="Dismiss error"
            className="cursor-pointer opacity-75 hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Dual Ingestion Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
        {/* Drop Zone */}
        <div className="card-surface p-4 sm:p-6 flex flex-col">
          <div className="flex items-center gap-2.5 mb-4">
            <FileSpreadsheet className="h-5 w-5 text-[#2563EB]" />
            <h2 className="font-display text-lg font-semibold text-[#0B0D10] dark:text-white">
              Upload XLSX or CSV
            </h2>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className={`flex-1 min-h-[188px] rounded-xl border-2 border-dashed flex flex-col items-center justify-center p-6 text-center transition-colors cursor-pointer ${
              dragging
                ? 'border-[#2563EB] bg-[#EFF6FF] dark:bg-[#172554]/40'
                : 'border-[#D1D5DB] dark:border-[#2C3342] bg-[#F9FAFB] dark:bg-[#0F1218] hover:border-[#2563EB]'
            }`}
          >
            <Upload className="h-7 w-7 text-[#2563EB] mb-3" />
            <p className="text-sm font-semibold text-[#0B0D10] dark:text-white">
              {loading ? 'Parsing spreadsheet…' : 'Drop your spreadsheet here'}
            </p>
            <p className="text-xs text-[#5C6470] dark:text-[#9CA3AF] mt-1">
              Supports .xlsx, .xls, and .csv up to 5 MB. Repeated headers and section titles are detected automatically.
            </p>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.xlsx,.xls"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void uploadFile(file);
              }}
            />
          </div>
        </div>

        {/* Google Sheets Sync */}
        <form onSubmit={handleGoogleSheetSync} className="card-surface p-4 sm:p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2.5 mb-4">
              <Link2 className="h-5 w-5 text-[#2563EB]" />
              <h2 className="font-display text-lg font-semibold text-[#0B0D10] dark:text-white">
                Sync Google Sheet URL
              </h2>
            </div>

            <div className="space-y-4">
              <div>
                <label
                  htmlFor="google-sheet-url"
                  className="block text-xs font-medium text-[#374151] dark:text-[#D1D5DB] mb-1.5"
                >
                  Google Sheets URL
                </label>
                <input
                  id="google-sheet-url"
                  type="url"
                  value={sheetUrl}
                  onChange={(e) => setSheetUrl(e.target.value)}
                  placeholder="https://docs.google.com/spreadsheets/d/..."
                  className="w-full h-11 rounded-xl border border-[#D1D5DB] dark:border-[#2C3342] bg-[#FAFAFB] dark:bg-[#0E1117] px-3.5 text-base sm:text-sm text-[#0B0D10] dark:text-white placeholder:text-[#9CA3AF]"
                />
              </div>

              <div>
                <label
                  htmlFor="google-sheet-tab"
                  className="block text-xs font-medium text-[#374151] dark:text-[#D1D5DB] mb-1.5"
                >
                  Worksheet Tab Name (optional)
                </label>
                <input
                  id="google-sheet-tab"
                  type="text"
                  value={sheetTabName}
                  onChange={(e) => setSheetTabName(e.target.value)}
                  placeholder="Task "
                  className="w-full h-11 rounded-xl border border-[#D1D5DB] dark:border-[#2C3342] bg-[#FAFAFB] dark:bg-[#0E1117] px-3.5 text-base sm:text-sm text-[#0B0D10] dark:text-white placeholder:text-[#9CA3AF]"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label
                    htmlFor="sync-interval"
                    className="block text-xs font-medium text-[#374151] dark:text-[#D1D5DB] mb-1.5"
                  >
                    Auto-check interval
                  </label>
                  <select
                    id="sync-interval"
                    value={intervalMinutes}
                    onChange={(e) => setIntervalMinutes(Number(e.target.value))}
                    className="w-full h-11 rounded-xl border border-[#D1D5DB] dark:border-[#2C3342] bg-[#FAFAFB] dark:bg-[#0E1117] px-3 text-base sm:text-sm text-[#0B0D10] dark:text-white"
                  >
                    <option value={5}>Every 5 minutes</option>
                    <option value={15}>Every 15 minutes</option>
                    <option value={30}>Every 30 minutes</option>
                    <option value={60}>Every 1 hour</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="sync-mode"
                    className="block text-xs font-medium text-[#374151] dark:text-[#D1D5DB] mb-1.5"
                  >
                    Update mode
                  </label>
                  <select
                    id="sync-mode"
                    value={syncMode}
                    onChange={(e) => setSyncMode(e.target.value as 'merge' | 'replace')}
                    className="w-full h-11 rounded-xl border border-[#D1D5DB] dark:border-[#2C3342] bg-[#FAFAFB] dark:bg-[#0E1117] px-3 text-base sm:text-sm text-[#0B0D10] dark:text-white"
                  >
                    <option value="merge">Merge (update & add new)</option>
                    <option value="replace">Replace (mirror sheet)</option>
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2.5 text-xs text-[#0B0D10] dark:text-white cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={autoSyncEnabled}
                  onChange={(e) => setAutoSyncEnabled(e.target.checked)}
                  className="h-4 w-4 accent-[#2563EB]"
                />
                <span>Automatically check this sheet and update the dashboard</span>
              </label>

              {syncConfig?.lastCheckedAt && (
                <p className="text-[11px] font-mono tabular-nums text-[#5C6470] dark:text-[#9CA3AF]">
                  Last checked: {formatDateTime(syncConfig.lastCheckedAt)}
                  {syncConfig.lastMessage ? ` · ${syncConfig.lastMessage}` : ''}
                </p>
              )}

              <p className="text-xs text-[#5C6470] dark:text-[#9CA3AF] leading-relaxed">
                Works with sheets shared as &ldquo;Anyone with the link can view&rdquo; or when <span className="font-mono text-[11px]">GOOGLE_SHEETS_API_KEY</span> is set on the server.
              </p>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <button
              type="button"
              onClick={() => void handleCheckAndSyncNow()}
              disabled={runningSync || savingSync || loading}
              className="h-11 px-4 rounded-xl bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] transition-colors inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${runningSync ? 'animate-spin' : ''}`} />
              <span>{runningSync ? 'Checking…' : 'Check & Update Now'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleSaveAutoSync()}
              disabled={savingSync || runningSync || loading}
              className="h-11 px-4 rounded-xl bg-[#0F1115] dark:bg-[#1F2430] text-white text-xs font-semibold hover:bg-[#232833] transition-colors cursor-pointer disabled:opacity-50"
            >
              {savingSync ? 'Saving…' : 'Save Auto-Sync'}
            </button>
            <button
              type="submit"
              disabled={loading || runningSync}
              className="h-11 px-4 rounded-xl border border-[#D1D5DB] dark:border-[#2C3342] text-xs font-semibold text-[#0B0D10] dark:text-white hover:bg-[#F3F4F6] dark:hover:bg-[#1F2430] transition-colors cursor-pointer disabled:opacity-50"
            >
              {loading ? 'Loading…' : 'Preview First'}
            </button>
          </div>
        </form>
      </div>

      {/* Preview & Column Mapping */}
      {preview && (
        <section className="card-surface overflow-hidden">
          <div className="p-6 border-b border-[#ECEEF1] dark:border-[#232833] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-xl font-semibold text-[#0B0D10] dark:text-white">
                Import Preview — {preview.sourceName}
              </h2>
              <p className="text-xs text-[#5C6470] dark:text-[#9CA3AF] mt-1 font-mono tabular-nums">
                Sheet: {preview.sheetName} · Header row #{preview.headerRowIndex + 1} · {preview.stats.rowsImported} parsed · {preview.stats.repeatedHeadersSkipped} repeated headers skipped · {preview.stats.sectionRowsDetected} sections detected · {preview.stats.blankRowsSkipped} blank rows ignored
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowMapping((s) => !s)}
                className="px-3.5 py-2 rounded-xl border border-[#D1D5DB] dark:border-[#2C3342] text-xs font-medium text-[#0B0D10] dark:text-white hover:bg-[#F3F4F6] dark:hover:bg-[#1F2430] cursor-pointer"
              >
                {showMapping ? 'Hide Column Mapping' : 'Adjust Column Mapping'}
              </button>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="px-3.5 py-2 rounded-xl border border-[#D1D5DB] dark:border-[#2C3342] text-xs font-medium text-[#5C6470] dark:text-[#9CA3AF] hover:text-[#0B0D10] dark:hover:text-white cursor-pointer"
              >
                Cancel (Keep Existing)
              </button>
            </div>
          </div>

          {/* Import Stats Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[#ECEEF1] dark:divide-[#232833] border-b border-[#ECEEF1] dark:border-[#232833] bg-[#F9FAFB] dark:bg-[#171B24]">
            <div className="p-4">
              <p className="text-[11px] text-[#5C6470] dark:text-[#9CA3AF]">Rows Imported</p>
              <p className="font-display text-2xl font-bold tabular-nums text-[#0B0D10] dark:text-white mt-0.5">
                {preview.stats.rowsImported}
              </p>
            </div>
            <div className="p-4">
              <p className="text-[11px] text-[#5C6470] dark:text-[#9CA3AF]">Rows Skipped</p>
              <p className="font-display text-2xl font-bold tabular-nums text-[#0B0D10] dark:text-white mt-0.5">
                {preview.stats.rowsSkipped}
              </p>
            </div>
            <div className="p-4">
              <p className="text-[11px] text-[#5C6470] dark:text-[#9CA3AF]">Duplicates Found</p>
              <p className={`font-display text-2xl font-bold tabular-nums mt-0.5 ${preview.stats.duplicatesFound > 0 ? 'text-[#B45309] dark:text-[#FBBF24]' : 'text-[#0B0D10] dark:text-white'}`}>
                {preview.stats.duplicatesFound}
              </p>
            </div>
            <div className="p-4">
              <p className="text-[11px] text-[#5C6470] dark:text-[#9CA3AF]">Missing Links</p>
              <p className={`font-display text-2xl font-bold tabular-nums mt-0.5 ${preview.stats.missingLinks > 0 ? 'text-[#B45309] dark:text-[#FBBF24]' : 'text-[#0B0D10] dark:text-white'}`}>
                {preview.stats.missingLinks}
              </p>
            </div>
            <div className="p-4 col-span-2 sm:col-span-1">
              <p className="text-[11px] text-[#5C6470] dark:text-[#9CA3AF]">Validation Errors</p>
              <p className={`font-display text-2xl font-bold tabular-nums mt-0.5 ${preview.stats.validationErrors > 0 ? 'text-[#DC2626]' : 'text-[#0B0D10] dark:text-white'}`}>
                {preview.stats.validationErrors}
              </p>
            </div>
          </div>

          {preview.warnings.length > 0 && (
            <div className="px-6 py-3 bg-[#FFFBEB] dark:bg-[#291E0B] border-b border-[#FDE68A] dark:border-[#78350F] text-xs text-[#92400E] dark:text-[#FCD34D]">
              {preview.warnings.join(' ')}
            </div>
          )}

          {/* Column Mapping Editor */}
          {showMapping && (
            <div className="p-6 border-b border-[#ECEEF1] dark:border-[#232833] bg-[#F8FAFC] dark:bg-[#10141B]">
              <h3 className="text-xs font-semibold text-[#0B0D10] dark:text-white mb-4">
                Column Mapping (change any field to re-parse preview live)
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {MAPPING_FIELDS.map(({ key, label }) => (
                  <div key={key}>
                    <label className="block text-[11px] font-medium text-[#5C6470] dark:text-[#9CA3AF] mb-1">
                      {label}
                    </label>
                    <select
                      value={preview.mapping[key] === null ? '' : String(preview.mapping[key])}
                      onChange={(e) => void handleMappingChange(key, e.target.value)}
                      className="w-full h-9 rounded-lg border border-[#D1D5DB] dark:border-[#2C3342] bg-white dark:bg-[#171B24] px-2.5 text-xs text-[#0B0D10] dark:text-white"
                    >
                      <option value="">Not mapped</option>
                      {preview.headers.map((header, idx) => (
                        <option key={`${idx}-${header}`} value={String(idx)}>
                          Col {idx + 1}: {header || '(blank)'}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Preview Rows — Mobile Cards */}
          <div className="md:hidden max-h-[420px] overflow-y-auto">
            <div className="px-4 py-2.5 bg-[#F9FAFB] dark:bg-[#171B24] border-b border-[#ECEEF1] dark:border-[#232833] flex items-center justify-between text-xs text-[#5C6470] dark:text-[#9CA3AF] sticky top-0 z-10">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  aria-label="Select all preview rows"
                  checked={preview.rows.length > 0 && selectedCount === preview.rows.length}
                  onChange={(e) => toggleSelectAll(e.target.checked)}
                  className="h-4 w-4 rounded accent-[#2563EB]"
                />
                <span>Select all ({selectedCount}/{preview.rows.length})</span>
              </label>
            </div>
            <div className="divide-y divide-[#ECEEF1] dark:divide-[#232833] text-xs">
              {preview.rows.map((row) => (
                <label
                  key={row.tempId}
                  className={`flex items-start gap-3 p-4 cursor-pointer ${
                    row.isDuplicate ? 'bg-[#FFFBEB]/60 dark:bg-[#291E0B]/30' : ''
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={row.selected}
                    onChange={() => toggleRowSelected(row.tempId)}
                    aria-label={`Include row ${row.videoName}`}
                    className="mt-1 h-4 w-4 rounded accent-[#2563EB] shrink-0"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-[11px] font-mono tabular-nums text-[#6B7280] dark:text-[#9CA3AF]">
                      <span>#{row.serialNumber}</span>
                      <span>·</span>
                      <span className={`font-sans font-semibold ${getStatusColorClass(row.status)}`}>
                        {row.status}
                      </span>
                      <span>·</span>
                      <span className="font-sans truncate max-w-[160px]">{row.section}</span>
                    </div>
                    <p className="text-sm font-medium text-[#0B0D10] dark:text-white leading-snug">
                      {row.videoName}
                    </p>
                    <p className="text-[11px] text-[#5C6470] dark:text-[#9CA3AF] truncate">
                      {row.isDuplicate
                        ? 'Duplicate · '
                        : row.linkInvalid
                          ? 'Invalid URL · '
                          : row.hasMissingLink
                            ? 'Final link pending · '
                            : 'Ready · '}
                      {row.totalChanges !== null ? `${row.totalChanges} cr` : '—'}
                    </p>
                  </div>
                </label>
              ))}
            </div>
          </div>

          {/* Preview Rows Table */}
          <div className="hidden md:block overflow-x-auto max-h-[440px]">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 z-10 bg-[#F9FAFB] dark:bg-[#171B24] border-b border-[#ECEEF1] dark:border-[#232833] text-xs font-medium text-[#5C6470] dark:text-[#9CA3AF]">
                <tr>
                  <th className="py-3 px-4 w-10">
                    <input
                      type="checkbox"
                      aria-label="Select all preview rows"
                      checked={preview.rows.length > 0 && selectedCount === preview.rows.length}
                      onChange={(e) => toggleSelectAll(e.target.checked)}
                      className="h-4 w-4 rounded accent-[#2563EB]"
                    />
                  </th>
                  <th className="py-3 px-3">#</th>
                  <th className="py-3 px-3">Video Name</th>
                  <th className="py-3 px-3">Section</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3 text-right">Changes</th>
                  <th className="py-3 px-3">Link</th>
                  <th className="py-3 px-3">Flags</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECEEF1] dark:divide-[#232833] text-xs">
                {preview.rows.map((row) => (
                  <tr
                    key={row.tempId}
                    className={
                      row.isDuplicate
                        ? 'bg-[#FFFBEB]/60 dark:bg-[#291E0B]/30'
                        : 'hover:bg-[#F9FAFB] dark:hover:bg-[#171B24]/50'
                    }
                  >
                    <td className="py-2.5 px-4">
                      <input
                        type="checkbox"
                        checked={row.selected}
                        onChange={() => toggleRowSelected(row.tempId)}
                        aria-label={`Include row ${row.videoName}`}
                        className="h-4 w-4 rounded accent-[#2563EB]"
                      />
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-[#6B7280] dark:text-[#9CA3AF]">
                      {row.serialNumber}
                    </td>
                    <td className="py-2.5 px-3 font-medium text-[#0B0D10] dark:text-white min-w-[200px]">
                      {row.videoName}
                    </td>
                    <td className="py-2.5 px-3 text-[#5C6470] dark:text-[#9CA3AF] whitespace-nowrap">
                      {row.section}
                    </td>
                    <td className={`py-2.5 px-3 font-semibold whitespace-nowrap ${getStatusColorClass(row.status)}`}>
                      {row.status}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right text-[#0B0D10] dark:text-white">
                      {row.totalChanges ?? '—'}
                    </td>
                    <td className="py-2.5 px-3 max-w-[180px] truncate text-[#5C6470] dark:text-[#9CA3AF]">
                      {row.videoUrl ? (
                        row.videoUrl
                      ) : row.linkInvalid ? (
                        <span className="text-[#DC2626] font-medium">Invalid URL</span>
                      ) : (
                        <span>Final link pending</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap text-[11px]">
                      {row.isDuplicate && (
                        <span className="text-[#B45309] dark:text-[#FBBF24] font-medium">
                          Duplicate
                        </span>
                      )}
                      {!row.isDuplicate && row.hasMissingLink && (
                        <span className="text-[#5C6470] dark:text-[#9CA3AF]">No link</span>
                      )}
                      {row.validationErrors.length > 0 && (
                        <span className="text-[#DC2626] ml-1.5">
                          {row.validationErrors[0]}
                        </span>
                      )}
                      {!row.isDuplicate && !row.hasMissingLink && row.validationErrors.length === 0 && (
                        <span className="text-[#15803D] dark:text-[#4ADE80]">Ready</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Commit Toolbar */}
          <div className="p-4 sm:p-5 border-t border-[#ECEEF1] dark:border-[#232833] bg-[#F9FAFB] dark:bg-[#171B24] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-3 sm:gap-4 text-xs">
              <label className="inline-flex items-center gap-2 min-h-[32px] cursor-pointer text-[#0B0D10] dark:text-white">
                <input
                  type="radio"
                  name="import-mode"
                  checked={commitMode === 'merge'}
                  onChange={() => setCommitMode('merge')}
                  className="h-4 w-4 accent-[#2563EB]"
                />
                <span>Merge with existing records</span>
              </label>
              <label className="inline-flex items-center gap-2 min-h-[32px] cursor-pointer text-[#0B0D10] dark:text-white">
                <input
                  type="radio"
                  name="import-mode"
                  checked={commitMode === 'replace'}
                  onChange={() => setCommitMode('replace')}
                  className="h-4 w-4 accent-[#2563EB]"
                />
                <span>Replace all published records</span>
              </label>
            </div>

            <button
              type="button"
              onClick={handleCommit}
              disabled={committing || selectedCount === 0}
              className="h-11 sm:h-10 px-5 rounded-xl bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap w-full sm:w-auto"
            >
              {committing ? 'Publishing…' : `Publish ${selectedCount} Selected Row(s)`}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
