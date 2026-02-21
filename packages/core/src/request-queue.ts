// =============================================================
// SLOLANA — Rate Limiter & Request Queue (Token Bucket)
// =============================================================

export type RequestPriority = 'CRITICAL' | 'HIGH' | 'NORMAL' | 'LOW';

interface QueuedRequest<T> {
  id: string;
  priority: number;
  fn: () => Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: any) => void;
  timestamp: number;
  cacheKey?: string;
  cacheTtlMs?: number;
}

export class RequestQueue {
  private queue: QueuedRequest<any>[] = [];
  private isProcessing = false;
  
  // Konfiguracja
  private rateLimitReqPerSec: number;
  private tokens: number;
  private lastRefill: number;
  
  // Cache dla deduplikacji zapytan (np. o te same token data)
  private cache: Map<string, { data: any, expiresAt: number }> = new Map();

  constructor(reqPerSec: number = 4) {
    this.rateLimitReqPerSec = reqPerSec;
    this.tokens = reqPerSec;
    this.lastRefill = Date.now();
  }

  private getPriorityValue(p: RequestPriority): number {
    switch (p) {
      case 'CRITICAL': return 100; // Trades
      case 'HIGH': return 75;      // Risk checks
      case 'NORMAL': return 50;    // Scoring data
      case 'LOW': return 25;       // Background sync
      default: return 50;
    }
  }

  private refillTokens() {
    const now = Date.now();
    const elapsedSec = (now - this.lastRefill) / 1000;
    this.tokens = Math.min(
      this.rateLimitReqPerSec,
      this.tokens + elapsedSec * this.rateLimitReqPerSec
    );
    this.lastRefill = now;
  }

  /**
   * Dodaje zapytanie do kolejki. Zwraca promise, który rozwiąże się gdy zapytanie zostanie wykonane.
   * Obsługuje deduplikację po cacheKey.
   */
  public async enqueue<T>(
    fn: () => Promise<T>, 
    priority: RequestPriority = 'NORMAL',
    cacheKey?: string,
    cacheTtlMs: number = 5000
  ): Promise<T> {
    
    // Deduplikacja: Jeśli zapytanie jest w cache, od razu zwróć (np. pobieranie DexScreener dla tego samego tokenu)
    if (cacheKey) {
      const cached = this.cache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.data as T;
      }
    }

    return new Promise<T>((resolve, reject) => {
      const req: QueuedRequest<T> = {
        id: cacheKey || Math.random().toString(36).substring(7),
        priority: this.getPriorityValue(priority),
        fn,
        resolve,
        reject,
        timestamp: Date.now(),
        cacheKey,
        cacheTtlMs
      };

      this.queue.push(req);
      // Sortowanie: wyższy priorytet na początku, w obrębie priorytetu decyduje czas dodania
      this.queue.sort((a, b) => b.priority - a.priority || a.timestamp - b.timestamp);

      this.processQueue();
    });
  }

  private async processQueue() {
    if (this.isProcessing) return;
    this.isProcessing = true;

    while (this.queue.length > 0) {
      this.refillTokens();

      if (this.tokens >= 1) {
        this.tokens -= 1;
        const req = this.queue.shift();
        
        if (req) {
          try {
            const result = await req.fn();
            
            // Zapis do cache po udanym zapytaniu
            if (req.cacheKey && req.cacheTtlMs) {
              this.cache.set(req.cacheKey, {
                data: result,
                expiresAt: Date.now() + req.cacheTtlMs
              });
            }
            
            req.resolve(result);
          } catch (error: any) {
            // Logika exponential backoff w przypadku rate-limit HTTP 429
            if (error?.status === 429 || error?.response?.status === 429) {
              console.warn(`[RequestQueue] Rate limited (429). Backing off...`);
              // Dodaj z powrotem do kolejki z tym samym priorytetem
              this.queue.unshift(req);
              
              // Pauza na całej kolejce
              await new Promise(r => setTimeout(r, 2000)); 
            } else {
              req.reject(error);
            }
          }
        }
      } else {
        // Czekaj na uzupełnienie tokenów (max 100ms)
        await new Promise(r => setTimeout(r, 100));
      }
    }

    this.isProcessing = false;
  }
}

// Tworzymy dedykowane kolejki dla różnych dostawców zewnętrznych, żeby nie blokowały się nawzajem

export const queues = {
  dexscreener: new RequestQueue(4),   // Limit 300 req/min (bezpieczne: 4/s)
  jupiter: new RequestQueue(10),      // Jupiter API
  pumpPortal: new RequestQueue(5),    // PumpPortal REST (WS ma własne pule)
  grok: new RequestQueue(2)           // Grok / xAI LLM
};
