# SOLANA MEMECOIN SCALP TRADING AGENT — Plan v2 (Hardened)

Pełny autonomiczny multi-agent system (Grok 4.1 + 6 subagentów) do scalp tradingu memecoinów na Solana z polskim dashboardem + Telegram Signal Monitor. Zintegrowany z Jupiter Ultra/PumpPortal/Jito. **v2 adresuje wszystkie krytyczne braki z review + Telegram grupy sygnałowe.**

---

## 0. PARAMETRY PROJEKTU

| Parametr | Wartość |
|----------|---------|
| **LLM** | Grok 4.1 Reasoning (xAI API — user MA klucz) |
| **Helius** | NIE MA — free tier Helius (1M credits) + PumpPortal WS |
| **Trading Platform** | **PumpPortal** (pump.fun/Raydium/PumpSwap) + **Jupiter Ultra API** (post-graduation) |
| **RPC** | **RPC Pool** — round-robin: Helius free + Chainstack free + QuickNode free |
| **Jito MEV** | TAK — anti-sandwich protection |
| **Wallet** | 1 SOL budżet, private key w `.env` |
| **Max per trade** | 10% wallet = 0.1 SOL |
| **Max per pozycja** | 10% portfolio |
| **Max otwartych pozycji** | **5 jednocześnie (= max 50% kapitału)** |
| **Daily loss limit** | 10% portfolio |
| **Strategie** | ALL — pump.fun sniping + post-graduation + copy trading + multi-strategy |
| **Timeframe** | SCALP (sekundy/minuty) |
| **Hosting** | Lokalnie Windows (localhost) |
| **Notyfikacje** | Dashboard + opcjonalnie Telegram |
| **Język UI** | Polski |
| **Scope** | FULL system |

---

## 1. SECRET METHODS & GOLDEN SAUCES (Research Summary)

| # | Metoda | Źródło | Implementacja |
|---|--------|--------|---------------|
| 1 | **Smart Money Wallet Tracking** | Reddit, Nansen | SubAgent SmartMoney — on-chain wallet P&L tracking via Solscan/Birdeye |
| 2 | **Dev Wallet Fingerprinting** | Reddit r/solana | Analiza funding patterns dev wallets → wykrywanie serial ruggerów |
| 3 | **Fresh Wallet Cluster Detection** | Reddit | Cluster analysis: wallets funded z tego samego źródła = insider sybil |
| 4 | **Bonding Curve Sniping** | pump.fun | PumpPortal WS `subscribeNewToken` → buy przed graduation |
| 5 | **Real-time Pool Detection** | Helius/PumpPortal | PumpPortal `subscribeMigration` + Solana `logsSubscribe` |
| 6 | **Jito Bundle Anti-MEV** | Jito Labs | `jito-ts` SDK — bundle transactions, anti-sandwich |
| 7 | **Laddered Exit Strategy** | Reddit/Photon | Auto-sell 25%/50%/75%/100% na target levels |
| 8 | **Priority Fee Optimization** | RPC Fast Guide | Dynamic priority fees based on network congestion |
| 9 | **Token Security Scoring** | SolSniffer/RugCheck | Solana Agent Kit `rugCheck` + custom LP/holder analysis |
| 10 | **Volume/Liquidity Ratio** | Photon Memscope | DexScreener API free endpoints — pair data + volume |
| 11 | **X/Twitter Narrative Detection** | Grok X Search | Grok 4.1 native `x_search` tool — real-time sentiment |
| 12 | **Honeypot Pre-check** | Reddit | Simulate sell TX before buy — via `simulateTransaction` |
| 13 | **Telegram Signal Groups** | Alpha callers | GramJS MTProto userbot — real-time parsing sygnałów z grup TG |
| 14 | **Anti-FOMO Filter** | Doświadczenie | Nie kupuj jeśli FDV > 5M lub token > 10min od launch i > 5x |

---

## 2. ARCHITEKTURA SYSTEMU

### 2.1 Monorepo Structure

