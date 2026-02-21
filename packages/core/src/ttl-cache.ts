// =============================================================
// SLOLANA — TtlCache (Memory Management + LRU + TTL)
// =============================================================

interface CacheEntry<V> {
  value: V;
  expiresAt: number;
  lastAccessed: number;
}

export class TtlCache<K, V> {
  private cache: Map<K, CacheEntry<V>> = new Map();
  private defaultTtlMs: number;
  private maxSize: number;
  private sweepIntervalMs: number;
  private sweepTimer?: NodeJS.Timeout;

  constructor(defaultTtlMs = 5 * 60 * 1000, maxSize = 10_000, sweepIntervalMs = 60_000) {
    this.defaultTtlMs = defaultTtlMs;
    this.maxSize = maxSize;
    this.sweepIntervalMs = sweepIntervalMs;

    // Uruchom okresowe czyszczenie przedawnionych wpisów
    this.startSweep();
  }

  public set(key: K, value: V, ttlMs?: number): void {
    if (this.cache.size >= this.maxSize) {
      this.evictLru();
    }

    const expiresAt = Date.now() + (ttlMs ?? this.defaultTtlMs);
    this.cache.set(key, {
      value,
      expiresAt,
      lastAccessed: Date.now()
    });
  }

  public get(key: K): V | undefined {
    const entry = this.cache.get(key);
    
    if (!entry) return undefined;

    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return undefined;
    }

    // Aktualizuj czas dostępu dla LRU
    entry.lastAccessed = Date.now();
    return entry.value;
  }

  public has(key: K): boolean {
    return this.get(key) !== undefined;
  }

  public delete(key: K): boolean {
    return this.cache.delete(key);
  }

  public clear(): void {
    this.cache.clear();
  }

  public size(): number {
    // Uwaga: zwraca też przeterminowane, dopóki sweep ich nie usunie
    return this.cache.size;
  }

  /**
   * Usuwa najstarsze (Least Recently Used) wpisy gdy cache jest pełny
   */
  private evictLru(): void {
    let oldestKey: K | null = null;
    let oldestTime = Infinity;

    for (const [key, entry] of this.cache.entries()) {
      if (entry.lastAccessed < oldestTime) {
        oldestTime = entry.lastAccessed;
        oldestKey = key;
      }
    }

    if (oldestKey !== null) {
      this.cache.delete(oldestKey);
    }
  }

  private startSweep(): void {
    this.sweepTimer = setInterval(() => {
      const now = Date.now();
      for (const [key, entry] of this.cache.entries()) {
        if (now > entry.expiresAt) {
          this.cache.delete(key);
        }
      }
    }, this.sweepIntervalMs);
  }

  public destroy(): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
    }
    this.clear();
  }
}

// Globalne instancje cache dla różnych typów danych
export const globalCache = {
  tokenInfo: new TtlCache<string, any>(5 * 60 * 1000, 5000),      // 5 min
  tokenPrices: new TtlCache<string, number>(10 * 1000, 10000),    // 10 sek (bardzo krótko)
  signals: new TtlCache<string, any>(2 * 60 * 1000, 2000),        // 2 min
  walletStats: new TtlCache<string, any>(30 * 60 * 1000, 1000),   // 30 min
};
