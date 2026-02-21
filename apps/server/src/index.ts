import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { cors } from 'hono/cors';
import * as dotenv from 'dotenv';
import path from 'path';
import { desc, eq } from 'drizzle-orm';

import { agentManager } from './agent-manager.js';
import { stateRecovery } from './state-recovery.js';
import { rpcPool, walletManager } from '@slolana/core';
import { db, trades, signals, tokenBlacklist, portfolioSnapshots, agentLogs, tokenMetadata, wallets, agentWeights, agentWeightOverrides, initializeDatabase, seedSmartMoneyWallets, getWalletCount } from '@slolana/db';
import {
  createScanJob,
  deleteScanJob,
  getScannerDiagnostics,
  initScanOperationsScheduler,
  listScanJobs,
  listScanRuns,
  stopScanOperationsScheduler,
  triggerManualDeepScan,
  updateScanJob
} from './scan-operations.js';
const uuidv4 = () => crypto.randomUUID();

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

const PORT = parseInt(process.env.SERVER_PORT || '3001', 10);

const app = new Hono();
app.use('/*', cors());

const SCORE_AGENTS = [
  'Scanner',
  'LiquiditySniper',
  'SmartMoney',
  'WhaleBehavior',
  'Technical',
  'Sentiment',
  'CopycatDetector'
] as const;

function normalizeWeightMap(input: Map<string, number>, fallbackAgents: string[]): Map<string, number> {
  const filtered = new Map<string, number>();
  for (const [agent, weight] of input.entries()) {
    if (typeof weight !== 'number' || !Number.isFinite(weight) || weight < 0) continue;
    filtered.set(agent, weight);
  }

  if (filtered.size === 0) {
    const equal = fallbackAgents.length > 0 ? 1 / fallbackAgents.length : 0;
    const out = new Map<string, number>();
    for (const agent of fallbackAgents) out.set(agent, equal);
    return out;
  }

  const sum = Array.from(filtered.values()).reduce((acc, val) => acc + val, 0);
  if (sum <= 0) {
    const equal = filtered.size > 0 ? 1 / filtered.size : 0;
    const out = new Map<string, number>();
    for (const agent of filtered.keys()) out.set(agent, equal);
    return out;
  }

  const out = new Map<string, number>();
  for (const [agent, weight] of filtered.entries()) {
    out.set(agent, weight / sum);
  }
  return out;
}

async function getLatestWeightMaps() {
  const [baseRows, overrideRows] = await Promise.all([
    db.select().from(agentWeights).orderBy(desc(agentWeights.updatedAt)).limit(200),
    db.select().from(agentWeightOverrides).orderBy(desc(agentWeightOverrides.updatedAt)).limit(200)
  ]);

  const baseMap = new Map<string, number>();
  for (const row of baseRows) {
    if (!baseMap.has(row.agentName)) baseMap.set(row.agentName, row.weight);
  }

  const overrideMap = new Map<string, number>();
  for (const row of overrideRows) {
    if (!overrideMap.has(row.agentName)) overrideMap.set(row.agentName, row.weight);
  }

  const effectiveRaw = new Map<string, number>();
  const candidates = new Set<string>([...SCORE_AGENTS, ...baseMap.keys(), ...overrideMap.keys()]);
  for (const agent of candidates) {
    const override = overrideMap.get(agent);
    if (typeof override === 'number') {
      effectiveRaw.set(agent, override);
      continue;
    }
    const base = baseMap.get(agent);
    if (typeof base === 'number') {
      effectiveRaw.set(agent, base);
    }
  }

  const effectiveNormalized = normalizeWeightMap(effectiveRaw, [...candidates]);
  const groupedRaw = {
    scanner: (effectiveNormalized.get('Scanner') ?? 0) + (effectiveNormalized.get('LiquiditySniper') ?? 0) + (effectiveNormalized.get('CopycatDetector') ?? 0),
    smartMoney: (effectiveNormalized.get('SmartMoney') ?? 0) + (effectiveNormalized.get('WhaleBehavior') ?? 0),
    technical: effectiveNormalized.get('Technical') ?? 0
  };
  const groupedSum = groupedRaw.scanner + groupedRaw.smartMoney + groupedRaw.technical;
  const grouped = groupedSum > 0
    ? {
        scanner: (groupedRaw.scanner / groupedSum) * 0.8,
        smartMoney: (groupedRaw.smartMoney / groupedSum) * 0.8,
        technical: (groupedRaw.technical / groupedSum) * 0.8
      }
    : {
        scanner: 0.25,
        smartMoney: 0.35,
        technical: 0.20
      };

  const effectiveRows = Array.from(effectiveNormalized.entries())
    .map(([agentName, weight]) => {
      const baseRow = baseRows.find(r => r.agentName === agentName);
      return {
        agentName,
        weight,
        baseWeight: baseMap.get(agentName) ?? null,
        overrideWeight: overrideMap.get(agentName) ?? null,
        winRate: baseRow?.winRate ?? null,
        wins: baseRow?.wins ?? 0,
        losses: baseRow?.losses ?? 0,
        sampleSize: baseRow?.sampleSize ?? 0,
        updatedAt: baseRow?.updatedAt ?? null
      };
    })
    .sort((a, b) => b.weight - a.weight);

  return {
    baseMap,
    overrideMap,
    effectiveNormalized,
    effectiveRows,
    grouped
  };
}