```
SLOLANA/
├── apps/
│   ├── dashboard/          # Next.js 15 + shadcn/ui (Polski UI)
│   └── server/             # Backend — agent orchestration + API + health
├── packages/
│   ├── agents/             # Orchestrator + 6 SubAgentów
│   │   ├── orchestrator/   # Master brain (Grok 4.1) + DecisionQueue
│   │   ├── scanner/        # Token discovery + Anti-FOMO filters
│   │   ├── smart-money/    # Wallet tracking (Risk gate enforced)
│   │   ├── technical/      # Price action analysis
│   │   ├── sentiment/      # X/Twitter + Telegram Signal Monitor
│   │   ├── executor/       # Trade execution + TxRetry + DynamicSlippage
│   │   └── risk/           # Risk mgmt + blacklist + concurrent limit
│   ├── core/               # Types, config, RpcPool, RequestQueue, TtlCache, TokenMath
│   ├── data/               # Providers (PumpPortal, Jupiter, DexScreener, Telegram)
│   └── db/                 # Drizzle + SQLite (+ blacklist, token_metadata, tg_callers)
├── .env.example
├── package.json            # pnpm workspace
├── turbo.json
└── README.md
```

### 2.2 Agent Architecture

```
┌────────────────────────────────────────────────────────────────┐
│               DASHBOARD (Next.js 15 — Polski UI)               │
│          shadcn/ui + TailwindCSS v4 + WebSocket                │
└──────────────────────────┬─────────────────────────────────────┘
                           │ WebSocket + tRPC
┌──────────────────────────▼─────────────────────────────────────┐
│                BACKEND SERVER (Hono.js / Node.js)              │
│  WebSocket hub · REST API · Agent lifecycle · Health monitor   │
│  ┌─────────────────────────────────────────────────────────┐   │
│  │  HARDENING LAYER                                        │   │
│  │  RpcPool · RequestQueue · StateRecovery · Watchdog      │   │
│  └─────────────────────────────────────────────────────────┘   │
└──┬─────────────────────────────────────────────────────┬───────┘
   │                                                     │
   ▼                                                     ▼
┌──────────────────────────┐  ┌──────────────────────────────────┐
│  ORCHESTRATOR (Grok 4.1) │  │       DATA LAYER                 │
│  Vercel AI SDK + tools   │  │  PumpPortal WS · Jupiter API     │
│  Scoring · Decisions     │  │  DexScreener · Telegram (GramJS) │
│  DecisionQueue throttle  │  │  Jito · RPC Pool (multi-RPC)     │
└──┬───┬───┬───┬───┬───┬──┘  └──────────────────────────────────┘
   │   │   │   │   │   │
   ▼   ▼   ▼   ▼   ▼   ▼
 SCAN SMART TECH SENT EXEC RISK
 NER  MONEY ANAL MENT UTOR MNGR
       │          │         │
       │          ├─ X/Twitter (Grok x_search)
       │          └─ Telegram Signal Monitor (GramJS)
       │
       └─ Risk Gate ENFORCED (no bypass)
```

### 2.3 SubAgenci — Role & Niezależne Tradowanie

Każdy subagent generuje **niezależne sygnały tradingowe**. Orchestrator agreguje je i podejmuje finalną decyzję. **Każdy sygnał MUSI przejść przez Risk Agenta — BEZ WYJĄTKU (nawet Smart Money).**

| SubAgent | Bazuje na | Generuje |
|----------|-----------|----------|
| **Scanner** | Nowe tokeny (PumpPortal WS, DexScreener) + **Anti-FOMO filters** | Token candidates z basic quality score |
| **Smart Money** | On-chain wallet tracking, copy trading **(Risk gate enforced)** | Buy/sell signals od insider wallets |
| **Technical** | Price action, volume, momentum, bonding curve | Entry/exit levels + technical score |
| **Sentiment** | X/Twitter (Grok x_search) + **Telegram signal groups (GramJS)** | Viral potential + narrative score + TG signal score |
| **Executor** | Finalne decyzje + **TxRetryEngine** + **DynamicSlippage** | Trade execution via PumpPortal/Jupiter/Jito |
| **Risk** | Portfolio, token security, **blacklist**, **concurrent limit** | Position sizing, stop-loss, circuit breaker |

### 2.4 Sentiment Agent — Telegram Signal Monitor (NOWY)

```
Telegram Groups (configured in Dashboard → Ustawienia)
    │
    ▼ GramJS MTProto NewMessage event handler
    │
    ├── 1. Regex: extract Solana CA (base58, 32-44 chars)
    ├── 2. Keywords: "buy", "sell", "moon", "rug", "entry", "target"
    ├── 3. Grok 4.1 interpretuje kontekst wiadomości
    ├── 4. Caller score lookup (DB: telegram_callers — historia trafień)
    └── 5. Emit TelegramSignal → Sentiment scoring
```

