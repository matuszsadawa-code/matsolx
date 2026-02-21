# PLAN: Research -> Integracja sygnałów zwiększających WinRate/ROI (Scalp Hybrid)

## Goal
Przełożyć wnioski z 11 repozytoriów na moduły dla `packages/agents`, które poprawią skuteczność wejść/wyjść (WinRate + ROI) bez wdrażania płatnych źródeł.

## Obecny stan (punkt startowy)
- Pipeline decyzji i scoring jest już modularny (`OrchestratorAgent`, `RiskAgent`, `ExecutorAgent`, `ScannerAgent`).
- Data sources: PumpPortal WS + DexScreener + fallback Discovery + Telegram.
- Egzekucja: Jupiter + PumpPortal, retry, dynamic slippage, priority fee, Jito fallback.

## Zadania
- [ ] **Task 1: Zbudować warstwę "Source Reliability" dla sygnałów zewnętrznych**  
  Verify: Każdy nowy source ma `reliabilityTier` + `stalenessMs` + `confidencePenalty` i wpływa na finalny score.

- [ ] **Task 2: Dodać Meta-Source Agent (agregator feedów)**  
  Verify: Agent potrafi łączyć sygnały z: PumpPortal, DexScreener trends, GMGN stream (free endpoint jeśli dostępny), oraz tagować konflikty sygnałów.

- [ ] **Task 3: Dodać Copy-Intent Agent (wallet intent scoring)**  
  Verify: Sygnał BUY tylko gdy wykryte są: powtarzalność walleta, conviction (z-score), i brak red-flag z risk gate.

- [ ] **Task 4: Dodać Microstructure Agent (momentum + flow regime)**  
  Verify: Agent emituje klasyfikację rynku (`burst`, `mean-revert`, `exhaustion`) i modyfikuje próg wejścia/wyjścia per regime.

- [ ] **Task 5: Rozszerzyć RiskAgent o Anti-Rug Scoring v2**  
  Verify: Oprócz obecnego honeypot/authority checks dochodzą: holder concentration proxy, LP stability proxy, unusual sell-wall heuristic.

- [ ] **Task 6: Dodać Execution Policy Layer do ExecutorAgent**  
  Verify: Policy wybiera ścieżkę wykonania (`fast`, `safe`, `stealth`) oraz automatycznie dobiera slippage/priority wg liquidity + volatility.

- [ ] **Task 7: Dodać telemetry pod WinRate/ROI feedback loop**  
  Verify: Mamy metryki per-agent/per-source: hit-rate, avg R multiple, time-to-profit, false-positive ratio.

- [ ] **Task 8: Backtest-lite / Replay framework na eventach**  
  Verify: Można odpalić replay ostatnich N godzin eventów i porównać baseline vs nowa logika (WinRate/ROI delta).

- [ ] **Task 9: Guardrails dla gray/black-hat inspiracji**  
  Verify: Funkcje o niejasnym profilu (stealth bypass, anti-tracker) są oznaczone jako `research_only` i domyślnie wyłączone.

- [ ] **Task 10: Dokumentacja + CHANGELOG**  
  Verify: Każdy nowy moduł ma opis kontraktu wejść/wyjść; CHANGELOG zawiera impact + ryzyka + rollback.

## Priorytety wdrożeniowe (Impact / Effort)
1. **P1 (wysoki impact, niski/średni effort)**  
   Source Reliability, Copy-Intent Agent, telemetry feedback loop.
2. **P2 (wysoki impact, średni effort)**  
   Microstructure Agent, Anti-Rug Scoring v2, Execution Policy Layer.
3. **P3 (eksperymentalne)**  
   Meta-Source Agent full fusion, replay framework rozszerzony, research_only features.

## Mapowanie inspiracji z repo (skrót)
- `outsmart-cli`, `coffellas-cto`, `adams...`: execution speed, multi-provider tx confirm, copy-trade race.
- `ScreenerBot`: service architecture, multi-source filtering, telemetry/health.
- `dexscraper`, `dexscreener-projects-lead`: token discovery + enrichment + freshness gates.
- `GmGnAPI`: websocket channels + filtering/export pipeline.
- `rugpull-scam-token-detection`: heurystyki rug/honeypot (do walidacji jakości).
- `Niranjanprasad1`, `HZCX404`: modułowość strategii (sniper/bundler/volume/arbitrage).
- `pumpfun-stealth...`: tylko research patterns, bez domyślnego wdrożenia produkcyjnego.

## Nowe wymagania strategiczne (02/2026)
1. **Speed Meta (infrastruktura > sygnał)**
   - Dodać `ExecutionLane` (`ultra_fast`, `balanced`, `safe`) i routing tip/fee per lane.
   - Dodać ranking endpointów RPC po realnej latencji i success-rate transakcji.
   - Dodać metrykę `signal_to_fill_ms` do telemetry.

2. **Copy Trading Smart-Money (selektywne, nie ślepe)**
   - Dodać `WalletProfiler` z cechami: entry-delay od launchu, take-profit behavior, hold-time profile.
   - Odrzucać portfele `block-0 sniper/dev-like`.
   - Copy tylko z koszyka 3-5 walletów o stabilnym win profile.

3. **Anti-Rug v2 (hard filters przed BUY)**
   - Hard reject jeśli `mint authority` aktywne.
   - Hard reject jeśli LP nie jest spalona / brak wiarygodnego lock sygnału.
   - Hard reject jeśli koncentracja top holders przekracza próg (domyślnie 15%, bez LP).
   - Dodać prosty scoring klastrów powiązań holderów jako sygnał ryzyka.

4. **Psychologia/Exit jako kod strategii**
   - `FreeMoonbagRule`: przy 2x automatyczna realizacja 50% pozycji.
   - `CTORecoverySetup`: osobny setup dla tokenów po mocnym dumpie z odżywającą aktywnością społeczności.
   - `FadeLaunchSetup`: opcjonalne opóźnione wejście (15-30 min) zamiast chase na pierwszej świecy.

## Mapowanie do aktualnych modułów
- `ExecutorAgent`: ExecutionLane + FreeMoonbagRule + telemetry fill latency.
- `RiskAgent`: Anti-Rug v2 (holders/LP/mint/cluster risk).
- `SmartMoney/nowy CopyIntentAgent`: WalletProfiler + selekcja koszyka walletów.
- `ScannerAgent` + `OrchestratorAgent`: CTO/FadeLaunch jako osobne setupy i dynamiczne progi.

## Kryteria sukcesu P1 (must-have)
- +WinRate netto po fee o min. 8% vs baseline (rolling 7d).
- +ROI expectancy o min. 12% vs baseline (rolling 7d).
- Spadek false-positive entries o min. 20%.
- Brak regresji median `decision_to_send_ms` > 10%.

## Done when
- [ ] Mamy zaakceptowany plan etapów P1/P2/P3 pod `packages/agents`.
- [ ] Mamy listę modułów do implementacji z kolejnością i kryteriami sukcesu.
- [ ] Mamy uzgodnione, które elementy są `research_only`.