// =============================================================
// SLOLANA — Backend Server (Hono + REST API)
// =============================================================

app.get('/', (c) => c.text('SLOLANA API v2.0'));

// ── System ────────────────────────────────────────────────────
app.get('/api/health', async (c) => {
  const health = await agentManager.getSystemHealth();
  return c.json(health);
});

app.get('/api/config', (c) => {
  return c.json({
    paperTrading: walletManager.isPaperTrading,
    maxOpenPositions: parseInt(process.env.MAX_OPEN_POSITIONS || '5'),
    maxTradeSol: parseFloat(process.env.MAX_TRADE_SOL || '0.1'),
    dailyLossLimit: parseFloat(process.env.DAILY_LOSS_LIMIT_PERCENT || '10'),
    maxFdvUsd: parseFloat(process.env.MAX_TOKEN_FDV_USD || '5000000'),
    maxTokenAgeMinutes: parseFloat(process.env.MAX_TOKEN_AGE_MINUTES || '10'),
    minLiquidityUsd: 2500,
    requireMultiAgent: process.env.REQUIRE_MULTI_AGENT === 'true'
  });
});

app.post('/api/config/toggle-paper', async (c) => {
  const body = await c.req.json<{ enabled: boolean }>().catch(() => null);
  if (!body) return c.json({ error: 'Invalid body' }, 400);
  
  walletManager.isPaperTrading = body.enabled;
  return c.json({ success: true, paperTrading: walletManager.isPaperTrading });
});

app.post('/api/agents/start', async (c) => {
  await agentManager.startAll();
  return c.json({ status: 'started' });
});

app.post('/api/agents/stop', async (c) => {
  await agentManager.stopAll();
  return c.json({ status: 'stopped' });
});

app.get('/api/scanner/diagnostics', async (c) => {
  const diagnostics = await getScannerDiagnostics();
  return c.json(diagnostics);
});

app.post('/api/scanner/deep-scan', async (c) => {
  try {
    const bodyRaw = await c.req.json().catch(() => ({}));
    const body = (bodyRaw && typeof bodyRaw === 'object' ? bodyRaw : {}) as { requestedBy?: string };
    const run = await triggerManualDeepScan(body.requestedBy ?? 'dashboard');
    return c.json({ success: true, ...run });
  } catch (err: any) {
    return c.json({ error: err.message ?? 'Deep scan failed' }, 500);
  }
});

app.get('/api/scan-jobs', async (c) => {
  const rows = await listScanJobs();
  return c.json(rows);
});

