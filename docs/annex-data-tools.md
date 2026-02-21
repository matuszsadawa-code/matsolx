# Annex — Data layer, narzędzia i integracje

## PumpPortal WS
- Główny strumień eventów tokenów i trade'ów.
- Używany przez Scanner/Copycat/Liquidity/Whale oraz pośrednio przez Orchestrator.

## DexScreener
- Dane par, płynności i metryk rynkowych.
- Wspiera selekcję tokenów i scoring jakości.

## Telegram Monitor
- Źródło sygnałów narracyjnych/caller-driven.
- Używane przez SentimentAgent.

## RPC Pool
- Wielo-endpointowe połączenia read/write.
- Redundancja i lepsza odporność na awarie endpointów.

## WS Hub (server)
- Broadcast logów i health do dashboardu.
- Kanał obserwacji stanu systemu near-real-time.

## Drizzle + SQLite
- Trwałość trade'ów, sygnałów, logów, snapshotów i wag.
- Bootstrap `CREATE TABLE IF NOT EXISTS` przy starcie backendu.

## Dashboard (Next.js)
- Widoki operacyjne (agenci, historia, blacklista, ustawienia).
- Sekcja `/ustawienia` obsługuje podgląd i override MetaLearning.
