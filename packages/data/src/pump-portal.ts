import { ReconnectingWebSocket } from './ws-manager.js';
import { EventEmitter } from 'eventemitter3';
import type { NewTokenEvent, TokenTradeEvent, MigrationEvent } from '@slolana/core';

// =============================================================
// SLOLANA — PumpPortal WebSocket Client
// =============================================================

export interface PumpPortalEvents {
  'token:new': (event: NewTokenEvent) => void;
  'token:migration': (event: MigrationEvent) => void;
  'trade:token': (event: TokenTradeEvent) => void;
  'trade:account': (event: TokenTradeEvent) => void;
  'connected': () => void;
  'disconnected': () => void;
}

// Debug mode dla logowania wszystkich eventów
const DEBUG_MODE = process.env.NODE_ENV === 'development' || process.env.DEBUG_PUMPPORTAL === 'true';

export class PumpPortalClient extends EventEmitter<PumpPortalEvents> {
  private ws: ReconnectingWebSocket;
  
  // Przechowujemy aktywne subskrypcje żeby je odnowić przy reconnectcie
  private activeSubscriptions = {
    newTokens: false,
    migrations: false,
    tokens: new Set<string>(),
    accounts: new Set<string>()
  };

  // Metryki do monitoringu health
  private metrics = {
    tokenNewCount: 0,
    migrationCount: 0,
    tradeCount: 0,
    lastEventAt: 0,
    connectionCount: 0,
    disconnectionCount: 0
  };

  constructor() {
    super();
    this.ws = new ReconnectingWebSocket('wss://pumpportal.fun/api/data');

    this.ws.on('open', () => {
      this.metrics.connectionCount++;
      console.log(`[PumpPortal] Connected (total connections: ${this.metrics.connectionCount})`);
      this.emit('connected');
      this.resubscribeAll();
    });

    this.ws.on('close', () => {
      this.metrics.disconnectionCount++;
      console.log(`[PumpPortal] Disconnected (total disconnections: ${this.metrics.disconnectionCount})`);
      this.emit('disconnected');
    });

    this.ws.on('message', (data: any) => {
      this.handleMessage(data);
    });
  }

  public connect() {
    this.ws.connect();
  }

  public subscribeNewTokens() {
    this.activeSubscriptions.newTokens = true;
    this.ws.send({ method: "subscribeNewToken" });
  }

  public unsubscribeNewTokens() {
    this.activeSubscriptions.newTokens = false;
    this.ws.send({ method: "unsubscribeNewToken" });
  }

  public subscribeMigrations() {
    this.activeSubscriptions.migrations = true;
    this.ws.send({ method: "subscribeMigration" });
  }

  public subscribeTokenTrades(mints: string[]) {
    mints.forEach(m => this.activeSubscriptions.tokens.add(m));
    if (mints.length > 0) {
      this.ws.send({
        method: "subscribeTokenTrade",
        keys: mints
      });
    }
  }

  public unsubscribeTokenTrades(mints: string[]) {
    mints.forEach(m => this.activeSubscriptions.tokens.delete(m));
    if (mints.length > 0) {
      this.ws.send({
        method: "unsubscribeTokenTrade",
        keys: mints
      });
    }
  }

  public subscribeAccountTrades(accounts: string[]) {
    accounts.forEach(a => this.activeSubscriptions.accounts.add(a));
    if (accounts.length > 0) {
      this.ws.send({
        method: "subscribeAccountTrade",
        keys: accounts
      });
    }
  }

  public unsubscribeAccountTrades(accounts: string[]) {
    accounts.forEach(a => this.activeSubscriptions.accounts.delete(a));
    if (accounts.length > 0) {
      this.ws.send({
        method: "unsubscribeAccountTrade",
        keys: accounts
      });
    }
  }

