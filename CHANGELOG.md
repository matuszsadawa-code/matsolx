# Changelog

## 2026-02-21 (v3)

### P1 — Speed Meta + Anti-Rug v2 (packages/agents)

#### 1. Execution Lane + telemetry opóźnienia egzekucji
- **ExecutorAgent:** dodano `ExecutionLane` (`ultra_fast` / `balanced` / `safe`) i przekazywanie lane do logiki slippage oraz priority fee.
- **OrchestratorAgent:** lane jest teraz wybierany dynamicznie na podstawie `ultimateScore` i przekazywany do `executeBuy(...)`.
- **Telemetry:** dodano log metryki `signal_to_fill_ms` dla BUY (czas od powstania sygnału do wysłania egzekucji).
  - Pliki: `packages/agents/src/executor-agent.ts`, `packages/agents/src/orchestrator-agent.ts`

#### 2. Free Moonbag Rule (2x -> 50% out)
- **Executor monitor:** przy `multiple >= 2.0` automatycznie realizowane jest do 50% pozycji (jeśli wcześniej nie zrealizowano), aby odzyskać kapitał i zredukować ryzyko.
  - Plik: `packages/agents/src/executor-agent.ts`

#### 3. Anti-Rug v2 — koncentracja holderów (hard filter)
- **RiskAgent:** dodano kontrolę koncentracji `top10 holders` (proxy) z progiem `MAX_TOP_HOLDERS_PERCENT` (domyślnie 15%).
- Przy przekroczeniu progu token jest odrzucany przez RiskGate i dodawany do blacklisty z metadanymi (`top10Percent`, `threshold`).
  - Plik: `packages/agents/src/risk-agent.ts`

#### 4. Walidacja
- `pnpm --filter @slolana/agents build` ✅
- `python .agent/skills/vulnerability-scanner/scripts/security_scan.py .` ⚠️ brak pliku w workspace
- `python .agent/skills/lint-and-validate/scripts/lint_runner.py .` ⚠️ brak pliku w workspace

## 2026-02-21 (v2)

### Aggressive Memecoin Scalping Overhaul

#### 1. Usunięto Twitter Sentiment (halucynowany przez LLM)
- **SentimentAgent:** usunięto `analyzeTwitterSentiment()` — Grok wymyślał dane zamiast czytać Twittera.
- **Orchestrator:** usunięto on-demand Twitter call i parametr `sentimentAgent`.
- Agent Telegram działa nadal (sygnały Telegram → scanner score boost).
  - Pliki: `packages/agents/src/sentiment-agent.ts`, `packages/agents/src/orchestrator-agent.ts`, `apps/server/src/agent-manager.ts`

#### 2. Naprawiono Paper Trading (był całkowicie zablokowany)
- **Root cause:** `walletBalanceSol = 0` → `maxExposureSol = 0` → **każdy trade odrzucany** przez RiskAgent.
- **Fix WalletManager:** dodano virtual balance (domyślnie 10 SOL), `adjustPaperBalance()`, `getPaperBalance()`.
- **Fix RiskAgent:** paper mode sprawdza tylko virtual balance > planned amount.
- **Fix Executor:** dynamic SOL price (DexScreener WSOL pair, refresh co 60s), fallback pricing z PumpPortal cache dla nowych tokenów.
  - Pliki: `packages/core/src/wallet.ts`, `packages/agents/src/risk-agent.ts`, `packages/agents/src/executor-agent.ts`

#### 3. Aggressive Scalp Strategy (was: passive hold)
- **Exit levels:** 1.3x→30%, 1.8x→30%, 2.5x→40% (was: 2x/3x/5x po 25%)
- **Stop-loss:** 15% (was: 20%)
- **Trailing stop:** 18% od ATH, aktywuje się po 1.3x (was: 25% po 2x)
- **Time-based exit:** 5min z <5% profit → zamknij; 10min → force close
- **Position monitor:** co 2s (was: 5s)
  - Plik: `packages/agents/src/executor-agent.ts`

#### 4. Obniżone progi score (was: zbyt restrykcyjne, blokujące trading)
- **Scanner initial score:** base 0.58 (was: 0.55), meme keyword boost +0.20 (was: +0.15)
- **Scanner BUY threshold:** >= 0.50 (was: > 0.60) — więcej tokenów emituje BUY zamiast NEUTRAL
- **Scanner health check:** 5 buyów (was: 8), agresywniejszy healthBoost
- **Scanner viral threshold:** 15 buyerów (was: 50)
- **Orchestrator single-agent threshold:** >= 0.50 (was: >= 0.60)
- **Orchestrator final threshold:** > 0.45 (was: > 0.60) — aggressive scalping mode
- **Rozszerzona lista meme keywords:** +trump, elon, ai, gpt, sol, moon, rocket, inu, shib, chad, wojak, based
  - Pliki: `packages/agents/src/scanner-agent.ts`, `packages/agents/src/orchestrator-agent.ts`

