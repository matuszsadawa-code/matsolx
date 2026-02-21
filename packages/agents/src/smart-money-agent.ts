import { BaseAgent } from './base-agent.js';
import { pumpPortalClient } from '@slolana/data';
import { db, wallets } from '@slolana/db';
import { eq } from 'drizzle-orm';
import type { TokenTradeEvent } from '@slolana/core';

// =============================================================
// SLOLANA — Smart Money Agent (Whale Tracking & Copy Trading)
// =============================================================

interface WalletConfig {
  address: string;
  tier: 'S' | 'A' | 'B';
  winRate: number;
}

export class SmartMoneyAgent extends BaseAgent {
  private watchedWallets: Map<string, WalletConfig> = new Map();
  private walletBuyHistory = new Map<string, number[]>();
  
  // GOLDEN SAUCE #8 — Cross-Wallet Correlation Matrix
  private correlations = new Map<string, Map<string, number>>();
  private recentBuyers = new Map<string, { wallet: string; timestamp: number }[]>();
  
  constructor() {
    super('SmartMoney');
  }

  private _accountTradeHandler = (event: TokenTradeEvent) => this.handleAccountTrade(event);

  protected async onStart(): Promise<void> {
    await this.loadWatchedWallets();

    if (this.watchedWallets.size > 0) {
      this.subscribeToWallets();
    }
    
    pumpPortalClient.on('trade:account', this._accountTradeHandler);
  }

  protected async onStop(): Promise<void> {
    pumpPortalClient.removeListener('trade:account', this._accountTradeHandler);
    this.unsubscribeWallets();
  }

  private async loadWatchedWallets() {
    try {
      const allWallets = await db.select().from(wallets).where(eq(wallets.isInsider, true));
      
      this.watchedWallets.clear();
      for (const w of allWallets) {
        // GOLDEN SAUCE #1 — Wallet Tier Classification
        let tier: 'S' | 'A' | 'B' = 'B';
        const winRate = w.winRate || 0;
        const profit = w.avgPnl || 0;

        if (winRate >= 0.8 && profit > 100) tier = 'S';
        else if (winRate >= 0.55 && profit > 50) tier = 'A';

        this.watchedWallets.set(w.address, {
          address: w.address,
          tier,
          winRate
        });
      }
      this.log('info', `Loaded ${this.watchedWallets.size} watched wallets from DB`);
    } catch (err: any) {
      this.log('error', `Failed to load wallets from DB: ${err.message}`);
    }
  }

  private subscribeToWallets() {
    pumpPortalClient.subscribeAccountTrades(Array.from(this.watchedWallets.keys()));
  }

  private unsubscribeWallets() {
    if (this.watchedWallets.size > 0) {
      pumpPortalClient.unsubscribeAccountTrades(Array.from(this.watchedWallets.keys()));
    }
  }

  private handleAccountTrade(event: TokenTradeEvent) {
    if (!this.isRunning) return;

    const walletConfig = this.watchedWallets.get(event.wallet);
    if (!walletConfig) return;

    // Aktualizacja macierzy korelacji
    this.updateCorrelationTracking(event);
    
    // Mirror Trade Detection (Rotacja kapitału)
    this.detectMirrorTrade(event, walletConfig.tier);

    const type = event.isBuy ? 'STRONG_BUY' : 'SELL';
    
    // GOLDEN SAUCE #1 - Scoring based on Tier
    let score = event.isBuy ? 0.6 : 0.2;
    if (walletConfig.tier === 'S' && event.isBuy) score = 0.95;
    else if (walletConfig.tier === 'A' && event.isBuy) score = 0.8;

    // GOLDEN SAUCE #4 - Conviction Multiplier (z-score vs historyczne rozmiary buy)
    const zScore = this.computeBuyZScore(event.wallet, event.solAmount, event.isBuy);
    let isExtremeConviction = false;
    if (event.isBuy && (event.solAmount >= 5.0 || zScore > 2)) {
      isExtremeConviction = true;
      score = Math.min(1.0, score + 0.1);
    }

    this.emitSignal(
      event.mint,
      type,
      score,
      0.9, // Wysoka pewność (On-chain tx)
      `Smart Money [Tier ${walletConfig.tier}] ${event.wallet.substring(0, 4)}... executed ${event.isBuy ? 'BUY' : 'SELL'} (${event.solAmount} SOL). ${isExtremeConviction ? 'EXTREME CONVICTION!' : ''}`,
      { 
        wallet: event.wallet,
        tier: walletConfig.tier,
        isBuy: event.isBuy, 
        solAmount: event.solAmount,
        tokenAmount: event.tokenAmount,
        extremeConviction: isExtremeConviction,
        convictionZScore: zScore
      }
    );
  }