- **Lib:** `telegram` (GramJS) — MTProto userbot, NIE Bot API
- **Wymaga:** Telegram API ID + Hash (my.telegram.org) + session string
- **Grupy:** Konfigurowane w Dashboard, monitoruje wiadomości pasywnie
- **Output:** `TelegramSignal { ca, action, caller, callerWinRate, confidence }`

### 2.5 Scoring & Decision System

```
FINAL_SCORE = (
    Scanner_Score     × 0.10 +   // Token quality & freshness
    SmartMoney_Score  × 0.25 +   // Insider/whale conviction
    Technical_Score   × 0.20 +   // Price action & momentum
    Sentiment_Score   × 0.25 +   // Social buzz + TG signals (PODWYŻSZONE)
    Risk_Score        × 0.20     // Safety & anti-rug (GATE: musi > 0.60)
)

Thresholds:
  BUY  → FINAL_SCORE > 0.75 AND Risk_Score > 0.60
         AND open_positions < 5 AND NOT on_blacklist AND FDV < 5M
  SELL → FINAL_SCORE < 0.40 OR stop_loss OR take_profit
  HOLD → otherwise

Position size: min(0.1 SOL, 10% portfolio, available_balance / 2)
Laddered exits: 25% @ 2x, 25% @ 3x, 25% @ 5x, 25% trailing stop
```

### 2.6 Trade Lifecycle (Scalp)

```
DETECT → ANALYZE → DECIDE → SIZE → EXECUTE → MONITOR → EXIT → LEARN
 ~1s      ~2s       ~1s     ~0s     ~1-3s     continuous  auto   async
                      │
                      ├── DecisionQueue (throttle: max 1 TX / 3s)
                      └── Risk Gate (MUST PASS — no bypass)
```

---

## 3. TECH STACK (Finalna v2)

| Komponent | Technologia | Powód |
|-----------|-------------|-------|
| **LLM** | Grok 4.1 Reasoning (`@ai-sdk/xai`) | 2M context, tool-calling, X search |
| **Agent Framework** | Vercel AI SDK + custom tools | Native Grok support, streaming |
| **Solana Actions** | Solana Agent Kit v2 (plugin-defi, plugin-token) | 60+ on-chain actions |
| **Backend** | Node.js + TypeScript + Hono.js | Fast, lightweight, WebSocket |
| **Trading: pump.fun** | **PumpPortal API** (Local TX API + Data WS) | Free, no key needed, low latency |
| **Trading: graduated** | **Jupiter Ultra API** | RPC-less, gasless, MEV protection, 0-1 block landing |
| **MEV Protection** | **Jito bundles** (`jito-ts`) | Anti-sandwich, fast landing |
| **Real-time Data** | PumpPortal WebSocket (`wss://pumpportal.fun/api/data`) | New tokens, migrations, trades — FREE |
| **Telegram Monitor** | **GramJS** (`telegram` npm, MTProto userbot) | Czyta wiadomości z grup TG bez bycia adminem |
| **Token Data** | DexScreener API (free, 300 req/min) via **RequestQueue** | Pairs, pools, price, volume |
| **RPC** | **RPC Pool** (Helius + Chainstack + QuickNode free tiers) | Round-robin, failover, latency tracking |
| **Database** | SQLite (better-sqlite3) + Drizzle ORM | Local, zero-config, fast |
| **State** | **TtlCache** (in-memory z TTL + LRU eviction) | Controlled memory, no leaks |
| **Dashboard** | Next.js 15 + shadcn/ui + TailwindCSS v4 | Modern, responsive |
| **Charts** | Lightweight Charts (TradingView) + Recharts | Pro-grade charts |
| **Build** | pnpm workspaces + Turborepo | Monorepo management |
| **Runtime** | Node.js 20+ (Windows compatible) | Stable, native TS via tsx |

---

## 4. DATA FLOW — Szczegóły API

### 4.1 PumpPortal (pump.fun — PRIMARY for new tokens)