#### 5. Szybszy Decision Pipeline
- **Decision throttle:** 1s (was: 3s)
- **Stale decision TTL:** 15s (was: 30s)
- **On-demand voting timeout:** 500ms (was: 800ms)
- **Wagi:** scanner 0.25, smartMoney 0.35, technical 0.20 (was: 0.10/0.30/0.25/0.15 z sentiment)
  - Plik: `packages/agents/src/orchestrator-agent.ts`

---

## 2026-02-21

### Kompleksowa naprawa funkcji agentów (6 faz)

#### Faza 1: Stabilizacja PumpPortal WS
- **Metryki i debug logi:** dodano `getMetrics()` do PumpPortalClient z licznikami eventów, połączeń i disconnectów.
- **Debug mode:** `DEBUG_PUMPPORTAL=true` lub `NODE_ENV=development` włącza szczegółowe logowanie eventów.
- **Watchdog ulepszony:** sprawdza metryki PumpPortal i robi force reconnect jeśli brak eventów przez 2 minuty.
  - Pliki: `packages/data/src/pump-portal.ts`, `apps/server/src/agent-manager.ts`

#### Faza 2: Seed SmartMoney wallets + REST API
- **Auto-seed:** przy starcie serwera, jeśli tabela `wallets` jest pusta, automatycznie seeduje 10 znanych smart money adresów (Tier S/A/B).
- **REST API wallets:** `POST /api/wallets` (dodaj), `DELETE /api/wallets/:address` (usuń), `POST /api/wallets/seed` (re-seed).
  - Pliki: `packages/db/src/seed-wallets.ts`, `apps/server/src/index.ts`

#### Faza 3: Telegram setup script
- **Interaktywny skrypt:** `npx tsx apps/server/src/setup-telegram.ts` generuje `TELEGRAM_SESSION` i opcjonalnie zapisuje do `.env`.
- **Graceful degradation:** jeśli brak sesji, SentimentAgent działa bez danych Telegram (log warning zamiast crash).
  - Pliki: `apps/server/src/setup-telegram.ts`, `packages/data/src/telegram-monitor.ts`

#### Faza 4: Fallback discovery (DexScreener + Birdeye)
- **Birdeye client:** nowy client dla Birdeye API (trending, new tokens).
- **Scanner fallback polling:** co 30s pobiera boosted tokens z DexScreener i trending z Birdeye jako backup dla PumpPortal WS.
  - Pliki: `packages/data/src/birdeye.ts`, `packages/agents/src/scanner-agent.ts`

#### Faza 5: Trade broadcast fix (auto-subscribe)
- **Auto-subscribe trades:** dla każdego nowego tokenu z `token:new`, automatycznie subskrybuje trades przez 60 sekund.
- **Efekt:** WhaleBehavior i Scanner widzą teraz wszystkie trade dla nowych tokenów.
  - Plik: `packages/agents/src/scanner-agent.ts`

#### Faza 6: Orchestrator single-agent mode
- **Single-agent mode:** jeśli `REQUIRE_MULTI_AGENT !== 'true'` (domyślnie), Orchestrator akceptuje pojedynczy sygnał z score >= 0.8.
- **Efekt:** Scanner może teraz triggerować decyzje bez czekania na drugi agent.
  - Plik: `packages/agents/src/orchestrator-agent.ts`

---

### Hotfix — pusty feed skanera mimo statusu PumpPortal CONNECTED

- **Root cause:** parser PumpPortal odrzucał wszystkie wiadomości bez `signature` (`if (!data.signature) return`), przez co eventy `token:new` i `token:migration` nie dochodziły do agentów, a panel pokazywał `Feed: PUSTY`.
  - Plik: `packages/data/src/pump-portal.ts`
- **Fix:** zastąpiono gate na `signature` bezpiecznym sprawdzeniem typu payload (`object`) i dodano fallback `txHash` dla trade (`signature` -> `txHash` -> `ws-{timestamp}`).
  - Plik: `packages/data/src/pump-portal.ts`

## 2026-02-20

### Faza 5 — Operacje skanera (deep scan + scheduler + diagnostyka pustego feedu)

