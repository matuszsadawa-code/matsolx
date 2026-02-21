import { BaseAgent } from './base-agent.js';
import { jupiterClient, dexScreenerClient, jitoClient } from '@slolana/data';
import { rpcPool, TokenMath, walletManager, globalCache } from '@slolana/core';
import { VersionedTransaction, PublicKey } from '@solana/web3.js';
import { db, trades } from '@slolana/db';
import { eq } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';

// =============================================================
// SLOLANA — Executor Agent
// TxRetryEngine + Dynamic Slippage + Position Monitor + Laddered Exit
// =============================================================

interface OpenPosition {
  tradeId: string;
  mint: string;
  entryPriceUsd: number;
  amountSol: number;
  amountTokensRaw: bigint;
  tokenDecimals: number;
  athPriceUsd: number;
  soldPercent: number;
  strategy: string;
  lane: ExecutionLane;
  pool?: 'pump' | 'raydium';
  entryTimestamp: number; // ms — do time-based exit
}

type ExecutionLane = 'ultra_fast' | 'balanced' | 'safe';

const WSOL_MINT = 'So11111111111111111111111111111111111111112';

// Eskalacja fee: 5k / 50k / 200k / 1M lamports
const PRIORITY_FEE_LEVELS = [5_000, 50_000, 200_000, 1_000_000] as const;

// ─── AGGRESSIVE SCALP EXIT LEVELS ──────────────────────────────
const LADDERED_EXIT = [
  { triggerMultiple: 1.3, percentToSell: 30 },
  { triggerMultiple: 1.8, percentToSell: 30 },
  { triggerMultiple: 2.5, percentToSell: 40 },
] as const;

const TRAILING_STOP_PERCENT   = 18; // % drawdown od ATH (aktywuje się po 1.3x)
const STOP_LOSS_PERCENT       = 15; // % drawdown od wejścia — tight scalp stop
const POSITION_CHECK_MS       = 2_000; // 2s — szybki monitoring dla scalpingu

// ─── TIME-BASED EXIT ───────────────────────────────────────────
const TIME_STOP_PROFIT_MS     = 5 * 60 * 1000;  // 5 min: jeśli < 5% profit → zamknij
const TIME_STOP_FORCE_MS      = 10 * 60 * 1000;  // 10 min: zamknij niezależnie
const TIME_STOP_MIN_PROFIT    = 5; // minimalny profit % żeby nie zamykać po TIME_STOP_PROFIT_MS

// ─── DYNAMIC SOL PRICE ─────────────────────────────────────────
let cachedSolPriceUsd = 170; // Fallback
let lastSolPriceFetch = 0;

export class ExecutorAgent extends BaseAgent {
  private openPositions = new Map<string, OpenPosition>();
  private monitorTimer?: NodeJS.Timeout;

  constructor() {
    super('Executor');
  }

  protected async onStart(): Promise<void> {
    this.monitorTimer = setInterval(() => this.monitorAllPositions(), POSITION_CHECK_MS);
    this.log('info', `[Executor] Monitor pozycji uruchomiony (co ${POSITION_CHECK_MS / 1000}s). Scalp mode.`);
    // Prefetch SOL price
    this.fetchSolPrice().catch(() => {});
  }

  protected async onStop(): Promise<void> {
    if (this.monitorTimer) clearInterval(this.monitorTimer);
  }