```
DATA WebSocket: wss://pumpportal.fun/api/data  (via ReconnectingWebSocket)
├── subscribeNewToken          → nowe tokeny w real-time
├── subscribeMigration         → graduation events (pump → Raydium)
├── subscribeTokenTrade        → trades na konkretnym tokenie
└── subscribeAccountTrade      → trades z konkretnego wallet
    Auto-reconnect: backoff 1s→30s, re-subscribe on reconnect

TRADING API: POST https://pumpportal.fun/api/trade-local  (via RequestQueue)
├── action: "buy" | "sell"
├── mint: token contract address
├── amount: SOL amount
├── slippage: DYNAMIC (via slippage model, 1-25%)
├── priorityFee: DYNAMIC (via TxRetryEngine, 0.0001-0.01 SOL)
└── pool: "pump" | "raydium" | "pump-amm" | "auto"
→ Returns: serialized VersionedTransaction (sign locally + send via RPC Pool)
→ On fail: TxRetryEngine (4 attempts, escalating priority fee)
```

### 4.2 Jupiter Ultra API (post-graduation)

```
POST https://api.jup.ag/ultra/v1/order
POST https://api.jup.ag/ultra/v1/execute
Features: RPC-less, gasless possible, 0-1 block landing, built-in MEV protection
Confirmation: poll 'confirmed' commitment, timeout 15s
```

### 4.3 DexScreener API (FREE — via RequestQueue max 4 req/s)

```
GET /token-boosts/latest/v1          → boosted tokens
GET /token-boosts/top/v1             → most active boosts
GET /tokens/v1/solana/{address}      → token pair data (price, volume, liq)
GET /latest/dex/search?q=...         → search pairs
GET /token-profiles/latest/v1        → token profiles
Base: https://api.dexscreener.com
Rate: 60-300 req/min → RequestQueue: 4 req/s + deduplication cache 5s
```

### 4.4 Telegram (GramJS MTProto — Sentiment Agent)

```
Lib: telegram (npm) — MTProto userbot
Connection: persistent, auto-reconnect (GramJS handles internally)
Event: client.addEventHandler(handler, new NewMessage({ chats: groupIds }))

Parse pipeline:
  1. Regex: Solana CA (base58, 32-44 chars)
  2. Keywords: buy/sell/moon/rug/entry/target
  3. Grok 4.1 context interpretation
  4. Caller history lookup (DB: telegram_callers)
  → Emit TelegramSignal to Sentiment Agent

Env: TELEGRAM_API_ID, TELEGRAM_API_HASH, TELEGRAM_SESSION, TELEGRAM_GROUPS
```

### 4.5 Jito MEV Bundle

```
Via RPC Pool — Jito endpoint as highest priority for sendTransaction
Tip: 0.001-0.01 SOL (escalated by TxRetryEngine on retry attempt 4)
```

---

## 5. DASHBOARD — Trading Command Center (Polski UI)

### 5.1 Widoki

| # | Widok | Opis |
|---|-------|------|
| 1 | **Panel Główny** | Portfolio: balans SOL, otwarte pozycje (max 5), P&L dzień/tydzień/miesiąc |
| 2 | **Skaner Live** | Real-time feed nowych tokenów + scoring od subagentów, filtry |
| 3 | **Smart Money** | Feed sygnałów od insider wallets, whale activity |
| 4 | **Telegram Sygnały** | **NOWY** — live feed z monitorowanych grup TG, parsed signals, caller stats |
| 5 | **Historia Transakcji** | Tabela z entry/exit, P&L, czas trzymania, typ strategii |
| 6 | **Monitor Agentów** | Status, health 🟢🔴, aktywne taski, logi, WS connection status |
| 7 | **Analityka** | Win rate, śr. zysk, best/worst trades, drawdown chart, equity curve |
| 8 | **Blacklista** | **NOWY** — zbanowane tokeny + powód + ręczne dodawanie/usuwanie |
| 9 | **Ustawienia** | API keys, wagi scoringu, risk params, grupy TG, Anti-FOMO filters, limity |

### 5.2 Real-time

- WebSocket push do dashboard (nowe sygnały, executions, P&L)
- Toast notyfikacje (ważne eventy)
- Opcjonalne audio alerts
- Dark mode domyślnie
- Health indicator per agent: 🟢 connected / 🔴 error

---

