import { BaseAgent } from './base-agent.js';
import { db, wallets } from '@slolana/db';
import { eq } from 'drizzle-orm';
import { pumpPortalClient } from '@slolana/data';
import type { TokenTradeEvent } from '@slolana/core';

// =============================================================
// SLOLANA — Whale Behavior Classifier Agent
// =============================================================

export class WhaleBehaviorAgent extends BaseAgent {
  private recentTransactions: Map<string, TokenTradeEvent[]> = new Map(); // tokenMint -> events
  private _tradeHandler = (trade: TokenTradeEvent) => this.analyzeBehavior(trade);

  constructor() {
    super('WhaleBehavior');
  }

  protected async onStart(): Promise<void> {
    pumpPortalClient.on('trade:token', this._tradeHandler);
  }

  protected async onStop(): Promise<void> {
    pumpPortalClient.removeListener('trade:token', this._tradeHandler);
  }

  /**
   * Klasyfikuje styl handlu portfela po zebraniu grupy transakcji.
   */
  public analyzeBehavior(trade: TokenTradeEvent): void {
    if (!this.isRunning) return;

    let txs = this.recentTransactions.get(trade.mint) || [];
    txs.push(trade);
    
    // Przechowujemy tylko max 20 zeby nie zalewać pamięci
    if (txs.length > 20) txs.shift();
    
    this.recentTransactions.set(trade.mint, txs);

    if (txs.length < 3) return; // Zbyt mało na wykrycie wzorca

    // Filtruj po danym portfelu
    const walletTxs = txs.filter(t => t.wallet === trade.wallet);
    if (walletTxs.length < 2) return;

    // Detekcja "Accumulation Stealth" (małe zakupy, bez sprzedaży)
    const buys = walletTxs.filter(t => t.isBuy);
    const sells = walletTxs.filter(t => !t.isBuy);
    
    const avgBuySize = buys.reduce((sum, b) => sum + b.solAmount, 0) / buys.length;
    
    // 1. Detekcja Accumulation Stealth (małe zakupy, brak sprzedaży)
    if (buys.length >= 3 && sells.length === 0 && avgBuySize < 0.5) {
      this.emitSignal(
        trade.mint,
        'STRONG_BUY',
        0.85,
        0.9,
        `Stealth Accumulation detected for wallet ${trade.wallet.substring(0, 4)}...`,
        { pattern: 'Accumulation Stealth', avgSize: avgBuySize }
      );
    } 
    // 2. Wash Pattern (dużo małych buy i sell na zmianę, manipulacja)
    else if (buys.length >= 2 && sells.length >= 2) {
      this.log('warn', `[WhaleBehavior] Wash Trading suspected for wallet ${trade.wallet} on ${trade.mint}`);
      this.emitSignal(
        trade.mint,
        'SELL',
        0.3,
        0.8,
        `Wash Trading manipulation detected. Wallet buying and selling alternately.`,
        { pattern: 'Wash Pattern' }
      );
    }
    // 2.5 Iceberg Order Detection (wiele małych buy, regularny interwał)
    else if (buys.length >= 5 && sells.length === 0 && avgBuySize <= 0.4) {
      const sortedBuys = [...buys].sort((a, b) => a.timestamp - b.timestamp);
      const intervals: number[] = [];
      for (let i = 1; i < sortedBuys.length; i++) {
        intervals.push(sortedBuys[i].timestamp - sortedBuys[i - 1].timestamp);
      }
      const meanInterval = intervals.reduce((s, v) => s + v, 0) / intervals.length;
      const variance = intervals.reduce((s, v) => s + (v - meanInterval) ** 2, 0) / Math.max(1, intervals.length);
      const stdInterval = Math.sqrt(variance);

      if (meanInterval <= 45_000 && stdInterval <= 15_000) {
        this.emitSignal(
          trade.mint,
          'STRONG_BUY',
          0.88,
          0.9,
          `Iceberg accumulation detected: ${buys.length} small buys with regular intervals (~${Math.round(meanInterval / 1000)}s).`,
          { pattern: 'Iceberg Order', buys: buys.length, avgBuySize, meanIntervalMs: meanInterval, stdIntervalMs: stdInterval }
        );
      }
    }
    // 3. Ladder Buy (wiele szybkich wejść po każdej korekcie)
    else if (buys.length >= 4 && sells.length === 0) {
      this.emitSignal(
        trade.mint,
        'STRONG_BUY',
        0.9,
        0.95,
        `Ladder Buy detected! Wallet ${trade.wallet.substring(0,4)}... is aggressively laddering in.`,
        { pattern: 'Ladder Buy', count: buys.length }
      );
    }
    // 4. Exit Liquidity (było dużo kupna, a teraz zaczęło się wyprzedawanie w częściach)
    else if (buys.length >= 2 && sells.length >= 1 && trade.isBuy === false) {
      this.emitSignal(
        trade.mint,
        'STRONG_SELL',
        0.1, // Niskie score, sygnał SELL
        0.9,
        `Exit Liquidity detected! Accumulator ${trade.wallet.substring(0,4)}... started selling.`,
        { pattern: 'Exit Liquidity' }
      );
    }
  }
}