  // ══════════════════════════════════════════════════════════
  // BUY
  // ══════════════════════════════════════════════════════════
  public async executeBuy(
    mint: string,
    amountSol: number,
    strategy: string,
    options?: {
      tokenDecimals?: number;
      lane?: ExecutionLane;
      signalCreatedAtMs?: number;
    }
  ): Promise<{ success: boolean; txHash?: string; error?: string }> {
    try {
      const tokenDecimals = options?.tokenDecimals ?? 6;
      const lane: ExecutionLane = options?.lane ?? ((process.env.EXECUTION_LANE as ExecutionLane) || 'balanced');

      this.log('info', `[Executor] BUY ${mint} | ${amountSol} SOL | ${strategy} | lane=${lane}`);
      const slippageBps = await this.calculateDynamicSlippage(mint, lane);
      const tradeId = uuidv4();
      const poolType: 'pump' | 'raydium' = globalCache.tokenInfo.get(mint)?.pool === 'raydium' ? 'raydium' : 'pump';
      let txHash: string;
      let amountTokensRaw = 0n;
      let entryPriceUsd = 0;

      if (walletManager.isPaperTrading) {
        txHash = `paper_${tradeId.slice(0, 8)}`;
        const mkt = await dexScreenerClient.getTokenData(mint).catch(() => null);
        entryPriceUsd = mkt?.priceUsd ?? 0;
        const solPrice = await this.getSolPrice();
        if (entryPriceUsd > 0) {
          amountTokensRaw = BigInt(Math.floor((amountSol * solPrice / entryPriceUsd) * (10 ** tokenDecimals)));
        } else {
          // Fallback: użyj estymaty z PumpPortal cache (nowe tokeny nie mają jeszcze DexScreener)
          const cached = globalCache.tokenInfo.get(mint) as any;
          if (cached?.priceInSol && cached.priceInSol > 0) {
            entryPriceUsd = cached.priceInSol * solPrice;
            amountTokensRaw = BigInt(Math.floor((amountSol / cached.priceInSol) * (10 ** tokenDecimals)));
          } else {
            // Ostatni resort: estymuj na podstawie typowej ceny nowego tokena pump.fun (~30k MC)
            const fallbackPriceSol = 0.00000003; // ~30k MC / 1B supply
            entryPriceUsd = fallbackPriceSol * solPrice;
            amountTokensRaw = BigInt(Math.floor((amountSol / fallbackPriceSol) * (10 ** tokenDecimals)));
          }
        }
        // Odejmij SOL z paper balance
        walletManager.adjustPaperBalance(-amountSol);
        this.log('info', `[Paper] BUY sim: ~${TokenMath.toUiAmount(amountTokensRaw, tokenDecimals).toFixed(0)} tokenów @ $${entryPriceUsd.toFixed(10)} | SOL bal: ${walletManager.getPaperBalance().toFixed(4)}`);
      } else {
        const r = poolType === 'raydium'
          ? await this.jupiterBuy(mint, amountSol, slippageBps)
          : await this.pumpBuy(mint, amountSol, slippageBps, lane);
        txHash = r.txHash;
        amountTokensRaw = r.amountTokensRaw;
        const mkt = await dexScreenerClient.getTokenData(mint).catch(() => null);
        entryPriceUsd = mkt?.priceUsd ?? 0;
      }

      await db.insert(trades).values({
        id: tradeId,
        tokenMint: mint,
        action: 'BUY',
        amountSol,
        amountTokensRaw: amountTokensRaw.toString(),
        priceEntry: entryPriceUsd,
        status: 'OPEN',
        strategy,
        entryTime: Math.floor(Date.now() / 1000),
        txHashBuy: txHash,
        slippageUsed: slippageBps / 100,
        tokenDecimals
      });

      this.openPositions.set(mint, {
        tradeId, mint, entryPriceUsd, amountSol,
        amountTokensRaw, tokenDecimals,
        athPriceUsd: entryPriceUsd,
        soldPercent: 0, strategy, lane,
        pool: poolType,
        entryTimestamp: Date.now()
      });

      if (typeof options?.signalCreatedAtMs === 'number' && options.signalCreatedAtMs > 0) {
        const signalToFillMs = Date.now() - options.signalCreatedAtMs;
        this.log('info', `[Telemetry] signal_to_fill_ms=${signalToFillMs} | mint=${mint} | lane=${lane}`);
      }

      this.log('info', `[Executor] BUY OK: ${txHash}`);
      return { success: true, txHash };
    } catch (err: any) {
      this.log('error', `[Executor] BUY nieudany ${mint}: ${err.message}`);
      return { success: false, error: err.message };
    }
  }

