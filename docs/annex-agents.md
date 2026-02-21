# Annex — Agenci i odpowiedzialności

## OrchestratorAgent
- Agreguje sygnały z agentów sub-systemu.
- Dociąga brakujące sygnały on-demand (technical/sentiment).
- Ładuje wagi (base + override), wylicza score i kolejkuje decyzje.
- Wysyła decyzje do RiskGate i potem do Executor.

## RiskAgent
- Waliduje trade przed egzekucją (blacklist, limity, bezpieczeństwo tokena).
- Obsługuje circuit breaker i sygnały STRONG_SELL ochronne.
- Rejestruje/wyrejestrowuje otwarte pozycje dla monitoringu ryzyka.

## ExecutorAgent
- Wykonuje BUY/SELL (routing wg puli, retry, fee/slippage).
- Zarządza monitoringiem pozycji i scenariuszami wyjścia.
- Integruje wykonanie z danymi rynkowymi i stanem portfela.

## ScannerAgent
- Nasłuch nowych tokenów i migracji.
- Heurystyki jakości launchu (Anti-FOMO + health checks).
- Emisja sygnałów BUY/NEUTRAL/SELL/STRONG_BUY.

## SmartMoneyAgent
- Analiza zachowań walletów i conviction scoring.
- Emisja sygnałów zależnie od jakości przepływów on-chain.

## TechnicalAgent
- Ocena momentum, price action i kontekstów technicznych.
- Dostarcza score techniczny do agregacji.

## SentimentAgent
- Analiza sentymentu social/TG, narrative i jakości callerów.
- Emisja score sentymentu.

## CopycatDetectorAgent
- Wykrywanie klonów i zależności między tokenami.
- Dodatkowy sygnał ryzyka/sentymentu do agregacji.

## LiquiditySniperAgent
- Detekcja przepływów płynności i eventów puli.
- Wspomaga scanner/smart routing sygnałów.

## WhaleBehaviorAgent
- Analiza aktywności dużych walletów i wzorców (np. iceberg).
- Wpływa na grupę smartMoney.

## MetaLearningAgent
- Analizuje zamknięte trady i sygnały historyczne.
- Wylicza statystyki (win/loss/winRate/sample) i aktualizuje `agent_weights`.
- Działa cyklicznie (cron) i domyka pętlę uczenia systemu.