- **DB schema (operacje skanera):** dodano tabele `scan_jobs` (harmonogram interval/cron) oraz `scan_runs` (historia uruchomień i audit trail).
  - Pliki: `packages/db/src/schema.ts`, `packages/db/src/index.ts`
- **Backend API (scan operations):** dodano endpointy:
  - `GET /api/scanner/diagnostics` (status feedu, liczba sygnałów, health połączeń),
  - `POST /api/scanner/deep-scan` (manualny deep scan),
  - `GET/POST/PATCH/DELETE /api/scan-jobs` (CRUD schedulerów),
  - `GET /api/scan-runs` (historia runów).
  - Pliki: `apps/server/src/index.ts`, `apps/server/src/scan-operations.ts`
- **AgentManager deep scan hook:** dodano `forceDeepScan(trigger)` z reconnect/resubscribe i logowaniem operacyjnym.
  - Plik: `apps/server/src/agent-manager.ts`
- **Scheduler bootstrap:** uruchamianie schedulera po starcie backendu i zatrzymanie przy graceful shutdown.
  - Plik: `apps/server/src/index.ts`
- **Dashboard realtime fix:** WebSocket URL już nie jest hardcoded (`ws://localhost:3001`), teraz bazuje na `NEXT_PUBLIC_API_URL`/origin.
  - Plik: `apps/dashboard/src/lib/websocket.tsx`
- **Nowa zakładka `Operacje`:** pełny panel deep scan + scheduler (interval + cron) + historia runów.
  - Plik: `apps/dashboard/src/app/operacje/page.tsx`
- **Skaner — diagnostyka pustego feedu:** dodano panel root-cause z metrykami i szybkim triggerem deep scan.
  - Plik: `apps/dashboard/src/app/skaner/page.tsx`
- **Ustawienia — skrót operacyjny:** szybki deep scan + podgląd aktywnych jobów + link do pełnego panelu Operacje.
  - Plik: `apps/dashboard/src/app/ustawienia/page.tsx`
- **Nawigacja:** dodano pozycję menu `Operacje`.
  - Plik: `apps/dashboard/src/components/layout/sidebar.tsx`

### Walidacja (Faza 5)

- `pnpm --filter @slolana/db build` ✅
- `pnpm --filter @slolana/server build` ✅
- `pnpm --filter @slolana/dashboard build` ⚠️ fail na istniejących wcześniej regułach lint/type w innych ekranach dashboardu (m.in. `agenci`, `blacklista`, `historia`, `page`, `smart-money`, `telegram`) + warning `exhaustive-deps` w `ustawienia`.

### Faza 1 — Bug fixes i krytyczne braki

- **DB bootstrap:** dodano automatyczną inicjalizację schematu SQLite przez `initializeDatabase()` z `CREATE TABLE IF NOT EXISTS` dla wszystkich tabel.
  - Plik: `packages/db/src/index.ts`
- **Server bootstrap:** zastąpiono runtime `db:push` wywołaniem `initializeDatabase()` podczas startu serwera.
  - Plik: `apps/server/src/index.ts`
- **RiskAgent balance:** usunięto hardcoded `walletBalanceSol = 1.0`; teraz balans pobierany dynamicznie przez `walletManager.getBalanceSol()`.
  - Plik: `packages/agents/src/risk-agent.ts`
- **Circuit breaker safety:** dodano zabezpieczenie przed dzieleniem przez zero przy obliczaniu dziennej straty.
  - Plik: `packages/agents/src/risk-agent.ts`
- **Periodic snapshots:** ustabilizowano lifecycle timera snapshotów (zachowanie referencji i czyszczenie przy `stopAll`) aby uniknąć wycieków interwałów.
  - Plik: `apps/server/src/agent-manager.ts`
- **Real honeypot check (Faza 2.3):** wzmocniono bramkę ryzyka o czerwone flagi `freezeAuthority` i `mintAuthority`, oraz rzeczywistą symulację mikro-sell TX (`trade-local` + `simulateTransaction`) z odrzuceniem tokena przy błędzie symulacji.
  - Plik: `packages/agents/src/risk-agent.ts`
- **Executor pool routing (Faza 2.1):** egzekucja BUY/SELL wybiera teraz ścieżkę wg puli (`raydium` → Jupiter Ultra, `pump` → PumpPortal), z zapisem typu puli w pozycji.
  - Plik: `packages/agents/src/executor-agent.ts`
- **Tx precision & dynamic fee (Faza 2.5):** aktywowano użycie `optimizeTransaction()` w retry engine oraz dynamiczny `priorityFee` oparty o `getRecentPrioritizationFees()` (P75) dla PumpPortal.
  - Plik: `packages/agents/src/executor-agent.ts`