  // ══════════════════════════════════════════════════════════
  // SELL
  // ══════════════════════════════════════════════════════════
  public async executeSell(
    mint: string,
    percentToSell: number,
    reason: string
  ): Promise<{ success: boolean; txHash?: string; pnlSol?: number }> {
    const pos = this.openPositions.get(mint);
    if (!pos) return { success: false };

    try {
      const actualPct = Math.min(percentToSell, 100 - pos.soldPercent);
      if (actualPct <= 0) return { success: false };

      const fraction = actualPct / 100;
      const rawToSell = BigInt(Math.floor(Number(pos.amountTokensRaw) * fraction));
      const slippageBps = await this.calculateDynamicSlippage(mint, pos.lane ?? 'balanced');

      this.log('info', `[Executor] SELL ${actualPct}% ${mint} | ${reason}`);

      let txHash: string;
      let receivedSol = 0;

      if (walletManager.isPaperTrading) {
        txHash = `paper_sell_${uuidv4().slice(0, 8)}`;
        const mkt = await dexScreenerClient.getTokenData(mint).catch(() => null);
        const price = mkt?.priceUsd ?? pos.entryPriceUsd;
        const solPrice = await this.getSolPrice();
        receivedSol = (TokenMath.toUiAmount(rawToSell, pos.tokenDecimals) * price) / solPrice;
        // Dodaj SOL do paper balance
        walletManager.adjustPaperBalance(receivedSol);
      } else {
        const r = pos.pool === 'raydium'
          ? await this.jupiterSell(mint, rawToSell, pos.tokenDecimals, slippageBps)
          : await this.pumpSell(mint, rawToSell, pos.tokenDecimals, slippageBps, pos.lane ?? 'balanced');
        txHash = r.txHash;
        receivedSol = r.receivedSol;
      }

      const soldSolBasis = pos.amountSol * fraction;
      const pnlSol = receivedSol - soldSolBasis;
      const pnlPct = soldSolBasis > 0 ? (pnlSol / soldSolBasis) * 100 : 0;

      pos.soldPercent += actualPct;
      const isClosed = pos.soldPercent >= 100;

      await db.update(trades)
        .set({
          status: isClosed ? 'CLOSED' : 'OPEN',
          priceExit: isClosed ? (receivedSol > 0 && rawToSell > 0n ? receivedSol / TokenMath.toUiAmount(rawToSell, pos.tokenDecimals) : 0) : undefined,
          pnlSol: isClosed ? pnlSol : undefined,
          pnlPercent: isClosed ? pnlPct : undefined,
          exitTime: isClosed ? Math.floor(Date.now() / 1000) : undefined,
          txHashSell: txHash
        })
        .where(eq(trades.id, pos.tradeId));

      if (isClosed) {
        this.openPositions.delete(mint);
        this.log('info', `[Executor] ✅ ZAMKNIĘTO: ${mint} | PnL: ${pnlSol >= 0 ? '+' : ''}${pnlSol.toFixed(4)} SOL (${pnlPct.toFixed(1)}%)`);
      } else {
        this.openPositions.set(mint, pos);
      }

      return { success: true, txHash, pnlSol };
    } catch (err: any) {
      this.log('error', `[Executor] SELL nieudany ${mint}: ${err.message}`);
      return { success: false };
    }
  }

