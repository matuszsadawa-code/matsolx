import { BaseAgent } from './base-agent.js';
import { pumpPortalClient, dexScreenerClient, birdeyeClient } from '@slolana/data';
import { globalCache } from '@slolana/core';
import type { NewTokenEvent, TokenTradeEvent, MigrationEvent } from '@slolana/core';

// =============================================================
// SLOLANA — Scanner Agent (Discovery & Anti-FOMO & Fast Launch)
// =============================================================

export class ScannerAgent extends BaseAgent {
  // GOLDEN SAUCE #2 — "First 60 Seconds" Rule
  private fastLaunchDetector = new Map<string, {
    buyers: Set<string>;
    launchTime: number;
    buyCount: number;
    sellCount: number;
    totalBuySol: number;
  }>();
  private emittedHealthSignal = new Set<string>();
  private readonly VIRAL_THRESHOLD_BUYERS = 15; // Aggressive: 15 buyerów wystarczy
  private readonly VIRAL_TIME_WINDOW_MS = 30000; // 30 sekund

  // Fallback discovery polling
  private fallbackTimer: NodeJS.Timeout | null = null;
  private discoveredMints = new Set<string>();
  private readonly FALLBACK_INTERVAL_MS = 30_000; // 30s polling

  constructor() {
    super('Scanner');
  }

  private _newTokenHandler = (event: NewTokenEvent) => this.handleNewToken(event);
  private _tradeHandler = (trade: TokenTradeEvent) => this.handleTokenTrade(trade);
  private _migrationHandler = (event: MigrationEvent) => this.handleMigration(event);

  protected async onStart(): Promise<void> {
    pumpPortalClient.on('token:new', this._newTokenHandler);
    pumpPortalClient.subscribeNewTokens();

    pumpPortalClient.on('trade:token', this._tradeHandler);
    
    pumpPortalClient.on('token:migration', this._migrationHandler);
    pumpPortalClient.subscribeMigrations();

    // Fallback discovery: DexScreener + Birdeye polling
    this.startFallbackDiscovery();
  }

  protected async onStop(): Promise<void> {
    pumpPortalClient.removeListener('token:new', this._newTokenHandler);
    pumpPortalClient.unsubscribeNewTokens();
    
    pumpPortalClient.removeListener('trade:token', this._tradeHandler);
    
    pumpPortalClient.removeListener('token:migration', this._migrationHandler);

    if (this.fallbackTimer) {
      clearInterval(this.fallbackTimer);
      this.fallbackTimer = null;
    }
  }

  private handleMigration(event: MigrationEvent) {
    if (!this.isRunning) return;

    // Aktualizujemy cache, by executor wiedział, że pool to 'raydium'
    const cached = globalCache.tokenInfo.get(event.mint);
    if (cached) {
      cached.pool = 'raydium';
      globalCache.tokenInfo.set(event.mint, cached);
    } else {
      globalCache.tokenInfo.set(event.mint, { pool: 'raydium' } as any);
    }

    this.log('info', `[Scanner] Token ${event.mint} wyemigrował na Raydium! (Graduation)`);

    // Graduation to silny sygnał byczego momentum, token wchodzi na DexScreener z pełnym trackingiem
    this.emitSignal(
      event.mint,
      'STRONG_BUY',
      0.85,
      0.9,
      `Token graduated to Raydium (Pool: ${event.raydiumPoolAddress}). High momentum event.`,
      { raydiumPoolAddress: event.raydiumPoolAddress, pool: 'raydium' }
    );
  }

