import { Connection, Commitment } from '@solana/web3.js';
import { EventEmitter } from 'eventemitter3';

// =============================================================
// SLOLANA — RPC Pool (Load Balancer & Failover)
// =============================================================

export interface RpcEndpoint {
  url: string;
  name: string;
  provider: 'helius' | 'chainstack' | 'quicknode' | 'public' | 'jito';
  wsUrl?: string;
  isHealthy: boolean;
  latencyMs: number;
  lastErrorAt: number;
  errorCount: number;
  weight: number; // np. 10 dla darmowych API z małym rate limit, 100 dla unlimited
  // Przeznaczenie endpointu
  canSendTx: boolean;
  canSimulate: boolean;
}

export interface RpcPoolEvents {
  'endpoint:degraded': (endpoint: RpcEndpoint, error: Error) => void;
  'endpoint:recovered': (endpoint: RpcEndpoint) => void;
  'pool:exhausted': () => void;
}

export class RpcPool extends EventEmitter<RpcPoolEvents> {
  private endpoints: RpcEndpoint[] = [];
  private connections: Map<string, Connection> = new Map();
  private currentIndex = 0;
  
  // Konfiguracja
  private readonly DEGRADE_THRESHOLD = 3; // Ile błędów pod rząd żeby oznaczyć jako unhealthy
  private readonly RECOVERY_TIMEOUT_MS = 60_000; // Czas po którym próbujemy ponownie (60s)
  private readonly PING_INTERVAL_MS = 30_000; // Co 30s pingujemy endpointy

  private pingTimer?: NodeJS.Timeout;

  constructor() {
    super();
  }

  /**
   * Inicjalizuje pulę z endpointami pobranymi z .env
   */
  public initializeFromEnv(): void {
    // 1. Helius (Primary dla sendTx / simulate)
    const heliusKey = process.env.HELIUS_API_KEY;
    if (heliusKey) {
      this.addEndpoint({
        url: `https://mainnet.helius-rpc.com/?api-key=${heliusKey}`,
        wsUrl: `wss://mainnet.helius-rpc.com/?api-key=${heliusKey}`,
        name: 'Helius Free',
        provider: 'helius',
        isHealthy: true,
        latencyMs: 0,
        lastErrorAt: 0,
        errorCount: 0,
        weight: 10, // 10 RPS limit
        canSendTx: true,
        canSimulate: true
      });
    }

    // 2. Chainstack (Secondary)
    const chainstackUrl = process.env.CHAINSTACK_RPC_URL;
    if (chainstackUrl) {
      this.addEndpoint({
        url: chainstackUrl,
        name: 'Chainstack Free',
        provider: 'chainstack',
        isHealthy: true,
        latencyMs: 0,
        lastErrorAt: 0,
        errorCount: 0,
        weight: 25, // 25 RPS limit
        canSendTx: true,
        canSimulate: true
      });
    }

    // 3. QuickNode (Tertiary)
    const quicknodeUrl = process.env.QUICKNODE_RPC_URL;
    if (quicknodeUrl) {
      this.addEndpoint({
        url: quicknodeUrl,
        name: 'QuickNode Free',
        provider: 'quicknode',
        isHealthy: true,
        latencyMs: 0,
        lastErrorAt: 0,
        errorCount: 0,
        weight: 25, // 25 RPS limit
        canSendTx: true,
        canSimulate: true
      });
    }

    // 4. Publiczne fallbacki (tylko odczyt, bez sendTx bo wolne/limitowane)
    this.addEndpoint({
      url: 'https://api.mainnet-beta.solana.com',
      name: 'Solana Public',
      provider: 'public',
      isHealthy: true,
      latencyMs: 0,
      lastErrorAt: 0,
      errorCount: 0,
      weight: 1, // Bardzo niskie RPS
      canSendTx: false,
      canSimulate: false
    });

    if (this.endpoints.length === 0) {
      throw new Error('FATAL: No RPC endpoints configured in .env');
    }

    console.log(`[RpcPool] Initialized with ${this.endpoints.length} endpoints.`);
    this.startHealthCheck();
  }

