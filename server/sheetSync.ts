import crypto from 'node:crypto';
import {
  buildDuplicateKey,
  parseGoogleSheetsUrl,
  parseMatrixToPreview,
  parseSpreadsheetBuffer,
  sanitizeText,
  validateExternalUrl,
} from '../shared/importer.ts';
import type {
  ImportPreviewResult,
  ParsedImportRow,
  SheetSyncResult,
  VideoRecord,
} from '../shared/types.ts';
import {
  createDefaultSyncConfig,
  type StoredClient,
  type VideoDeliveryDatabase,
} from './db.ts';

export class SheetSyncHttpError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'SheetSyncHttpError';
    this.status = status;
  }
}

const activeSyncs = new WeakSet<VideoDeliveryDatabase>();

function normalizeNameKey(name: string): string {
  return sanitizeText(name).toLowerCase().replace(/\s+/g, ' ');
}

export function computeRowsHash(rows: ParsedImportRow[]): string {
  const canonical = rows.map((r) => [
    sanitizeText(r.serialNumber),
    sanitizeText(r.videoName),
    r.videoUrl ?? '',
    r.status,
    r.totalChanges ?? '',
    r.clientSuggestions ? sanitizeText(r.clientSuggestions) : '',
    sanitizeText(r.section),
    r.deliveryDate ?? '',
  ]);
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

export async function fetchGoogleSheetPreview(
  db: VideoDeliveryDatabase,
  rawUrl: string,
  requestedSheetName?: string,
): Promise<ImportPreviewResult> {
  const sheetInfo = parseGoogleSheetsUrl(rawUrl);
  if (!sheetInfo) {
    throw new SheetSyncHttpError(
      'Only valid Google Sheets URLs (https://docs.google.com/spreadsheets/d/...) are permitted.',
      400,
    );
  }

  const apiKey = process.env.GOOGLE_SHEETS_API_KEY?.trim();
  const targetSheet = requestedSheetName?.trim() || 'Task ';
  let matrix: string[][] | null = null;
  let resolvedSheetName = targetSheet;
  let availableSheets: string[] = [targetSheet];

  // Option 1: Official Google Sheets API when GOOGLE_SHEETS_API_KEY is configured
  if (apiKey) {
    const metaUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetInfo.spreadsheetId)}?fields=sheets.properties.title&key=${encodeURIComponent(apiKey)}`;
    const metaRes = await fetch(metaUrl, { signal: AbortSignal.timeout(10000) });
    if (metaRes.ok) {
      const metaJson = (await metaRes.json()) as {
        sheets?: Array<{ properties?: { title?: string } }>;
      };
      const titles = (metaJson.sheets ?? [])
        .map((s) => s.properties?.title || '')
        .filter(Boolean);
      if (titles.length > 0) {
        availableSheets = titles;
        const preferred =
          titles.find((t) => t === requestedSheetName) ||
          titles.find((t) => t.trim().toLowerCase() === 'task') ||
          titles[0];
        resolvedSheetName = preferred;
      }
      const rangeUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetInfo.spreadsheetId)}/values/${encodeURIComponent(resolvedSheetName)}?key=${encodeURIComponent(apiKey)}`;
      const valuesRes = await fetch(rangeUrl, { signal: AbortSignal.timeout(12000) });
      if (valuesRes.ok) {
        const valuesJson = (await valuesRes.json()) as { values?: unknown[][] };
        if (Array.isArray(valuesJson.values)) {
          matrix = valuesJson.values.map((row) => row.map((c) => (c == null ? '' : String(c))));
        }
      }
    }
  }

  const client = db.getPrimaryClient();
  const existingVideos = db.getClientVideos(client.id);

  if (matrix) {
    return parseMatrixToPreview({
      matrix,
      sourceType: 'google_sheets',
      sourceName: `Google Sheet (${resolvedSheetName})`,
      sourceUrl: rawUrl.trim(),
      sheetName: resolvedSheetName,
      availableSheets,
      existingVideos,
    });
  }

  // Option 2: Public CSV export fallback strictly from docs.google.com
  const exportParams = new URLSearchParams({ format: 'csv' });
  if (sheetInfo.gid) {
    exportParams.set('gid', sheetInfo.gid);
  } else if (requestedSheetName?.trim()) {
    exportParams.set('sheet', requestedSheetName.trim());
  }
  const csvUrl = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetInfo.spreadsheetId)}/export?${exportParams.toString()}`;
  const csvRes = await fetch(csvUrl, {
    signal: AbortSignal.timeout(12000),
    redirect: 'follow',
  });

  if (!csvRes.ok) {
    throw new SheetSyncHttpError(
      'Could not access that Google Sheet. Make sure the sheet is shared as "Anyone with the link can view" or configure GOOGLE_SHEETS_API_KEY on the server.',
      502,
    );
  }

  const contentType = csvRes.headers.get('content-type') || '';
  const arrayBuf = await csvRes.arrayBuffer();
  const buffer = Buffer.from(arrayBuf);

  if (
    contentType.includes('text/html') ||
    buffer.subarray(0, 15).toString('utf8').toLowerCase().includes('<!doctype html')
  ) {
    throw new SheetSyncHttpError(
      'This Google Sheet requires sign-in. Share it as "Anyone with the link can view" or export it as XLSX/CSV and upload it directly.',
      403,
    );
  }

  return parseSpreadsheetBuffer(buffer, {
    sourceType: 'google_sheets',
    sourceName: `Google Sheet (${sheetInfo.spreadsheetId.slice(0, 8)}…)`,
    sourceUrl: rawUrl.trim(),
    sheetName: requestedSheetName?.trim() || 'Task ',
    existingVideos,
  });
}

export function applySyncedRows(
  db: VideoDeliveryDatabase,
  client: StoredClient,
  preview: ImportPreviewResult,
  options: {
    mode: 'merge' | 'replace';
    trigger: 'auto' | 'manual';
    force?: boolean;
  },
): SheetSyncResult {
  const now = new Date().toISOString();
  const syncConfig = client.syncConfig ?? createDefaultSyncConfig();
  client.syncConfig = syncConfig;

  if (preview.mapping.videoName === null || preview.rows.length === 0) {
    const msg =
      preview.warnings[0] || 'No valid video rows were found in the Google Sheet.';
    syncConfig.lastCheckedAt = now;
    syncConfig.lastStatus = 'error';
    syncConfig.lastMessage = msg;
    db.save();
    throw new SheetSyncHttpError(msg, 400);
  }

  const contentHash = computeRowsHash(preview.rows);
  syncConfig.lastCheckedAt = now;

  if (!options.force && syncConfig.lastContentHash && syncConfig.lastContentHash === contentHash) {
    const msg = 'Sheet checked — dashboard is already up to date.';
    syncConfig.lastStatus = 'unchanged';
    syncConfig.lastMessage = msg;
    db.save();
    return {
      changed: false,
      added: 0,
      updated: 0,
      totalVideos: db.getClientVideos(client.id).filter((v) => !v.archived).length,
      checkedAt: now,
      message: msg,
    };
  }

  const data = db.getData();
  const errorSummary: string[] = [];
  let added = 0;
  let updated = 0;

  const incomingVideos: VideoRecord[] = [];
  for (const row of preview.rows) {
    const urlCheck = validateExternalUrl(row.videoUrl ?? '');
    if (urlCheck.invalid) {
      errorSummary.push(`Skipped invalid URL on "${row.videoName}".`);
    }
    incomingVideos.push({
      id: `vid-${crypto.randomUUID().slice(0, 8)}`,
      clientId: client.id,
      serialNumber: sanitizeText(row.serialNumber),
      videoName: sanitizeText(row.videoName),
      videoUrl: urlCheck.invalid ? null : urlCheck.url,
      status: row.status,
      totalChanges: row.totalChanges,
      clientSuggestions: row.clientSuggestions ? sanitizeText(row.clientSuggestions) : null,
      section: sanitizeText(row.section) || 'General Deliverables',
      deliveryDate: row.deliveryDate ? sanitizeText(row.deliveryDate) : null,
      clientVisible: row.status === 'Completed' || row.status === 'Delivered',
      archived: false,
      sourceRow: row.sourceRow,
      createdAt: now,
      updatedAt: now,
    });
  }

  if (options.mode === 'replace') {
    data.videos = data.videos.filter((v) => v.clientId !== client.id).concat(incomingVideos);
    added = incomingVideos.length;
  } else {
    // Merge mode: match by exact name+URL key first, then normalized video name
    // so filling in a blank delivery link or editing status updates in-place.
    const existingByDupKey = new Map<string, VideoRecord>();
    const existingByName = new Map<string, VideoRecord>();
    for (const v of data.videos) {
      if (v.clientId === client.id && !v.archived) {
        existingByDupKey.set(buildDuplicateKey(v.videoName, v.videoUrl), v);
        const nameKey = normalizeNameKey(v.videoName);
        if (!existingByName.has(nameKey)) {
          existingByName.set(nameKey, v);
        }
      }
    }

    const matchedIds = new Set<string>();
    for (const incoming of incomingVideos) {
      const dupKey = buildDuplicateKey(incoming.videoName, incoming.videoUrl);
      const nameKey = normalizeNameKey(incoming.videoName);
      let match = existingByDupKey.get(dupKey);
      if (!match) {
        const candidate = existingByName.get(nameKey);
        if (candidate && !matchedIds.has(candidate.id)) {
          match = candidate;
        }
      }

      if (match) {
        matchedIds.add(match.id);
        const changedFields =
          match.serialNumber !== incoming.serialNumber ||
          match.videoUrl !== incoming.videoUrl ||
          match.status !== incoming.status ||
          match.totalChanges !== incoming.totalChanges ||
          match.clientSuggestions !== incoming.clientSuggestions ||
          match.section !== incoming.section ||
          (incoming.deliveryDate !== null && match.deliveryDate !== incoming.deliveryDate);

        if (changedFields) {
          match.serialNumber = incoming.serialNumber;
          match.videoUrl = incoming.videoUrl;
          match.status = incoming.status;
          match.totalChanges = incoming.totalChanges;
          match.clientSuggestions = incoming.clientSuggestions;
          match.section = incoming.section;
          if (incoming.deliveryDate) match.deliveryDate = incoming.deliveryDate;
          match.sourceRow = incoming.sourceRow;
          match.updatedAt = now;
          updated++;
        }
        existingByDupKey.set(dupKey, match);
      } else {
        data.videos.push(incoming);
        existingByDupKey.set(dupKey, incoming);
        existingByName.set(nameKey, incoming);
        matchedIds.add(incoming.id);
        added++;
      }
    }
  }

  const totalVideos = db.getClientVideos(client.id).filter((v) => !v.archived).length;
  const didChange = added > 0 || updated > 0 || options.mode === 'replace';

  syncConfig.lastContentHash = contentHash;
  if (didChange) {
    const label = options.trigger === 'auto' ? 'Auto-sync' : 'Manual sync';
    const msg =
      options.mode === 'replace'
        ? `${label}: replaced dashboard with ${incomingVideos.length} video(s).`
        : `${label}: ${added} added, ${updated} updated.`;
    syncConfig.lastChangedAt = now;
    syncConfig.lastStatus = 'updated';
    syncConfig.lastMessage = msg;
    client.lastUpdatedAt = now;
    client.updatedAt = now;

    data.imports.push({
      id: `imp-${crypto.randomUUID().slice(0, 8)}`,
      clientId: client.id,
      sourceType: 'google_sheets',
      sourceName: `${label}: ${preview.sourceName}`,
      sourceUrl: syncConfig.googleSheetUrl,
      importedRows: incomingVideos.length,
      skippedRows: preview.stats.rowsSkipped,
      duplicatesFound: preview.stats.duplicatesFound,
      missingLinks: incomingVideos.filter((v) => !v.videoUrl).length,
      errorSummary,
      mode: options.mode,
      importedAt: now,
    });
    db.save();
    return { changed: true, added, updated, totalVideos, checkedAt: now, message: msg };
  }

  const msg = 'Sheet checked — no video changes needed.';
  syncConfig.lastStatus = 'unchanged';
  syncConfig.lastMessage = msg;
  db.save();
  return { changed: false, added: 0, updated: 0, totalVideos, checkedAt: now, message: msg };
}

export async function runClientSheetSync(
  db: VideoDeliveryDatabase,
  options: { trigger: 'auto' | 'manual'; force?: boolean },
): Promise<SheetSyncResult> {
  const client = db.getPrimaryClient();
  const syncConfig = client.syncConfig ?? createDefaultSyncConfig();
  client.syncConfig = syncConfig;

  if (!syncConfig.googleSheetUrl) {
    throw new SheetSyncHttpError('Connect a Google Sheets URL before running sync.', 400);
  }

  if (activeSyncs.has(db)) {
    throw new SheetSyncHttpError('A sheet sync is already in progress. Try again in a moment.', 409);
  }

  activeSyncs.add(db);
  try {
    const preview = await fetchGoogleSheetPreview(
      db,
      syncConfig.googleSheetUrl,
      syncConfig.sheetName,
    );
    return applySyncedRows(db, client, preview, {
      mode: syncConfig.mode,
      trigger: options.trigger,
      force: options.force,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to check the connected Google Sheet.';
    syncConfig.lastCheckedAt = new Date().toISOString();
    syncConfig.lastStatus = 'error';
    syncConfig.lastMessage = message;
    db.save();
    if (err instanceof SheetSyncHttpError) throw err;
    throw new SheetSyncHttpError(message, 502);
  } finally {
    activeSyncs.delete(db);
  }
}
