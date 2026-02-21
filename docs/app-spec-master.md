# SLOLANA — Master Spec (System Overview)

Ten dokument jest główną specyfikacją aplikacji: opisuje architekturę, przepływ danych, odpowiedzialności modułów i referuje szczegółowe annexy techniczne.

## 1) Cel systemu
SLOLANA to wieloagentowy system tradingowy Solana memecoinów, który:
- wykrywa nowe okazje rynkowe,
- łączy sygnały z wielu agentów,
- filtruje decyzje przez bramkę ryzyka,
- wykonuje transakcje i monitoruje pozycje,
- uczy się na historii (MetaLearning),
- wystawia telemetrię i sterowanie przez REST + dashboard.

## 2) Architektura wysokiego poziomu
- **Dashboard (Next.js)**: UI, monitoring, ustawienia, override wag.
- **Server (Hono)**: REST API, bootstrap, lifecycle agentów.
- **Agent Manager**: start/stop/watchdog, forwarding logów i sygnałów.
- **Agenci domenowi**: Scanner, SmartMoney, Technical, Sentiment, Copycat, LiquiditySniper, WhaleBehavior, Risk, Executor, MetaLearning, Orchestrator.
- **Data layer**: PumpPortal WS, DexScreener, Telegram monitor, RPC Pool, integracje egzekucji.
- **DB (SQLite/Drizzle)**: trades, signals, blacklist, metadata, logs, snapshots, weights.

## 3) Przepływ decyzyjny (skrót)
1. Agenci sygnałowi emitują `signal:emit`.
2. Orchestrator agreguje sygnały, wylicza score z wagami.
3. RiskAgent wykonuje twardą walidację trade'u.
4. ExecutorAgent realizuje BUY/SELL i monitoruje pozycję.
5. MetaLearning okresowo kalibruje wagi agentów na podstawie historii.
6. Dashboard pobiera dane z REST i wizualizuje stan systemu.

## 4) MetaLearning i override wag (aktualny stan)
- Auto-wagi są zapisywane do `agent_weights`.
- Ręczne override per-agent są trwałe w `agent_weight_overrides`.
- Efektywne wagi = override (jeśli istnieje), w przeciwnym razie base.
- Wagi są normalizowane, aby suma = 1.0 (warstwa per-agent).
- Orchestrator mapuje per-agent do grup score: scanner / smartMoney / technical / sentiment.

## 5) Powiązane annexy
- `docs/annex-agents.md` — pełny opis każdego agenta.
- `docs/annex-data-tools.md` — źródła danych, narzędzia i integracje.
- `docs/annex-api-and-logic.md` — REST API, model DB, logika scoring/risk/execute.
- `docs/annex-runbook-scanning.md` — uruchomienie i test skanowania.

## 6) Krytyczne zasady operacyjne
- Brak bypassu RiskGate dla wejść.
- Watchdog utrzymuje żywotność agentów i połączeń.
- Snapshot i recovery zabezpieczają restart systemu.
- Override wag powinien być używany świadomie i resetowany po eksperymentach.
