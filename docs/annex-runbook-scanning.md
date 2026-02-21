# Annex — Runbook uruchomienia i testu skanowania

## 1) Szybki start (lokalnie)
1. Ustaw poprawne zmienne środowiskowe (`SOLANA_PRIVATE_KEY`, RPC, itp.).
2. Uruchom backend:
   - `pnpm --filter @slolana/server dev`
3. (Opcjonalnie) uruchom dashboard:
   - `pnpm --filter @slolana/dashboard dev`

## 2) Test żywotności agentów
- Sprawdzenie health:
  - `GET /api/health`
- Oczekiwane:
  - `status = healthy`
  - agenci `scanner/smartMoney/technical/sentiment/executor/risk/orchestrator/... = true`

## 3) Test ścieżki skanowania
- Sprawdzenie logów startowych:
  - `GET /api/logs?limit=50`
- Oczekiwane wpisy:
  - `Agent Scanner started`
  - logi pozostałych agentów i Orchestratora
- Dodatkowo:
  - aktywne połączenie PumpPortal (`connections.pumpPortal = true`)

## 4) Test wag MetaLearning + override
1. `GET /api/meta-learning/weights` — odczyt stanu.
2. `POST /api/meta-learning/weights/override` — zapis override per-agent.
3. `DELETE /api/meta-learning/weights/override` — reset do auto.

## 5) Wynik testu wykonany podczas wdrożenia
- Backend uruchomiony poprawnie w trybie paper trading.
- `GET /api/health` zwrócił status healthy i wszystkie agenty online.
- `GET /api/logs` potwierdził start Scannera i całego pipeline.
- `GET/POST/DELETE` dla MetaLearning weights działa poprawnie (podgląd + override + reset).

## 6) Znane ograniczenia środowiskowe
- Brak `TELEGRAM_SESSION` powoduje brak autoryzacji klienta Telegram (log ostrzegawczy).
- W środowisku testowym pojawiały się cykliczne błędy `ws error: Unexpected server response: 401` dla jednego z kanałów WS; nie blokowało to uruchomienia Scannera i endpointów REST.
