import { and, desc, eq, gte } from 'drizzle-orm';
import { db, scanJobs, scanRuns, signals } from '@slolana/db';
import { agentManager } from './agent-manager.js';
import { broadcastToDashboard } from './ws-hub.js';

const uuidv4 = () => crypto.randomUUID();

const DEEP_SCAN_WINDOW_MS = 20_000;
let schedulerTimer: NodeJS.Timeout | undefined;
const activeJobRuns = new Set<string>();

function parseCronPart(expr: string, value: number, min: number, max: number): boolean {
  if (expr === '*') return true;

  const segments = expr.split(',').map(s => s.trim()).filter(Boolean);
  for (const segment of segments) {
    if (segment.includes('/')) {
      const [base, stepRaw] = segment.split('/');
      const step = Number.parseInt(stepRaw ?? '', 10);
      if (!Number.isInteger(step) || step <= 0) continue;

      if (base === '*') {
        if ((value - min) % step === 0) return true;
        continue;
      }

      const baseNum = Number.parseInt(base ?? '', 10);
      if (Number.isInteger(baseNum) && baseNum >= min && baseNum <= max && value >= baseNum && (value - baseNum) % step === 0) {
        return true;
      }
      continue;
    }

    const num = Number.parseInt(segment, 10);
    if (Number.isInteger(num) && num === value) return true;
  }

  return false;
}

function matchesCron(now: Date, expr: string): boolean {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return false;

  const [minPart, hourPart, domPart, monthPart, dowPart] = parts;
  const minute = now.getMinutes();
  const hour = now.getHours();
  const dom = now.getDate();
  const month = now.getMonth() + 1;
  const dow = now.getDay();

  return (
    parseCronPart(minPart, minute, 0, 59) &&
    parseCronPart(hourPart, hour, 0, 23) &&
    parseCronPart(domPart, dom, 1, 31) &&
    parseCronPart(monthPart, month, 1, 12) &&
    parseCronPart(dowPart, dow, 0, 6)
  );
}

function computeNextRunAt(mode: string, intervalSeconds: number | null, cronExpr: string | null, fromUnix = Math.floor(Date.now() / 1000)): number | null {
  if (mode === 'interval') {
    if (!intervalSeconds || intervalSeconds <= 0) return null;
    return fromUnix + intervalSeconds;
  }

  if (mode === 'cron') {
    if (!cronExpr) return null;
    const cursor = new Date((fromUnix + 60) * 1000);
    cursor.setSeconds(0, 0);

    for (let i = 0; i < 60 * 24 * 31; i++) {
      if (matchesCron(cursor, cronExpr)) {
        return Math.floor(cursor.getTime() / 1000);
      }
      cursor.setMinutes(cursor.getMinutes() + 1);
    }
  }

  return null;
}

async function finalizeRun(runId: string, startedAtUnix: number, notes: string, metadata: Record<string, unknown>) {
  await new Promise((resolve) => setTimeout(resolve, DEEP_SCAN_WINDOW_MS));

  const discovered = await db
    .select()
    .from(signals)
    .where(and(
      gte(signals.createdAt, startedAtUnix),
      eq(signals.agentName, 'Scanner')
    ));

  const discoveredLiquidity = await db
    .select()
    .from(signals)
    .where(and(
      gte(signals.createdAt, startedAtUnix),
      eq(signals.agentName, 'LiquiditySniper')
    ));

  const uniqueMints = new Set<string>([
    ...discovered.map(s => s.tokenMint),
    ...discoveredLiquidity.map(s => s.tokenMint)
  ]);

  const finishedAt = Math.floor(Date.now() / 1000);
  await db
    .update(scanRuns)
    .set({
      status: 'SUCCESS',
      finishedAt,
      discoveredTokens: uniqueMints.size,
      notes,
      metadataJson: JSON.stringify(metadata)
    })
    .where(eq(scanRuns.id, runId));

  broadcastToDashboard('scan:run:finished', {
    runId,
    status: 'SUCCESS',
    discoveredTokens: uniqueMints.size,
    finishedAt,
    notes
  });
}

async function executeDeepScanRun(triggerType: 'manual' | 'scheduler', requestedBy: string, jobId?: string) {
  const startedAtUnix = Math.floor(Date.now() / 1000);
  const runId = uuidv4();

  await db.insert(scanRuns).values({
    id: runId,
    triggerType,
    jobId: jobId ?? null,
    requestedBy,
    status: 'RUNNING',
    scanType: 'deep',
    startedAt: startedAtUnix,
    notes: 'Deep scan started'
  });

  broadcastToDashboard('scan:run:started', {
    runId,
    triggerType,
    requestedBy,
    startedAt: startedAtUnix
  });

  try {
    const result = await agentManager.forceDeepScan(`${triggerType}:${requestedBy}${jobId ? `:${jobId}` : ''}`);

    finalizeRun(runId, startedAtUnix, 'Deep scan completed', {
      triggerType,
      requestedBy,
      jobId: jobId ?? null,
      actions: result.actions,
      startedAtMs: result.startedAt,
      scannerHealthy: result.scannerHealthy,
      pumpPortalConnected: result.pumpPortalConnected
    }).catch(async (err: any) => {
      const finishedAt = Math.floor(Date.now() / 1000);
      await db
        .update(scanRuns)
        .set({
          status: 'FAILED',
          finishedAt,
          notes: err.message ?? 'Deep scan finalization failed'
        })
        .where(eq(scanRuns.id, runId));
    });

    return { runId, startedAt: startedAtUnix };
  } catch (err: any) {
    const finishedAt = Math.floor(Date.now() / 1000);
    await db
      .update(scanRuns)
      .set({
        status: 'FAILED',
        finishedAt,
        notes: err.message ?? 'Deep scan failed'
      })
      .where(eq(scanRuns.id, runId));

    throw err;
  }
}

