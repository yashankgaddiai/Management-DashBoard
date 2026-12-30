import cookieParser from 'cookie-parser';
import crypto from 'node:crypto';
import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import multer from 'multer';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  buildDuplicateKey,
  parseGoogleSheetsUrl,
  parseMatrixToPreview,
  parseSpreadsheetBuffer,
  sanitizeText,
  validateExternalUrl,
} from './shared/importer.ts';
import type {
  ColumnMapping,
  DashboardSummary,
  PublicClientVideo,
  VideoRecord,
  VideoStatus,
} from './shared/types.ts';
import {
  ADMIN_COOKIE_NAME,
  CLIENT_COOKIE_NAME,
  checkRateLimit,
  clearRateLimit,
  clearSessionCookie,
  createSession,
  getClientIp,
  getSessionFromToken,
  hashPassword,
  isAdminSetupRequired,
  isEnvAdminConfigured,
  recordFailedAttempt,
  revokeAllClientSessions,
  revokeSessionByToken,
  setSessionCookie,
  verifyAdminCredentials,
  verifyMutationOrigin,
  verifyPassword,
} from './server/auth.ts';
import {
  createDefaultSyncConfig,
  sanitizeClientRecord,
  sanitizeSyncConfig,
  VideoDeliveryDatabase,
} from './server/db.ts';
import { runClientSheetSync, SheetSyncHttpError } from './server/sheetSync.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_EXTENSIONS = new Set(['.csv', '.xlsx', '.xls']);
const ALLOWED_MIME_TYPES = new Set([
  'text/csv',
  'text/plain',
  'application/csv',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/octet-stream',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024, // 5 MB max upload
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      cb(new Error('Only .xlsx, .xls, and .csv files are allowed.'));
      return;
    }
    if (file.mimetype && !ALLOWED_MIME_TYPES.has(file.mimetype)) {
      cb(new Error('Unsupported spreadsheet MIME type.'));
      return;
    }
    cb(null, true);
  },
});

const statusEnum = z.enum(['Draft', 'In Progress', 'In Review', 'Completed', 'Delivered']);

const videoCreateSchema = z.object({
  serialNumber: z.string().max(40).optional().default(''),
  videoName: z.string().min(1, 'Video name is required').max(300),
  videoUrl: z.string().max(2000).nullable().optional(),
  status: statusEnum.default('Draft'),
  totalChanges: z.number().int().min(0).max(9999).nullable().optional(),
  clientSuggestions: z.string().max(4000).nullable().optional(),
  section: z.string().min(1).max(200).default('General Deliverables'),
  deliveryDate: z.string().max(40).nullable().optional(),
  clientVisible: z.boolean().optional(),
});

const videoUpdateSchema = videoCreateSchema.partial().extend({
  archived: z.boolean().optional(),
});

const bulkActionSchema = z.object({
  ids: z.array(z.string().min(1)).min(1),
  action: z.enum(['publish', 'unpublish', 'setStatus', 'archive', 'unarchive', 'delete']),
  status: statusEnum.optional(),
});

const columnMappingSchema = z.object({
  serialNumber: z.number().int().min(0).nullable(),
  videoName: z.number().int().min(0).nullable(),
  videoUrl: z.number().int().min(0).nullable(),
  status: z.number().int().min(0).nullable(),
  totalChanges: z.number().int().min(0).nullable(),
  clientSuggestions: z.number().int().min(0).nullable(),
  section: z.number().int().min(0).nullable(),
  deliveryDate: z.number().int().min(0).nullable(),
});

const commitRowSchema = z.object({
  serialNumber: z.string().max(40),
  videoName: z.string().min(1).max(300),
  videoUrl: z.string().max(2000).nullable(),
  status: statusEnum,
  totalChanges: z.number().int().min(0).max(9999).nullable(),
  clientSuggestions: z.string().max(4000).nullable(),
  section: z.string().min(1).max(200),
  deliveryDate: z.string().max(40).nullable(),
  sourceRow: z
    .object({
      rowNumber: z.number().int(),
      raw: z.record(z.string(), z.string()),
    })
    .nullable(),
});

const commitImportSchema = z.object({
  mode: z.enum(['merge', 'replace']),
  sourceType: z.enum(['csv_upload', 'xlsx_upload', 'google_sheets']),
  sourceName: z.string().min(1).max(300),
  sourceUrl: z.string().max(2000).nullable().optional(),
  skippedRows: z.number().int().min(0).default(0),
  duplicatesFound: z.number().int().min(0).default(0),
  missingLinks: z.number().int().min(0).default(0),
  errorSummary: z.array(z.string()).default([]),
  rows: z.array(commitRowSchema).min(1),
});

