import { queues } from '@slolana/core';
import type { TokenMarketData } from '@slolana/core';

// =============================================================
// SLOLANA — Birdeye API Client (Fallback Discovery)
// =============================================================

const BIRDEYE_API_KEY = process.env.BIRDEYE_API_KEY || '';

export class BirdeyeClient {
  private readonly baseUrl = 'https://public-api.birdeye.so';

  private getHeaders() {
    return {
      'X-API-KEY': BIRDEYE_API_KEY,
      'x-chain': 'solana'
    };
  }

  /**
   * Pobiera trending tokeny z Birdeye (nowe, z dużym volumem)
   */
  public async getTrendingTokens(limit = 20): Promise<TokenMarketData[]> {
    if (!BIRDEYE_API_KEY) {
      console.warn('[Birdeye] Brak BIRDEYE_API_KEY - fallback wyłączony');
      return [];
    }

    return queues.dexscreener.enqueue(async () => {
      try {
        const response = await fetch(
          `${this.baseUrl}/defi/tokenlist?sort_by=v24hChangePercent&sort_type=desc&offset=0&limit=${limit}`,
          { headers: this.getHeaders() }
        );

        if (!response.ok) {
          if (response.status === 429) throw response;
          console.warn(`[Birdeye] API error: ${response.status}`);
          return [];
        }

        const data = await response.json() as any;
        const tokens = data?.data?.tokens || [];

        return tokens.map((t: any) => this.parseToken(t)).filter(Boolean) as TokenMarketData[];
      } catch (error: any) {
        console.error('[Birdeye] getTrendingTokens error:', error.message);
        return [];
      }
    }, 'LOW', 'birdeye_trending', 60_000);
  }

  /**
   * Pobiera nowo stworzone tokeny (ostatnie 24h)
   */
  public async getNewTokens(limit = 30): Promise<TokenMarketData[]> {
    if (!BIRDEYE_API_KEY) return [];

    return queues.dexscreener.enqueue(async () => {
      try {
        const response = await fetch(
          `${this.baseUrl}/defi/tokenlist?sort_by=createdAt&sort_type=desc&offset=0&limit=${limit}`,
          { headers: this.getHeaders() }
        );

        if (!response.ok) return [];

        const data = await response.json() as any;
        const tokens = data?.data?.tokens || [];

        return tokens.map((t: any) => this.parseToken(t)).filter(Boolean) as TokenMarketData[];
      } catch (error: any) {
        console.error('[Birdeye] getNewTokens error:', error.message);
        return [];
      }
    }, 'LOW', 'birdeye_new', 60_000);
  }

  /**
   * Pobiera dane pojedynczego tokenu
   */
  public async getTokenData(mint: string): Promise<TokenMarketData | null> {
    if (!BIRDEYE_API_KEY) return null;

    return queues.dexscreener.enqueue(async () => {
      try {
        const response = await fetch(
          `${this.baseUrl}/defi/token_overview?address=${mint}`,
          { headers: this.getHeaders() }
        );

        if (!response.ok) return null;

        const data = await response.json() as any;
        return this.parseToken(data?.data);
      } catch (error) {
        return null;
      }
    }, 'NORMAL', `birdeye_token_${mint}`, 10_000);
  }

  private parseToken(t: any): TokenMarketData | null {
    if (!t || !t.address) return null;

    return {
      mint: t.address,
      priceUsd: t.price ?? 0,
      priceSOL: 0,
      marketCapUsd: t.mc ?? t.realMc ?? 0,
      fdvUsd: t.fdv ?? 0,
      liquidityUsd: t.liquidity ?? 0,
      liquiditySOL: 0,
      volume24h: t.v24hUSD ?? 0,
      volume5m: 0,
      priceChange5m: 0,
      priceChange1h: t.v1hChangePercent ?? 0,
      priceChange24h: t.v24hChangePercent ?? 0,
      buys5m: 0,
      sells5m: 0,
      holders: t.holder ?? 0,
      ageMinutes: t.createdAt ? (Date.now() - t.createdAt) / 60_000 : 0,
      poolAddress: '',
      dex: 'birdeye',
      updatedAt: new Date()
    };
  }
}

export const birdeyeClient = new BirdeyeClient();