async function schedulerTick() {
  const now = Math.floor(Date.now() / 1000);
  const jobs = await db.select().from(scanJobs).where(eq(scanJobs.enabled, true));

  for (const job of jobs) {
    if (!job.nextRunAt || job.nextRunAt > now) continue;
    if (activeJobRuns.has(job.id)) continue;

    activeJobRuns.add(job.id);
    const startedAt = Math.floor(Date.now() / 1000);

    try {
      await executeDeepScanRun('scheduler', 'scheduler', job.id);

      const nextRunAt = computeNextRunAt(job.mode, job.intervalSeconds, job.cronExpr, startedAt);
      await db
        .update(scanJobs)
        .set({
          lastRunAt: startedAt,
          nextRunAt,
          updatedAt: Math.floor(Date.now() / 1000)
        })
        .where(eq(scanJobs.id, job.id));
    } finally {
      activeJobRuns.delete(job.id);
    }
  }
}

export async function initScanOperationsScheduler() {
  const jobs = await db.select().from(scanJobs);
  const now = Math.floor(Date.now() / 1000);

  for (const job of jobs) {
    if (!job.enabled) continue;
    if (job.nextRunAt) continue;

    const nextRunAt = computeNextRunAt(job.mode, job.intervalSeconds, job.cronExpr, now);
    await db
      .update(scanJobs)
      .set({ nextRunAt, updatedAt: now })
      .where(eq(scanJobs.id, job.id));
  }

  if (schedulerTimer) clearInterval(schedulerTimer);
  schedulerTimer = setInterval(() => {
    schedulerTick().catch(() => {});
  }, 15_000);

  await schedulerTick();
}

export function stopScanOperationsScheduler() {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = undefined;
  }
}

export async function triggerManualDeepScan(requestedBy: string) {
  return executeDeepScanRun('manual', requestedBy);
}

export async function getScannerDiagnostics() {
  const now = Math.floor(Date.now() / 1000);
  const tenMinutesAgo = now - 600;

  const recentScannerSignals = await db
    .select()
    .from(signals)
    .where(and(gte(signals.createdAt, tenMinutesAgo), eq(signals.agentName, 'Scanner')));

  const recentLiquiditySignals = await db
    .select()
    .from(signals)
    .where(and(gte(signals.createdAt, tenMinutesAgo), eq(signals.agentName, 'LiquiditySniper')));

  const latestSignal = await db
    .select()
    .from(signals)
    .where(eq(signals.agentName, 'Scanner'))
    .orderBy(desc(signals.createdAt))
    .limit(1)
    .then((rows) => rows[0] ?? null);

  const health = await agentManager.getSystemHealth();

  return {
    health,
    recentSignals: {
      scanner: recentScannerSignals.length,
      liquiditySniper: recentLiquiditySignals.length,
      uniqueMints: new Set([
        ...recentScannerSignals.map(s => s.tokenMint),
        ...recentLiquiditySignals.map(s => s.tokenMint)
      ]).size
    },
    latestScannerSignalAt: latestSignal?.createdAt ?? null,
    feedStatus: recentScannerSignals.length + recentLiquiditySignals.length > 0 ? 'active' : 'empty'
  };
}

export async function listScanJobs() {
  return db.select().from(scanJobs).orderBy(desc(scanJobs.createdAt));
}

export async function createScanJob(input: { name: string; mode: 'interval' | 'cron'; intervalSeconds?: number; cronExpr?: string; enabled?: boolean }) {
  const now = Math.floor(Date.now() / 1000);
  const nextRunAt = computeNextRunAt(input.mode, input.intervalSeconds ?? null, input.cronExpr ?? null, now);

  const row = {
    id: uuidv4(),
    name: input.name,
    mode: input.mode,
    intervalSeconds: input.mode === 'interval' ? (input.intervalSeconds ?? null) : null,
    cronExpr: input.mode === 'cron' ? (input.cronExpr ?? null) : null,
    enabled: input.enabled ?? true,
    lastRunAt: null,
    nextRunAt,
    createdAt: now,
    updatedAt: now
  };

  await db.insert(scanJobs).values(row);
  return row;
}

export async function updateScanJob(id: string, input: { name?: string; mode?: 'interval' | 'cron'; intervalSeconds?: number | null; cronExpr?: string | null; enabled?: boolean }) {
  const current = await db.select().from(scanJobs).where(eq(scanJobs.id, id)).limit(1).then(r => r[0]);
  if (!current) return null;

  const mode = input.mode ?? current.mode;
  const intervalSeconds = mode === 'interval' ? (input.intervalSeconds ?? current.intervalSeconds ?? null) : null;
  const cronExpr = mode === 'cron' ? (input.cronExpr ?? current.cronExpr ?? null) : null;
  const enabled = input.enabled ?? current.enabled;

  const nextRunAt = enabled
    ? computeNextRunAt(mode, intervalSeconds, cronExpr, Math.floor(Date.now() / 1000))
    : null;

  await db.update(scanJobs).set({
    name: input.name ?? current.name,
    mode,
    intervalSeconds,
    cronExpr,
    enabled,
    nextRunAt,
    updatedAt: Math.floor(Date.now() / 1000)
  }).where(eq(scanJobs.id, id));

  return db.select().from(scanJobs).where(eq(scanJobs.id, id)).limit(1).then(r => r[0] ?? null);
}

export async function deleteScanJob(id: string) {
  await db.delete(scanJobs).where(eq(scanJobs.id, id));
  return { success: true };
}

export async function listScanRuns(limit = 50) {
  return db.select().from(scanRuns).orderBy(desc(scanRuns.startedAt)).limit(limit);
}