  // ══════════════════════════════════════════════════════════
  // Monitor pętla — stop-loss, trailing stop, laddered exit
  // ══════════════════════════════════════════════════════════
  private async monitorAllPositions(): Promise<void> {
    if (this.openPositions.size === 0) return;

    for (const [mint, pos] of this.openPositions) {
      try {
        const mkt = await dexScreenerClient.getTokenData(mint).catch(() => null);
        if (!mkt || mkt.priceUsd <= 0) continue;

        const price = mkt.priceUsd;
        if (price > pos.athPriceUsd) {
          pos.athPriceUsd = price;
          this.openPositions.set(mint, pos);
        }

        const multiple = pos.entryPriceUsd > 0 ? price / pos.entryPriceUsd : 1;
        const drawdownEntry = pos.entryPriceUsd > 0 ? ((pos.entryPriceUsd - price) / pos.entryPriceUsd) * 100 : 0;
        const drawdownAth   = pos.athPriceUsd  > 0 ? ((pos.athPriceUsd  - price) / pos.athPriceUsd)  * 100 : 0;

        // Hard Stop-Loss
        if (drawdownEntry >= STOP_LOSS_PERCENT) {
          this.log('warn', `[Monitor] ⛔ STOP-LOSS ${mint}: -${drawdownEntry.toFixed(1)}% od wejścia`);
          await this.executeSell(mint, 100 - pos.soldPercent, `Stop-loss -${drawdownEntry.toFixed(1)}%`);
          continue;
        }

        // FREE MOONBAG RULE: przy 2x realizujemy 50% pozycji (odzyskanie kapitału)
        if (multiple >= 2.0 && pos.soldPercent < 50) {
          const toSell = 50 - pos.soldPercent;
          this.log('info', `[Monitor] 🌙 FREE MOONBAG ${mint}: ${multiple.toFixed(2)}x -> realizacja ${toSell.toFixed(1)}%`);
          await this.executeSell(mint, toSell, `FreeMoonbag 2x (${multiple.toFixed(2)}x)`);
          continue;
        }

        // Trailing Stop (po 1.3x)
        if (multiple >= 1.3 && drawdownAth >= TRAILING_STOP_PERCENT) {
          this.log('warn', `[Monitor] 📉 TRAILING STOP ${mint}: -${drawdownAth.toFixed(1)}% od ATH`);
          await this.executeSell(mint, 100 - pos.soldPercent, `Trailing stop -${drawdownAth.toFixed(1)}%`);
          continue;
        }

        // ─── TIME-BASED EXIT ─────────────────────────────────────
        const holdTimeMs = Date.now() - pos.entryTimestamp;
        const profitPct = pos.entryPriceUsd > 0 ? ((price - pos.entryPriceUsd) / pos.entryPriceUsd) * 100 : 0;

        // 5 min z < 5% profit → zamknij
        if (holdTimeMs >= TIME_STOP_PROFIT_MS && profitPct < TIME_STOP_MIN_PROFIT) {
          this.log('warn', `[Monitor] ⏰ TIME STOP ${mint}: ${(holdTimeMs/60000).toFixed(1)}min z only ${profitPct.toFixed(1)}% profit`);
          await this.executeSell(mint, 100 - pos.soldPercent, `Time stop: ${(holdTimeMs/60000).toFixed(1)}min, ${profitPct.toFixed(1)}% profit`);
          continue;
        }

        // 10 min → force close
        if (holdTimeMs >= TIME_STOP_FORCE_MS) {
          this.log('warn', `[Monitor] ⏰ FORCE CLOSE ${mint}: ${(holdTimeMs/60000).toFixed(1)}min hold time`);
          await this.executeSell(mint, 100 - pos.soldPercent, `Force close: ${(holdTimeMs/60000).toFixed(1)}min`);
          continue;
        }

        // Laddered Exit (30/30/40 split)
        const SOLD_BEFORE_THRESHOLDS = [0, 30, 60]; // cumulative sold% before each step
        for (let i = 0; i < LADDERED_EXIT.length; i++) {
          const step = LADDERED_EXIT[i];
          if (pos.soldPercent <= SOLD_BEFORE_THRESHOLDS[i] && multiple >= step.triggerMultiple) {
            this.log('info', `[Monitor] 🎯 TAKE-PROFIT ${step.triggerMultiple}x ${mint} | Sprzedaję ${step.percentToSell}%`);
            await this.executeSell(mint, step.percentToSell, `Take-profit ${step.triggerMultiple}x`);
            break;
          }
        }
      } catch (err: any) {
        this.log('warn', `[Monitor] Błąd ${mint}: ${err.message}`);
      }
    }
  }

  // ══════════════════════════════════════════════════════════
  // Jupiter API (Dla graduated tokens na Raydium)
  // ══════════════════════════════════════════════════════════
  private async jupiterBuy(
    mint: string, amountSol: number, slippageBps: number
  ): Promise<{ txHash: string; amountTokensRaw: bigint }> {
    const amountLamports = BigInt(Math.floor(amountSol * 1e9));
    
    // 1. Zdobądź wycenę z Jupiter
    const orderData = await jupiterClient.getOrder({
      inputMint: WSOL_MINT,
      outputMint: mint,
      amountLamports,
      slippageBps
    });
    
    if (!orderData?.swapTransaction) {
      throw new Error(`Brak swapTransaction w odpowiedzi Jupitera.`);
    }

    // 2. Ultra zwraca base64, dekodujemy transakcje, podpisujemy
    const txBuf = Buffer.from(orderData.swapTransaction, 'base64');
    const tx = VersionedTransaction.deserialize(txBuf);
    tx.sign([walletManager.getKeypair()]);
    
    // 3. Ultra robi za nas "execute" (wysyła na chain z wbudowanym routingiem MEV)
    const result = await jupiterClient.executeOrder({
      signedTransaction: Buffer.from(tx.serialize()).toString('base64')
    });
    
    if (!result?.txid) {
      throw new Error(`Błąd wysyłki Jupiter Ultra: Brak txid.`);
    }

    // Pobierz nową wartość tokenów na portfelu żeby zobaczyć ile przyszło
    const conn = rpcPool.getConnection('read');
    const accts = await conn.getTokenAccountsByOwner(walletManager.publicKey, { mint: new PublicKey(mint) });
    let amountTokensRaw = 0n;
    if (accts.value.length > 0) {
      const bal = await conn.getTokenAccountBalance(accts.value[0].pubkey);
      amountTokensRaw = BigInt(bal.value.amount);
    }
    
    return { txHash: result.txid, amountTokensRaw };
  }