## 6. PLAN IMPLEMENTACJI — Krok po Kroku (42 steps)

### Faza 1: Fundament + Hardening (Steps 1-10)

| Step | Task | Pliki |
|------|------|-------|
| 1 | Inicjalizacja monorepo (pnpm + Turborepo) | `package.json`, `turbo.json`, `pnpm-workspace.yaml` |
| 2 | Pakiet `core` — typy, interfejsy agentów, config | `packages/core/` |
| 3 | **`core/rpc-pool`** — RPC Load Balancer (round-robin, failover, latency) | `packages/core/rpc-pool.ts` |
| 4 | **`core/request-queue`** — Rate limiter + token bucket + deduplication | `packages/core/request-queue.ts` |
| 5 | **`core/ttl-cache`** — Memory management z TTL + LRU eviction | `packages/core/ttl-cache.ts` |
| 6 | **`core/token-math`** — Decimals normalization + bigint arithmetic | `packages/core/token-math.ts` |
| 7 | Pakiet `db` — Drizzle + SQLite **(+blacklist, token_metadata, tg_callers)** | `packages/db/` |
| 8 | Solana wallet integration + `.env` | `packages/core/wallet.ts` |
| 9 | PumpPortal WS client **(+ ReconnectingWebSocket)** | `packages/data/pump-portal.ts`, `packages/data/ws-manager.ts` |
| 10 | Jupiter Ultra + DexScreener clients **(via RequestQueue)** | `packages/data/jupiter.ts`, `packages/data/dexscreener.ts` |

### Faza 2: Agenci (Steps 11-22)

| Step | Task | Pliki |
|------|------|-------|
| 11 | Grok 4.1 integration (Vercel AI SDK + xAI) | `packages/agents/llm.ts` |
| 12 | Base Agent class + tool system | `packages/agents/base-agent.ts` |
| 13 | **Scanner Agent** + **Anti-FOMO filters** (FDV cap, age, mcap) | `packages/agents/scanner/` |
| 14 | **Smart Money Agent** + **trap protection** (Risk gate enforced) | `packages/agents/smart-money/` |
| 15 | **Technical Agent** + bonding curve analysis | `packages/agents/technical/` |
| 16 | **Telegram Monitor** (GramJS MTProto, CA parser, caller scoring) | `packages/data/telegram-monitor.ts` |
| 17 | **Sentiment Agent** — X/Twitter + Telegram signals aggregation | `packages/agents/sentiment/` |
| 18 | **Execution Agent** + **TxRetryEngine** + **Dynamic Slippage Model** | `packages/agents/executor/` |
| 19 | **Risk Agent** + honeypot + **blacklist** + **concurrent limit** | `packages/agents/risk/` |
| 20 | **Orchestrator** + scoring + **DecisionQueue throttle** | `packages/agents/orchestrator/` |
| 21 | Agent lifecycle manager + **Watchdog** (auto-restart) | `apps/server/agent-manager.ts` |
| 22 | **StateRecovery** (crash recovery — open positions from DB) | `apps/server/state-recovery.ts` |

### Faza 3: Backend Server (Steps 23-27)

| Step | Task | Pliki |
|------|------|-------|
| 23 | Hono.js server + WebSocket hub | `apps/server/index.ts` |
| 24 | **Health check endpoint** (`GET /api/health`) | `apps/server/health.ts` |
| 25 | REST API endpoints (trades, signals, agents, stats, blacklist) | `apps/server/routes/` |
| 26 | WebSocket events (live updates to dashboard) | `apps/server/ws.ts` |
| 27 | Trade lifecycle engine + **confirmation strategy** (confirmed level) | `apps/server/trade-engine.ts` |

### Faza 4: Dashboard (Steps 28-37)

| Step | Task | Pliki |
|------|------|-------|
| 28 | Next.js 15 setup + shadcn/ui + TailwindCSS v4 | `apps/dashboard/` |
| 29 | Layout + nawigacja (sidebar, polski) | `apps/dashboard/app/layout.tsx` |
| 30 | Panel Główny — portfolio, balans, P&L | `apps/dashboard/app/page.tsx` |
| 31 | Skaner Live — real-time token feed + scoring | `apps/dashboard/app/skaner/` |
| 32 | Smart Money feed | `apps/dashboard/app/smart-money/` |
| 33 | **Telegram Sygnały** — live TG signal feed + caller stats | `apps/dashboard/app/telegram/` |
| 34 | Historia Transakcji + Analityka | `apps/dashboard/app/historia/`, `app/analityka/` |
| 35 | Monitor Agentów — **health indicators 🟢🔴, WS status** | `apps/dashboard/app/agenci/` |
| 36 | **Blacklista** — zarządzanie zbanowanymi tokenami | `apps/dashboard/app/blacklista/` |
| 37 | Ustawienia — **TG groups, Anti-FOMO, concurrent limits** | `apps/dashboard/app/ustawienia/` |

