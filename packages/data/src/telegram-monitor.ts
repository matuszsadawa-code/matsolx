import { TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions/index.js';
import { NewMessage, NewMessageEvent } from 'telegram/events/index.js';
import { EventEmitter } from 'eventemitter3';
import * as dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

// =============================================================
// SLOLANA — Telegram Monitor (GramJS MTProto)
// =============================================================

export interface TelegramSignal {
  ca: string;
  caller: string;
  action: 'BUY' | 'SELL' | 'UNKNOWN';
  rawMessage: string;
  groupId: string;
  timestamp: number;
}

export interface TelegramEvents {
  'signal:new': (signal: TelegramSignal) => void;
  'connected': () => void;
  'error': (error: Error) => void;
}

export class TelegramMonitor extends EventEmitter<TelegramEvents> {
  private client: TelegramClient | null = null;
  private readonly solanaCaRegex = /[1-9A-HJ-NP-Za-km-z]{32,44}/;
  private targetGroups: string[] = [];

  constructor() {
    super();
    
    const groupsEnv = process.env.TELEGRAM_GROUPS;
    if (groupsEnv) {
      this.targetGroups = groupsEnv.split(',').map(g => g.trim());
    }
  }

  public async start() {
    const apiId = parseInt(process.env.TELEGRAM_API_ID || '0');
    const apiHash = process.env.TELEGRAM_API_HASH;
    const sessionString = process.env.TELEGRAM_SESSION || '';

    if (!apiId || !apiHash) {
      console.warn('[Telegram] Missing TELEGRAM_API_ID or TELEGRAM_API_HASH. Telegram Monitor disabled.');
      return;
    }

    try {
      const stringSession = new StringSession(sessionString);
      
      this.client = new TelegramClient(stringSession, apiId, apiHash, {
        connectionRetries: 5,
        useWSS: true // Używamy WebSockets dla node.js
      });

      console.log('[Telegram] Connecting to MTProto...');
      
      // Dla bezpieczeństwa w pełni zautomatyzowanego bota oczekujemy gotowej sesji w .env
      // Jeśli sesja jest pusta, trzeba będzie ręcznie autoryzować w skrypcie init-telegram.ts
      await this.client.connect();
      
      if (!await this.client.checkAuthorization()) {
        console.warn('[Telegram] ⚠️ Client not authorized. Run: npx tsx apps/server/src/setup-telegram.ts');
        console.warn('[Telegram] SentimentAgent będzie działał bez danych Telegram (graceful degradation).');
        this.emit('error', new Error('Telegram not authorized'));
        return;
      }

      console.log('[Telegram] Connected & Authorized. Listening for signals in:', this.targetGroups);
      this.emit('connected');

      // Obsługa nowych wiadomości
      this.client.addEventHandler((event: NewMessageEvent) => this.handleNewMessage(event), new NewMessage({
        chats: this.targetGroups.length > 0 ? this.targetGroups : undefined
      }));

    } catch (err: any) {
      console.error('[Telegram] Connection error:', err.message);
      this.emit('error', err);
    }
  }

  private handleNewMessage(event: NewMessageEvent) {
    const messageText = event.message.message;
    if (!messageText) return;

    // Szybkie odfiltrowanie — szukamy CA Solany
    const match = messageText.match(this.solanaCaRegex);
    if (!match) return;

    const ca = match[0];
    const senderEntity = event.message.sender as any;
    const sender = senderEntity?.username || event.message.senderId?.toString() || 'Unknown';
    const groupId = event.chatId?.toString() || 'Unknown';

    // Wstępne zgadywanie akcji, Sentiment Agent użyje Groka 4.1 do dokładnej analizy
    let action: 'BUY' | 'SELL' | 'UNKNOWN' = 'UNKNOWN';
    const textLower = messageText.toLowerCase();
    
    if (textLower.includes('buy') || textLower.includes('ape') || textLower.includes('send it') || textLower.includes('moon')) {
      action = 'BUY';
    } else if (textLower.includes('sell') || textLower.includes('rug') || textLower.includes('dump') || textLower.includes('out')) {
      action = 'SELL';
    }

    const signal: TelegramSignal = {
      ca,
      caller: sender,
      action,
      rawMessage: messageText,
      groupId,
      timestamp: Date.now()
    };

    console.log(`[Telegram] Signal detected from @${sender} for CA: ${ca}`);
    this.emit('signal:new', signal);
  }

  public async stop() {
    if (this.client) {
      await this.client.disconnect();
    }
  }
}

export const telegramMonitor = new TelegramMonitor();