  private async jupiterSell(
    mint: string, rawAmount: bigint, decimals: number, slippageBps: number
  ): Promise<{ txHash: string; receivedSol: number }> {
    
    // Pobieramy balance SOL przed, żeby ocenić ile odebraliśmy netto
    const conn = rpcPool.getConnection('read');
    const solBefore = await conn.getBalance(walletManager.publicKey);

    const orderData = await jupiterClient.getOrder({
      inputMint: mint,
      outputMint: WSOL_MINT,
      amountLamports: rawAmount,
      slippageBps
    });
    
    if (!orderData?.swapTransaction) {
      throw new Error(`Brak swapTransaction w odpowiedzi Jupitera.`);
    }

    const txBuf = Buffer.from(orderData.swapTransaction, 'base64');
    const tx = VersionedTransaction.deserialize(txBuf);
    tx.sign([walletManager.getKeypair()]);
    
    const result = await jupiterClient.executeOrder({
      signedTransaction: Buffer.from(tx.serialize()).toString('base64')
    });
    
    if (!result?.txid) {
      throw new Error(`Błąd wysyłki Jupiter Ultra: Brak txid.`);
    }

    const solAfter = await conn.getBalance(walletManager.publicKey);
    return { txHash: result.txid, receivedSol: Math.max(0, (solAfter - solBefore) / 1e9) };
  }

