import { sqliteTable, text, integer, real } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';

// =============================================================
// SLOLANA — Baza danych SQLite Schema
// =============================================================

export const trades = sqliteTable('trades', {
  id: text('id').primaryKey(), // UUID
  tokenMint: text('token_mint').notNull(),
  tokenName: text('token_name'),
  tokenDecimals: integer('token_decimals').notNull().default(6),
  
  action: text('action').notNull(), // 'BUY' | 'SELL'
  status: text('status').notNull(), // 'OPEN' | 'CLOSED' | 'CLOSED_UNKNOWN'
  
  amountSol: real('amount_sol').notNull(),
  amountTokensRaw: text('amount_tokens_raw').notNull(), // BigInt jako text
  
  priceEntry: real('price_entry').notNull(),
  priceExit: real('price_exit'),
  
  pnlSol: real('pnl_sol'),
  pnlPercent: real('pnl_percent'),
  
  strategy: text('strategy').notNull(),
  slippageUsed: real('slippage_used'),
  priorityFee: real('priority_fee'),
  
  txHashBuy: text('tx_hash_buy'),
  txHashSell: text('tx_hash_sell'),
  
  entryTime: integer('entry_time').notNull(), // Unix timestamp
  exitTime: integer('exit_time')
});

export const signals = sqliteTable('signals', {
  id: text('id').primaryKey(),
  tokenMint: text('token_mint').notNull(),
  agentName: text('agent_name').notNull(),
  signalType: text('signal_type').notNull(),
  score: real('score').notNull(),
  confidence: real('confidence').notNull(),
  reasoning: text('reasoning').notNull(),
  metadataJson: text('metadata_json'),
  createdAt: integer('created_at').default(sql`(cast(strftime('%s', 'now') as int))`)
});

export const wallets = sqliteTable('wallets', {
  id: text('id').primaryKey(),
  address: text('address').unique().notNull(),
  label: text('label'),
  winRate: real('win_rate').default(0),
  avgPnl: real('avg_pnl').default(0),
  totalTrades: integer('total_trades').default(0),
  isInsider: integer('is_insider', { mode: 'boolean' }).default(false),
  tier: text('tier').default('B'), // S, A, B
  tags: text('tags'), // JSON array
  lastActive: integer('last_active'),
  createdAt: integer('created_at').default(sql`(cast(strftime('%s', 'now') as int))`)
});

export const tokenBlacklist = sqliteTable('token_blacklist', {
  id: text('id').primaryKey(),
  tokenMint: text('token_mint').unique().notNull(),
  reason: text('reason').notNull(), // 'honeypot' | 'rug_pull' | 'scam' | 'lp_removed' | 'manual'
  detectedBy: text('detected_by').notNull(),
  metadataJson: text('metadata_json'),
  createdAt: integer('created_at').default(sql`(cast(strftime('%s', 'now') as int))`)
});

export const tokenMetadata = sqliteTable('token_metadata', {
  id: text('id').primaryKey(),
  tokenMint: text('token_mint').unique().notNull(),
  name: text('name'),
  symbol: text('symbol'),
  decimals: integer('decimals').notNull(),
  mintAuthority: text('mint_authority'),
  freezeAuthority: text('freeze_authority'),
  supply: text('supply'), // BigInt jako text
  firstSeenAt: integer('first_seen_at')
});

export const telegramCallers = sqliteTable('telegram_callers', {
  id: text('id').primaryKey(),
  telegramUserId: text('telegram_user_id').unique().notNull(),
  username: text('username'),
  totalCalls: integer('total_calls').default(0),
  winningCalls: integer('winning_calls').default(0),
  winRate: real('win_rate').default(0),
  avgPnl: real('avg_pnl').default(0),
  trustScore: real('trust_score').default(0),
  lastCallAt: integer('last_call_at'),
  createdAt: integer('created_at').default(sql`(cast(strftime('%s', 'now') as int))`)
});

export const agentLogs = sqliteTable('agent_logs', {
  id: text('id').primaryKey(),
  agentName: text('agent_name').notNull(),
  level: text('level').notNull(), // 'info' | 'warn' | 'error'
  message: text('message').notNull(),
  metadataJson: text('metadata_json'),
  createdAt: integer('created_at').default(sql`(cast(strftime('%s', 'now') as int))`)
});

export const portfolioSnapshots = sqliteTable('portfolio_snapshots', {
  id: text('id').primaryKey(),
  totalSol: real('total_sol').notNull(),
  openPositions: integer('open_positions').notNull(),
  unrealizedPnl: real('unrealized_pnl').notNull(),
  realizedPnl: real('realized_pnl').notNull(),
  snapshotTime: integer('snapshot_time').notNull()
});

export const agentWeights = sqliteTable('agent_weights', {
  id: text('id').primaryKey(),
  agentName: text('agent_name').notNull(),
  weight: real('weight').notNull(),
  winRate: real('win_rate').notNull(),
  wins: integer('wins').notNull().default(0),
  losses: integer('losses').notNull().default(0),
  sampleSize: integer('sample_size').notNull().default(0),
  updatedAt: integer('updated_at').notNull()
});

export const agentWeightOverrides = sqliteTable('agent_weight_overrides', {
  id: text('id').primaryKey(),
  agentName: text('agent_name').notNull(),
  weight: real('weight').notNull(),
  updatedAt: integer('updated_at').notNull()
});

export const scanJobs = sqliteTable('scan_jobs', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  mode: text('mode').notNull(), // 'interval' | 'cron'
  intervalSeconds: integer('interval_seconds'),
  cronExpr: text('cron_expr'),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  lastRunAt: integer('last_run_at'),
  nextRunAt: integer('next_run_at'),
  createdAt: integer('created_at').default(sql`(cast(strftime('%s', 'now') as int))`),
  updatedAt: integer('updated_at').default(sql`(cast(strftime('%s', 'now') as int))`)
});

export const scanRuns = sqliteTable('scan_runs', {
  id: text('id').primaryKey(),
  triggerType: text('trigger_type').notNull(), // 'manual' | 'scheduler'
  jobId: text('job_id'),
  requestedBy: text('requested_by').notNull(),
  status: text('status').notNull(), // 'RUNNING' | 'SUCCESS' | 'FAILED'
  scanType: text('scan_type').notNull(), // 'deep'
  startedAt: integer('started_at').notNull(),
  finishedAt: integer('finished_at'),
  discoveredTokens: integer('discovered_tokens').notNull().default(0),
  notes: text('notes'),
  metadataJson: text('metadata_json')
});