  private resubscribeAll() {
    if (this.activeSubscriptions.newTokens) this.subscribeNewTokens();
    if (this.activeSubscriptions.migrations) this.subscribeMigrations();
    
    const tokens = Array.from(this.activeSubscriptions.tokens);
    if (tokens.length > 0) this.subscribeTokenTrades(tokens);
    
    const accounts = Array.from(this.activeSubscriptions.accounts);
    if (accounts.length > 0) this.subscribeAccountTrades(accounts);
  }

  // Getter dla metryk (używany przez watchdog)
  public getMetrics() {
    return {
      ...this.metrics,
      isConnected: this.ws.isConnected,
      activeTokenSubs: this.activeSubscriptions.tokens.size,
      activeAccountSubs: this.activeSubscriptions.accounts.size
    };
  }

  // Reset metryk (np. po deep scan)
  public resetMetrics() {
    this.metrics.tokenNewCount = 0;
    this.metrics.migrationCount = 0;
    this.metrics.tradeCount = 0;
  }

  private handleMessage(data: any) {
    if (!data || typeof data !== 'object') return;

    this.metrics.lastEventAt = Date.now();

    // Debug logging dla struktury wiadomości
    if (DEBUG_MODE) {
      const eventType = data.txType || (data.poolId ? 'migration' : 'unknown');
      console.log(`[PumpPortal:DEBUG] Event: ${eventType} | Mint: ${data.mint?.substring(0, 8)} | Data:`, JSON.stringify(data));
    }

    // 1. New Token (txType === 'create')
    if (data.txType === 'create') {
      this.metrics.tokenNewCount++;
      if (DEBUG_MODE) {
        console.log(`[PumpPortal] NEW TOKEN #${this.metrics.tokenNewCount}: ${data.symbol} (${data.mint.substring(0, 8)}...)`);
      }
      this.emit('token:new', {
        mint: data.mint,
        name: data.name || data.symbol || 'Unknown',
        symbol: data.symbol || 'UNK',
        uri: data.uri || '',
        pool: 'pump',
        timestamp: Date.now()
      });
      return;
    }

    // 2. Migration (zwykle nie ma txType, ale ma poolId i brak tradera)
    if (data.mint && data.poolId && !data.traderPublicKey) {
      this.metrics.migrationCount++;
      if (DEBUG_MODE) {
        console.log(`[PumpPortal] MIGRATION #${this.metrics.migrationCount}: ${data.mint.substring(0, 8)}... -> Raydium`);
      }
      this.emit('token:migration', {
        mint: data.mint,
        raydiumPoolAddress: data.poolId,
        timestamp: Date.now()
      });
      return;
    }

    // 3. Trade (Token or Account) — txType 'buy' lub 'sell'
    if (data.traderPublicKey && (data.txType === 'buy' || data.txType === 'sell')) {
      this.metrics.tradeCount++;
      const txHash = typeof data.signature === 'string' && data.signature.length > 0
        ? data.signature
        : (typeof data.txHash === 'string' && data.txHash.length > 0 ? data.txHash : `ws-${Date.now()}`);

      const tradeEvent: TokenTradeEvent = {
        mint: data.mint,
        wallet: data.traderPublicKey,
        isBuy: data.txType === 'buy',
        solAmount: data.vSolIn ?? data.vSolOut ?? 0,
        tokenAmount: data.vTokensIn ?? data.vTokensOut ?? 0,
        priceSol: data.priceInSol ?? 0,
        timestamp: Date.now(),
        txHash
      };

      // trade:token — jeśli token jest subskrybowany
      if (this.activeSubscriptions.tokens.has(data.mint)) {
        this.emit('trade:token', tradeEvent);
      }

      // trade:account — jeśli wallet jest subskrybowanym kontem
      if (this.activeSubscriptions.accounts.has(data.traderPublicKey)) {
        this.emit('trade:account', tradeEvent);
      }

      // Jeśli żaden nie pasuje (broadcast globalny), emituj jako trade:token
      if (!this.activeSubscriptions.tokens.has(data.mint) && !this.activeSubscriptions.accounts.has(data.traderPublicKey)) {
        this.emit('trade:token', tradeEvent);
      }
    }
  }
}

export const pumpPortalClient = new PumpPortalClient();
