import { db, portfolioSnapshots, trades } from '@slolana/db';
import { desc, eq } from 'drizzle-orm';
import { rpcPool, walletManager } from '@slolana/core';
import { PublicKey } from '@solana/web3.js';
import type { AgentManager } from './agent-manager.js';

const uuidv4 = () => crypto.randomUUID();

// =============================================================
// SLOLANA — State Recovery (Crash Recovery)
// =============================================================

export class StateRecovery {
  private isRecovering = false;
  private agentManager?: AgentManager;

  public setAgentManager(mgr: AgentManager): void {
    this.agentManager = mgr;
  }

  public async onStartup(): Promise<void> {
    if (this.isRecovering) return;
    this.isRecovering = true;
    console.log('[StateRecovery] Uruchamianie recovery...');

    try {
      const openTrades = await db.select().from(trades).where(eq(trades.status, 'OPEN'));
      console.log(`[StateRecovery] Znaleziono ${openTrades.length} otwartych pozycji z poprzedniej sesji.`);

      for (const trade of openTrades) {
        await this.recoverTrade(trade);
      }

      const lastSnapshot = await db.select()
        .from(portfolioSnapshots)
        .orderBy(desc(portfolioSnapshots.snapshotTime))
        .limit(1)
        .then(res => res[0]);

      if (lastSnapshot) {
        console.log(`[StateRecovery] Ostatni snapshot portfela: ${lastSnapshot.totalSol.toFixed(4)} SOL, pozycje: ${lastSnapshot.openPositions}`);
      }

      console.log('[StateRecovery] Recovery zakończone. System gotowy.');
    } catch (err: any) {
      console.error('[StateRecovery] BŁĄD recovery:', err.message);
    } finally {
      this.isRecovering = false;
    }
  }

  public async onShutdown(): Promise<void> {
    console.log('[StateRecovery] Zapisywanie stanu portfela przed zatrzymaniem...');
    await this.takeSnapshot();
  }

  public async takeSnapshot(): Promise<void> {
    try {
      const openTrades = await db.select().from(trades).where(eq(trades.status, 'OPEN'));
      const openPositions = openTrades.length;

      // Pobierz balans SOL portfela
      let totalSol = 0;
      if (!walletManager.isPaperTrading) {
        try {
          const conn = rpcPool.getConnection('read');
          const balance = await conn.getBalance(walletManager.publicKey);
          totalSol = balance / 1e9;
        } catch {
          totalSol = 1.0;
        }
      } else {
        totalSol = 1.0; // W paper trade mamy np. 1.0 bazy + pnl, można by rozszerzyć
      }

      await db.insert(portfolioSnapshots).values({
        id: uuidv4(),
        totalSol,
        openPositions,
        unrealizedPnl: 0,
        realizedPnl: 0,
        snapshotTime: Math.floor(Date.now() / 1000)
      });

      console.log(`[StateRecovery] Snapshot zapisany: ${totalSol.toFixed(4)} SOL, ${openPositions} otwartych pozycji.`);
    } catch (err: any) {
      console.error('[StateRecovery] Błąd zapisu snapshotu:', err.message);
    }
  }

  private async recoverTrade(trade: typeof trades.$inferSelect): Promise<void> {
    try {
      console.log(`[StateRecovery] Weryfikacja pozycji: ${trade.tokenMint}`);

      if (walletManager.isPaperTrading) {
        // W paper trading wznawiamy monitoring bez sprawdzania on-chain
        this.agentManager?.orchestrator.resumePositionMonitoring(trade);
        return;
      }

      const conn = rpcPool.getConnection('read');
      const tokenAccounts = await conn.getTokenAccountsByOwner(walletManager.publicKey, {
        mint: new PublicKey(trade.tokenMint)
      });

      let tokenBalance = 0;
      if (tokenAccounts.value.length > 0) {
        const accountInfo = await conn.getTokenAccountBalance(tokenAccounts.value[0].pubkey);
        tokenBalance = Number(accountInfo.value.amount);
      }

      if (tokenBalance === 0) {
        console.warn(`[StateRecovery] Balans ${trade.tokenMint} = 0. Zamykam jako CLOSED_UNKNOWN.`);
        await db.update(trades)
          .set({ status: 'CLOSED_UNKNOWN', exitTime: Math.floor(Date.now() / 1000) })
          .where(eq(trades.id, trade.id));
      } else {
        console.log(`[StateRecovery] Wznawiam monitoring ${trade.tokenMint} (${tokenBalance} tokenów).`);
        // Zaktualizuj amountTokensRaw z aktualnego balansu
        const updatedTrade = { ...trade, amountTokensRaw: tokenBalance.toString() };
        this.agentManager?.orchestrator.resumePositionMonitoring(updatedTrade);
      }
    } catch (err: any) {
      console.error(`[StateRecovery] Błąd recovery dla ${trade.tokenMint}: ${err.message}`);
    }
  }
}

export const stateRecovery = new StateRecovery();
