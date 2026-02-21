import { BaseAgent } from './base-agent.js';
import { dexScreenerClient } from '@slolana/data';
import { pumpPortalClient } from '@slolana/data';
import type { NewTokenEvent } from '@slolana/core';

// =============================================================
// SLOLANA — Copycat Detector Agent
// =============================================================

export class CopycatDetectorAgent extends BaseAgent {
  private readonly MIN_SIMILARITY = 0.78;
  private _newTokenHandler = (event: NewTokenEvent) => {
    this.analyzeNewToken(event.mint, event.name, event.symbol).catch(() => {});
  };

  constructor() {
    super('CopycatDetector');
  }

  protected async onStart(): Promise<void> {
    pumpPortalClient.on('token:new', this._newTokenHandler);
  }

  protected async onStop(): Promise<void> {
    pumpPortalClient.removeListener('token:new', this._newTokenHandler);
  }

  /**
   * Sprawdza, czy nowy token to klon tokenu, który już wypompował.
   * W memecoinach, "parent" który osiągnął sukces (+200-500%) rodzi serię klonów.
   * Najlepsze klony mają 1-2h laga i dobry r/r.
   */
  public async analyzeNewToken(mint: string, name: string, symbol: string): Promise<void> {
    try {
      // 1. Heurystyka parent symbol
      const parentSymbolHint = this.detectParentSymbol(symbol, name);
      if (!parentSymbolHint) return;

      // 2. Lookup parenta na DexScreener
      const searchResults = await dexScreenerClient.searchPairs(parentSymbolHint);
      if (searchResults.length === 0) return;

      const parentData = searchResults
        .sort((a, b) => (b.liquidityUsd || 0) - (a.liquidityUsd || 0))[0];

      const parentName = parentData.mint;
      const similarity = this.jaroWinkler(
        `${name}:${symbol}`.toLowerCase(),
        `${parentSymbolHint}:${parentName}`.toLowerCase()
      );

      if (similarity < this.MIN_SIMILARITY) {
        return;
      }

      const parentMomentum = parentData.priceChange24h;
      const parentLiquidity = parentData.liquidityUsd;

      if (parentMomentum > 40 && parentMomentum < 1200 && parentLiquidity > 20_000) {
        const score = Math.max(0.55, Math.min(0.9, 0.58 + similarity * 0.25 + Math.min(parentMomentum, 300) / 1200));
        this.emitSignal(
          mint,
          'BUY',
          score,
          0.8,
          `Clone detected of $${parentSymbolHint}. Similarity=${similarity.toFixed(2)}, parent momentum +${parentMomentum.toFixed(1)}% (24h).`,
          {
            parent: parentSymbolHint,
            parentMomentum,
            parentLiquidity,
            similarity
          }
        );
      }

    } catch (err: any) {
      this.log('error', `[CopycatDetector] Analysis failed for ${mint}: ${err.message}`);
    }
  }

  private detectParentSymbol(symbol: string, _name: string): string | null {
    // Prosta logika na bazie popularnych prefixów/sufixów
    const s = symbol.toUpperCase();
    if (s.endsWith('2') || s.endsWith('V2') || s.includes('WIF') || s.includes('PEPE') || s.includes('DOGE') || s.includes('CAT') || s.includes('BONK')) {
        // Zwraca przybliżoną nazwę parenta. W pełnej wersji używamy string similarity z bazą znanych tokenów (DB).
        return s.replace('2', '').replace('V2', '');
    }
    return null;
  }

  private jaroWinkler(a: string, b: string): number {
    if (a === b) return 1;
    const jaro = this.jaro(a, b);
    let prefix = 0;
    const maxPrefix = 4;
    for (let i = 0; i < Math.min(maxPrefix, a.length, b.length); i++) {
      if (a[i] === b[i]) prefix++;
      else break;
    }
    return jaro + prefix * 0.1 * (1 - jaro);
  }

  private jaro(a: string, b: string): number {
    const matchDistance = Math.floor(Math.max(a.length, b.length) / 2) - 1;
    const aMatches = new Array(a.length).fill(false);
    const bMatches = new Array(b.length).fill(false);

    let matches = 0;
    for (let i = 0; i < a.length; i++) {
      const start = Math.max(0, i - matchDistance);
      const end = Math.min(i + matchDistance + 1, b.length);
      for (let j = start; j < end; j++) {
        if (bMatches[j] || a[i] !== b[j]) continue;
        aMatches[i] = true;
        bMatches[j] = true;
        matches++;
        break;
      }
    }

    if (matches === 0) return 0;

    let transpositions = 0;
    let k = 0;
    for (let i = 0; i < a.length; i++) {
      if (!aMatches[i]) continue;
      while (!bMatches[k]) k++;
      if (a[i] !== b[k]) transpositions++;
      k++;
    }

    return (
      matches / a.length +
      matches / b.length +
      (matches - transpositions / 2) / matches
    ) / 3;
  }
}