  private computeBuyZScore(wallet: string, solAmount: number, isBuy: boolean): number {
    if (!isBuy) return 0;

    const history = this.walletBuyHistory.get(wallet) ?? [];
    history.push(solAmount);
    if (history.length > 30) history.shift();
    this.walletBuyHistory.set(wallet, history);

    if (history.length < 5) return 0;

    const mean = history.reduce((s, v) => s + v, 0) / history.length;
    const variance = history.reduce((s, v) => s + (v - mean) ** 2, 0) / history.length;
    const std = Math.sqrt(variance);
    if (std < 1e-6) return 0;

    return (solAmount - mean) / std;
  }

  // Przechowuje ostatnie operacje sell danego portfela
  private recentSells = new Map<string, { mint: string; timestamp: number }>();

  private detectMirrorTrade(event: TokenTradeEvent, tier: string) {
    if (tier !== 'S') return; // Interesują nas tylko najlepsi gracze

    if (!event.isBuy) {
      // Rejestrujemy sell
      this.recentSells.set(event.wallet, { mint: event.mint, timestamp: event.timestamp });
    } else {
      // Rejestrujemy buy, sprawdzamy czy był sell chwilę temu (< 30s)
      const lastSell = this.recentSells.get(event.wallet);
      if (lastSell && event.timestamp - lastSell.timestamp < 30000) {
        if (lastSell.mint !== event.mint) {
          // Wykryto rotację!
          this.emitSignal(
            event.mint,
            'STRONG_BUY',
            0.99,
            0.99,
            `MIRROR TRADE DETECTED: S-Tier wallet rotated from ${lastSell.mint.substring(0,6)} into ${event.mint.substring(0,6)}. CRITICAL URGENCY!`,
            { rotatedFrom: lastSell.mint, urgency: 'CRITICAL' }
          );
        }
      }
    }
  }

  private updateCorrelationTracking(event: TokenTradeEvent) {
    if (!event.isBuy) return;

    const buyers = this.recentBuyers.get(event.mint) || [];
    buyers.push({ wallet: event.wallet, timestamp: event.timestamp });
    
    // Filtrujemy tylko zakupy w przeciągu ostatnich 60 sekund
    const recentCluster = buyers.filter(b => event.timestamp - b.timestamp <= 60000);
    this.recentBuyers.set(event.mint, recentCluster);

    // Aktualizujemy korelacje między portfelami, które kupiły w tym samym oknie czasowym
    for (let i = 0; i < recentCluster.length; i++) {
      for (let j = i + 1; j < recentCluster.length; j++) {
        const w1 = recentCluster[i].wallet;
        const w2 = recentCluster[j].wallet;
        this.incrementCorrelation(w1, w2);
        this.incrementCorrelation(w2, w1);
      }
    }

    // GOLDEN SAUCE #8: Multiplied signal if 3+ correlated wallets buy together
    if (recentCluster.length >= 3) {
      this.emitSignal(
        event.mint,
        'STRONG_BUY',
        0.99,
        0.95,
        `INSIDER CLUSTER DETECTED: ${recentCluster.length} tracked wallets bought together within 60s!`,
        { clusterSize: recentCluster.length, wallets: recentCluster.map(w => w.wallet) }
      );
    }
  }

  private incrementCorrelation(w1: string, w2: string) {
    let map = this.correlations.get(w1);
    if (!map) {
      map = new Map<string, number>();
      this.correlations.set(w1, map);
    }
    const current = map.get(w2) || 0;
    // Exponential moving average zbliżeniowy dla prostoty
    map.set(w2, current * 0.95 + 0.05);
  }

  public addWalletToWatchlist(address: string) {
    if (!this.watchedWallets.has(address)) {
      this.watchedWallets.set(address, { address, tier: 'B', winRate: 0.5 });
      pumpPortalClient.subscribeAccountTrades([address]);
      this.log('info', `Added new wallet to tracking: ${address}`);
    }
  }
}