function buildSummary(videos: VideoRecord[], lastImportAt: string | null, lastImportStatus: string | null): DashboardSummary {
  const active = videos.filter((v) => !v.archived);
  const sectionMap = new Map<
    string,
    {
      section: string;
      total: number;
      delivered: number;
      completed: number;
      inReview: number;
      inProgress: number;
      draft: number;
      changes: number;
    }
  >();

  let delivered = 0;
  let completed = 0;
  let inReview = 0;
  let inProgress = 0;
  let draft = 0;
  let visibleToClient = 0;
  let totalChangeRequests = 0;
  let missingLinks = 0;
  let latestDeliveryDate: string | null = null;

  for (const v of active) {
    if (v.status === 'Delivered') delivered++;
    else if (v.status === 'Completed') completed++;
    else if (v.status === 'In Review') inReview++;
    else if (v.status === 'In Progress') inProgress++;
    else draft++;

    if (v.clientVisible && (v.status === 'Completed' || v.status === 'Delivered')) {
      visibleToClient++;
    }
    totalChangeRequests += v.totalChanges ?? 0;
    if (!v.videoUrl) missingLinks++;
    if (v.deliveryDate && (!latestDeliveryDate || v.deliveryDate > latestDeliveryDate)) {
      latestDeliveryDate = v.deliveryDate;
    }

    const secKey = v.section || 'General Deliverables';
    if (!sectionMap.has(secKey)) {
      sectionMap.set(secKey, {
        section: secKey,
        total: 0,
        delivered: 0,
        completed: 0,
        inReview: 0,
        inProgress: 0,
        draft: 0,
        changes: 0,
      });
    }
    const bucket = sectionMap.get(secKey)!;
    bucket.total++;
    bucket.changes += v.totalChanges ?? 0;
    if (v.status === 'Delivered') bucket.delivered++;
    else if (v.status === 'Completed') bucket.completed++;
    else if (v.status === 'In Review') bucket.inReview++;
    else if (v.status === 'In Progress') bucket.inProgress++;
    else bucket.draft++;
  }

  return {
    totalVideos: active.length,
    visibleToClient,
    delivered,
    completed,
    inReview,
    inProgress,
    draft,
    totalChangeRequests,
    missingLinks,
    latestDeliveryDate,
    sectionBreakdown: Array.from(sectionMap.values()),
    lastImportAt,
    lastImportStatus,
  };
}

function buildClientPayload(db: VideoDeliveryDatabase, clientId: string) {
  const client = db.getData().clients.find((c) => c.id === clientId);
  if (!client) return null;

  const eligibleVideos = db
    .getClientVideos(clientId)
    .filter((v) => !v.archived && v.clientVisible && (v.status === 'Completed' || v.status === 'Delivered'));

  const publicVideos: PublicClientVideo[] = eligibleVideos.map((v) => ({
    id: v.id,
    serialNumber: v.serialNumber,
    videoName: v.videoName,
    videoUrl: v.videoUrl,
    status: v.status,
    totalChanges: v.totalChanges,
    clientSuggestions: v.clientSuggestions,
    section: v.section,
    deliveryDate: v.deliveryDate,
    updatedAt: v.updatedAt,
  }));

  const delivered = publicVideos.filter((v) => v.status === 'Delivered').length;
  const completed = publicVideos.filter((v) => v.status === 'Completed').length;
  const totalChangeRequests = publicVideos.reduce((acc, v) => acc + (v.totalChanges ?? 0), 0);
  const latestDeliveryDate = publicVideos.reduce<string | null>((latest, v) => {
    if (!v.deliveryDate) return latest;
    return !latest || v.deliveryDate > latest ? v.deliveryDate : latest;
  }, null);

  const sections = Array.from(new Set(publicVideos.map((v) => v.section)));

  return {
    client: {
      name: client.name,
      studioName: client.studioName,
      slug: client.slug,
      logoUrl: client.logoUrl,
      lastUpdatedAt: client.lastUpdatedAt,
      contactMessage: client.contactMessage,
      sheetConnected: Boolean(client.syncConfig?.googleSheetUrl),
    },
    summary: {
      totalVideos: publicVideos.length,
      delivered,
      completed,
      totalChangeRequests,
      latestDeliveryDate,
      sections,
    },
    videos: publicVideos,
  };
}