  // ══════════════════════════════════════════════════════════
  // PumpPortal trade-local API
  // ══════════════════════════════════════════════════════════
  private async pumpBuy(
    mint: string, amountSol: number, slippageBps: number, lane: ExecutionLane
  ): Promise<{ txHash: string; amountTokensRaw: bigint }> {
    const priorityFeeLamports = await this.getDynamicPriorityFeeLamports(lane);

    const resp = await fetch('https://pumpportal.fun/api/trade-local', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        publicKey: walletManager.publicKey.toBase58(),
        action: 'buy', mint,
        amount: amountSol,
        denominatedInSol: 'true',
        slippage: slippageBps / 100,
        priorityFee: priorityFeeLamports / 1e9,
        pool: 'pump'
      })
    });
    if (!resp.ok) throw new Error(`PumpPortal BUY: ${resp.status} ${resp.statusText}`);

    const tx = VersionedTransaction.deserialize(Buffer.from(await resp.arrayBuffer()));
    tx.sign([walletManager.getKeypair()]);
    const txHash = await this.executeWithRetry(tx);

    const conn = rpcPool.getConnection('read');
    const accts = await conn.getTokenAccountsByOwner(walletManager.publicKey, { mint: new PublicKey(mint) });
    let amountTokensRaw = 0n;
    if (accts.value.length > 0) {
      const bal = await conn.getTokenAccountBalance(accts.value[0].pubkey);
      amountTokensRaw = BigInt(bal.value.amount);
    }
    return { txHash, amountTokensRaw };
  }

  private async pumpSell(
    mint: string, rawAmount: bigint, decimals: number, slippageBps: number, lane: ExecutionLane
  ): Promise<{ txHash: string; receivedSol: number }> {
    const priorityFeeLamports = await this.getDynamicPriorityFeeLamports(lane);

    const resp = await fetch('https://pumpportal.fun/api/trade-local', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        publicKey: walletManager.publicKey.toBase58(),
        action: 'sell', mint,
        amount: TokenMath.toUiAmount(rawAmount, decimals),
        denominatedInSol: 'false',
        slippage: slippageBps / 100,
        priorityFee: priorityFeeLamports / 1e9,
        pool: 'pump'
      })
    });
    if (!resp.ok) throw new Error(`PumpPortal SELL: ${resp.status} ${resp.statusText}`);

    const conn = rpcPool.getConnection('read');
    const solBefore = await conn.getBalance(walletManager.publicKey);

    const tx = VersionedTransaction.deserialize(Buffer.from(await resp.arrayBuffer()));
    tx.sign([walletManager.getKeypair()]);
    const txHash = await this.executeWithRetry(tx);

    const solAfter = await conn.getBalance(walletManager.publicKey);
    return { txHash, receivedSol: Math.max(0, (solAfter - solBefore) / 1e9) };
  }

  // ══════════════════════════════════════════════════════════
  // Compute Units Precision (SECRET #3) & Priority Fee
  // ══════════════════════════════════════════════════════════
  private async optimizeTransaction(tx: VersionedTransaction): Promise<VersionedTransaction> {
    try {
      const conn = rpcPool.getConnection('simulate');
      const sim = await conn.simulateTransaction(tx, { replaceRecentBlockhash: true, commitment: 'processed' });
      
      const actualCU = sim.value.unitsConsumed || 200000;
      const optimalCU = Math.ceil(actualCU * 1.15); // +15% buforu
      
      // Helius oferuje `getPriorityFeeEstimate`, tu uproszczona wersja bez wołania API zewnętrznego, 
      // bazująca na eskalacji w TxRetryEngine
      this.log('info', `[Executor] Optymalizacja CU: ${actualCU} -> Limit ${optimalCU}`);
      
      // Uwaga: W V0 transakcji nie można zmutować CU bez odbudowania Message.
      // PumpPortal robi to za nas po stronie swojego serwera (zwracając TX).
      // Zostawiamy oryginalną jeśli zależy nam tylko na podglądzie.
      // W wersji produkcyjnej, przy budowaniu własnych TX dla Raydium przez custom kod, tutaj wstawiamy instrukcję `ComputeBudgetProgram.setComputeUnitLimit`.
      
      return tx;
    } catch {
      return tx;
    }
  }

  // ══════════════════════════════════════════════════════════
  // TxRetryEngine — 4 próby z eskalacją fee
  // ══════════════════════════════════════════════════════════
  private async executeWithRetry(tx: VersionedTransaction): Promise<string> {
    let lastError: Error | undefined;
    const optimizedTx = await this.optimizeTransaction(tx);

    for (let i = 0; i < PRIORITY_FEE_LEVELS.length; i++) {
      try {
        const isLastAttempt = i === PRIORITY_FEE_LEVELS.length - 1;
        
        if (isLastAttempt) {
          this.log('info', `[TxRetry] Próba ${i + 1}/${PRIORITY_FEE_LEVELS.length} | JITO BUNDLE (MEV Protection)`);
          
          // Używamy Jito do ostatniej próby (zakłada że tx ma dodany tip, ale my polegamy na jitoClient który 
          // domyślnie po prostu wyśle bundle. Uwaga: W pełnej implementacji musimy wstrzyknąć instrukcję transferu tipu
          // do transakcji przed jej podpisaniem. Tutaj robimy 'best effort' sendBundle).
          const sig = await jitoClient.sendBundle(optimizedTx);
          this.log('info', `[TxRetry] ✅ Jito Bundle Sent: ${sig}`);
          return sig;
          
        } else {
          const conn = rpcPool.getConnection('sendTx');
          this.log('info', `[TxRetry] Próba ${i + 1}/${PRIORITY_FEE_LEVELS.length} | fee: ${PRIORITY_FEE_LEVELS[i]} lam`);

          const sig = await conn.sendTransaction(optimizedTx, { skipPreflight: true, maxRetries: 0 });
          const conf = await conn.confirmTransaction(sig, 'confirmed');
          if (conf.value.err) throw new Error(`TX on-chain error: ${JSON.stringify(conf.value.err)}`);

          this.log('info', `[TxRetry] ✅ Sig: ${sig}`);
          return sig;
        }
      } catch (err: any) {
        lastError = err;
        this.log('warn', `[TxRetry] Próba ${i + 1} nieudana: ${err.message}`);
        if (i < PRIORITY_FEE_LEVELS.length - 1) await new Promise(r => setTimeout(r, 800 * (i + 1)));
      }
    }
    throw new Error(`[TxRetryEngine] Wszystkie próby nieudane. ${lastError?.message}`);
  }

  private async getDynamicPriorityFeeLamports(lane: ExecutionLane = 'balanced'): Promise<number> {
    try {
      const conn = rpcPool.getConnection('read');
      const fees = await conn.getRecentPrioritizationFees();
      if (!fees || fees.length === 0) {
        return PRIORITY_FEE_LEVELS[0];
      }

      const sorted = fees
        .map((f) => f.prioritizationFee)
        .filter((f) => Number.isFinite(f) && f > 0)
        .sort((a, b) => a - b);

      if (sorted.length === 0) {
        return PRIORITY_FEE_LEVELS[0];
      }

      const p75 = sorted[Math.floor(sorted.length * 0.75)] ?? PRIORITY_FEE_LEVELS[0];
      const laneMultiplier = lane === 'ultra_fast' ? 1.4 : lane === 'safe' ? 0.8 : 1.0;
      const adjusted = Math.floor(p75 * laneMultiplier);
      return Math.max(PRIORITY_FEE_LEVELS[0], adjusted);
    } catch {
      return PRIORITY_FEE_LEVELS[0];
    }
  }

  // ══════════════════════════════════════════════════════════
  // Dynamic Slippage — na podstawie realnej płynności
  // ══════════════════════════════════════════════════════════
  private async calculateDynamicSlippage(mint: string, lane: ExecutionLane = 'balanced'): Promise<number> {
    try {
      const mkt = await dexScreenerClient.getTokenData(mint);
      if (!mkt) return 2500;
      const liq = mkt.liquidityUsd;
      let base = 2500;
      if (liq > 100_000) base = 200;
      else if (liq > 25_000)  base = 500;
      else if (liq > 5_000)   base = 1000;
      else if (liq > 2_500)   base = 2000;

      if (lane === 'ultra_fast') return Math.min(5000, Math.floor(base * 1.3));
      if (lane === 'safe') return Math.max(100, Math.floor(base * 0.85));
      return base;
    } catch {
      return 1500;
    }
  }

  // ══════════════════════════════════════════════════════════
  // Dynamic SOL Price (DexScreener WSOL pair)
  // ══════════════════════════════════════════════════════════
  private async fetchSolPrice(): Promise<void> {
    try {
      const resp = await fetch('https://api.dexscreener.com/latest/dex/tokens/So11111111111111111111111111111111111111112');
      if (!resp.ok) return;
      const data = await resp.json() as any;
      const usdcPair = data?.pairs?.find((p: any) => p.chainId === 'solana' && p.quoteToken?.symbol === 'USDC');
      if (usdcPair?.priceUsd) {
        cachedSolPriceUsd = parseFloat(usdcPair.priceUsd);
        lastSolPriceFetch = Date.now();
        this.log('info', `[Executor] SOL price: $${cachedSolPriceUsd.toFixed(2)}`);
      }
    } catch {
      // keep cached
    }
  }

  private async getSolPrice(): Promise<number> {
    // Refresh co 60s
    if (Date.now() - lastSolPriceFetch > 60_000) {
      await this.fetchSolPrice();
    }
    return cachedSolPriceUsd;
  }

  // ══════════════════════════════════════════════════════════
  // State Recovery — wznów monitoring po restarcie
  // ══════════════════════════════════════════════════════════
  public resumeMonitoring(trade: {
    id: string; tokenMint: string; priceEntry: number; amountSol: number;
    amountTokensRaw: string; tokenDecimals: number; strategy: string;
  }): void {
    if (this.openPositions.has(trade.tokenMint)) return;
    
    const poolType: 'pump' | 'raydium' = globalCache.tokenInfo.get(trade.tokenMint)?.pool === 'raydium' ? 'raydium' : 'pump';

    this.openPositions.set(trade.tokenMint, {
      tradeId: trade.id,
      mint: trade.tokenMint,
      entryPriceUsd: trade.priceEntry,
      amountSol: trade.amountSol,
      amountTokensRaw: BigInt(trade.amountTokensRaw),
      tokenDecimals: trade.tokenDecimals,
      athPriceUsd: trade.priceEntry,
      soldPercent: 0,
      strategy: trade.strategy,
      lane: 'balanced',
      pool: poolType,
      entryTimestamp: Date.now() // Recovery: traktujemy jako świeżą pozycję
    });
    this.log('info', `[Executor] Wznowiono monitoring: ${trade.tokenMint} (${poolType})`);
  }

  public get activePositionCount(): number {
    return this.openPositions.size;
  }
}
