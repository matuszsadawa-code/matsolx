import WebSocket from 'ws';
import { EventEmitter } from 'eventemitter3';

// =============================================================
// SLOLANA — Reconnecting WebSocket
// =============================================================

export interface WsEvents {
  open: () => void;
  close: (code: number, reason: string) => void;
  error: (error: Error) => void;
  message: (data: any) => void;
  reconnect: (attempt: number) => void;
}

export class ReconnectingWebSocket extends EventEmitter<WsEvents> {
  private ws: WebSocket | null = null;
  private readonly url: string;
  private readonly protocols?: string | string[];
  
  private reconnectAttempts = 0;
  private isIntentionalClose = false;
  private reconnectTimer: NodeJS.Timeout | null = null;
  
  private pingTimer: NodeJS.Timeout | null = null;
  private pongTimeout: NodeJS.Timeout | null = null;
  
  // Konfiguracja
  private readonly maxRetries = Infinity;
  private readonly baseDelayMs = 1000;
  private readonly maxDelayMs = 30000;
  private readonly pingIntervalMs = 30000;
  private readonly pongTimeoutMs = 10000;

  constructor(url: string, protocols?: string | string[]) {
    super();
    this.url = url;
    this.protocols = protocols;
  }

  public connect() {
    this.isIntentionalClose = false;
    if (this.ws) {
      this.ws.terminate();
    }

    console.log(`[WS] Connecting to ${this.url}...`);
    this.ws = new WebSocket(this.url, this.protocols);

    this.ws.on('open', () => {
      console.log(`[WS] Connected to ${this.url}`);
      this.reconnectAttempts = 0;
      this.startHeartbeat();
      this.emit('open');
    });

    this.ws.on('message', (data: WebSocket.Data) => {
      let parsed;
      try {
        parsed = JSON.parse(data.toString());
      } catch (err) {
        parsed = data.toString();
      }
      this.emit('message', parsed);
    });

    this.ws.on('close', (code: number, reason: Buffer) => {
      this.stopHeartbeat();
      console.log(`[WS] Disconnected from ${this.url}. Code: ${code}`);
      this.emit('close', code, reason.toString());
      
      if (!this.isIntentionalClose) {
        this.scheduleReconnect();
      }
    });

    this.ws.on('error', (error: Error) => {
      console.error(`[WS] Error on ${this.url}:`, error.message);
      this.emit('error', error);
      // 'close' event will follow automatically
    });

    this.ws.on('pong', () => {
      if (this.pongTimeout) {
        clearTimeout(this.pongTimeout);
        this.pongTimeout = null;
      }
    });
  }

  public send(data: any): boolean {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      const payload = typeof data === 'string' ? data : JSON.stringify(data);
      this.ws.send(payload);
      return true;
    }
    return false;
  }

  public close() {
    this.isIntentionalClose = true;
    this.stopHeartbeat();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  private scheduleReconnect() {
    if (this.reconnectAttempts >= this.maxRetries) {
      console.error(`[WS] Max reconnect attempts reached for ${this.url}`);
      return;
    }

    const delay = Math.min(
      this.baseDelayMs * Math.pow(2, this.reconnectAttempts),
      this.maxDelayMs
    );
    
    this.reconnectAttempts++;
    console.log(`[WS] Scheduling reconnect to ${this.url} in ${delay}ms (Attempt ${this.reconnectAttempts})`);

    this.reconnectTimer = setTimeout(() => {
      this.emit('reconnect', this.reconnectAttempts);
      this.connect();
    }, delay);
  }

  private startHeartbeat() {
    this.pingTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.ping();
        
        this.pongTimeout = setTimeout(() => {
          console.warn(`[WS] Heartbeat timeout on ${this.url}, forcing reconnect...`);
          this.ws?.terminate(); // This will trigger 'close' and then reconnect
        }, this.pongTimeoutMs);
      }
    }, this.pingIntervalMs);
  }

  private stopHeartbeat() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.pongTimeout) clearTimeout(this.pongTimeout);
  }

  public get isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }
}