  private handleNewToken(event: NewTokenEvent) {
    if (!this.isRunning) return;

    globalCache.tokenInfo.set(event.mint, event);
    
    // Auto-subscribe trades dla nowego tokenu (60s window)
    pumpPortalClient.subscribeTokenTrades([event.mint]);
    setTimeout(() => {
      pumpPortalClient.unsubscribeTokenTrades([event.mint]);
    }, 60_000);
    
    // Inicjalizacja detektora viral launch
    this.fastLaunchDetector.set(event.mint, {
      buyers: new Set(),
      launchTime: Date.now(),
      buyCount: 0,
      sellCount: 0,
      totalBuySol: 0
    });

    // Cleanup po 60 sekundach, jeśli nie został viralem
    setTimeout(() => {
      this.fastLaunchDetector.delete(event.mint);
    }, 60000);

    // GOLDEN SAUCE #1: Token Quality Scoring (name/symbol heuristics)
    const { score, reasoning } = this.getInitialTokenScore(event.name, event.symbol);

    this.emitSignal(
      event.mint,
      score >= 0.50 ? 'BUY' : score < 0.35 ? 'SELL' : 'NEUTRAL',
      score,
      0.8,
      reasoning,
      { symbol: event.symbol, name: event.name }
    );
  }

  private handleTokenTrade(trade: TokenTradeEvent) {
    if (!this.isRunning) return;

    const detector = this.fastLaunchDetector.get(trade.mint);
    if (!detector) return;

    if (trade.isBuy) {
      detector.buyers.add(trade.wallet);
      detector.buyCount += 1;
      detector.totalBuySol += trade.solAmount;
    } else {
      detector.sellCount += 1;
    }

    const ageMs = Date.now() - detector.launchTime;

    // Health-check launchu (buyPressure, uniqueBuyers, avgTxSize) — obniżony próg do 5 buyów
    if (!this.emittedHealthSignal.has(trade.mint) && detector.buyCount >= 5 && ageMs <= 60_000) {
      const buyPressure = detector.buyCount / Math.max(1, detector.sellCount);
      const uniqueBuyers = detector.buyers.size;
      const avgTxSize = detector.totalBuySol / detector.buyCount;

      const healthBoost = Math.min(0.25, uniqueBuyers / 50) + Math.min(0.20, buyPressure / 8);
      const avgTxPenalty = avgTxSize > 6 ? 0.08 : 0;
      const qualityScore = Math.max(0.3, Math.min(0.95, 0.50 + healthBoost - avgTxPenalty));

      this.emitSignal(
        trade.mint,
        qualityScore >= 0.50 ? 'BUY' : 'NEUTRAL',
        qualityScore,
        0.85,
        `Launch health check: buyPressure=${buyPressure.toFixed(2)}, uniqueBuyers=${uniqueBuyers}, avgTxSize=${avgTxSize.toFixed(2)} SOL.`,
        { buyPressure, uniqueBuyers, avgTxSize }
      );
      this.emittedHealthSignal.add(trade.mint);
    }

    if (!trade.isBuy) return;

    // GOLDEN SAUCE #2: Natychmiastowy sygnał jeśli 50 unikalnych kupujących w 30s
    if (detector.buyers.size >= this.VIRAL_THRESHOLD_BUYERS && ageMs <= this.VIRAL_TIME_WINDOW_MS) {
      this.emitSignal(
        trade.mint,
        'STRONG_BUY',
        0.95,
        0.95,
        `VIRAL LAUNCH DETECTED! ${detector.buyers.size} unique buyers in ${(ageMs/1000).toFixed(1)}s. Bypassing standard scoring!`,
        { buyers: detector.buyers.size, ageMs }
      );
      
      // Zapobiegamy wielokrotnym sygnałom dla tego samego tokenu
      this.fastLaunchDetector.delete(trade.mint);
      this.emittedHealthSignal.delete(trade.mint);
    }
  }