app.post('/api/scan-jobs', async (c) => {
  try {
    const body = await c.req.json<{
      name?: string;
      mode?: 'interval' | 'cron';
      intervalSeconds?: number;
      cronExpr?: string;
      enabled?: boolean;
    }>();

    if (!body.name || body.name.trim().length < 2) {
      return c.json({ error: 'Nazwa joba jest wymagana.' }, 400);
    }
    if (body.mode !== 'interval' && body.mode !== 'cron') {
      return c.json({ error: 'mode musi być interval lub cron.' }, 400);
    }
    if (body.mode === 'interval' && (!body.intervalSeconds || body.intervalSeconds < 30)) {
      return c.json({ error: 'intervalSeconds musi być >= 30.' }, 400);
    }
    if (body.mode === 'cron' && (!body.cronExpr || body.cronExpr.trim().split(/\s+/).length !== 5)) {
      return c.json({ error: 'cronExpr musi mieć 5 pól.' }, 400);
    }

    const row = await createScanJob({
      name: body.name.trim(),
      mode: body.mode,
      intervalSeconds: body.intervalSeconds,
      cronExpr: body.cronExpr,
      enabled: body.enabled
    });
    return c.json(row);
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

app.patch('/api/scan-jobs/:id', async (c) => {
  try {
    const id = c.req.param('id');
    const body = await c.req.json<{
      name?: string;
      mode?: 'interval' | 'cron';
      intervalSeconds?: number | null;
      cronExpr?: string | null;
      enabled?: boolean;
    }>();

    if (body.mode && body.mode !== 'interval' && body.mode !== 'cron') {
      return c.json({ error: 'mode musi być interval lub cron.' }, 400);
    }
    if (body.mode === 'interval' && body.intervalSeconds != null && body.intervalSeconds < 30) {
      return c.json({ error: 'intervalSeconds musi być >= 30.' }, 400);
    }
    if (body.mode === 'cron' && body.cronExpr != null && body.cronExpr.trim().split(/\s+/).length !== 5) {
      return c.json({ error: 'cronExpr musi mieć 5 pól.' }, 400);
    }

    const updated = await updateScanJob(id, body);
    if (!updated) return c.json({ error: 'Job nie istnieje' }, 404);
    return c.json(updated);
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

app.delete('/api/scan-jobs/:id', async (c) => {
  const id = c.req.param('id');
  const result = await deleteScanJob(id);
  return c.json(result);
});

app.get('/api/scan-runs', async (c) => {
  const limit = parseInt(c.req.query('limit') ?? '50');
  const rows = await listScanRuns(limit);
  return c.json(rows);
});

// ── MetaLearning Weights ──────────────────────────────────────
app.get('/api/meta-learning/weights', async (c) => {
  const maps = await getLatestWeightMaps();
  return c.json({
    hasOverride: maps.overrideMap.size > 0,
    rows: maps.effectiveRows,
    grouped: maps.grouped
  });
});

app.post('/api/meta-learning/weights/override', async (c) => {
  try {
    const body = await c.req.json<{ weights?: Record<string, number> }>();
    const incoming = body?.weights;
    if (!incoming || typeof incoming !== 'object') {
      return c.json({ error: 'Payload musi zawierać obiekt "weights".' }, 400);
    }

    const invalidKey = Object.keys(incoming).find((k) => !k || typeof k !== 'string');
    if (invalidKey) {
      return c.json({ error: `Nieprawidłowa nazwa agenta: ${invalidKey}` }, 400);
    }

    for (const [agent, value] of Object.entries(incoming)) {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return c.json({ error: `Waga dla ${agent} musi być liczbą.` }, 400);
      }
      if (value < 0 || value > 1) {
        return c.json({ error: `Waga dla ${agent} musi być w zakresie 0..1.` }, 400);
      }
    }

    const maps = await getLatestWeightMaps();
    const merged = new Map<string, number>(maps.effectiveNormalized);
    for (const [agent, weight] of Object.entries(incoming)) {
      merged.set(agent, weight);
    }

    const normalized = normalizeWeightMap(merged, [...merged.keys()]);
    const now = Math.floor(Date.now() / 1000);
    const rows = Array.from(normalized.entries()).map(([agentName, weight]) => ({
      id: uuidv4(),
      agentName,
      weight,
      updatedAt: now
    }));

    await db.delete(agentWeightOverrides);
    if (rows.length > 0) {
      await db.insert(agentWeightOverrides).values(rows);
    }

    const updated = await getLatestWeightMaps();
    return c.json({
      success: true,
      hasOverride: updated.overrideMap.size > 0,
      rows: updated.effectiveRows,
      grouped: updated.grouped
    });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

app.delete('/api/meta-learning/weights/override', async (c) => {
  await db.delete(agentWeightOverrides);
  const maps = await getLatestWeightMaps();
  return c.json({
    success: true,
    hasOverride: false,
    rows: maps.effectiveRows,
    grouped: maps.grouped
  });
});

// ── Portfolio & Stats ─────────────────────────────────────────
app.get('/api/stats', async (c) => {
  try {
    const allTrades = await db.select().from(trades);
    const openTrades = allTrades.filter(t => t.status === 'OPEN');
    const closedTrades = allTrades.filter(t => t.status === 'CLOSED');

    const totalPnl = closedTrades.reduce((acc, t) => acc + (t.pnlSol ?? 0), 0);
    const winningTrades = closedTrades.filter(t => (t.pnlSol ?? 0) > 0);
    const winRate = closedTrades.length > 0 ? (winningTrades.length / closedTrades.length) * 100 : 0;

    // Dzienny PnL
    const dayStart = Math.floor(new Date().setHours(0, 0, 0, 0) / 1000);
    const todayTrades = closedTrades.filter(t => (t.exitTime ?? 0) >= dayStart);
    const dailyPnl = todayTrades.reduce((acc, t) => acc + (t.pnlSol ?? 0), 0);

    let totalSol = await walletManager.getBalanceSol();
    if (!walletManager.isPaperTrading) {
      try {
        const conn = rpcPool.getConnection('read');
        totalSol = (await conn.getBalance(walletManager.publicKey)) / 1e9;
      } catch {}
    }

    return c.json({
      totalSol,
      totalPnl,
      dailyPnl,
      winRate: parseFloat(winRate.toFixed(1)),
      totalTrades: closedTrades.length,
      openPositions: openTrades.length,
      unrealizedPnl: openTrades.reduce((acc, t) => acc + (t.amountSol ?? 0), 0),
      circuitBreakerActive: agentManager.orchestrator ? false : false
    });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

app.get('/api/portfolio/snapshots', async (c) => {
  const limit = parseInt(c.req.query('limit') ?? '50');
  const rows = await db.select().from(portfolioSnapshots)
    .orderBy(desc(portfolioSnapshots.snapshotTime))
    .limit(limit);
  return c.json(rows);
});

// ── Trades ────────────────────────────────────────────────────
app.get('/api/trades', async (c) => {
  const status = c.req.query('status');
  const limit = parseInt(c.req.query('limit') ?? '50');
  let query = db.select().from(trades).orderBy(desc(trades.entryTime)).limit(limit);
  const rows = await query;
  if (status) return c.json(rows.filter(t => t.status === status));
  return c.json(rows);
});

app.get('/api/trades/:id', async (c) => {
  const id = c.req.param('id');
  const row = await db.select().from(trades).where(eq(trades.id, id)).limit(1).then(r => r[0]);
  if (!row) return c.json({ error: 'Not found' }, 404);
  return c.json(row);
});

// ── Signals ───────────────────────────────────────────────────
app.get('/api/signals', async (c) => {
  const limit = parseInt(c.req.query('limit') ?? '100');
  const rows = await db.select().from(signals)
    .orderBy(desc(signals.createdAt))
    .limit(limit);
  return c.json(rows);
});

// ── Blacklist ─────────────────────────────────────────────────
app.get('/api/blacklist', async (c) => {
  const rows = await db.select().from(tokenBlacklist)
    .orderBy(desc(tokenBlacklist.createdAt))
    .limit(500);
  return c.json(rows);
});

app.post('/api/blacklist', async (c) => {
  try {
    const body = await c.req.json<{ mint: string; reason?: string }>();
    if (!body.mint) return c.json({ error: 'Brak mint' }, 400);
    await db.insert(tokenBlacklist).values({
      id: uuidv4(),
      tokenMint: body.mint,
      reason: body.reason ?? 'manual',
      detectedBy: 'User'
    });
    return c.json({ success: true });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

app.delete('/api/blacklist/:mint', async (c) => {
  const mint = c.req.param('mint');
  await db.delete(tokenBlacklist).where(eq(tokenBlacklist.tokenMint, mint));
  return c.json({ success: true });
});

// ── Agent Logs ────────────────────────────────────────────────
app.get('/api/logs', async (c) => {
  const limit = parseInt(c.req.query('limit') ?? '200');
  const agentName = c.req.query('agent');
  let rows = await db.select().from(agentLogs)
    .orderBy(desc(agentLogs.createdAt))
    .limit(limit);
  if (agentName) rows = rows.filter(r => r.agentName === agentName);
  return c.json(rows);
});

// ── Token Metadata ────────────────────────────────────────────
app.get('/api/tokens/:mint', async (c) => {
  const mint = c.req.param('mint');
  const row = await db.select().from(tokenMetadata)
    .where(eq(tokenMetadata.tokenMint, mint))
    .limit(1).then(r => r[0]);
  if (!row) return c.json({ error: 'Not found' }, 404);
  return c.json(row);
});

// ── Wallets (Smart Money) ─────────────────────────────────────
app.get('/api/wallets', async (c) => {
  const limit = parseInt(c.req.query('limit') ?? '100');
  const insidersOnly = c.req.query('insiders') === 'true';
  let rows = await db.select().from(wallets).limit(limit);
  if (insidersOnly) rows = rows.filter(w => w.isInsider);
  return c.json(rows);
});

app.post('/api/wallets', async (c) => {
  try {
    const body = await c.req.json<{ address: string; label?: string; tier?: string; winRate?: number; isInsider?: boolean }>();
    if (!body.address || body.address.length < 32) {
      return c.json({ error: 'Nieprawidłowy adres portfela' }, 400);
    }
    
    const existing = await db.select().from(wallets).where(eq(wallets.address, body.address)).limit(1);
    if (existing.length > 0) {
      return c.json({ error: 'Portfel już istnieje', wallet: existing[0] }, 409);
    }
    
    const row = {
      id: uuidv4(),
      address: body.address,
      label: body.label ?? null,
      tier: body.tier ?? 'B',
      winRate: body.winRate ?? 0.5,
      avgPnl: 0,
      totalTrades: 0,
      isInsider: body.isInsider ?? true,
      tags: JSON.stringify(['manual']),
      lastActive: Math.floor(Date.now() / 1000),
      createdAt: Math.floor(Date.now() / 1000)
    };
    
    await db.insert(wallets).values(row);
    return c.json({ success: true, wallet: row });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

app.delete('/api/wallets/:address', async (c) => {
  const address = c.req.param('address');
  await db.delete(wallets).where(eq(wallets.address, address));
  return c.json({ success: true });
});

app.post('/api/wallets/seed', async (c) => {
  try {
    const count = await seedSmartMoneyWallets();
    return c.json({ success: true, inserted: count });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

import { initWsHub } from './ws-hub.js';

// ─────────────────────────────────────────────────────────────
// Start Server
const server = serve({
  fetch: app.fetch,
  port: PORT
}, (info: any) => {
  console.log(`[Server] API: http://localhost:${info.port}`);
});

// WebSocket Hub
export const wsHub = initWsHub(server);

// Bootstrap
async function bootstrap() {
  try {
    console.log('[Bootstrap] Inicjalizacja bazy danych (schema bootstrap)...');
    await initializeDatabase();

    // Auto-seed wallets jeśli tabela pusta
    const walletCount = await getWalletCount();
    if (walletCount === 0) {
      console.log('[Bootstrap] Tabela wallets pusta — auto-seeding smart money wallets...');
      await seedSmartMoneyWallets();
    } else {
      console.log(`[Bootstrap] Wallets w bazie: ${walletCount}`);
    }

    rpcPool.initializeFromEnv();

    // Podpięcie agentManager do stateRecovery (dla resumeMonitoring)
    stateRecovery.setAgentManager(agentManager);

    await agentManager.startAll();
    await initScanOperationsScheduler();
  } catch (err: any) {
    console.error('FATAL BOOTSTRAP ERROR:', err.message);
    process.exit(1);
  }
}

process.on('SIGINT', async () => {
  console.log('Shutdown graceful...');
  stopScanOperationsScheduler();
  await agentManager.stopAll();
  rpcPool.destroy();
  process.exit(0);
});

bootstrap();
