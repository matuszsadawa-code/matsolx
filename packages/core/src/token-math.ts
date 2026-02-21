// =============================================================
// SLOLANA — TokenMath (Bezpieczne obliczenia kwot)
// =============================================================
// ZASADA: Wszystkie obliczenia wykonujemy na BigInt (lamports/raw units)
// NIGDY nie używamy float dla wewnętrznego stanu ilości tokenów.

export class TokenMath {
  /**
   * Konwertuje human-readable kwotę (UI) na raw BigInt.
   * Np. (1.5, 9) -> 1500000000n
   */
  static toRaw(uiAmount: number, decimals: number): bigint {
    // Mnożymy przez pow(10, decimals), używając bezpiecznych operacji
    const multiplier = 10 ** decimals;
    // Math.trunc ucina to co za przecinkiem w przypadku np. 1.0000000001
    return BigInt(Math.trunc(uiAmount * multiplier));
  }

  /**
   * Konwertuje raw BigInt na human-readable kwotę (UI).
   * Np. (1500000000n, 9) -> 1.5
   */
  static toUiAmount(rawAmount: bigint, decimals: number): number {
    const multiplier = 10n ** BigInt(decimals);
    
    const wholePart = rawAmount / multiplier;
    const fractionalPart = rawAmount % multiplier;
    
    // Konwersja na Number tylko dla UI/Logów
    return Number(wholePart) + Number(fractionalPart) / Number(multiplier);
  }

  /**
   * Oblicza procentową wartość z kwoty raw.
   * Np. calculatePercentage(1000n, 25) -> 250n (25%)
   */
  static calculatePercentage(rawAmount: bigint, percent: number): bigint {
    // Aby uniknąć floatów, mnożymy przez (percent * 100) i dzielimy przez 10000
    // percent np. 25.5 -> 2550
    const percentInt = BigInt(Math.floor(percent * 100));
    return (rawAmount * percentInt) / 10000n;
  }

  /**
   * Oblicza stosunek dwóch bigintów jako procent (Number)
   */
  static calculateRatioPercent(part: bigint, total: bigint): number {
    if (total === 0n) return 0;
    // Mnożymy * 10000 przed dzieleniem żeby dostać 2 miejsca po przecinku
    const ratio = Number((part * 10000n) / total);
    return ratio / 100;
  }

  /**
   * Dodaje slippage do kwoty minimalnej, którą chcemy otrzymać
   */
  static applySlippage(expectedRawOut: bigint, slippagePercent: number): bigint {
    const slippageAmount = this.calculatePercentage(expectedRawOut, slippagePercent);
    // Jeśli slippage to 10%, akceptujemy otrzymanie 90% (expected - 10%)
    return expectedRawOut - slippageAmount;
  }
}