  private getInitialTokenScore(name: string, symbol: string): { score: number; reasoning: string } {
    const nameLower = name.toLowerCase();
    const symbolLower = symbol.toLowerCase();

    let score = 0.58;
    let reasoning = `New token detected: ${symbol} (${name}).`;

    const scamKeywords = ['official', '2.0', 'v2', 'test', 'airdrop', 'presale'];
    const memeKeywords = ['doge', 'pepe', 'wif', 'cat', 'frog', 'bonk', 'trump', 'elon', 'ai', 'gpt', 'sol', 'moon', 'rocket', 'inu', 'shib', 'chad', 'wojak', 'based'];

    if (scamKeywords.some((k) => nameLower.includes(k) || symbolLower.includes(k))) {
      score -= 0.22;
      reasoning += ' Scam-like keyword detected.';
    }

    if (memeKeywords.some((k) => nameLower.includes(k) || symbolLower.includes(k))) {
      score += 0.20;
      reasoning += ' Meme keyword detected.';
    }

    if (name.length < 3 || symbol.length < 2) {
      score -= 0.08;
      reasoning += ' Very short branding penalty.';
    }

    if (name.length >= 4 && name.length <= 18) {
      score += 0.05;
    }

    return {
      score: Math.max(0.3, Math.min(0.9, score)),
      reasoning
    };
  }

  // ========== FALLBACK DISCOVERY ==========
  private startFallbackDiscovery() {
    this.log('info', '[Scanner] Starting fallback discovery polling (DexScreener + Birdeye)');
    
    // Natychmiastowy pierwszy poll
    this.pollFallbackSources().catch(() => {});
    
    this.fallbackTimer = setInterval(() => {
      this.pollFallbackSources().catch(() => {});
    }, this.FALLBACK_INTERVAL_MS);
  }

  private async pollFallbackSources(): Promise<void> {
    if (!this.isRunning) return;

    try {
      // 1. DexScreener boosted tokens
      const boostedTokens = await dexScreenerClient.getBoostedTokens();
      for (const token of boostedTokens) {
        if (!this.discoveredMints.has(token.mint)) {
          this.discoveredMints.add(token.mint);
          this.handleFallbackToken(token.mint, 'DexScreener:Boosted', token);
        }
      }

      // 2. Birdeye trending (jeśli API key jest)
      const trendingTokens = await birdeyeClient.getTrendingTokens(15);
      for (const token of trendingTokens) {
        if (!this.discoveredMints.has(token.mint)) {
          this.discoveredMints.add(token.mint);
          this.handleFallbackToken(token.mint, 'Birdeye:Trending', token);
        }
      }

      // Cleanup starych mintów (max 500 w pamięci)
      if (this.discoveredMints.size > 500) {
        const arr = Array.from(this.discoveredMints);
        this.discoveredMints = new Set(arr.slice(-300));
      }
    } catch (err: any) {
      this.log('warn', `[Scanner] Fallback poll error: ${err.message}`);
    }
  }

  private handleFallbackToken(mint: string, source: string, data: any): void {
    // Filtruj tokeny z niskim volumem/płynnością
    if (data.liquidityUsd && data.liquidityUsd < 5000) return;
    if (data.volume24h && data.volume24h < 1000) return;

    this.log('info', `[Scanner:Fallback] Discovered ${mint.substring(0, 8)}... from ${source}`);

    // Zapisz do cache
    globalCache.tokenInfo.set(mint, { pool: 'unknown', ...data } as any);

    // Score na podstawie danych rynkowych
    let score = 0.55;
    let reasoning = `Fallback discovery from ${source}.`;

    if (data.priceChange24h > 50) {
      score += 0.15;
      reasoning += ` Strong momentum: +${data.priceChange24h.toFixed(0)}% (24h).`;
    } else if (data.priceChange24h > 20) {
      score += 0.08;
      reasoning += ` Positive momentum: +${data.priceChange24h.toFixed(0)}% (24h).`;
    } else if (data.priceChange24h < -20) {
      score -= 0.15;
      reasoning += ` Negative momentum: ${data.priceChange24h.toFixed(0)}% (24h).`;
    }

    if (data.liquidityUsd > 50000) {
      score += 0.1;
      reasoning += ` High liquidity: $${(data.liquidityUsd/1000).toFixed(0)}k.`;
    }

    score = Math.max(0.3, Math.min(0.85, score));

    this.emitSignal(
      mint,
      score >= 0.50 ? 'BUY' : 'NEUTRAL',
      score,
      0.7,
      reasoning,
      { source, ...data }
    );
  }
}
