export type VideoStatus = 'Draft' | 'In Progress' | 'In Review' | 'Completed' | 'Delivered';

export const VIDEO_STATUSES: VideoStatus[] = [
  'Draft',
  'In Progress',
  'In Review',
  'Completed',
  'Delivered',
];

export interface SheetSyncConfig {
  googleSheetUrl: string | null;
  sheetName: string;
  autoSyncEnabled: boolean;
  intervalMinutes: number;
  mode: 'merge' | 'replace';
  lastCheckedAt: string | null;
  lastChangedAt: string | null;
  lastContentHash: string | null;
  lastStatus: 'idle' | 'updated' | 'unchanged' | 'error';
  lastMessage: string | null;
}

export interface SheetSyncResult {
  changed: boolean;
  added: number;
  updated: number;
  totalVideos: number;
  checkedAt: string;
  message: string;
}

export interface ClientRecord {
  id: string;
  name: string;
  studioName: string;
  slug: string;
  logoUrl: string | null;
  contactMessage: string;
  hasPassword: boolean;
  syncConfig?: Omit<SheetSyncConfig, 'lastContentHash'>;
  lastUpdatedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface VideoRecord {
  id: string;
  clientId: string;
  serialNumber: string;
  videoName: string;
  videoUrl: string | null;
  status: VideoStatus;
  totalChanges: number | null;
  clientSuggestions: string | null;
  section: string;
  deliveryDate: string | null;
  clientVisible: boolean;
  archived: boolean;
  sourceRow: {
    rowNumber: number;
    raw: Record<string, string>;
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface PublicClientVideo {
  id: string;
  serialNumber: string;
  videoName: string;
  videoUrl: string | null;
  status: VideoStatus;
  totalChanges: number | null;
  clientSuggestions: string | null;
  section: string;
  deliveryDate: string | null;
  updatedAt: string;
}

export interface ImportRecord {
  id: string;
  clientId: string;
  sourceType: 'csv_upload' | 'xlsx_upload' | 'google_sheets' | 'seed';
  sourceName: string;
  sourceUrl: string | null;
  importedRows: number;
  skippedRows: number;
  duplicatesFound: number;
  missingLinks: number;
  errorSummary: string[];
  mode: 'merge' | 'replace' | 'seed';
  importedAt: string;
}

export interface ColumnMapping {
  serialNumber: number | null;
  videoName: number | null;
  videoUrl: number | null;
  status: number | null;
  totalChanges: number | null;
  clientSuggestions: number | null;
  section: number | null;
  deliveryDate: number | null;
}

export interface ParsedImportRow {
  tempId: string;
  rowNumber: number;
  serialNumber: string;
  videoName: string;
  videoUrl: string | null;
  rawUrl: string;
  status: VideoStatus;
  rawStatus: string;
  totalChanges: number | null;
  clientSuggestions: string | null;
  section: string;
  deliveryDate: string | null;
  isDuplicate: boolean;
  duplicateReason: string | null;
  hasMissingLink: boolean;
  linkInvalid: boolean;
  validationErrors: string[];
  selected: boolean;
  sourceRow: {
    rowNumber: number;
    raw: Record<string, string>;
  };
}

export interface ImportPreviewResult {
  sourceType: 'csv_upload' | 'xlsx_upload' | 'google_sheets';
  sourceName: string;
  sourceUrl: string | null;
  sheetName: string;
  availableSheets: string[];
  headerRowIndex: number;
  headers: string[];
  mapping: ColumnMapping;
  rawMatrix: string[][];
  rows: ParsedImportRow[];
  stats: {
    totalRawRows: number;
    rowsImported: number;
    rowsSkipped: number;
    repeatedHeadersSkipped: number;
    sectionRowsDetected: number;
    blankRowsSkipped: number;
    duplicatesFound: number;
    missingLinks: number;
    invalidLinks: number;
    validationErrors: number;
  };
  warnings: string[];
}

export interface DashboardSummary {
  totalVideos: number;
  visibleToClient: number;
  delivered: number;
  completed: number;
  inReview: number;
  inProgress: number;
  draft: number;
  totalChangeRequests: number;
  missingLinks: number;
  latestDeliveryDate: string | null;
  sectionBreakdown: Array<{
    section: string;
    total: number;
    delivered: number;
    completed: number;
    inReview: number;
    inProgress: number;
    draft: number;
    changes: number;
  }>;
  lastImportAt: string | null;
  lastImportStatus: string | null;
}