### Faza 5: Integracja & Polish (Steps 38-42)

| Step | Task |
|------|------|
| 38 | Paper trading mode (symulacja bez real SOL) |
| 39 | End-to-end test: full trade lifecycle |
| 40 | **Crash recovery test** (kill server z open position → restart → verify) |
| 41 | **Stress test: rate limits, memory leak (24h run), concurrent positions** |
| 42 | README + dokumentacja + changelog |

---

## 7. DATABASE SCHEMA (SQLite + Drizzle)

```sql
-- Trades (status: OPEN | CLOSED | CLOSED_UNKNOWN)
trades (id, token_mint, token_name, token_decimals, action,
        amount_sol, amount_tokens_raw, price_entry, price_exit,
        pnl_sol, pnl_percent, strategy, entry_time, exit_time,
        status, tx_hash_buy, tx_hash_sell, slippage_used, priority_fee)

-- Signals (od subagentów)
signals (id, token_mint, agent_name, signal_type, score, confidence,
         reasoning, metadata_json, created_at)

-- Watched Wallets (Smart Money)
wallets (id, address, label, win_rate, avg_pnl, total_trades,
         last_active, is_insider, tags, created_at)

-- Token Blacklist (NOWY — persist scam tokens)
token_blacklist (id, token_mint UNIQUE, reason, detected_by,
                 metadata_json, created_at)
-- reason: 'honeypot' | 'rug_pull' | 'scam' | 'lp_removed' | 'manual'

-- Token Metadata (NOWY — cache decimals + mint info)
token_metadata (id, token_mint UNIQUE, name, symbol, decimals,
                mint_authority, freeze_authority, supply, first_seen_at)

-- Telegram Callers (NOWY — caller win rate tracking)
telegram_callers (id, telegram_user_id UNIQUE, username,
                  total_calls, winning_calls, win_rate, avg_pnl,
                  last_call_at, trust_score, created_at)

-- Agent Logs
agent_logs (id, agent_name, level, message, metadata_json, created_at)

-- Portfolio Snapshots (for equity curve + crash recovery)
portfolio_snapshots (id, total_sol, open_positions, unrealized_pnl,
                     realized_pnl, snapshot_time)
```

---

## 8. HARDENING SYSTEMS — Podsumowanie (adresuje WSZYSTKIE zgłoszone braki)

| # | Problem | Rozwiązanie | Lokalizacja |
|---|---------|-------------|-------------|
| 🔴1 | RPC = iluzja darmowego | **RPC Pool** — round-robin na Helius/Chainstack/QuickNode free, failover, latency tracking | `core/rpc-pool.ts` |
| 🔴2 | Smart Money Traps | **Risk Gate ENFORCED** — każdy signal (nawet whale) MUSI przejść pełny audyt | `agents/risk/` |
| 🔴3 | Rate Limit przekroczenie | **RequestQueue** — token bucket per provider, backoff, deduplication, priority | `core/request-queue.ts` |
| 🔴4 | TX Error bez retry | **TxRetryEngine** — 4 attempts, eskalujący priority fee, switch RPC, Jito last resort | `agents/executor/tx-retry.ts` |
| 🔴5 | Brak confirmation strategy | **Confirmed level** dla BUY/SELL, processed dla simulate, timeout 15s | `server/trade-engine.ts` |
| 🔴6 | Brak blacklist persistence | **token_blacklist** DB table — auto-populated, checked before every BUY | `db/schema.ts`, `agents/risk/` |
| 🔴7 | Brak crash recovery | **StateRecovery** — on startup: load OPEN trades, check balances, resume/close | `server/state-recovery.ts` |
| 🔴8 | Brak concurrent limit | **MAX_OPEN=5, MAX_EXPOSURE=50%** — hard check before every BUY | `agents/risk/` |
| 🔴9 | Brak dynamic slippage | **Slippage Model** — based on liquidity depth, 1-25% cap, reject < 1 SOL liq | `agents/executor/slippage-model.ts` |
| 🔴10 | Brak Anti-FOMO | **FDV < 5M, mcap < 2M, age filter, dump detection** — configurable | `agents/scanner/`, `agents/risk/` |
| 🟡11 | Orchestrator za szybki | **DecisionQueue** — max 1 TX/3s, queue 10, stale TTL 30s | `agents/orchestrator/decision-queue.ts` |
| 🟡12 | Memory leak | **TtlCache** — LRU eviction, per-cache TTL, sweep co 60s, max 10k entries | `core/ttl-cache.ts` |
| 🟡13 | Brak health check | **GET /api/health** — agents, WS, RPC, DB, memory + Watchdog (30s) | `server/health.ts` |
| 🟡14 | Brak decimals handling | **TokenMath** — bigint arithmetic, getMint() cache, NIGDY float na kwotach | `core/token-math.ts` |
| 🟡15 | WS reconnect | **ReconnectingWebSocket** — backoff 1s→30s, re-subscribe, heartbeat 30s | `data/ws-manager.ts` |

