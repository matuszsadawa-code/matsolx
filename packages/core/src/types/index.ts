// =============================================================
// SLOLANA — Typy główne systemu
// =============================================================

export interface TokenInfo {
  mint: string;
  name: string;
  symbol: string;
  decimals: number;
  supply: bigint;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  firstSeenAt: Date;
}

export interface TokenMarketData {
  mint: string;
  priceUsd: number;
  priceSOL: number;
  marketCapUsd: number;
  fdvUsd: number;
  liquidityUsd: number;
  liquiditySOL: number;
  volume24h: number;
  volume5m: number;
  priceChange5m: number;
  priceChange1h: number;
  priceChange24h: number;
  buys5m: number;
  sells5m: number;
  holders: number;
  ageMinutes: number;
  poolAddress: string | null;
  dex: string | null;
  updatedAt: Date;
}

export interface TokenAmount {
  raw: bigint;
  decimals: number;
  uiAmount: number;
}

// ─── Sygnały od subagentów ───────────────────────────────────

export type SignalType = 'STRONG_BUY' | 'BUY' | 'NEUTRAL' | 'SELL' | 'STRONG_SELL' | 'REJECT';

export type AgentName = 
  | 'Scanner' 
  | 'SmartMoney' 
  | 'Technical' 
  | 'Sentiment' 
  | 'Executor' 
  | 'Risk'
  | 'CopycatDetector'
  | 'LiquiditySniper'
  | 'WhaleBehavior'
  | 'MetaLearning'
  | 'Orchestrator';

export interface AgentSignal {
  agentName: AgentName;
  tokenMint: string;
  signalType: SignalType;
  score: number; // 0.0 - 1.0 (z wyjątkiem REJECT, które wymusza odrzucenie)
  confidence: number; // 0.0 - 1.0
  reasoning: string;
  metadata?: Record<string, any>;
  timestamp: number;
}

// ─── Decyzje Orchestratora ───────────────────────────────────

export interface OrchestratorDecision {
  tokenMint: string;
  action: 'BUY' | 'SELL' | 'HOLD' | 'REJECTED';
  finalScore: number;
  positionSizeSol?: number;
  slippageBps?: number; // Bazowe punkty (np. 100 = 1%)
  reasoning: string;
  signals: AgentSignal[];
  timestamp: number;
}

// ─── Eventy WebSockets ───────────────────────────────────────

export interface NewTokenEvent {
  mint: string;
  name: string;
  symbol: string;
  uri: string;
  pool: 'pump' | 'raydium' | 'pump-amm' | 'auto';
  timestamp: number;
}

export interface TokenTradeEvent {
  mint: string;
  wallet: string;
  isBuy: boolean;
  solAmount: number;
  tokenAmount: number;
  priceSol: number;
  timestamp: number;
  txHash: string;
}

export interface MigrationEvent {
  mint: string;
  raydiumPoolAddress: string;
  timestamp: number;
}

// ─── Wyniki transakcji ───────────────────────────────────────

export interface TradeResult {
  success: boolean;
  txHash?: string;
  error?: string;
  errorType?: 'SLIPPAGE_EXCEEDED' | 'INSUFFICIENT_FUNDS' | 'RPC_TIMEOUT' | 'SIMULATION_FAILED' | 'UNKNOWN';
  executedPrice?: number;
  feePaid?: number;
  attempts: number;
}
