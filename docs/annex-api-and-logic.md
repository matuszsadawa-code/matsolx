# Annex — API, model danych i logika decyzyjna

## REST API (wybrane)
- `GET /api/health` — status systemu i agentów.
- `POST /api/agents/start` / `POST /api/agents/stop` — lifecycle.
- `GET /api/trades`, `GET /api/signals`, `GET /api/logs` — dane operacyjne.
- `GET/POST/DELETE /api/meta-learning/weights...` — podgląd i override wag.

## MetaLearning Weights API
### `GET /api/meta-learning/weights`
Zwraca:
- `hasOverride`: czy aktywny jest trwały override,
- `rows[]`: per-agent (`weight`, `baseWeight`, `overrideWeight`, statystyki),
- `grouped`: 4 grupy używane przez Orchestrator.

### `POST /api/meta-learning/weights/override`
- Payload: `{ weights: Record<string, number> }`.
- Walidacja: liczby skończone w zakresie 0..1.
- Merge z aktualnym stanem, normalizacja sumy, zapis do `agent_weight_overrides`.
- Override jest trwały (do resetu).

### `DELETE /api/meta-learning/weights/override`
- Usuwa wszystkie override.
- Powrót do trybu auto (same `agent_weights`).

## Logika scoringu
- Warstwa per-agent normalizowana do sumy 1.0.
- Agregacja do grup:
  - `scanner = Scanner + LiquiditySniper`
  - `smartMoney = SmartMoney + WhaleBehavior`
  - `technical = Technical`
  - `sentiment = Sentiment + CopycatDetector`
- Normalizacja grup do 0.8 (pozostałe 0.2 zostaje dla RiskGate).

## RiskGate i egzekucja
- Orchestrator nie wykonuje trade bez pozytywnego `riskAgent.evaluateTrade`.
- Finalny score łączy decyzję z wynikiem ryzyka.
- Executor realizuje trade i monitoruje pozycję po wejściu.
