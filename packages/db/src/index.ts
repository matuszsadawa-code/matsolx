import { drizzle } from 'drizzle-orm/libsql';
import { createClient } from '@libsql/client';
import * as schema from './schema.js';
import path from 'path';
import fs from 'fs';

// Plik bazy będzie w głównym katalogu projektu
const dbPath = path.resolve(process.cwd(), '../../slolana.db');

// Utwórz katalog jeśli nie istnieje
const dir = path.dirname(dbPath);
if (!fs.existsSync(dir)) {
  fs.mkdirSync(dir, { recursive: true });
}

// Inicjalizacja klienta LibSQL (kompatybilny z SQLite na lokalnym dysku)
const client = createClient({
  url: `file:${dbPath}`,
});

export const db = drizzle(client, { schema });

let initPromise: Promise<void> | null = null;

export async function initializeDatabase(): Promise<void> {
  if (initPromise) {
    return initPromise;
  }

  initPromise = (async () => {
    await client.execute(`
      CREATE TABLE IF NOT EXISTS trades (
        id TEXT PRIMARY KEY,
        token_mint TEXT NOT NULL,
        token_name TEXT,
        token_decimals INTEGER NOT NULL DEFAULT 6,
        action TEXT NOT NULL,
        status TEXT NOT NULL,
        amount_sol REAL NOT NULL,
        amount_tokens_raw TEXT NOT NULL,
        price_entry REAL NOT NULL,
        price_exit REAL,
        pnl_sol REAL,
        pnl_percent REAL,
        strategy TEXT NOT NULL,
        slippage_used REAL,
        priority_fee REAL,
        tx_hash_buy TEXT,
        tx_hash_sell TEXT,
        entry_time INTEGER NOT NULL,
        exit_time INTEGER
      )
    `);

    await client.execute(`
      CREATE TABLE IF NOT EXISTS signals (
        id TEXT PRIMARY KEY,
        token_mint TEXT NOT NULL,
        agent_name TEXT NOT NULL,
        signal_type TEXT NOT NULL,
        score REAL NOT NULL,
        confidence REAL NOT NULL,
        reasoning TEXT NOT NULL,
        metadata_json TEXT,
        created_at INTEGER DEFAULT (cast(strftime('%s', 'now') as int))
      )
    `);

    await client.execute(`
      CREATE TABLE IF NOT EXISTS wallets (
        id TEXT PRIMARY KEY,
        address TEXT UNIQUE NOT NULL,
        label TEXT,
        win_rate REAL DEFAULT 0,
        avg_pnl REAL DEFAULT 0,
        total_trades INTEGER DEFAULT 0,
        is_insider INTEGER DEFAULT 0,
        tier TEXT DEFAULT 'B',
        tags TEXT,
        last_active INTEGER,
        created_at INTEGER DEFAULT (cast(strftime('%s', 'now') as int))
      )
    `);

    await client.execute(`
      CREATE TABLE IF NOT EXISTS token_blacklist (
        id TEXT PRIMARY KEY,
        token_mint TEXT UNIQUE NOT NULL,
        reason TEXT NOT NULL,
        detected_by TEXT NOT NULL,
        metadata_json TEXT,
        created_at INTEGER DEFAULT (cast(strftime('%s', 'now') as int))
      )
    `);

    await client.execute(`
      CREATE TABLE IF NOT EXISTS token_metadata (
        id TEXT PRIMARY KEY,
        token_mint TEXT UNIQUE NOT NULL,
        name TEXT,
        symbol TEXT,
        decimals INTEGER NOT NULL,
        mint_authority TEXT,
        freeze_authority TEXT,
        supply TEXT,
        first_seen_at INTEGER
      )
    `);

    await client.execute(`
      CREATE TABLE IF NOT EXISTS telegram_callers (
        id TEXT PRIMARY KEY,
        telegram_user_id TEXT UNIQUE NOT NULL,
        username TEXT,
        total_calls INTEGER DEFAULT 0,
        winning_calls INTEGER DEFAULT 0,
        win_rate REAL DEFAULT 0,
        avg_pnl REAL DEFAULT 0,
        trust_score REAL DEFAULT 0,
        last_call_at INTEGER,
        created_at INTEGER DEFAULT (cast(strftime('%s', 'now') as int))
      )
    `);

    await client.execute(`
      CREATE TABLE IF NOT EXISTS agent_logs (
        id TEXT PRIMARY KEY,
        agent_name TEXT NOT NULL,
        level TEXT NOT NULL,
        message TEXT NOT NULL,
        metadata_json TEXT,
        created_at INTEGER DEFAULT (cast(strftime('%s', 'now') as int))
      )
    `);

    await client.execute(`
      CREATE TABLE IF NOT EXISTS portfolio_snapshots (
        id TEXT PRIMARY KEY,
        total_sol REAL NOT NULL,
        open_positions INTEGER NOT NULL,
        unrealized_pnl REAL NOT NULL,
        realized_pnl REAL NOT NULL,
        snapshot_time INTEGER NOT NULL
      )
    `);

    await client.execute(`
      CREATE TABLE IF NOT EXISTS agent_weights (
        id TEXT PRIMARY KEY,
        agent_name TEXT NOT NULL,
        weight REAL NOT NULL,
        win_rate REAL NOT NULL,
        wins INTEGER NOT NULL DEFAULT 0,
        losses INTEGER NOT NULL DEFAULT 0,
        sample_size INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      )
    `);

    await client.execute(`
      CREATE TABLE IF NOT EXISTS agent_weight_overrides (
        id TEXT PRIMARY KEY,
        agent_name TEXT NOT NULL,
        weight REAL NOT NULL,
        updated_at INTEGER NOT NULL
      )
    `);

    await client.execute(`
      CREATE TABLE IF NOT EXISTS scan_jobs (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        mode TEXT NOT NULL,
        interval_seconds INTEGER,
        cron_expr TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        last_run_at INTEGER,
        next_run_at INTEGER,
        created_at INTEGER DEFAULT (cast(strftime('%s', 'now') as int)),
        updated_at INTEGER DEFAULT (cast(strftime('%s', 'now') as int))
      )
    `);

    await client.execute(`
      CREATE TABLE IF NOT EXISTS scan_runs (
        id TEXT PRIMARY KEY,
        trigger_type TEXT NOT NULL,
        job_id TEXT,
        requested_by TEXT NOT NULL,
        status TEXT NOT NULL,
        scan_type TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        finished_at INTEGER,
        discovered_tokens INTEGER NOT NULL DEFAULT 0,
        notes TEXT,
        metadata_json TEXT
      )
    `);

    console.log('[DB] Schema bootstrap complete (CREATE TABLE IF NOT EXISTS).');
  })();

  return initPromise;
}

export * from './schema.js';
export { seedSmartMoneyWallets, getWalletCount } from './seed-wallets.js';
