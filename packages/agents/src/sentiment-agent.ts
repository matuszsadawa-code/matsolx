import { BaseAgent } from './base-agent.js';
import { telegramMonitor } from '@slolana/data';
import type { TelegramSignal } from '@slolana/data';
import { db, telegramCallers } from '@slolana/db';
import { eq } from 'drizzle-orm';

// =============================================================
// SLOLANA — Sentiment Agent (Telegram Only)
// =============================================================

export class SentimentAgent extends BaseAgent {
  constructor() {
    super('Sentiment');
  }

  private _telegramHandler = (sig: TelegramSignal) => this.handleTelegramSignal(sig);

  protected async onStart(): Promise<void> {
    telegramMonitor.on('signal:new', this._telegramHandler);
    try {
      await telegramMonitor.start();
      this.log('info', 'Telegram Monitor uruchomiony.');
    } catch (err: any) {
      this.log('error', `Błąd uruchomienia Telegram Monitor: ${err.message}`);
    }
  }

  protected async onStop(): Promise<void> {
    telegramMonitor.removeListener('signal:new', this._telegramHandler);
    await telegramMonitor.stop();
  }

  /**
   * Główna obsługa sygnałów Telegram
   */
  private async handleTelegramSignal(signal: TelegramSignal) {
    if (!this.isRunning) return;

    try {
      // 1. Sprawdzamy reputację callera w DB
      const callerRecord = await db.select().from(telegramCallers)
        .where(eq(telegramCallers.telegramUserId, signal.caller))
        .limit(1)
        .then(res => res[0]);

      let callerScore = 0.5; // Neutral default
      let trustBonus = 0;

      if (callerRecord) {
        callerScore = callerRecord.winRate ?? 0.5;
        if ((callerRecord.totalCalls ?? 0) > 50 && callerScore > 0.7) {
          trustBonus = 0.2;
        }
      }

      // 2. Jeśli Grok ma zinterpretować skomplikowaną wiadomość, robimy to tutaj
      // (Na razie używamy prostego BUY/SELL z telegram-monitor)
      
      let finalScore = 0.5;
      let type: 'BUY' | 'SELL' | 'NEUTRAL' | 'STRONG_BUY' = 'NEUTRAL';
      let confidence = 0.6;
      let reasoning = `Telegram signal from @${signal.caller}. Raw: "${signal.rawMessage.substring(0, 50)}..."`;

      if (signal.action === 'BUY') {
        finalScore = callerScore + trustBonus;
        type = finalScore > 0.8 ? 'STRONG_BUY' : 'BUY';
        confidence = Math.min(1.0, (callerRecord?.totalCalls || 1) / 20); // Pewność rośnie z ilością historii
        reasoning += ` | Caller winRate: ${(callerScore * 100).toFixed(1)}%`;
      } else if (signal.action === 'SELL') {
        finalScore = Math.max(0, 1 - (callerScore + trustBonus)); // Odwracamy score dla sell
        type = 'SELL';
      }

      this.emitSignal(signal.ca, type, Math.min(1.0, finalScore), confidence, reasoning, {
        groupId: signal.groupId,
        caller: signal.caller
      });

    } catch (err: any) {
      this.log('error', `Error handling Telegram signal for ${signal.ca}: ${err.message}`);
    }
  }

}
