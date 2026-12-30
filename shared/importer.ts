import * as XLSX from 'xlsx';
import type {
  ColumnMapping,
  ImportPreviewResult,
  ParsedImportRow,
  VideoRecord,
  VideoStatus,
} from './types.ts';

export const HEADER_ALIASES: Record<keyof ColumnMapping, string[]> = {
  serialNumber: [
    's no',
    'sno',
    's.no',
    's. no',
    'serial number',
    'serial no',
    'serial',
    'sl no',
    'sr no',
    '#',
    'no',
  ],
  videoName: [
    'video name',
    'videoname',
    'title',
    'video title',
    'name',
    'deliverable',
    'asset name',
  ],
  videoUrl: [
    'link',
    'video link',
    'final link',
    'url',
    'video url',
    'frame.io link',
    'frame link',
    'delivery link',
    'final video link',
    'final url',
  ],
  status: ['progress', 'status', 'stage', 'state', 'delivery status'],
  totalChanges: [
    'total changes made',
    'total changes',
    'changes',
    'change count',
    'revisions',
    'edits',
    'no of changes',
  ],
  clientSuggestions: [
    'client suggestions- cr-change request',
    'client suggestions / cr – change request',
    'client suggestions / cr - change request',
    'client suggestions',
    'change request',
    'cr',
    'suggestions',
    'feedback',
    'notes',
    'comments',
    'revision notes',
  ],
  section: ['section', 'period', 'delivery period', 'campaign', 'group', 'month', 'batch'],
  deliveryDate: ['delivery date', 'delivered date', 'date', 'published date', 'completed date'],
};

/** Strips invisible control chars and collapses excessive whitespace. */
export function sanitizeText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

/** Validates an external video delivery URL; allows only http/https. */
export function validateExternalUrl(raw: unknown): {
  url: string | null;
  invalid: boolean;
  empty: boolean;
} {
  const cleaned = sanitizeText(raw);
  if (!cleaned) {
    return { url: null, invalid: false, empty: true };
  }

  // Reject bare punctuation or dangerous schemes
  const lower = cleaned.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('file:')
  ) {
    return { url: null, invalid: true, empty: false };
  }

  // Require an explicit http(s) scheme or obvious domain? Only allow valid http/https URLs.
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { url: null, invalid: true, empty: false };
    }
    if (!parsed.hostname || !parsed.hostname.includes('.')) {
      return { url: null, invalid: true, empty: false };
    }
    return { url: parsed.toString(), invalid: false, empty: false };
  } catch {
    return { url: null, invalid: true, empty: false };
  }
}

