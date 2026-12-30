import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { Server } from 'node:http';
import {
  normalizeStatus,
  parseGoogleSheetsUrl,
  parseMatrixToPreview,
  parseSpreadsheetBuffer,
  validateExternalUrl,
} from '../shared/importer.ts';
import { VideoDeliveryDatabase } from '../server/db.ts';
import { applySyncedRows } from '../server/sheetSync.ts';
import { createApp } from '../server.ts';

const CSV_PATH = path.resolve(
  process.cwd(),
  'public',
  'assets',
  'aistudio',
  'S_Labs_Video_Client_Progress_1abc14d6',
);
const UPDATED_CSV_PATH = path.resolve(
  process.cwd(),
  'public',
  'assets',
  'aistudio',
  'S_Labs_Video_Client_Progress_eabfd1bc',
);

describe('Spreadsheet import pipeline', () => {
  it('parses the supplied S_Labs CSV with sections, repeated headers, blank rows, and blank link', () => {
    const buffer = fs.readFileSync(CSV_PATH);
    const preview = parseSpreadsheetBuffer(buffer, {
      sourceType: 'csv_upload',
      sourceName: 'S_Labs_Video_Client_Progress.csv',
      sheetName: 'Task ',
    });

    assert.equal(preview.rows.length, 27);
    assert.equal(preview.stats.repeatedHeadersSkipped, 2);
    assert.equal(preview.stats.sectionRowsDetected, 2);
    assert.equal(preview.stats.missingLinks, 1);
    assert.equal(preview.stats.invalidLinks, 0);

    const stickyFloors = preview.rows.find((r) => r.videoName.includes('The Sticky Floors'));
    assert.ok(stickyFloors, 'Expected The Sticky Floors row to exist');
    assert.equal(stickyFloors.videoUrl, null);
    assert.equal(stickyFloors.hasMissingLink, true);
    assert.equal(stickyFloors.section, 'December Delivered Videos');
    assert.equal(stickyFloors.status, 'Delivered');

    const rollOnNov27 = preview.rows.find((r) => r.videoName === 'KixxOff RollOn Nov 27');
    assert.ok(rollOnNov27);
    assert.equal(rollOnNov27.section, 'Disclaimer Updated');
    assert.equal(rollOnNov27.status, 'Completed');

    const corporate = preview.rows.find((r) => r.videoName === 'Corporate Video');
    assert.ok(corporate);
    assert.equal(corporate.totalChanges, 25);
  });

  it('parses the updated S_Labs CSV with 31 videos, linked Sticky Floors, and 4 new December deliveries', () => {
    const buffer = fs.readFileSync(UPDATED_CSV_PATH);
    const preview = parseSpreadsheetBuffer(buffer, {
      sourceType: 'csv_upload',
      sourceName: 'S_Labs_Video_Client_Progress.csv',
      sheetName: 'Task ',
    });

    assert.equal(preview.rows.length, 31);
    assert.equal(preview.stats.missingLinks, 0);
    assert.equal(preview.stats.invalidLinks, 0);

    const stickyFloors = preview.rows.find((r) => r.videoName.includes('The Sticky Floors'));
    assert.ok(stickyFloors);
    assert.equal(stickyFloors.videoUrl, 'https://f.io/b9xJ4QEo');
    assert.equal(stickyFloors.hasMissingLink, false);

    for (const name of [
      'Kixoff Room Spray 28.12.2026',
      'Kixoff Body Spray 28.12.2026',
      'KIXOFF_Floor_Cleaner',
      'KIXOFF_Laundry_Cleaner',
    ]) {
      const found = preview.rows.find((r) => r.videoName === name);
      assert.ok(found, `Expected updated video "${name}"`);
      assert.equal(found.section, 'December Delivered Videos');
      assert.equal(found.status, 'Delivered');
    }
  });

  it('detects duplicates within uploaded rows and against existing database records', () => {
    const preview = parseMatrixToPreview({
      sourceType: 'csv_upload',
      sourceName: 'dups.csv',
      matrix: [
        ['', '', '', ''],
        ['Serial Number', 'Title', 'Final Link', 'Status', 'Changes'],
        ['1', 'Launch Film', 'https://f.io/abc123', 'Delivered', '2'],
        ['2', 'Launch Film', 'https://f.io/abc123', 'Delivered', '2'],
        ['3', 'Existing Film', 'https://f.io/xyz999', 'Completed', '1'],
      ],
      existingVideos: [
        {
          videoName: 'Existing Film',
          videoUrl: 'https://f.io/xyz999',
          archived: false,
        },
      ],
    });

    assert.equal(preview.headerRowIndex, 1);
    assert.equal(preview.rows.length, 3);
    assert.equal(preview.stats.duplicatesFound, 2);
    assert.equal(preview.rows[0].isDuplicate, false);
    assert.equal(preview.rows[1].isDuplicate, true);
    assert.equal(preview.rows[2].isDuplicate, true);
  });

  it('validates external URLs and blocks unsafe schemes', () => {
    assert.equal(validateExternalUrl('   ').url, null);
    assert.equal(validateExternalUrl('   ').empty, true);
    assert.equal(validateExternalUrl('javascript:alert(1)').invalid, true);
    assert.equal(validateExternalUrl('data:text/html,<script>').invalid, true);
    assert.equal(validateExternalUrl('not-a-url').invalid, true);
    assert.equal(validateExternalUrl('https://f.io/lXnPOGlF').invalid, false);
  });

  it('normalizes statuses and validates Google Sheets URLs strictly', () => {
    assert.equal(normalizeStatus('delivered'), 'Delivered');
    assert.equal(normalizeStatus('Completed'), 'Completed');
    assert.equal(normalizeStatus('In Review'), 'In Review');
    assert.equal(normalizeStatus('WIP Editing'), 'In Progress');
    assert.equal(normalizeStatus(''), 'Draft');

    const ok = parseGoogleSheetsUrl(
      'https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=123',
    );
    assert.deepEqual(ok, {
      spreadsheetId: '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms',
      gid: '123',
    });
    assert.equal(parseGoogleSheetsUrl('https://evil.example/spreadsheets/d/12345678901234'), null);
    assert.equal(parseGoogleSheetsUrl('http://169.254.169.254/latest/meta-data'), null);
  });
});

