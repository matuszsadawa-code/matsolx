import { BaseAgent } from './base-agent.js';
import { Connection, PublicKey } from '@solana/web3.js';
import { rpcPool, globalCache } from '@slolana/core';

// =============================================================
// SLOLANA — Liquidity Sniper Agent
// =============================================================

export class LiquiditySniperAgent extends BaseAgent {
  private subscriptionId: number | null = null;
  // Raydium AMM V4 Program ID
  private readonly RAYDIUM_AMM_PROGRAM = new PublicKey('675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8');
  private readonly NON_MEME_MINTS = new Set<string>([
    'So11111111111111111111111111111111111111112', // WSOL
    'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
    'Es9vMFrzaCERmJfrF4H2z3nGHtY9VtxxvpG6v7h6xg8', // USDT
    'DezXAZ8z7PnrnRJjz3wXBoRgixCa6VYf8Y5D9j3DkMZQ'  // BONK (duży, nie "new meme")
  ]);
  
  constructor() {
    super('LiquiditySniper');
  }

  protected async onStart(): Promise<void> {
    this.startLogListener();
  }

  protected async onStop(): Promise<void> {
    if (this.subscriptionId !== null) {
      const conn = rpcPool.getConnection('read');
      conn.removeOnLogsListener(this.subscriptionId);
      this.subscriptionId = null;
    }
  }

  /**
   * Monitoruje on-chain logs by znaleźć tokeny tworzące pule BEZPOŚREDNIO
   * na Raydium (nie przez PumpPortal), omijając radary innych botów.
   */
  private startLogListener() {
    try {
      const conn = rpcPool.getConnection('read');
      
      this.log('info', `[LiquiditySniper] Listening to Raydium AMM Program logs on ${conn.rpcEndpoint}`);
      
      this.subscriptionId = conn.onLogs(
        this.RAYDIUM_AMM_PROGRAM,
        (logs) => {
          if (!this.isRunning) return;
          
          if (logs.err) return; // Zignoruj nieudane transakcje
          
          // "initialize2" to instrukcja tworzenia puli w Raydium AMM V4
          if (logs.logs.some(l => l.includes('initialize2'))) {
            // Analiza signature i powiadomienie Scannera
            this.handleNewPoolDetected(logs.signature);
          }
        },
        'confirmed'
      );
    } catch (err: any) {
      this.log('error', `[LiquiditySniper] Failed to start log listener: ${err.message}`);
    }
  }

  private async handleNewPoolDetected(signature: string) {
    try {
      const conn = rpcPool.getConnection('read');
      const tx = await conn.getParsedTransaction(signature, { maxSupportedTransactionVersion: 0 });
      
      if (!tx || !tx.meta || tx.meta.err) return;

      const preTokenBalances = tx.meta.preTokenBalances || [];
      const postTokenBalances = tx.meta.postTokenBalances || [];

      // Heurystyka: szukamy minta z największą dodatnią zmianą balansu po stronie post-pre,
      // z pominięciem WSOL/stable.
      const preByMint = new Map<string, number>();
      for (const bal of preTokenBalances) {
        preByMint.set(bal.mint, Number(bal.uiTokenAmount?.uiAmount || 0));
      }

      let newMint: string | null = null;
      let bestDelta = 0;

      for (const bal of postTokenBalances) {
        const mint = bal.mint;
        if (this.NON_MEME_MINTS.has(mint)) continue;

        const postAmount = Number(bal.uiTokenAmount?.uiAmount || 0);
        const preAmount = preByMint.get(mint) || 0;
        const delta = postAmount - preAmount;

        if (delta > bestDelta) {
          bestDelta = delta;
          newMint = mint;
        }
      }

      if (newMint) {
        this.log('info', `[LiquiditySniper] Direct Raydium pool creation detected! Token: ${newMint}, TX: ${signature}`);
        globalCache.tokenInfo.set(newMint, { pool: 'raydium' } as any);
        
        // Zapisujemy do globalnego cache'u z oznaczeniem puli Raydium
        // To pomoże Executorowi puścić buy przez Jupitera (ewentualnie po odczekaniu chwili na pojawienie się w Jup API)
        this.emitSignal(
          newMint, 
          'STRONG_BUY', 
          0.85, 
          0.9, 
          'Direct Raydium LP creation. Bypassed pump.fun bots.',
          { pool: 'raydium', signature, estimatedMintDelta: bestDelta }
        );
      }
    } catch (err: any) {
      this.log('warn', `[LiquiditySniper] Failed to parse TX ${signature}: ${err.message}`);
    }
  }
}
