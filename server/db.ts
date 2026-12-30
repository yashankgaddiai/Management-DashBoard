import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseSpreadsheetBuffer } from '../shared/importer.ts';
import type {
  ClientRecord,
  ImportRecord,
  SheetSyncConfig,
  VideoRecord,
} from '../shared/types.ts';

export function createDefaultSyncConfig(): SheetSyncConfig {
  return {
    googleSheetUrl: null,
    sheetName: 'Task ',
    autoSyncEnabled: false,
    intervalMinutes: 15,
    mode: 'merge',
    lastCheckedAt: null,
    lastChangedAt: null,
    lastContentHash: null,
    lastStatus: 'idle',
    lastMessage: null,
  };
}

export interface StoredClient {
  id: string;
  name: string;
  studioName: string;
  slug: string;
  logoUrl: string | null;
  contactMessage: string;
  passwordHash: string | null;
  syncConfig?: SheetSyncConfig;
  lastUpdatedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface StoredSession {
  id: string;
  tokenHash: string;
  role: 'admin' | 'client';
  clientId: string | null;
  clientSlug: string | null;
  email: string | null;
  createdAt: string;
  expiresAt: string;
}

export interface RateLimitEntry {
  key: string;
  attempts: number[];
  lockedUntil: string | null;
}

export interface DatabaseState {
  version: number;
  admin: {
    email: string | null;
    passwordHash: string | null;
    claimedAt: string | null;
  };
  clients: StoredClient[];
  videos: VideoRecord[];
  imports: ImportRecord[];
  sessions: StoredSession[];
  rateLimits: RateLimitEntry[];
}

const DEFAULT_DB_DIR = path.resolve(process.cwd(), 'data');
const BUNDLED_DB_PATH = path.resolve(DEFAULT_DB_DIR, 'vdd-db.json');
const DEFAULT_DB_PATH = process.env.VDD_DB_PATH
  ? path.resolve(process.env.VDD_DB_PATH)
  : process.env.VERCEL
    ? path.join(os.tmpdir(), 'vdd-db.json')
    : BUNDLED_DB_PATH;
const SEED_CSV_PATH = path.resolve(
  process.cwd(),
  'public',
  'assets',
  'aistudio',
  'S_Labs_Video_Client_Progress_eabfd1bc',
);

function inferSeedDeliveryDate(videoName: string, section: string): string | null {
  const ddmmyyyy = videoName.match(/\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/);
  if (ddmmyyyy) {
    const [, day, month, year] = ddmmyyyy;
    return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  }
  const combined = `${videoName} ${section}`.toLowerCase();
  if (combined.includes('december')) return '2025-12-18';
  if (combined.includes('nov 27')) return '2025-11-27';
  if (combined.includes('nov 13')) return '2025-11-13';
  if (combined.includes('nov 09')) return '2025-11-09';
  if (combined.includes('disclaimer')) return '2025-11-27';
  return '2025-11-18';
}

export function sanitizeSyncConfig(config?: SheetSyncConfig): Omit<SheetSyncConfig, 'lastContentHash'> {
  const base = { ...createDefaultSyncConfig(), ...(config ?? {}) };
  return {
    googleSheetUrl: base.googleSheetUrl,
    sheetName: base.sheetName,
    autoSyncEnabled: base.autoSyncEnabled,
    intervalMinutes: base.intervalMinutes,
    mode: base.mode,
    lastCheckedAt: base.lastCheckedAt,
    lastChangedAt: base.lastChangedAt,
    lastStatus: base.lastStatus,
    lastMessage: base.lastMessage,
  };
}

export function sanitizeClientRecord(client: StoredClient): ClientRecord {
  return {
    id: client.id,
    name: client.name,
    studioName: client.studioName,
    slug: client.slug,
    logoUrl: client.logoUrl,
    contactMessage: client.contactMessage,
    hasPassword: Boolean(client.passwordHash),
    syncConfig: sanitizeSyncConfig(client.syncConfig),
    lastUpdatedAt: client.lastUpdatedAt,
    createdAt: client.createdAt,
    updatedAt: client.updatedAt,
  };
}

export function createSeedState(): DatabaseState {
  const now = new Date().toISOString();
  const defaultSlug = (process.env.DEFAULT_CLIENT_SLUG || 'kixoff').trim().toLowerCase() || 'kixoff';
  const clientId = 'client-kixoff-001';

  let initialPasswordHash: string | null = null;
  if (process.env.CLIENT_DASHBOARD_PASSWORD && process.env.CLIENT_DASHBOARD_PASSWORD.trim().length > 0) {
    initialPasswordHash = bcrypt.hashSync(process.env.CLIENT_DASHBOARD_PASSWORD.trim(), 12);
  }

  const client: StoredClient = {
    id: clientId,
    name: 'KixOff',
    studioName: 'S Labs Studio',
    slug: defaultSlug,
    logoUrl: null,
    contactMessage: 'Contact the production team at S Labs Studio for access credentials.',
    passwordHash: initialPasswordHash,
    syncConfig: createDefaultSyncConfig(),
    lastUpdatedAt: now,
    createdAt: now,
    updatedAt: now,
  };

  let videos: VideoRecord[] = [];
  let importRecords: ImportRecord[] = [];

  if (fs.existsSync(SEED_CSV_PATH)) {
    const csvBuffer = fs.readFileSync(SEED_CSV_PATH);
    const preview = parseSpreadsheetBuffer(csvBuffer, {
      sourceType: 'csv_upload',
      sourceName: 'S_Labs_Video_Client_Progress.csv',
      sheetName: 'Task ',
      defaultSection: 'November Completed Videos',
    });

    videos = preview.rows.map((row, index) => ({
      id: `vid-seed-${String(index + 1).padStart(3, '0')}`,
      clientId,
      serialNumber: row.serialNumber,
      videoName: row.videoName,
      videoUrl: row.videoUrl,
      status: row.status,
      totalChanges: row.totalChanges,
      clientSuggestions: row.clientSuggestions,
      section: row.section,
      deliveryDate: row.deliveryDate ?? inferSeedDeliveryDate(row.videoName, row.section),
      clientVisible: row.status === 'Completed' || row.status === 'Delivered',
      archived: false,
      sourceRow: row.sourceRow,
      createdAt: now,
      updatedAt: now,
    }));

    importRecords = [
      {
        id: `imp-seed-${crypto.randomUUID().slice(0, 8)}`,
        clientId,
        sourceType: 'seed',
        sourceName: 'S_Labs_Video_Client_Progress.csv',
        sourceUrl: null,
        importedRows: videos.length,
        skippedRows: preview.stats.rowsSkipped,
        duplicatesFound: preview.stats.duplicatesFound,
        missingLinks: preview.stats.missingLinks,
        errorSummary: preview.rows.flatMap((r) => r.validationErrors),
        mode: 'seed',
        importedAt: now,
      },
    ];
  }

  return {
    version: 1,
    admin: {
      email: process.env.ADMIN_EMAIL ? process.env.ADMIN_EMAIL.trim().toLowerCase() : null,
      passwordHash: null,
      claimedAt: null,
    },
    clients: [client],
    videos,
    imports: importRecords,
    sessions: [],
    rateLimits: [],
  };
}

export class VideoDeliveryDatabase {
  private readonly dbPath: string;
  private state: DatabaseState;