  public addEndpoint(endpoint: RpcEndpoint): void {
    this.endpoints.push(endpoint);
    // Inicjalizuj Connection
    const connection = new Connection(endpoint.url, {
      commitment: 'confirmed',
      wsEndpoint: endpoint.wsUrl
    });
    this.connections.set(endpoint.url, connection);
  }

  /**
   * Zwraca najlepsze Connection (Round-Robin z pomijaniem uszkodzonych)
   */
  public getConnection(action: 'read' | 'sendTx' | 'simulate' = 'read'): Connection {
    const candidates = this.endpoints.filter(e => {
      if (!e.isHealthy && (Date.now() - e.lastErrorAt < this.RECOVERY_TIMEOUT_MS)) {
        return false; // Wciąż uszkodzone
      }
      if (action === 'sendTx' && !e.canSendTx) return false;
      if (action === 'simulate' && !e.canSimulate) return false;
      return true;
    });

    if (candidates.length === 0) {
      this.emit('pool:exhausted');
      throw new Error(`[RpcPool] NO HEALTHY ENDPOINTS FOR ACTION: ${action}`);
    }

    // Prosty Round-Robin na kandydatach
    const selected = candidates[this.currentIndex % candidates.length];
    this.currentIndex++;

    // Sprawdź czy wracamy do zdrowia
    if (!selected.isHealthy && (Date.now() - selected.lastErrorAt >= this.RECOVERY_TIMEOUT_MS)) {
      selected.isHealthy = true;
      selected.errorCount = 0;
      this.emit('endpoint:recovered', selected);
    }

    return this.connections.get(selected.url)!;
  }

  /**
   * Raportuje błąd z danym Connection, by móc je wyłączyć
   */
  public reportError(connection: Connection, error: Error): void {
    const endpoint = this.endpoints.find(e => e.url === connection.rpcEndpoint);
    if (!endpoint) return;

    endpoint.errorCount++;
    endpoint.lastErrorAt = Date.now();

    if (endpoint.isHealthy && endpoint.errorCount >= this.DEGRADE_THRESHOLD) {
      endpoint.isHealthy = false;
      console.warn(`[RpcPool] Endpoint DEGRADED: ${endpoint.name} (${error.message})`);
      this.emit('endpoint:degraded', endpoint, error);
    }
  }

  /**
   * Wykonuje zapytanie z automatycznym retry i fallbackiem (switch RPC)
   */
  public async executeWithFallback<T>(
    operation: (conn: Connection) => Promise<T>,
    action: 'read' | 'sendTx' | 'simulate' = 'read',
    maxRetries = 3
  ): Promise<T> {
    let lastError: Error | undefined;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      const conn = this.getConnection(action);
      try {
        const result = await operation(conn);
        return result;
      } catch (err: any) {
        lastError = err;
        this.reportError(conn, err);
        console.log(`[RpcPool] Attempt ${attempt}/${maxRetries} failed on ${conn.rpcEndpoint}. Retrying...`);
        // Krótki backoff
        await new Promise(r => setTimeout(r, attempt * 500));
      }
    }

    throw new Error(`[RpcPool] All ${maxRetries} attempts failed. Last error: ${lastError?.message}`);
  }

  private startHealthCheck() {
    this.pingTimer = setInterval(async () => {
      for (const endpoint of this.endpoints) {
        const conn = this.connections.get(endpoint.url);
        if (!conn) continue;

        try {
          const start = performance.now();
          await conn.getSlot('processed');
          endpoint.latencyMs = performance.now() - start;
          
          if (!endpoint.isHealthy) {
            endpoint.isHealthy = true;
            endpoint.errorCount = 0;
            this.emit('endpoint:recovered', endpoint);
          }
        } catch (err: any) {
          this.reportError(conn, err);
        }
      }
    }, this.PING_INTERVAL_MS);
  }

  public destroy() {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
    }
  }
}

// Globalny singleton puli
export const rpcPool = new RpcPool();
