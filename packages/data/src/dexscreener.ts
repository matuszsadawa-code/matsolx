import { queues } from '@slolana/core';
import type { TokenMarketData } from '@slolana/core';

// =============================================================
// SLOLANA — DexScreener API Client
// =============================================================

export class DexScreenerClient {
  private readonly baseUrl = 'https://api.dexscreener.com';

  // ─── Mapowanie odpowiedzi na TokenMarketData ───────────────
  private parsePair(pair: any): TokenMarketData {
    const solPriceUsd = parseFloat(pair.priceUsd || '0') / parseFloat(pair.priceNative || '1') || 0;
    const liquidityUsd = pair.liquidity?.usd ?? 0;
    const liquiditySOL = solPriceUsd > 0 ? liquidityUsd / solPriceUsd : 0;

    return {
      mint: pair.baseToken?.address ?? '',
      priceUsd: parseFloat(pair.priceUsd ?? '0'),
      priceSOL: parseFloat(pair.priceNative ?? '0'),
      marketCapUsd: pair.marketCap ?? pair.fdv ?? 0,
      fdvUsd: pair.fdv ?? 0,
      liquidityUsd,
      liquiditySOL,
      volume24h: pair.volume?.h24 ?? 0,
      volume5m: pair.volume?.m5 ?? 0,
      priceChange5m: pair.priceChange?.m5 ?? 0,
      priceChange1h: pair.priceChange?.h1 ?? 0,
      priceChange24h: pair.priceChange?.h24 ?? 0,
      buys5m: pair.txns?.m5?.buys ?? 0,
      sells5m: pair.txns?.m5?.sells ?? 0,
      holders: 0,
      ageMinutes: pair.pairCreatedAt ? (Date.now() - pair.pairCreatedAt) / 60_000 : 0,
      poolAddress: pair.pairAddress ?? '',
      dex: pair.dexId ?? '',
      updatedAt: new Date()
    };
  }

  /**
   * Pobiera dane rynkowe tokenu po jego Mint Address.
   */
  public async getTokenData(mint: string): Promise<TokenMarketData | null> {
    return queues.dexscreener.enqueue(async () => {
      try {
        const response = await fetch(`${this.baseUrl}/latest/dex/tokens/${mint}`);
        if (!response.ok) {
          if (response.status === 429) throw response;
          throw new Error(`DexScreener API error: ${response.status} ${response.statusText}`);
        }

        const data = await response.json() as any;
        if (!data.pairs || data.pairs.length === 0) return null;

        // Wybierz parę Solana z największą płynnością
        const solanaPairs = data.pairs.filter((p: any) => p.chainId === 'solana');
        const mainPair = solanaPairs.length > 0
          ? solanaPairs.sort((a: any, b: any) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))[0]
          : data.pairs[0];

        return this.parsePair(mainPair);
      } catch (error) {
        console.error(`[DexScreener] Błąd dla ${mint}:`, error);
        throw error;
      }
    }, 'NORMAL', `dexscreener_token_${mint}`, 5000);
  }

  /**
   * Wyszukiwanie par po nazwie lub symbolu tokenu.
   */
  public async searchPairs(query: string): Promise<TokenMarketData[]> {
    return queues.dexscreener.enqueue(async () => {
      try {
        const response = await fetch(`${this.baseUrl}/latest/dex/search?q=${encodeURIComponent(query)}`);
        if (!response.ok) throw new Error(`DexScreener search error: ${response.status}`);

        const data = await response.json() as any;
        if (!data.pairs || data.pairs.length === 0) return [];

        return data.pairs
          .filter((p: any) => p.chainId === 'solana')
          .slice(0, 20)
          .map((p: any) => this.parsePair(p));
      } catch (error) {
        console.error('[DexScreener] searchPairs error:', error);
        return [];
      }
    }, 'LOW', `dexscreener_search_${query}`, 30_000);
  }

  /**
   * Pobiera boosted/trendy tokeny Solana z DexScreener.
   * Używane przez Scanner do wykrywania momentumowych tokenów.
   */
  public async getBoostedTokens(): Promise<TokenMarketData[]> {
    return queues.dexscreener.enqueue(async () => {
      try {
        const response = await fetch(`${this.baseUrl}/token-boosts/top/v1`);
        if (!response.ok) throw new Error(`DexScreener boosted error: ${response.status}`);

        const data = await response.json() as any;
        const solanaTokens = (Array.isArray(data) ? data : data.tokenBoosts ?? [])
          .filter((t: any) => t.chainId === 'solana')
          .slice(0, 30);

        const results: TokenMarketData[] = [];
        for (const token of solanaTokens) {
          if (token.tokenAddress) {
            const mkt = await this.getTokenData(token.tokenAddress).catch(() => null);
            if (mkt) results.push(mkt);
          }
        }
        return results;
      } catch (error) {
        console.error('[DexScreener] getBoostedTokens error:', error);
        return [];
      }
    }, 'LOW', 'dexscreener_boosted', 60_000);
  }
}

export const dexScreenerClient = new DexScreenerClient();