/** Normalizes header text for case-insensitive, punctuation-tolerant matching. */
export function normalizeHeaderKey(header: string): string {
  return sanitizeText(header)
    .toLowerCase()
    .replace(/[–—]/g, '-')
    .replace(/[^a-z0-9#]+/g, ' ')
    .trim();
}

/** Matches a raw status label to one of the 5 canonical VideoStatus values. */
export function normalizeStatus(raw: unknown): VideoStatus {
  const s = normalizeHeaderKey(String(raw ?? ''));
  if (!s) return 'Draft';
  if (s.includes('deliver') || s.includes('shipped') || s.includes('sent') || s.includes('finalized')) {
    return 'Delivered';
  }
  if (s.includes('complet') || s.includes('done') || s.includes('approved') || s.includes('ready')) {
    return 'Completed';
  }
  if (s.includes('review') || s.includes('feedback') || s.includes('qa') || s.includes('revision')) {
    return 'In Review';
  }
  if (s.includes('progress') || s.includes('edit') || s.includes('wip') || s.includes('working')) {
    return 'In Progress';
  }
  return 'Draft';
}

/** Parses total changes count into a non-negative integer when possible. */
export function parseTotalChanges(raw: unknown): number | null {
  const cleaned = sanitizeText(raw);
  if (!cleaned) return null;
  const direct = Number(cleaned);
  if (Number.isFinite(direct) && direct >= 0) {
    return Math.round(direct);
  }
  const match = cleaned.match(/\d+/);
  if (match) {
    return Number.parseInt(match[0], 10);
  }
  return null;
}

/** Infers a YYYY-MM-DD delivery date from explicit date cell or section/title text when available. */
export function parseDeliveryDate(raw: unknown): string | null {
  const cleaned = sanitizeText(raw);
  if (!cleaned) return null;
  const isoMatch = cleaned.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  const timestamp = Date.parse(cleaned);
  if (!Number.isNaN(timestamp)) {
    const d = new Date(timestamp);
    return d.toISOString().slice(0, 10);
  }
  return null;
}

function matchHeaderField(cell: string): keyof ColumnMapping | null {
  const norm = normalizeHeaderKey(cell);
  if (!norm) return null;
  const fields: Array<keyof ColumnMapping> = [
    'clientSuggestions',
    'serialNumber',
    'videoName',
    'videoUrl',
    'totalChanges',
    'status',
    'section',
    'deliveryDate',
  ];

  // Exact match first
  for (const field of fields) {
    for (const alias of HEADER_ALIASES[field]) {
      if (norm === normalizeHeaderKey(alias)) return field;
    }
  }
  // Substring match for longer multi-word headers like "Client Suggestions- CR-Change Request"
  for (const field of fields) {
    for (const alias of HEADER_ALIASES[field]) {
      const aliasNorm = normalizeHeaderKey(alias);
      if (aliasNorm.length >= 4 && norm.includes(aliasNorm)) return field;
    }
  }
  // Special case for "client suggestions" + "cr"
  if (norm.includes('suggestion') || (norm.includes('change') && norm.includes('request'))) {
    return 'clientSuggestions';
  }
  return null;
}

export function scoreHeaderRow(row: string[]): {
  score: number;
  mapping: ColumnMapping;
  headers: string[];
} {
  const mapping: ColumnMapping = {
    serialNumber: null,
    videoName: null,
    videoUrl: null,
    status: null,
    totalChanges: null,
    clientSuggestions: null,
    section: null,
    deliveryDate: null,
  };
  let score = 0;
  const headers = row.map((c) => sanitizeText(c));
  const usedFields = new Set<keyof ColumnMapping>();

  headers.forEach((cell, idx) => {
    const field = matchHeaderField(cell);
    if (field && !usedFields.has(field)) {
      mapping[field] = idx;
      usedFields.add(field);
      score += field === 'videoName' || field === 'videoUrl' ? 3 : 2;
    }
  });

  return { score, mapping, headers };
}

export function isBlankRow(row: string[]): boolean {
  return row.every((cell) => sanitizeText(cell) === '');
}

/** Detects whether a row is a repeated column-header row inside the sheet body. */
export function isHeaderRow(row: string[]): boolean {
  const { score, mapping } = scoreHeaderRow(row);
  // Require at least videoName plus one other mapped column, or score >= 5
  return score >= 5 || (mapping.videoName !== null && (mapping.serialNumber !== null || mapping.videoUrl !== null || mapping.status !== null));
}

/** Recognizes section-title rows (e.g. "Disclaimer Updated", "December Delivered Videos"). */
export function detectSectionTitleRow(row: string[]): string | null {
  const nonEmpty = row.map((c) => sanitizeText(c)).filter(Boolean);
  if (nonEmpty.length === 0) return null;
  if (isHeaderRow(row)) return null;

  // Usually a single descriptive cell with letters, no URL, and not just a number
  if (nonEmpty.length === 1) {
    const text = nonEmpty[0];
    if (text.length >= 3 && !/^https?:\/\//i.test(text) && !/^\d+$/.test(text)) {
      return text;
    }
  }
  return null;
}

export function buildDuplicateKey(videoName: string, videoUrl: string | null): string {
  const nameKey = sanitizeText(videoName).toLowerCase().replace(/\s+/g, ' ');
  const urlKey = (videoUrl ?? '').toLowerCase().replace(/\/+$/, '');
  return `${nameKey}||${urlKey}`;
}

function defaultSectionFromHint(sheetName: string): string {
  const cleaned = sanitizeText(sheetName);
  if (!cleaned || /^sheet\d*$/i.test(cleaned) || /^task$/i.test(cleaned)) {
    return 'November Completed Videos';
  }
  return cleaned;
}

export interface ParseMatrixOptions {
  matrix: string[][];
  sourceType: 'csv_upload' | 'xlsx_upload' | 'google_sheets';
  sourceName: string;
  sourceUrl?: string | null;
  sheetName?: string;
  availableSheets?: string[];
  existingVideos?: Pick<VideoRecord, 'videoName' | 'videoUrl' | 'archived'>[];
  customMapping?: Partial<ColumnMapping>;
  headerRowOverride?: number;
  defaultSection?: string;
}

export function parseMatrixToPreview(options: ParseMatrixOptions): ImportPreviewResult {
  const {
    matrix,
    sourceType,
    sourceName,
    sourceUrl = null,
    sheetName = 'Task',
    availableSheets = [sheetName],
    existingVideos = [],
    customMapping,
    headerRowOverride,
  } = options;

  const warnings: string[] = [];
  let headerRowIndex = -1;
  let bestScore = 0;
  let bestMapping: ColumnMapping = {
    serialNumber: null,
    videoName: null,
    videoUrl: null,
    status: null,
    totalChanges: null,
    clientSuggestions: null,
    section: null,
    deliveryDate: null,
  };
  let bestHeaders: string[] = [];

  if (typeof headerRowOverride === 'number' && headerRowOverride >= 0 && headerRowOverride < matrix.length) {
    const scored = scoreHeaderRow(matrix[headerRowOverride]);
    headerRowIndex = headerRowOverride;
    bestMapping = scored.mapping;
    bestHeaders = scored.headers;
  } else {
    const searchLimit = Math.min(matrix.length, 30);
    for (let i = 0; i < searchLimit; i++) {
      const row = matrix[i] ?? [];
      if (isBlankRow(row)) continue;
      const scored = scoreHeaderRow(row);
      if (scored.score > bestScore) {
        bestScore = scored.score;
        headerRowIndex = i;
        bestMapping = scored.mapping;
        bestHeaders = scored.headers;
      }
    }
  }

  if (headerRowIndex === -1) {
    return {
      sourceType,
      sourceName,
      sourceUrl,
      sheetName,
      availableSheets,
      headerRowIndex: 0,
      headers: [],
      mapping: bestMapping,
      rawMatrix: matrix,
      rows: [],
      stats: {
        totalRawRows: matrix.length,
        rowsImported: 0,
        rowsSkipped: matrix.length,
        repeatedHeadersSkipped: 0,
        sectionRowsDetected: 0,
        blankRowsSkipped: 0,
        duplicatesFound: 0,
        missingLinks: 0,
        invalidLinks: 0,
        validationErrors: 1,
      },
      warnings: ['No recognizable column header row was found. Please verify the file or adjust column mapping manually.'],
    };
  }

  const activeMapping: ColumnMapping = {
    ...bestMapping,
    ...(customMapping ?? {}),
  };

  if (activeMapping.videoName === null) {
    warnings.push('Could not automatically map the "Video Name" column. Select it in Column Mapping before publishing.');
  }

  const existingKeys = new Set<string>();
  for (const v of existingVideos) {
    if (!v.archived) {
      existingKeys.add(buildDuplicateKey(v.videoName, v.videoUrl));
    }
  }

  const seenInFile = new Set<string>();
  let currentSection = options.defaultSection
    ? sanitizeText(options.defaultSection)
    : defaultSectionFromHint(sheetName);
  let blankRowsSkipped = 0;
  let repeatedHeadersSkipped = 0;
  let sectionRowsDetected = 0;
  let rowsSkipped = 0;
  let duplicatesFound = 0;
  let missingLinks = 0;
  let invalidLinks = 0;
  let validationErrors = 0;

  const rows: ParsedImportRow[] = [];

  // Track rows before the header row as skipped (unless they set a section title)
  for (let i = 0; i < headerRowIndex; i++) {
    const preRow = matrix[i] ?? [];
    if (isBlankRow(preRow)) {
      blankRowsSkipped++;
      rowsSkipped++;
    } else {
      const maybeSection = detectSectionTitleRow(preRow);
      if (maybeSection) {
        currentSection = maybeSection;
        sectionRowsDetected++;
      }
      rowsSkipped++;
    }
  }

  // Use a local mutable mapping so repeated headers with slightly different columns re-align safely
  let rowMapping: ColumnMapping = { ...activeMapping };
  let activeHeaders = bestHeaders;

  for (let i = headerRowIndex + 1; i < matrix.length; i++) {
    const row = matrix[i] ?? [];
    if (isBlankRow(row)) {
      blankRowsSkipped++;
      rowsSkipped++;
      continue;
    }

    if (isHeaderRow(row)) {
      const repeated = scoreHeaderRow(row);
      // Merge newly detected column indices while honoring manual overrides for header row
      if (!customMapping) {
        rowMapping = {
          serialNumber: repeated.mapping.serialNumber ?? rowMapping.serialNumber,
          videoName: repeated.mapping.videoName ?? rowMapping.videoName,
          videoUrl: repeated.mapping.videoUrl ?? rowMapping.videoUrl,
          status: repeated.mapping.status ?? rowMapping.status,
          totalChanges: repeated.mapping.totalChanges ?? rowMapping.totalChanges,
          clientSuggestions: repeated.mapping.clientSuggestions ?? rowMapping.clientSuggestions,
          section: repeated.mapping.section ?? rowMapping.section,
          deliveryDate: repeated.mapping.deliveryDate ?? rowMapping.deliveryDate,
        };
      }
      repeatedHeadersSkipped++;
      rowsSkipped++;
      continue;
    }

    const sectionTitle = detectSectionTitleRow(row);
    if (sectionTitle) {
      currentSection = sectionTitle;
      sectionRowsDetected++;
      rowsSkipped++;
      continue;
    }

    const getCell = (colIdx: number | null): string => {
      if (colIdx === null || colIdx < 0 || colIdx >= row.length) return '';
      return sanitizeText(row[colIdx]);
    };

    const videoName = getCell(rowMapping.videoName);
    const serialNumber = getCell(rowMapping.serialNumber) || String(rows.length + 1);
    const rawUrl = getCell(rowMapping.videoUrl);
    const urlCheck = validateExternalUrl(rawUrl);
    const rawStatus = getCell(rowMapping.status);
    const status = rawStatus ? normalizeStatus(rawStatus) : 'Draft';
    const rawChanges = getCell(rowMapping.totalChanges);
    const totalChanges = parseTotalChanges(rawChanges);
    const clientSuggestionsRaw = getCell(rowMapping.clientSuggestions);
    const clientSuggestions = clientSuggestionsRaw || null;
    const explicitSection = getCell(rowMapping.section);
    const section = explicitSection || currentSection || 'General Deliverables';
    const rawDeliveryDate = getCell(rowMapping.deliveryDate);
    const deliveryDate = parseDeliveryDate(rawDeliveryDate);

    const rowErrors: string[] = [];
    if (!videoName) {
      rowErrors.push('Missing video name.');
      validationErrors++;
      rowsSkipped++;
      continue;
    }

    if (urlCheck.invalid) {
      rowErrors.push(`Invalid delivery URL: "${rawUrl.slice(0, 60)}"`);
      invalidLinks++;
      validationErrors++;
    } else if (urlCheck.empty) {
      missingLinks++;
    }

    const dupKey = buildDuplicateKey(videoName, urlCheck.url);
    let isDuplicate = false;
    let duplicateReason: string | null = null;
    if (seenInFile.has(dupKey)) {
      isDuplicate = true;
      duplicateReason = 'Duplicate row inside this spreadsheet';
      duplicatesFound++;
    } else if (existingKeys.has(dupKey)) {
      isDuplicate = true;
      duplicateReason = 'Matches an existing record in the database';
      duplicatesFound++;
    }
    seenInFile.add(dupKey);

    // Build raw sourceRow snapshot keyed by column header label
    const rawRecord: Record<string, string> = {};
    row.forEach((cell, idx) => {
      const key = activeHeaders[idx] || `Column ${idx + 1}`;
      rawRecord[key] = sanitizeText(cell);
    });

    rows.push({
      tempId: `row-${i + 1}-${serialNumber}`,
      rowNumber: i + 1,
      serialNumber,
      videoName,
      videoUrl: urlCheck.url,
      rawUrl,
      status,
      rawStatus,
      totalChanges,
      clientSuggestions,
      section,
      deliveryDate,
      isDuplicate,
      duplicateReason,
      hasMissingLink: urlCheck.empty,
      linkInvalid: urlCheck.invalid,
      validationErrors: rowErrors,
      selected: !isDuplicate,
      sourceRow: {
        rowNumber: i + 1,
        raw: rawRecord,
      },
    });
  }

  return {
    sourceType,
    sourceName,
    sourceUrl,
    sheetName,
    availableSheets,
    headerRowIndex,
    headers: bestHeaders,
    mapping: activeMapping,
    rawMatrix: matrix,
    rows,
    stats: {
      totalRawRows: matrix.length,
      rowsImported: rows.length,
      rowsSkipped,
      repeatedHeadersSkipped,
      sectionRowsDetected,
      blankRowsSkipped,
      duplicatesFound,
      missingLinks,
      invalidLinks,
      validationErrors,
    },
    warnings,
  };
}

/** Parses an uploaded XLSX or CSV Buffer/Uint8Array using SheetJS. */
export function parseSpreadsheetBuffer(
  data: Buffer | Uint8Array,
  options: {
    sourceType: 'csv_upload' | 'xlsx_upload' | 'google_sheets';
    sourceName: string;
    sourceUrl?: string | null;
    sheetName?: string;
    existingVideos?: Pick<VideoRecord, 'videoName' | 'videoUrl' | 'archived'>[];
    customMapping?: Partial<ColumnMapping>;
    headerRowOverride?: number;
    defaultSection?: string;
  },
): ImportPreviewResult {
  const workbook = XLSX.read(data, {
    type: 'buffer',
    raw: false,
    cellDates: true,
    dense: false,
    cellFormula: false,
    cellHTML: false,
    cellStyles: false,
    sheetRows: 2000,
  });

  const availableSheets = workbook.SheetNames;
  if (availableSheets.length === 0) {
    throw new Error('The uploaded spreadsheet contains no worksheets.');
  }

  // Prefer requested sheet, or a sheet named "Task" (trimmed, case-insensitive), else first sheet
  let chosenSheet = availableSheets[0];
  if (options.sheetName && availableSheets.includes(options.sheetName)) {
    chosenSheet = options.sheetName;
  } else {
    const taskSheet = availableSheets.find((name) => name.trim().toLowerCase() === 'task');
    if (taskSheet) chosenSheet = taskSheet;
  }

  const sheet = workbook.Sheets[chosenSheet];
  const matrix = XLSX.utils.sheet_to_json<string[]>(sheet, {
    header: 1,
    defval: '',
    raw: false,
    blankrows: true,
  });

  const normalizedMatrix = matrix.map((r) =>
    Array.isArray(r) ? r.map((cell) => (cell === null || cell === undefined ? '' : String(cell))) : [],
  );

  return parseMatrixToPreview({
    matrix: normalizedMatrix,
    sourceType: options.sourceType,
    sourceName: options.sourceName,
    sourceUrl: options.sourceUrl,
    sheetName: chosenSheet,
    availableSheets,
    existingVideos: options.existingVideos,
    customMapping: options.customMapping,
    headerRowOverride: options.headerRowOverride,
    defaultSection: options.defaultSection,
  });
}

/** Extracts Google Sheet ID and optional gid strictly from a validated docs.google.com URL. */
export function parseGoogleSheetsUrl(rawUrl: string): {
  spreadsheetId: string;
  gid: string | null;
} | null {
  const trimmed = sanitizeText(rawUrl);
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.hostname !== 'docs.google.com') return null;
    const match = parsed.pathname.match(/^\/spreadsheets\/d\/([a-zA-Z0-9_-]{10,})/);
    if (!match) return null;
    const hashGid = parsed.hash.match(/gid=(\d+)/)?.[1] ?? null;
    const queryGid = parsed.searchParams.get('gid');
    return {
      spreadsheetId: match[1],
      gid: queryGid || hashGid,
    };
  } catch {
    return null;
  }
}
