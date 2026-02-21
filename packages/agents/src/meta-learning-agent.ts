import { BaseAgent } from './base-agent.js';
import { db, trades, signals, agentWeights } from '@slolana/db';
import { eq, and } from 'drizzle-orm';

// =============================================================
// SLOLANA — Meta-Learning Agent (Long-term Evolution)
// =============================================================

export class MetaLearningAgent extends BaseAgent {
  private cronTimer?: NodeJS.Timeout;

  constructor() {
    super('MetaLearning');
  }

  protected async onStart(): Promise<void> {
    this.analyzeHistoryAndUpdateWeights().catch(() => {});

    // Uruchamia analizę co 24h
    this.cronTimer = setInterval(() => {
      this.analyzeHistoryAndUpdateWeights();
    }, 24 * 60 * 60 * 1000);
  }

  protected async onStop(): Promise<void> {
    if (this.cronTimer) clearInterval(this.cronTimer);
  }

  /**
   * Analizuje historię zamkniętych trade'ów by zaktualizować wagi subagentów.
   */
  public async analyzeHistoryAndUpdateWeights(): Promise<void> {
    try {
      this.log('info', '[MetaLearning] Starting history analysis for weight calibration...');
      
      const closedTrades = await db.select().from(trades).where(eq(trades.status, 'CLOSED'));
      
      if (closedTrades.length < 50) {
        this.log('info', '[MetaLearning] Not enough trades for statistical significance (< 50). Skipping.');
        return;
      }

      let profitableTrades = 0;
      let totalPnl = 0;

      // Agenci, których wagi będziemy trackować
      const agentPerformance: Record<string, { wins: number, losses: number }> = {};

      for (const t of closedTrades) {
        const isWin = (t.pnlSol && t.pnlSol > 0) ? true : false;
        if (isWin) profitableTrades++;
        if (t.pnlSol) totalPnl += t.pnlSol;

        // Pobierz sygnały, które doprowadziły do wejścia w ten token (okno 1h przed wejściem)
        const entryTime = t.entryTime;
        const tokenSignals = await db.select().from(signals)
          .where(and(
             eq(signals.tokenMint, t.tokenMint)
          ));
        
        // Zliczamy agentów, którzy mieli score > 0.7 przed wejściem (byli byczo nastawieni)
        const bullishAgents = new Set<string>();
        for (const sig of tokenSignals) {
          if ((sig.createdAt ?? 0) <= entryTime && sig.score > 0.7) {
            bullishAgents.add(sig.agentName);
          }
        }

        // Aktualizujemy statystyki agentów
        for (const agent of bullishAgents) {
          if (!agentPerformance[agent]) agentPerformance[agent] = { wins: 0, losses: 0 };
          if (isWin) agentPerformance[agent].wins++;
          else agentPerformance[agent].losses++;
        }
      }

      const winRate = (profitableTrades / closedTrades.length) * 100;
      this.log('info', `[MetaLearning] Historical WinRate: ${winRate.toFixed(1)}%, Total PNL: ${totalPnl.toFixed(4)} SOL`);

      // Wyliczamy surowe wagi
      const weightedAgents = Object.entries(agentPerformance).map(([agent, stats]) => {
        const sampleSize = stats.wins + stats.losses;
        const winRate = sampleSize > 0 ? stats.wins / sampleSize : 0;
        const confidenceFactor = Math.min(1, sampleSize / 30); // pełna ufność od ~30 próbek
        const rawWeight = 0.1 + (winRate * 0.9 * confidenceFactor);

        return {
          agent,
          stats,
          sampleSize,
          winRate,
          rawWeight
        };
      });

      const totalRawWeight = weightedAgents.reduce((sum, item) => sum + item.rawWeight, 0) || 1;

      await db.delete(agentWeights);

      const now = Math.floor(Date.now() / 1000);
      const normalizedRows = weightedAgents.map((item) => ({
        id: crypto.randomUUID(),
        agentName: item.agent,
        weight: item.rawWeight / totalRawWeight,
        winRate: item.winRate,
        wins: item.stats.wins,
        losses: item.stats.losses,
        sampleSize: item.sampleSize,
        updatedAt: now
      }));

      if (normalizedRows.length > 0) {
        await db.insert(agentWeights).values(normalizedRows);
      }

      // Logujemy wynik
      for (const [agent, stats] of Object.entries(agentPerformance)) {
        const agentWinRate = stats.wins / (stats.wins + stats.losses);
        this.log('info', `[MetaLearning] Agent ${agent} predicted ${stats.wins} wins and ${stats.losses} losses. WinRate: ${(agentWinRate * 100).toFixed(1)}%`);
      }

      this.log('info', `[MetaLearning] Saved ${normalizedRows.length} normalized agent weights to DB.`);
      
    } catch (error: any) {
      this.log('error', `[MetaLearning] Analysis failed: ${error.message}`);
    }
  }
}