- **Scanner token quality scoring (Faza 3.1):** rozszerzono scoring startowy do zakresu `0.3-0.9` (scam/meme heurystyki), oraz dodano launch health-check (`buyPressure`, `uniqueBuyers`, `avgTxSize`) z dodatkowym sygnałem jakościowym.
  - Plik: `packages/agents/src/scanner-agent.ts`
- **MetaLearning persistence (Faza 3.6):** dodano trwały zapis wyliczonych wag agentów do nowej tabeli `agent_weights` (normalizacja wag + statystyki wins/losses/sampleSize).
  - Pliki: `packages/db/src/schema.ts`, `packages/db/src/index.ts`, `packages/agents/src/meta-learning-agent.ts`
- **CopycatDetector real-time (Faza 3.5):** agent jest teraz podpięty pod `token:new` z PumpPortal i używa heurystyki similarity (Jaro-Winkler) + momentum/liquidity parenta z DexScreener.
  - Plik: `packages/agents/src/copycat-detector-agent.ts`
- **LiquiditySniper full extraction (Faza 3.4):** ulepszona ekstrakcja minta z TX (delta post/pre balances), filtrowanie WSOL/stable i natychmiastowy zapis `pool: raydium` do cache.
  - Plik: `packages/agents/src/liquidity-sniper-agent.ts`
- **WhaleBehavior patterns (Faza 3.7):** dodano detekcję `Iceberg Order` (małe, regularne buy) oraz aktywne nasłuchiwanie `trade:token`.
  - Plik: `packages/agents/src/whale-behavior-agent.ts`
- **SmartMoney conviction multiplier (Faza 3.2):** scoring rozszerzony o `z-score` wielkości buy względem historii walleta.
  - Plik: `packages/agents/src/smart-money-agent.ts`
- **Orchestrator dynamic weights:** wagi głosowania są teraz ładowane z `agent_weights` (cache 60s, fallback do domyślnych), co domyka pętlę uczenia MetaLearning → decyzje handlowe.
  - Plik: `packages/agents/src/orchestrator-agent.ts`

### Walidacja

- `pnpm --filter @slolana/db build` ✅
- `pnpm --filter @slolana/core build` ✅
- `pnpm --filter @slolana/data build` ✅
- `pnpm --filter @slolana/agents build` ✅
- `pnpm --filter @slolana/server build` ✅

### Faza 4 — MetaLearning end-to-end (REST + UI + Docs + test skanowania)

- **MetaLearning override persistence:** dodano nową tabelę `agent_weight_overrides` do trwałego nadpisywania wag per-agent.
  - Pliki: `packages/db/src/schema.ts`, `packages/db/src/index.ts`
- **REST API wag:** dodano endpointy:
  - `GET /api/meta-learning/weights` (podgląd efektywnych wag + statystyk),
  - `POST /api/meta-learning/weights/override` (zapis override per-agent, walidacja 0..1, normalizacja),
  - `DELETE /api/meta-learning/weights/override` (reset do auto).
  - Plik: `apps/server/src/index.ts`
- **Orchestrator integration:** logika wyboru wag uwzględnia teraz trwałe override z `agent_weight_overrides` przed fallbackiem do `agent_weights`.
  - Plik: `packages/agents/src/orchestrator-agent.ts`
- **Dashboard /ustawienia:** pełne podpięcie sekcji MetaLearning (tabela wag, edycja override per-agent, zapis/reset/odświeżenie, obsługa loading/error/success).
  - Plik: `apps/dashboard/src/app/ustawienia/page.tsx`
- **Dokumentacja/specyfikacja:** dodano master spec + annexy techniczne.
  - Pliki: `docs/app-spec-master.md`, `docs/annex-agents.md`, `docs/annex-data-tools.md`, `docs/annex-api-and-logic.md`, `docs/annex-runbook-scanning.md`

### Walidacja (Faza 4)

- `pnpm --filter @slolana/db build` ✅
- `pnpm --filter @slolana/agents build` ✅
- `pnpm --filter @slolana/server build` ✅
- Start backendu i agentów (`@slolana/server dev`, paper mode) ✅
- `GET /api/health` (all agents healthy) ✅
- `GET/POST/DELETE /api/meta-learning/weights...` ✅
- `GET /api/logs?limit=50` (potwierdzony start `Scanner`) ✅
- `pnpm --filter @slolana/dashboard build` ⚠️ fail na istniejących błędach składni w:
  - `apps/dashboard/src/app/agenci/page.tsx`
  - `apps/dashboard/src/app/skaner/page.tsx`