---

## 9. GOLDEN SAUCES — Ranking

1. **Smart Money + Risk Gate** (waga 0.25) — Follow whales, ale ZAWSZE waliduj contract
2. **Telegram Signal Groups** (waga w Sentiment 0.25) — Alpha callers z historią trafień
3. **PumpPortal WS = Real-time edge** — `subscribeNewToken` + `subscribeMigration`
4. **Jupiter Ultra = Best execution** — 0-1 block landing, built-in MEV protection
5. **Dynamic Slippage + TxRetry** — Adaptive execution z 4-level retry
6. **Anti-FOMO Filter** — Nie kupuj post-viral (FDV > 5M, age > 10min + 5x)
7. **Laddered Exits** — 25% @ 2x, 25% @ 3x, 25% @ 5x, 25% trailing
8. **Honeypot Pre-check** — `simulateTransaction` sell BEFORE buy
9. **Blacklist Persistence** — Scam tokens zapamiętane na zawsze
10. **Crash Recovery** — Open positions przetrwają restart serwera

---

## 10. WYMAGANE API KEYS / ENV VARS

```env
# REQUIRED
XAI_API_KEY=               # Grok 4.1 — user MA
SOLANA_PRIVATE_KEY=        # Base58 private key (dedykowany wallet)

# RPC POOL (min 2 zalecane)
HELIUS_API_KEY=            # Free: helius.dev/signup (1M credits, 10 RPS)
CHAINSTACK_RPC_URL=        # Free: chainstack.com (3M req/mo, 25 RPS)
QUICKNODE_RPC_URL=         # Free: quicknode.com (50M credits, 25 RPS)

# TELEGRAM (for Sentiment Agent — Telegram Signal Monitor)
TELEGRAM_API_ID=           # z my.telegram.org
TELEGRAM_API_HASH=         # z my.telegram.org
TELEGRAM_SESSION=          # string session (save po pierwszym loginie)
TELEGRAM_GROUPS=           # comma-separated group IDs/usernames

# OPTIONAL
JITO_TIP_ACCOUNT=          # Jito tip account (public, default provided)
BIRDEYE_API_KEY=           # For additional token data
```

---

## 11. REFERENCJE — Kluczowe Repo & Docs

| Repo/Doc | Co z tego bierzemy |
|----------|--------------------|
| `sendaifun/solana-agent-kit` | Plugin architecture, DeFi actions, rug check |
| `chainstacklabs/pumpfun-bonkfun-bot` | Pump.fun bonding curve math, listener patterns |
| `outsmartchad/outsmart-cli` | 17 DEX adapters, multi-dex routing patterns |
| `gram-js/gramjs` | MTProto Telegram client — read group messages |
| PumpPortal docs | Trading + Data WebSocket API |
| Jupiter Ultra docs | RPC-less swap, gasless, MEV protection |
| DexScreener API | Free token data endpoints |
| Jito docs | Bundle submission, MEV protection |
| xAI docs | Grok 4.1 tool calling, x_search, Vercel AI SDK |