describe('Auth, protected routes, and rate limiting', () => {
  let server: Server;
  let baseUrl: string;
  let tmpDbPath: string;
  let adminCookie = '';
  let clientCookie = '';

  function extractCookie(res: Response, name: string): string {
    const setCookies = res.headers.getSetCookie();
    const match = setCookies.find((c) => c.startsWith(`${name}=`));
    return match ? match.split(';')[0] : '';
  }

  before(async () => {
    delete process.env.ADMIN_PASSWORD;
    delete process.env.CLIENT_DASHBOARD_PASSWORD;
    tmpDbPath = path.join(os.tmpdir(), `vdd-test-${Date.now()}.json`);
    const app = createApp(tmpDbPath);
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (fs.existsSync(tmpDbPath)) fs.unlinkSync(tmpDbPath);
  });

  it('blocks unauthenticated requests to client and admin data endpoints', async () => {
    const clientRes = await fetch(`${baseUrl}/api/client/kixoff/dashboard`);
    assert.equal(clientRes.status, 401);

    const adminRes = await fetch(`${baseUrl}/api/admin/overview`);
    assert.equal(adminRes.status, 401);

    const statusRes = await fetch(`${baseUrl}/api/client/kixoff/status`);
    assert.equal(statusRes.status, 200);
    const statusBody = (await statusRes.json()) as Record<string, unknown>;
    assert.deepEqual(Object.keys(statusBody), ['ready']);
  });

  it('completes admin setup, sets client password, and enforces login + logout', async () => {
    const setupRes = await fetch(`${baseUrl}/api/auth/admin/setup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'VideoDeliveryDashboard',
      },
      body: JSON.stringify({
        email: 'manager@slabs.test',
        password: 'AdminPassword123!',
      }),
    });
    assert.equal(setupRes.status, 201);
    adminCookie = extractCookie(setupRes, 'vdd_admin_session');
    assert.ok(adminCookie);

    // Second setup attempt must be locked
    const replaySetup = await fetch(`${baseUrl}/api/auth/admin/setup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'VideoDeliveryDashboard',
      },
      body: JSON.stringify({
        email: 'attacker@evil.test',
        password: 'AttackerPassword123!',
      }),
    });
    assert.equal(replaySetup.status, 403);

    // Admin sets client password
    const setPassRes = await fetch(`${baseUrl}/api/admin/client/password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'VideoDeliveryDashboard',
        Cookie: adminCookie,
      },
      body: JSON.stringify({ password: 'ClientAccess2026!', revokeSessions: true }),
    });
    assert.equal(setPassRes.status, 200);

    // Wrong client password returns 401 without revealing data
    const badLogin = await fetch(`${baseUrl}/api/auth/client/kixoff/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'VideoDeliveryDashboard',
      },
      body: JSON.stringify({ password: 'wrong' }),
    });
    assert.equal(badLogin.status, 401);

    // Correct client password opens dashboard
    const goodLogin = await fetch(`${baseUrl}/api/auth/client/kixoff/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'VideoDeliveryDashboard',
      },
      body: JSON.stringify({ password: 'ClientAccess2026!' }),
    });
    assert.equal(goodLogin.status, 200);
    clientCookie = extractCookie(goodLogin, 'vdd_client_session');
    assert.ok(clientCookie);

    // Client can read published dashboard but NOT admin endpoints
    const dashRes = await fetch(`${baseUrl}/api/client/kixoff/dashboard`, {
      headers: { Cookie: clientCookie },
    });
    assert.equal(dashRes.status, 200);
    const dashJson = (await dashRes.json()) as { videos: unknown[]; summary: { totalVideos: number } };
    assert.equal(dashJson.summary.totalVideos, 31);

    const forbiddenAdmin = await fetch(`${baseUrl}/api/admin/videos`, {
      headers: { Cookie: clientCookie },
    });
    assert.equal(forbiddenAdmin.status, 401);

    // Client logout revokes session
    await fetch(`${baseUrl}/api/auth/client/logout`, {
      method: 'POST',
      headers: {
        'X-Requested-With': 'VideoDeliveryDashboard',
        Cookie: clientCookie,
      },
    });
    const afterLogout = await fetch(`${baseUrl}/api/client/kixoff/dashboard`, {
      headers: { Cookie: clientCookie },
    });
    assert.equal(afterLogout.status, 401);
  });

  it('locks out client login after 5 repeated failed attempts', async () => {
    for (let i = 0; i < 4; i++) {
      const r = await fetch(`${baseUrl}/api/auth/client/kixoff/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'VideoDeliveryDashboard',
        },
        body: JSON.stringify({ password: `bad-${i}` }),
      });
      assert.equal(r.status, 401);
    }

    const fifth = await fetch(`${baseUrl}/api/auth/client/kixoff/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'VideoDeliveryDashboard',
      },
      body: JSON.stringify({ password: 'bad-5' }),
    });
    assert.equal(fifth.status, 429);
    assert.ok(fifth.headers.get('retry-after'));
  });

  it('protects /api/admin/sync and validates Google Sheets URLs', async () => {
    const unauth = await fetch(`${baseUrl}/api/admin/sync`);
    assert.equal(unauth.status, 401);

    const badPut = await fetch(`${baseUrl}/api/admin/sync`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'VideoDeliveryDashboard',
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        googleSheetUrl: 'https://evil.example/spreadsheets/d/12345',
        autoSyncEnabled: true,
        intervalMinutes: 15,
        mode: 'merge',
      }),
    });
    assert.equal(badPut.status, 400);

    const validUrl =
      'https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=0';
    const okPut = await fetch(`${baseUrl}/api/admin/sync`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'VideoDeliveryDashboard',
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        googleSheetUrl: validUrl,
        sheetName: 'Task ',
        autoSyncEnabled: true,
        intervalMinutes: 15,
        mode: 'merge',
      }),
    });
    assert.equal(okPut.status, 200);
    const putJson = (await okPut.json()) as {
      syncConfig: {
        googleSheetUrl: string;
        autoSyncEnabled: boolean;
        intervalMinutes: number;
        mode: string;
      };
    };
    assert.equal(putJson.syncConfig.googleSheetUrl, validUrl);
    assert.equal(putJson.syncConfig.autoSyncEnabled, true);
    assert.equal(putJson.syncConfig.intervalMinutes, 15);
    assert.equal(putJson.syncConfig.mode, 'merge');
  });
});

describe('Google Sheet auto-sync merge and change detection', () => {
  it('updates existing video link and status in-place without duplicating, and skips unchanged syncs', () => {
    const tmpPath = path.join(os.tmpdir(), `vdd-sync-test-${Date.now()}.json`);
    try {
      const db = new VideoDeliveryDatabase(tmpPath);
      const client = db.getPrimaryClient();
      const stickyBefore = db
        .getClientVideos(client.id)
        .find((v) => v.videoName.includes('The Sticky Floors'));
      assert.ok(stickyBefore, 'Expected seeded Sticky Floors video');
      // Explicitly blank out URL on the temp copy to verify in-place merge fills it in
      stickyBefore.videoUrl = null;
      db.save();
      const initialCount = db.getClientVideos(client.id).filter((v) => !v.archived).length;

      // Simulate sheet update filling in the blank Frame.io link and changing status
      const preview = parseMatrixToPreview({
        sourceType: 'google_sheets',
        sourceName: 'Google Sheet (Task )',
        sourceUrl:
          'https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit',
        matrix: [
          ['S NO', 'Video Name', 'Link', 'Progress', 'Total Changes Made', 'Client Suggestions'],
          [
            stickyBefore.serialNumber,
            stickyBefore.videoName,
            'https://f.io/stickyFinal99',
            'Delivered',
            String(stickyBefore.totalChanges ?? 0),
            'Link added',
          ],
        ],
        existingVideos: db.getClientVideos(client.id),
      });

      const firstRun = applySyncedRows(db, client, preview, {
        mode: 'merge',
        trigger: 'auto',
      });
      assert.equal(firstRun.changed, true);
      assert.equal(firstRun.added, 0);
      assert.equal(firstRun.updated, 1);

      const videosAfter = db.getClientVideos(client.id).filter((v) => !v.archived);
      assert.equal(videosAfter.length, initialCount);
      const stickyAfter = videosAfter.find((v) => v.id === stickyBefore.id);
      assert.ok(stickyAfter);
      assert.equal(stickyAfter.videoUrl, 'https://f.io/stickyFinal99');

      // Re-running with identical sheet rows should detect no change via SHA-256 hash
      const secondRun = applySyncedRows(db, client, preview, {
        mode: 'merge',
        trigger: 'auto',
      });
      assert.equal(secondRun.changed, false);
      assert.equal(secondRun.added, 0);
      assert.equal(secondRun.updated, 0);
    } finally {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    }
  });
});

