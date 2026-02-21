import { BaseAgent } from './base-agent.js';
import { dexScreenerClient } from '@slolana/data';
import type { AgentSignal } from '@slolana/core';

// =============================================================
// SLOLANA — Technical Agent (Price Action & Volume)
// =============================================================

export class TechnicalAgent extends BaseAgent {
  constructor() {
    super('Technical');
  }

  protected async onStart(): Promise<void> {
    // Nie ma ciągłego nasłuchiwania - reaguje na żądania z Orchestratora
  }

  protected async onStop(): Promise<void> {
    //
  }

  /**
   * Wywoływane przez Orchestratora gdy chce oceny technicznej dla konkretnego tokena
   */
  public async analyzeToken(mint: string): Promise<AgentSignal | null> {
    try {
      const data = await dexScreenerClient.getTokenData(mint);

      let score = 0.5;
      let type: 'BUY' | 'SELL' | 'NEUTRAL' | 'STRONG_BUY' | 'STRONG_SELL' = 'NEUTRAL';
      let reasoning: string;

      if (!data) {
        reasoning = 'Brak danych DexScreener (pre-graduation?)';
      } else {
        reasoning = `Liq: $${data.liquidityUsd.toFixed(0)}, Vol5m: $${data.volume5m.toFixed(0)}, Price5m: ${data.priceChange5m > 0 ? '+' : ''}${data.priceChange5m.toFixed(1)}%`;

        if (data.liquidityUsd < 1000) {
          score = 0.1; type = 'STRONG_SELL';
          reasoning += ' | OSTRZEŻENIE: Zbyt niska płynność.';
        } else if (data.priceChange5m > 10 && data.volume5m > 10_000 && data.buys5m > data.sells5m * 2) {
          score = 0.9; type = 'STRONG_BUY';
          reasoning += ` | Silne momentum: B/S=${data.buys5m}/${data.sells5m}`;
        } else if (data.priceChange5m > 5 && data.volume5m > 5_000) {
          score = 0.75; type = 'BUY';
          reasoning += ' | Bullish momentum.';
        } else if (data.priceChange5m < -15 || (data.sells5m > data.buys5m * 3)) {
          score = 0.2; type = 'SELL';
          reasoning += ' | Bearish momentum / dump.';
        } else if (data.liquidityUsd > 10_000 && data.volume5m > 2_000) {
          score = 0.6; type = 'BUY';
          reasoning += ' | Stabilny rynek z volumem.';
        }
      }

      const signal = this.emitSignal(mint, type, score, data ? 0.8 : 0.3, reasoning, data ?? undefined);
      return signal;
    } catch (err: any) {
      this.log('error', `Błąd analizy technicznej ${mint}: ${err.message}`);
      return null;
    }
  }
}