  constructor(customPath?: string) {
    this.dbPath = customPath ? path.resolve(customPath) : DEFAULT_DB_PATH;
    this.state = this.loadOrInitialize();
  }

  private loadOrInitialize(): DatabaseState {
    const dir = path.dirname(this.dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    if (!fs.existsSync(this.dbPath) && this.dbPath !== BUNDLED_DB_PATH && fs.existsSync(BUNDLED_DB_PATH)) {
      try {
        fs.copyFileSync(BUNDLED_DB_PATH, this.dbPath);
      } catch {
        // Fall through to seed state if copy fails
      }
    }

    if (fs.existsSync(this.dbPath)) {
      try {
        const raw = fs.readFileSync(this.dbPath, 'utf-8');
        const parsed = JSON.parse(raw) as DatabaseState;
        if (parsed && Array.isArray(parsed.clients) && Array.isArray(parsed.videos)) {
          // Prune expired sessions on load
          const nowMs = Date.now();
          parsed.sessions = (parsed.sessions || []).filter((s) => Date.parse(s.expiresAt) > nowMs);
          parsed.rateLimits = Array.isArray(parsed.rateLimits) ? parsed.rateLimits : [];
          parsed.imports = Array.isArray(parsed.imports) ? parsed.imports : [];
          if (parsed.clients[0] && !parsed.clients[0].syncConfig) {
            parsed.clients[0].syncConfig = createDefaultSyncConfig();
          }
          if (
            process.env.CLIENT_DASHBOARD_PASSWORD &&
            process.env.CLIENT_DASHBOARD_PASSWORD.trim().length > 0 &&
            parsed.clients[0] &&
            !parsed.clients[0].passwordHash
          ) {
            parsed.clients[0].passwordHash = bcrypt.hashSync(
              process.env.CLIENT_DASHBOARD_PASSWORD.trim(),
              12,
            );
          }
          return parsed;
        }
      } catch {
        // Fall through to re-seed only if file is unreadable
      }
    }

    const seed = createSeedState();
    this.persistState(seed);
    return seed;
  }

  private persistState(nextState: DatabaseState): void {
    const dir = path.dirname(this.dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    if (!fs.existsSync(this.dbPath) && this.dbPath !== BUNDLED_DB_PATH && fs.existsSync(BUNDLED_DB_PATH)) {
      try {
        fs.copyFileSync(BUNDLED_DB_PATH, this.dbPath);
      } catch {
        // Fall through to seed state if copy fails
      }
    }
    const tmpPath = `${this.dbPath}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmpPath, JSON.stringify(nextState, null, 2), { mode: 0o600 });
    fs.renameSync(tmpPath, this.dbPath);
  }

  public save(): void {
    this.persistState(this.state);
  }

  public getData(): DatabaseState {
    return this.state;
  }

  public getPrimaryClient(): StoredClient {
    return this.state.clients[0];
  }

  public getClientBySlug(slug: string): StoredClient | undefined {
    const normalized = slug.trim().toLowerCase();
    return this.state.clients.find((c) => c.slug.toLowerCase() === normalized);
  }

  public getClientVideos(clientId: string): VideoRecord[] {
    return this.state.videos.filter((v) => v.clientId === clientId);
  }

  public pruneExpiredSessions(): void {
    const nowMs = Date.now();
    const before = this.state.sessions.length;
    this.state.sessions = this.state.sessions.filter((s) => Date.parse(s.expiresAt) > nowMs);
    if (this.state.sessions.length !== before) {
      this.save();
    }
  }
}