export function createApp(dbPath?: string) {
  const db = new VideoDeliveryDatabase(dbPath);
  const app = express();

  app.set('trust proxy', 1);
  app.use(cookieParser());
  app.use(express.json({ limit: '10mb' }));

  // Essential security headers (no X-Frame-Options so AI Studio preview iframe works)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  // Require matching Origin or custom header on cookie-authenticated mutations
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      if (!verifyMutationOrigin(req)) {
        res.status(403).json({ error: 'Cross-origin request rejected.' });
        return;
      }
    }
    next();
  });

  function requireAdmin(req: Request, res: Response, next: NextFunction): void {
    const session = getSessionFromToken(db, req.cookies?.[ADMIN_COOKIE_NAME], 'admin');
    if (!session) {
      res.status(401).json({ error: 'Administrator authentication required.' });
      return;
    }
    next();
  }

  function requireClientOrAdmin(req: Request, res: Response, next: NextFunction): void {
    const slug = String(req.params.slug || '').trim().toLowerCase();
    const adminSession = getSessionFromToken(db, req.cookies?.[ADMIN_COOKIE_NAME], 'admin');
    if (adminSession) {
      next();
      return;
    }
    const clientSession = getSessionFromToken(db, req.cookies?.[CLIENT_COOKIE_NAME], 'client');
    if (!clientSession || (clientSession.clientSlug && clientSession.clientSlug.toLowerCase() !== slug)) {
      res.status(401).json({ error: 'Authentication required to view videos.' });
      return;
    }
    next();
  }

  // ---------- Auth & Session Endpoints ----------

  app.get('/api/auth/session', (req, res) => {
    const adminSession = getSessionFromToken(db, req.cookies?.[ADMIN_COOKIE_NAME], 'admin');
    const clientSession = getSessionFromToken(db, req.cookies?.[CLIENT_COOKIE_NAME], 'client');

    res.json({
      admin: adminSession
        ? {
            authenticated: true,
            email: adminSession.email,
            expiresAt: adminSession.expiresAt,
          }
        : {
            authenticated: false,
            email: null,
            expiresAt: null,
          },
      adminSetupRequired: isAdminSetupRequired(db),
      adminEnvManaged: isEnvAdminConfigured(),
      client: clientSession
        ? {
            authenticated: true,
            slug: clientSession.clientSlug,
            expiresAt: clientSession.expiresAt,
          }
        : {
            authenticated: false,
            slug: null,
            expiresAt: null,
          },
      defaultClientSlug: db.getPrimaryClient().slug,
    });
  });

  app.post('/api/auth/admin/setup', async (req, res) => {
    if (!isAdminSetupRequired(db)) {
      res.status(403).json({ error: 'Administrator account is already configured.' });
      return;
    }
    const schema = z.object({
      email: z.string().email('Enter a valid email address.').max(200),
      password: z.string().min(8, 'Password must be at least 8 characters.').max(200),
      clientPassword: z.string().min(6, 'Client password must be at least 6 characters.').max(200).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid setup input.' });
      return;
    }

    const adminHash = await hashPassword(parsed.data.password);
    const now = new Date().toISOString();
    const data = db.getData();
    data.admin = {
      email: parsed.data.email.trim().toLowerCase(),
      passwordHash: adminHash,
      claimedAt: now,
    };

    if (parsed.data.clientPassword && data.clients[0]) {
      data.clients[0].passwordHash = await hashPassword(parsed.data.clientPassword);
      data.clients[0].updatedAt = now;
    }

    db.save();

    const { token, maxAgeMs, session } = createSession(db, {
      role: 'admin',
      email: data.admin.email,
    });
    setSessionCookie(req, res, ADMIN_COOKIE_NAME, token, maxAgeMs);

    res.status(201).json({
      authenticated: true,
      email: session.email,
      expiresAt: session.expiresAt,
      defaultClientSlug: db.getPrimaryClient().slug,
    });
  });

  app.post('/api/auth/admin/login', async (req, res) => {
    const ip = getClientIp(req);
    const rateKey = `admin:${ip}`;
    const limit = checkRateLimit(db, rateKey);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      res.status(429).json({
        error: `Too many failed sign-in attempts. Please wait ${Math.ceil(limit.retryAfterSec / 60)} minute(s) before trying again.`,
        lockedUntil: limit.lockedUntil,
        retryAfterSec: limit.retryAfterSec,
      });
      return;
    }

    const schema = z.object({
      email: z.string().max(200).optional(),
      password: z.string().min(1, 'Password is required.').max(200),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid credentials.' });
      return;
    }

    if (isAdminSetupRequired(db)) {
      res.status(409).json({ error: 'Complete first-time administrator setup before signing in.' });
      return;
    }

    const valid = await verifyAdminCredentials(db, parsed.data.email, parsed.data.password);
    if (!valid) {
      const attempt = recordFailedAttempt(db, rateKey);
      if (attempt.locked) {
        res.setHeader('Retry-After', String(attempt.retryAfterSec));
        res.status(429).json({
          error: 'Too many failed sign-in attempts. Access is temporarily locked for 5 minutes.',
          lockedUntil: attempt.lockedUntil,
          retryAfterSec: attempt.retryAfterSec,
        });
        return;
      }
      res.status(401).json({
        error: 'Invalid email or password.',
        remainingAttempts: attempt.remainingAttempts,
      });
      return;
    }

    clearRateLimit(db, rateKey);
    const email = parsed.data.email?.trim().toLowerCase() || db.getData().admin.email || 'admin';
    const { token, maxAgeMs, session } = createSession(db, { role: 'admin', email });
    setSessionCookie(req, res, ADMIN_COOKIE_NAME, token, maxAgeMs);

    res.json({
      authenticated: true,
      email: session.email,
      expiresAt: session.expiresAt,
      defaultClientSlug: db.getPrimaryClient().slug,
    });
  });

  app.post('/api/auth/admin/logout', (req, res) => {
    revokeSessionByToken(db, req.cookies?.[ADMIN_COOKIE_NAME]);
    clearSessionCookie(req, res, ADMIN_COOKIE_NAME);
    res.json({ ok: true });
  });

  // Public check returns ONLY generic configured flag — zero client name or video metadata!
  app.get('/api/client/:slug/status', (req, res) => {
    const slug = String(req.params.slug || '').trim().toLowerCase();
    const client = db.getClientBySlug(slug);
    res.json({
      ready: Boolean(client && client.passwordHash),
    });
  });

  app.post('/api/auth/client/:slug/login', async (req, res) => {
    const slug = String(req.params.slug || '').trim().toLowerCase();
    const ip = getClientIp(req);
    const rateKey = `client:${slug}:${ip}`;

    const limit = checkRateLimit(db, rateKey);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      res.status(429).json({
        error: `Too many incorrect attempts. Try again in ${Math.ceil(limit.retryAfterSec / 60)} minute(s).`,
        lockedUntil: limit.lockedUntil,
        retryAfterSec: limit.retryAfterSec,
      });
      return;
    }

    const schema = z.object({
      password: z.string().min(1, 'Enter your access password.').max(200),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Enter your access password.' });
      return;
    }

    const client = db.getClientBySlug(slug);
    if (!client || !client.passwordHash) {
      // Do not reveal whether the slug exists
      const attempt = recordFailedAttempt(db, rateKey);
      if (attempt.locked) {
        res.setHeader('Retry-After', String(attempt.retryAfterSec));
        res.status(429).json({
          error: 'Too many incorrect attempts. Access is temporarily locked for 5 minutes.',
          lockedUntil: attempt.lockedUntil,
          retryAfterSec: attempt.retryAfterSec,
        });
        return;
      }
      res.status(401).json({
        error: 'Access password not recognized or not yet configured. Contact the production team for access.',
      });
      return;
    }

    const ok = await verifyPassword(parsed.data.password, client.passwordHash);
    if (!ok) {
      const attempt = recordFailedAttempt(db, rateKey);
      if (attempt.locked) {
        res.setHeader('Retry-After', String(attempt.retryAfterSec));
        res.status(429).json({
          error: 'Too many incorrect attempts. Access is temporarily locked for 5 minutes.',
          lockedUntil: attempt.lockedUntil,
          retryAfterSec: attempt.retryAfterSec,
        });
        return;
      }
      res.status(401).json({
        error: 'Incorrect password. Please try again.',
        remainingAttempts: attempt.remainingAttempts,
      });
      return;
    }

    clearRateLimit(db, rateKey);
    const { token, maxAgeMs, session } = createSession(db, {
      role: 'client',
      clientId: client.id,
      clientSlug: client.slug,
    });
    setSessionCookie(req, res, CLIENT_COOKIE_NAME, token, maxAgeMs);

    res.json({
      authenticated: true,
      slug: client.slug,
      expiresAt: session.expiresAt,
    });
  });

  app.post('/api/auth/client/logout', (req, res) => {
    revokeSessionByToken(db, req.cookies?.[CLIENT_COOKIE_NAME]);
    clearSessionCookie(req, res, CLIENT_COOKIE_NAME);
    res.json({ ok: true });
  });

  // ---------- Protected Client Dashboard Data Route ----------

  async function maybeAutoSyncIfDue(): Promise<void> {
    const client = db.getPrimaryClient();
    const cfg = client.syncConfig;
    if (!cfg?.autoSyncEnabled || !cfg.googleSheetUrl) return;
    const intervalMs = Math.max(1, cfg.intervalMinutes || 5) * 60_000;
    const lastCheckedMs = cfg.lastCheckedAt ? Date.parse(cfg.lastCheckedAt) : 0;
    if (Number.isFinite(lastCheckedMs) && Date.now() - lastCheckedMs < intervalMs) {
      return;
    }
    try {
      await runClientSheetSync(db, { trigger: 'auto' });
    } catch {
      // Errors are persisted on syncConfig.lastStatus/lastMessage; never fail dashboard reads
    }
  }

  app.get('/api/client/:slug/dashboard', requireClientOrAdmin, async (req, res) => {
    const slug = String(req.params.slug || '').trim().toLowerCase();
    const client = db.getClientBySlug(slug);
    if (!client) {
      res.status(404).json({ error: 'Dashboard not found.' });
      return;
    }
    await maybeAutoSyncIfDue();
    const payload = buildClientPayload(db, client.id);
    res.json(payload);
  });

  app.post('/api/client/:slug/sync', requireClientOrAdmin, async (req, res) => {
    const slug = String(req.params.slug || '').trim().toLowerCase();
    const client = db.getClientBySlug(slug);
    if (!client) {
      res.status(404).json({ error: 'Dashboard not found.' });
      return;
    }
    if (!client.syncConfig?.googleSheetUrl) {
      res.status(400).json({ error: 'No Google Sheet is connected to this dashboard yet.' });
      return;
    }
    try {
      const syncResult = await runClientSheetSync(db, { trigger: 'manual' });
      const payload = buildClientPayload(db, client.id);
      res.json({ ...payload, syncResult });
    } catch (err) {
      if (err instanceof SheetSyncHttpError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to synchronize Google Sheet.',
      });
    }
  });

  // ---------- Protected Admin API Routes ----------

  app.get('/api/admin/overview', requireAdmin, async (_req, res) => {
    await maybeAutoSyncIfDue();
    const client = db.getPrimaryClient();
    const videos = db.getClientVideos(client.id);
    const imports = db
      .getData()
      .imports.filter((i) => i.clientId === client.id)
      .sort((a, b) => Date.parse(b.importedAt) - Date.parse(a.importedAt));
    const latestImport = imports[0] ?? null;
    const statusLabel = latestImport
      ? latestImport.errorSummary.length > 0
        ? `Synced with ${latestImport.errorSummary.length} warning(s)`
        : 'Synchronized'
      : 'No imports yet';

    res.json({
      client: sanitizeClientRecord(client),
      summary: buildSummary(videos, latestImport?.importedAt ?? null, statusLabel),
      recentImports: imports.slice(0, 5),
    });
  });

  app.get('/api/admin/videos', requireAdmin, (req, res) => {
    const client = db.getPrimaryClient();
    let videos = db.getClientVideos(client.id);
    const includeArchived = req.query.archived === 'true';
    if (!includeArchived) {
      videos = videos.filter((v) => !v.archived);
    }
    res.json({
      videos,
      sections: Array.from(new Set(db.getClientVideos(client.id).map((v) => v.section))),
    });
  });

  app.post('/api/admin/videos', requireAdmin, (req, res) => {
    const parsed = videoCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid video data.' });
      return;
    }

    const client = db.getPrimaryClient();
    const urlCheck = validateExternalUrl(parsed.data.videoUrl ?? '');
    if (urlCheck.invalid) {
      res.status(400).json({ error: 'Delivery URL must be a valid http:// or https:// link.' });
      return;
    }

    const now = new Date().toISOString();
    const existingCount = db.getClientVideos(client.id).filter((v) => !v.archived).length;
    const status: VideoStatus = parsed.data.status;
    const video: VideoRecord = {
      id: `vid-${crypto.randomUUID().slice(0, 8)}`,
      clientId: client.id,
      serialNumber: sanitizeText(parsed.data.serialNumber) || String(existingCount + 1),
      videoName: sanitizeText(parsed.data.videoName),
      videoUrl: urlCheck.url,
      status,
      totalChanges: parsed.data.totalChanges ?? null,
      clientSuggestions: parsed.data.clientSuggestions ? sanitizeText(parsed.data.clientSuggestions) : null,
      section: sanitizeText(parsed.data.section) || 'General Deliverables',
      deliveryDate: parsed.data.deliveryDate ? sanitizeText(parsed.data.deliveryDate) : null,
      clientVisible: parsed.data.clientVisible ?? (status === 'Completed' || status === 'Delivered'),
      archived: false,
      sourceRow: null,
      createdAt: now,
      updatedAt: now,
    };

    db.getData().videos.push(video);
    client.lastUpdatedAt = now;
    client.updatedAt = now;
    db.save();

    res.status(201).json({ video });
  });

  app.patch('/api/admin/videos/:id', requireAdmin, (req, res) => {
    const parsed = videoUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update payload.' });
      return;
    }

    const video = db.getData().videos.find((v) => v.id === req.params.id);
    if (!video) {
      res.status(404).json({ error: 'Video record not found.' });
      return;
    }

    if (parsed.data.videoUrl !== undefined) {
      const urlCheck = validateExternalUrl(parsed.data.videoUrl ?? '');
      if (urlCheck.invalid) {
        res.status(400).json({ error: 'Delivery URL must be a valid http:// or https:// link.' });
        return;
      }
      video.videoUrl = urlCheck.url;
    }

    if (parsed.data.serialNumber !== undefined) video.serialNumber = sanitizeText(parsed.data.serialNumber);
    if (parsed.data.videoName !== undefined) video.videoName = sanitizeText(parsed.data.videoName);
    if (parsed.data.status !== undefined) video.status = parsed.data.status;
    if (parsed.data.totalChanges !== undefined) video.totalChanges = parsed.data.totalChanges;
    if (parsed.data.clientSuggestions !== undefined) {
      video.clientSuggestions = parsed.data.clientSuggestions ? sanitizeText(parsed.data.clientSuggestions) : null;
    }
    if (parsed.data.section !== undefined) video.section = sanitizeText(parsed.data.section) || 'General Deliverables';
    if (parsed.data.deliveryDate !== undefined) {
      video.deliveryDate = parsed.data.deliveryDate ? sanitizeText(parsed.data.deliveryDate) : null;
    }
    if (parsed.data.clientVisible !== undefined) video.clientVisible = parsed.data.clientVisible;
    if (parsed.data.archived !== undefined) video.archived = parsed.data.archived;

    const now = new Date().toISOString();
    video.updatedAt = now;
    const client = db.getPrimaryClient();
    client.lastUpdatedAt = now;
    client.updatedAt = now;
    db.save();

    res.json({ video });
  });

  app.delete('/api/admin/videos/:id', requireAdmin, (req, res) => {
    const data = db.getData();
    const before = data.videos.length;
    data.videos = data.videos.filter((v) => v.id !== req.params.id);
    if (data.videos.length === before) {
      res.status(404).json({ error: 'Video record not found.' });
      return;
    }
    const now = new Date().toISOString();
    const client = db.getPrimaryClient();
    client.lastUpdatedAt = now;
    client.updatedAt = now;
    db.save();
    res.json({ ok: true });
  });

  app.post('/api/admin/videos/bulk', requireAdmin, (req, res) => {
    const parsed = bulkActionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid bulk action.' });
      return;
    }
    const idSet = new Set(parsed.data.ids);
    const data = db.getData();
    const now = new Date().toISOString();
    let affected = 0;

    if (parsed.data.action === 'delete') {
      const before = data.videos.length;
      data.videos = data.videos.filter((v) => !idSet.has(v.id));
      affected = before - data.videos.length;
    } else {
      for (const v of data.videos) {
        if (!idSet.has(v.id)) continue;
        affected++;
        if (parsed.data.action === 'publish') v.clientVisible = true;
        else if (parsed.data.action === 'unpublish') v.clientVisible = false;
        else if (parsed.data.action === 'archive') v.archived = true;
        else if (parsed.data.action === 'unarchive') v.archived = false;
        else if (parsed.data.action === 'setStatus' && parsed.data.status) {
          v.status = parsed.data.status;
        }
        v.updatedAt = now;
      }
    }

    const client = db.getPrimaryClient();
    client.lastUpdatedAt = now;
    client.updatedAt = now;
    db.save();

    res.json({ ok: true, affected });
  });

  // ---------- Spreadsheet Upload, Google Sheets Sync & Import Commit ----------

  app.post('/api/admin/import/upload', requireAdmin, (req, res) => {
    upload.single('file')(req, res, (err: unknown) => {
      if (err) {
        const message = err instanceof Error ? err.message : 'File upload failed.';
        res.status(400).json({ error: message });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: 'Please choose a CSV or XLSX spreadsheet to upload.' });
        return;
      }
      try {
        const ext = path.extname(req.file.originalname).toLowerCase();
        const sourceType = ext === '.csv' ? 'csv_upload' : 'xlsx_upload';
        const client = db.getPrimaryClient();
        const existingVideos = db.getClientVideos(client.id);
        const requestedSheet =
          typeof req.body?.sheetName === 'string' ? req.body.sheetName : undefined;

        const preview = parseSpreadsheetBuffer(req.file.buffer, {
          sourceType,
          sourceName: sanitizeText(req.file.originalname),
          sheetName: requestedSheet,
          existingVideos,
        });

        res.json({ preview });
      } catch (parseErr) {
        const msg = parseErr instanceof Error ? parseErr.message : 'Could not parse spreadsheet.';
        res.status(400).json({ error: msg });
      }
    });
  });

  app.post('/api/admin/import/google-sheet', requireAdmin, async (req, res) => {
    const schema = z.object({
      url: z.string().min(10, 'Paste a valid Google Sheets URL.').max(2000),
      sheetName: z.string().max(120).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid Google Sheets URL.' });
      return;
    }

    const sheetInfo = parseGoogleSheetsUrl(parsed.data.url);
    if (!sheetInfo) {
      res.status(400).json({
        error: 'Only valid Google Sheets URLs (https://docs.google.com/spreadsheets/d/...) are permitted.',
      });
      return;
    }

    try {
      const apiKey = process.env.GOOGLE_SHEETS_API_KEY?.trim();
      const targetSheet = parsed.data.sheetName?.trim() || 'Task ';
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
              titles.find((t) => t === parsed.data.sheetName) ||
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
        const preview = parseMatrixToPreview({
          matrix,
          sourceType: 'google_sheets',
          sourceName: `Google Sheet (${resolvedSheetName})`,
          sourceUrl: parsed.data.url.trim(),
          sheetName: resolvedSheetName,
          availableSheets,
          existingVideos,
        });
        res.json({ preview });
        return;
      }

      // Option 2: Public CSV export fallback strictly from docs.google.com
      const exportParams = new URLSearchParams({ format: 'csv' });
      if (sheetInfo.gid) {
        exportParams.set('gid', sheetInfo.gid);
      } else if (parsed.data.sheetName?.trim()) {
        exportParams.set('sheet', parsed.data.sheetName.trim());
      }
      const csvUrl = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetInfo.spreadsheetId)}/export?${exportParams.toString()}`;
      const csvRes = await fetch(csvUrl, {
        signal: AbortSignal.timeout(12000),
        redirect: 'follow',
      });

      if (!csvRes.ok) {
        res.status(502).json({
          error:
            'Could not access that Google Sheet. Make sure the sheet is shared as "Anyone with the link can view" or configure GOOGLE_SHEETS_API_KEY on the server.',
        });
        return;
      }

      const contentType = csvRes.headers.get('content-type') || '';
      const arrayBuf = await csvRes.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);

      if (contentType.includes('text/html') || buffer.subarray(0, 15).toString('utf8').toLowerCase().includes('<!doctype html')) {
        res.status(403).json({
          error:
            'This Google Sheet requires sign-in. Share it as "Anyone with the link can view" or export it as XLSX/CSV and upload it directly.',
        });
        return;
      }

      const preview = parseSpreadsheetBuffer(buffer, {
        sourceType: 'google_sheets',
        sourceName: `Google Sheet (${sheetInfo.spreadsheetId.slice(0, 8)}…)`,
        sourceUrl: parsed.data.url.trim(),
        sheetName: parsed.data.sheetName?.trim() || 'Task ',
        existingVideos,
      });

      res.json({ preview });
    } catch (syncErr) {
      const msg =
        syncErr instanceof Error
          ? syncErr.message
          : 'Failed to synchronize from Google Sheets.';
      res.status(502).json({ error: msg });
    }
  });

  app.post('/api/admin/import/reparse', requireAdmin, (req, res) => {
    const schema = z.object({
      rawMatrix: z.array(z.array(z.string())),
      sourceType: z.enum(['csv_upload', 'xlsx_upload', 'google_sheets']),
      sourceName: z.string(),
      sourceUrl: z.string().nullable().optional(),
      sheetName: z.string().optional(),
      availableSheets: z.array(z.string()).optional(),
      headerRowIndex: z.number().int().min(0),
      mapping: columnMappingSchema,
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid column mapping payload.' });
      return;
    }

    const client = db.getPrimaryClient();
    const existingVideos = db.getClientVideos(client.id);
    const preview = parseMatrixToPreview({
      matrix: parsed.data.rawMatrix,
      sourceType: parsed.data.sourceType,
      sourceName: parsed.data.sourceName,
      sourceUrl: parsed.data.sourceUrl,
      sheetName: parsed.data.sheetName,
      availableSheets: parsed.data.availableSheets,
      existingVideos,
      headerRowOverride: parsed.data.headerRowIndex,
      customMapping: parsed.data.mapping as ColumnMapping,
    });

    res.json({ preview });
  });

  app.post('/api/admin/import/commit', requireAdmin, (req, res) => {
    const parsed = commitImportSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid import commit payload.' });
      return;
    }

    const client = db.getPrimaryClient();
    const data = db.getData();
    const now = new Date().toISOString();

    const newVideos: VideoRecord[] = [];
    const errorSummary = [...parsed.data.errorSummary];

    for (const row of parsed.data.rows) {
      const urlCheck = validateExternalUrl(row.videoUrl ?? '');
      if (urlCheck.invalid) {
        errorSummary.push(`Skipped invalid URL on "${row.videoName}".`);
      }
      newVideos.push({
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

    if (parsed.data.mode === 'replace') {
      data.videos = data.videos.filter((v) => v.clientId !== client.id).concat(newVideos);
    } else {
      // Merge mode: update matching normalized keys, append new records
      const existingByKey = new Map<string, VideoRecord>();
      for (const v of data.videos) {
        if (v.clientId === client.id && !v.archived) {
          existingByKey.set(buildDuplicateKey(v.videoName, v.videoUrl), v);
        }
      }
      for (const incoming of newVideos) {
        const key = buildDuplicateKey(incoming.videoName, incoming.videoUrl);
        const match = existingByKey.get(key);
        if (match) {
          match.serialNumber = incoming.serialNumber;
          match.status = incoming.status;
          match.totalChanges = incoming.totalChanges;
          match.clientSuggestions = incoming.clientSuggestions;
          match.section = incoming.section;
          match.deliveryDate = incoming.deliveryDate ?? match.deliveryDate;
          match.sourceRow = incoming.sourceRow;
          match.updatedAt = now;
        } else {
          data.videos.push(incoming);
          existingByKey.set(key, incoming);
        }
      }
    }

    const importRecord = {
      id: `imp-${crypto.randomUUID().slice(0, 8)}`,
      clientId: client.id,
      sourceType: parsed.data.sourceType,
      sourceName: sanitizeText(parsed.data.sourceName),
      sourceUrl: parsed.data.sourceUrl ?? null,
      importedRows: newVideos.length,
      skippedRows: parsed.data.skippedRows,
      duplicatesFound: parsed.data.duplicatesFound,
      missingLinks: parsed.data.missingLinks,
      errorSummary,
      mode: parsed.data.mode,
      importedAt: now,
    };

    data.imports.push(importRecord);
    client.lastUpdatedAt = now;
    client.updatedAt = now;
    db.save();

    res.status(201).json({
      importRecord,
      totalVideos: db.getClientVideos(client.id).filter((v) => !v.archived).length,
    });
  });

  app.get('/api/admin/imports', requireAdmin, (_req, res) => {
    const client = db.getPrimaryClient();
    const imports = db
      .getData()
      .imports.filter((i) => i.clientId === client.id)
      .sort((a, b) => Date.parse(b.importedAt) - Date.parse(a.importedAt));
    res.json({ imports });
  });

  // ---------- Client Settings & Password Management ----------

  app.get('/api/admin/client', requireAdmin, (_req, res) => {
    res.json({ client: sanitizeClientRecord(db.getPrimaryClient()) });
  });

  app.patch('/api/admin/client', requireAdmin, (req, res) => {
    const schema = z.object({
      name: z.string().min(1).max(120).optional(),
      studioName: z.string().min(1).max(120).optional(),
      slug: z
        .string()
        .min(2)
        .max(60)
        .regex(/^[a-z0-9-]+$/, 'URL slug may contain only lowercase letters, numbers, and hyphens.')
        .optional(),
      logoUrl: z.string().max(1000).nullable().optional(),
      contactMessage: z.string().max(400).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid client settings.' });
      return;
    }

    const client = db.getPrimaryClient();
    if (parsed.data.logoUrl !== undefined) {
      const check = validateExternalUrl(parsed.data.logoUrl ?? '');
      if (check.invalid) {
        res.status(400).json({ error: 'Logo URL must be a valid http:// or https:// image link.' });
        return;
      }
      client.logoUrl = check.url;
    }
    if (parsed.data.name !== undefined) client.name = sanitizeText(parsed.data.name);
    if (parsed.data.studioName !== undefined) client.studioName = sanitizeText(parsed.data.studioName);
    if (parsed.data.slug !== undefined) {
      const newSlug = parsed.data.slug.toLowerCase();
      client.slug = newSlug;
      // Keep active client sessions aligned if slug changed
      for (const s of db.getData().sessions) {
        if (s.clientId === client.id) s.clientSlug = newSlug;
      }
    }
    if (parsed.data.contactMessage !== undefined) {
      client.contactMessage = sanitizeText(parsed.data.contactMessage);
    }
    client.updatedAt = new Date().toISOString();
    db.save();

    res.json({ client: sanitizeClientRecord(client) });
  });

  app.post('/api/admin/client/password', requireAdmin, async (req, res) => {
    const schema = z.object({
      password: z.string().min(6, 'Client password must be at least 6 characters.').max(200),
      revokeSessions: z.boolean().optional().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid password.' });
      return;
    }

    const client = db.getPrimaryClient();
    client.passwordHash = await hashPassword(parsed.data.password);
    client.updatedAt = new Date().toISOString();
    if (parsed.data.revokeSessions) {
      revokeAllClientSessions(db, client.id);
    }
    db.save();

    res.json({
      ok: true,
      client: sanitizeClientRecord(client),
      revokedSessions: parsed.data.revokeSessions,
    });
  });

  app.get('/api/admin/client-preview', requireAdmin, (_req, res) => {
    const client = db.getPrimaryClient();
    res.json(buildClientPayload(db, client.id));
  });

  // ---------- Google Sheets Sync Routes ----------

  app.get('/api/admin/sync', requireAdmin, (_req, res) => {
    const client = db.getPrimaryClient();
    res.json({ syncConfig: sanitizeSyncConfig(client.syncConfig) });
  });

  app.put('/api/admin/sync', requireAdmin, (req, res) => {
    const schema = z.object({
      googleSheetUrl: z.string().max(2000).nullable().optional(),
      sheetName: z.string().max(120).optional(),
      autoSyncEnabled: z.boolean().optional(),
      intervalMinutes: z.number().int().min(1).max(1440).optional(),
      mode: z.enum(['merge', 'replace']).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid sync configuration.' });
      return;
    }

    const client = db.getPrimaryClient();
    const cfg = client.syncConfig ?? createDefaultSyncConfig();
    const nextUrlRaw = parsed.data.googleSheetUrl;

    if (nextUrlRaw !== undefined) {
      const trimmed = (nextUrlRaw ?? '').trim();
      if (!trimmed) {
        cfg.googleSheetUrl = null;
        cfg.lastContentHash = null;
      } else {
        const sheetInfo = parseGoogleSheetsUrl(trimmed);
        if (!sheetInfo) {
          res.status(400).json({
            error: 'Only valid Google Sheets URLs (https://docs.google.com/spreadsheets/d/...) are permitted.',
          });
          return;
        }
        if (cfg.googleSheetUrl !== trimmed) {
          cfg.lastContentHash = null;
        }
        cfg.googleSheetUrl = trimmed;
      }
    }

    if (parsed.data.sheetName !== undefined) {
      const nextSheet = parsed.data.sheetName.trim() || 'Task ';
      if (cfg.sheetName !== nextSheet) {
        cfg.lastContentHash = null;
      }
      cfg.sheetName = nextSheet;
    }
    if (parsed.data.autoSyncEnabled !== undefined) {
      cfg.autoSyncEnabled = Boolean(cfg.googleSheetUrl) && parsed.data.autoSyncEnabled;
    }
    if (parsed.data.intervalMinutes !== undefined) {
      cfg.intervalMinutes = parsed.data.intervalMinutes;
    }
    if (parsed.data.mode !== undefined) {
      cfg.mode = parsed.data.mode;
    }

    client.syncConfig = cfg;
    client.updatedAt = new Date().toISOString();
    db.save();

    res.json({ syncConfig: sanitizeSyncConfig(cfg) });
  });

  app.post('/api/admin/sync/run', requireAdmin, async (req, res) => {
    const schema = z.object({
      force: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body ?? {});
    const force = parsed.success ? Boolean(parsed.data.force) : false;

    try {
      const result = await runClientSheetSync(db, { trigger: 'manual', force });
      const client = db.getPrimaryClient();
      res.json({
        syncConfig: sanitizeSyncConfig(client.syncConfig),
        result,
      });
    } catch (err) {
      if (err instanceof SheetSyncHttpError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to synchronize Google Sheet.',
      });
    }
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Return JSON 404 for unknown API endpoints in both dev and production
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  return app;
}

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production' || process.argv.includes('--prod');
  const app = createApp();
  const port = Number(process.env.PORT || 3000);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    // Prefer built dist/ relative to cwd or compiled server bundle directory (never serve root source index.html)
    const cwdDist = path.resolve(process.cwd(), 'dist');
    const dirDist = path.resolve(__dirname, 'dist');
    let staticRoot = cwdDist;
    if (fs.existsSync(path.resolve(cwdDist, 'index.html'))) {
      staticRoot = cwdDist;
    } else if (fs.existsSync(path.resolve(dirDist, 'index.html'))) {
      staticRoot = dirDist;
    } else if (path.basename(__dirname) === 'dist' && fs.existsSync(path.resolve(__dirname, 'index.html'))) {
      staticRoot = __dirname;
    }

    app.use(express.static(staticRoot));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(staticRoot, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Video Delivery Dashboard listening on http://localhost:${port}`);
  });
}

// Start server only when executed directly (allows importing createApp in tests)
const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
const isDirectExecution =
  Boolean(invokedPath) &&
  (invokedPath === __filename ||
    (() => {
      try {
        return fs.realpathSync(invokedPath) === fs.realpathSync(__filename);
      } catch {
        return false;
      }
    })());

if (isDirectExecution) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
