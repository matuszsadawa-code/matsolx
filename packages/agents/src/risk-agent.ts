import { BaseAgent } from './base-agent.js';
import { db, tokenBlacklist, trades, tokenMetadata } from '@slolana/db';
import { eq, and, gte } from 'drizzle-orm';
import { dexScreenerClient, pumpPortalClient } from '@slolana/data';
import { rpcPool, walletManager } from '@slolana/core';
import { PublicKey, Transaction, VersionedTransaction } from '@solana/web3.js';
import type { TokenMarketData, TokenTradeEvent } from '@slolana/core';

// =============================================================
// SLOLANA — Risk Agent (Gatekeeper, Blacklist, Anti-FOMO, Circuit Breaker)
// =============================================================

export class RiskAgent extends BaseAgent {
  // ─── Limity portfela ───────────────────────────────────────
  private readonly MAX_OPEN_POSITIONS = parseInt(process.env.MAX_OPEN_POSITIONS || '5');
  private readonly MAX_EXPOSURE_PERCENT = 50;
  private readonly MAX_PRICE_IMPACT_PERCENT = 15;
  private readonly MAX_TRADE_SOL = parseFloat(process.env.MAX_TRADE_SOL || '0.1');

  // ─── Anti-FOMO filtry ──────────────────────────────────────
  private readonly MAX_TOKEN_FDV_USD = parseFloat(process.env.MAX_TOKEN_FDV_USD || '5000000');
  private readonly MAX_TOKEN_AGE_MINUTES = parseFloat(process.env.MAX_TOKEN_AGE_MINUTES || '10');
  private readonly MIN_LIQUIDITY_USD = 2500;
  private readonly MAX_TOP_HOLDERS_PERCENT = parseFloat(process.env.MAX_TOP_HOLDERS_PERCENT || '15');

  // ─── Circuit Breaker (Daily Loss Limit) ────────────────────
  private readonly DAILY_LOSS_LIMIT_PERCENT = parseFloat(process.env.DAILY_LOSS_LIMIT_PERCENT || '10');
  private circuitBreakerTripped = false;
  private dailyLossCheckTimer?: NodeJS.Timeout;

  // ─── Dev Sell Monitor cache ────────────────────────────────
  // mint -> devWallet
  private activePositionDevWallets: Map<string, string> = new Map();

  constructor() {
    super('Risk');
  }

  private async checkTopHoldersConcentration(mint: string): Promise<{
    passed: boolean;
    top10Percent: number;
    reason: string;
  }> {
    try {
      const conn = rpcPool.getConnection('read');
      const largest = await conn.getTokenLargestAccounts(new PublicKey(mint));
      const top10 = largest.value.slice(0, 10);

      // Uwaga: to proxy. Bez jawnego oznaczenia LP account zaniżenie/zawyżenie może wystąpić.
      const top10Ui = top10.reduce((acc, row) => acc + (row.uiAmount ?? 0), 0);
      const totalUi = largest.value.reduce((acc, row) => acc + (row.uiAmount ?? 0), 0);
      if (totalUi <= 0) {
        return { passed: true, top10Percent: 0, reason: 'Brak danych holderów (skip).' };
      }

      const top10Percent = (top10Ui / totalUi) * 100;
      if (top10Percent > this.MAX_TOP_HOLDERS_PERCENT) {
        return {
          passed: false,
          top10Percent,
          reason: `Anti-Rug: koncentracja top10 holders ${top10Percent.toFixed(1)}% > ${this.MAX_TOP_HOLDERS_PERCENT}%`
        };
      }

      return {
        passed: true,
        top10Percent,
        reason: `Top10 concentration OK (${top10Percent.toFixed(1)}%)`
      };
    } catch (err: any) {
      this.log('warn', `[AntiRug] Holder concentration check failed for ${mint}: ${err.message}`);
      return { passed: true, top10Percent: 0, reason: 'Holder check unavailable (skip).' };
    }
  }

  protected async onStart(): Promise<void> {
    pumpPortalClient.on('trade:account', this._devSellHandler);
    pumpPortalClient.on('trade:token', this._devSellHandler);

    // Ładuj otwarte pozycje do cache dev walletów
    await this.refreshDevWalletCache();

    // Sprawdzaj dzienny limit strat co 60s
    this.dailyLossCheckTimer = setInterval(() => this.checkDailyLossLimit(), 60_000);
    await this.checkDailyLossLimit(); // Natychmiast przy starcie
  }

  protected async onStop(): Promise<void> {
    pumpPortalClient.removeListener('trade:account', this._devSellHandler);
    pumpPortalClient.removeListener('trade:token', this._devSellHandler);
    if (this.dailyLossCheckTimer) clearInterval(this.dailyLossCheckTimer);
  }

  // ─── Publiczne API dla DevSell callback ────────────────────
  private _devSellHandler = (trade: TokenTradeEvent) => this.handleDevSellMonitor(trade);

  // ═══════════════════════════════════════════════════════════
  // Główna bramka oceny: ZANIM trade idzie do Executora
  // ═══════════════════════════════════════════════════════════
  public async evaluateTrade(
    mint: string,
    plannedAmountSol: number
  ): Promise<{ passed: boolean; score: number; reason: string }> {
    try {
      // 0. Circuit Breaker — daily loss limit
      if (this.circuitBreakerTripped) {
        return { passed: false, score: 0.0, reason: `⛔ CIRCUIT BREAKER: Daily loss limit (${this.DAILY_LOSS_LIMIT_PERCENT}%) exceeded. Trading halted until tomorrow.` };
      }

      // 1. Blacklista
      const isBlacklisted = await this.checkBlacklist(mint);
      if (isBlacklisted) {
        return { passed: false, score: 0.0, reason: `Token ${mint} jest na BLACKLIŚCIE.` };
      }

      // 2. Limity portfela
      const { currentOpen, currentExposure } = await this.getPortfolioState();
      if (currentOpen >= this.MAX_OPEN_POSITIONS) {
        return { passed: false, score: 0.5, reason: `Max otwartych pozycji osiągnięty (${this.MAX_OPEN_POSITIONS}).` };
      }

      const walletBalanceSol = await walletManager.getBalanceSol();
      const maxExposureSol = walletBalanceSol * (this.MAX_EXPOSURE_PERCENT / 100);
      
      // Paper trading: pomijamy check ekspozycji (virtual balance zarządzany przez WalletManager)
      if (walletManager.isPaperTrading) {
        // W paper trading sprawdzamy tylko czy paper balance > 0
        if (walletBalanceSol < plannedAmountSol) {
          return { passed: false, score: 0.5, reason: `[Paper] Niewystarczający virtual balance: ${walletBalanceSol.toFixed(3)} SOL < ${plannedAmountSol} SOL.` };
        }
      } else if (currentExposure + plannedAmountSol > maxExposureSol) {
        return { passed: false, score: 0.5, reason: `Limit ekspozycji portfela przekroczony. Aktualna: ${currentExposure.toFixed(3)} SOL, Max: ${maxExposureSol.toFixed(3)} SOL.` };
      }

      // 3. Anti-FOMO filtry (DexScreener — może zwrócić null dla nowych tokenów)
      const tokenData = await dexScreenerClient.getTokenData(mint).catch(() => null);
      if (tokenData) {
        const antiFomoResult = this.checkAntiFomo(tokenData, plannedAmountSol);
        if (!antiFomoResult.passed) return antiFomoResult;
      }

      // 3b. Anti-Rug v2: koncentracja top holders
      const holderConcentration = await this.checkTopHoldersConcentration(mint);
      if (!holderConcentration.passed) {
        await this.addToBlacklist(mint, 'holder_concentration', {
          top10Percent: holderConcentration.top10Percent,
          threshold: this.MAX_TOP_HOLDERS_PERCENT
        });
        return {
          passed: false,
          score: 0.0,
          reason: holderConcentration.reason
        };
      }

      // 4. Honeypot simulation (próbujemy symulować sell TX)
      const honeypotResult = await this.simulateHoneypotCheck(mint);
      if (!honeypotResult.passed) {
        await this.addToBlacklist(mint, 'honeypot', { simulateFailed: true });
        return honeypotResult;
      }

      return { passed: true, score: 0.9, reason: 'Wszystkie testy ryzyka zaliczone.' };

    } catch (err: any) {
      this.log('error', `Ocena ryzyka nieudana dla ${mint}: ${err.message}`);
      return { passed: false, score: 0.0, reason: `Błąd wewnętrzny oceny ryzyka: ${err.message}` };
    }
  }

  // ═══════════════════════════════════════════════════════════
  // Anti-FOMO: FDV, wiek, płynność minimalna
  // ═══════════════════════════════════════════════════════════
  private checkAntiFomo(
    tokenData: TokenMarketData,
    plannedAmountSol: number
  ): { passed: boolean; score: number; reason: string } {
    // Płynność minimalna
    if (tokenData.liquidityUsd < this.MIN_LIQUIDITY_USD) {
      return { passed: false, score: 0.1, reason: `Zbyt niska płynność: $${tokenData.liquidityUsd.toFixed(0)} < $${this.MIN_LIQUIDITY_USD}` };
    }

    // FDV limit (Anti-FOMO: nie kupuj na górkach)
    if (tokenData.fdvUsd > this.MAX_TOKEN_FDV_USD) {
      return { passed: false, score: 0.2, reason: `FDV zbyt wysoki: $${(tokenData.fdvUsd / 1000).toFixed(0)}k > $${(this.MAX_TOKEN_FDV_USD / 1000).toFixed(0)}k` };
    }

    // Wiek tokenu
    if (tokenData.ageMinutes > this.MAX_TOKEN_AGE_MINUTES) {
      return { passed: false, score: 0.3, reason: `Token zbyt stary: ${tokenData.ageMinutes.toFixed(1)} min > ${this.MAX_TOKEN_AGE_MINUTES} min` };
    }

    // Price impact check
    if (tokenData.liquiditySOL > 0) {
      const estimatedImpact = (plannedAmountSol / tokenData.liquiditySOL) * 100;
      if (estimatedImpact > this.MAX_PRICE_IMPACT_PERCENT) {
        return { passed: false, score: 0.2, reason: `Zbyt wysoki price impact: ${estimatedImpact.toFixed(1)}% > ${this.MAX_PRICE_IMPACT_PERCENT}%` };
      }
    }

    return { passed: true, score: 1.0, reason: 'Anti-FOMO OK' };
  }

  // ═══════════════════════════════════════════════════════════
  // Honeypot: symulacja sprzedaży mikro-kwoty
  // ═══════════════════════════════════════════════════════════
  private async simulateHoneypotCheck(mint: string): Promise<{ passed: boolean; score: number; reason: string }> {
    if (walletManager.isPaperTrading) {
      return { passed: true, score: 1.0, reason: 'Paper trading — honeypot simulation skipped.' };
    }

    try {
      // 1. Sprawdzamy władze tokenu przed kupnem
      const conn = rpcPool.getConnection('read');
      const tokenInfo = await conn.getParsedAccountInfo(new PublicKey(mint));
      const parsedData = (tokenInfo.value?.data as any)?.parsed?.info;
      
      if (parsedData) {
        if (parsedData.freezeAuthority !== null) {
          return { passed: false, score: 0.0, reason: `Honeypot: Token ma aktywny Freeze Authority: ${parsedData.freezeAuthority}` };
        }
        if (parsedData.mintAuthority !== null) {
          return { passed: false, score: 0.0, reason: `Honeypot: Token ma aktywny Mint Authority: ${parsedData.mintAuthority}` };
        }
      }

      // 2. Symulujemy transakcję sprzedaży testowej kwoty (np 1 token) za pomocą PumpPortal / Jupiter API build
      // Używamy /api/trade-local bez wysyłania na RPC (tylko budujemy z intencją simulateTransaction)
      const resp = await fetch('https://pumpportal.fun/api/trade-local', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          publicKey: walletManager.publicKey.toBase58(),
          action: 'sell', mint,
          amount: 1, // Sprzedajemy dokładnie 1 sztukę
          denominatedInSol: 'false',
          slippage: 10,
          priorityFee: 0,
          pool: 'pump'
        })
      });

      if (!resp.ok) {
        return { passed: false, score: 0.0, reason: `Honeypot: nie udało się zbudować sell TX (${resp.status} ${resp.statusText}).` };
      }

      const txBuf = Buffer.from(await resp.arrayBuffer());
      const simConn = rpcPool.getConnection('simulate');
      let simulation: Awaited<ReturnType<typeof simConn.simulateTransaction>>;

      try {
        const versionedTx = VersionedTransaction.deserialize(txBuf);
        versionedTx.sign([walletManager.getKeypair()]);
        simulation = await simConn.simulateTransaction(versionedTx, {
          commitment: 'processed',
          replaceRecentBlockhash: true,
          sigVerify: false
        });
      } catch {
        const legacyTx = Transaction.from(txBuf);
        legacyTx.partialSign(walletManager.getKeypair());
        simulation = await (simConn.simulateTransaction as any)(legacyTx, {
          commitment: 'processed',
          replaceRecentBlockhash: true,
          sigVerify: false
        });
      }

      if (simulation.value.err) {
        return {
          passed: false,
          score: 0.0,
          reason: `Honeypot: symulacja sprzedaży nieudana (${JSON.stringify(simulation.value.err)}).`
        };
      }

      return { passed: true, score: 0.95, reason: 'Honeypot: symulacja sprzedaży i authority checks zaliczone.' };

    } catch (err: any) {
      this.log('warn', `[Honeypot] Błąd symulacji dla ${mint}: ${err.message}`);
      return { passed: false, score: 0.0, reason: `Honeypot: Symulacja RPC nieudana — ${err.message}` };
    }
  }

  // ═══════════════════════════════════════════════════════════
  // Circuit Breaker: dzienny limit strat
  // ═══════════════════════════════════════════════════════════
  private async checkDailyLossLimit(): Promise<void> {
    try {
      const dayStartMs = new Date();
      dayStartMs.setHours(0, 0, 0, 0);
      const dayStartUnix = Math.floor(dayStartMs.getTime() / 1000);

      const todayTrades = await db.select()
        .from(trades)
        .where(and(eq(trades.status, 'CLOSED'), gte(trades.exitTime as any, dayStartUnix)));

      const dailyPnl = todayTrades.reduce((acc, t) => acc + (t.pnlSol ?? 0), 0);
      const walletBalanceSol = await walletManager.getBalanceSol();

      const effectiveBalance = walletBalanceSol > 0 ? walletBalanceSol : 1.0;
      const lossPercent = dailyPnl < 0 ? Math.abs(dailyPnl / effectiveBalance) * 100 : 0;

      if (lossPercent >= this.DAILY_LOSS_LIMIT_PERCENT) {
        if (!this.circuitBreakerTripped) {
          this.circuitBreakerTripped = true;
          this.log('error', `⛔ CIRCUIT BREAKER AKTYWOWANY! Dzienna strata: ${lossPercent.toFixed(1)}% >= ${this.DAILY_LOSS_LIMIT_PERCENT}%. Trading wstrzymany.`);
          this.emitSignal('SYSTEM', 'STRONG_SELL', 1.0, 1.0, `Circuit breaker: Dzienna strata ${lossPercent.toFixed(1)}%.`, { circuitBreaker: true });
        }
      } else {
        if (this.circuitBreakerTripped) {
          this.circuitBreakerTripped = false;
          this.log('info', '[CircuitBreaker] Reset — dzienna strata poniżej limitu.');
        }
      }
    } catch (err: any) {
      this.log('warn', `[CircuitBreaker] Błąd sprawdzania limitu: ${err.message}`);
    }
  }

  // ═══════════════════════════════════════════════════════════
  // Dev Sell Monitor
  // ═══════════════════════════════════════════════════════════
  public async registerOpenPosition(mint: string, devWallet?: string): Promise<void> {
    if (devWallet) {
      this.activePositionDevWallets.set(mint, devWallet);
    }
  }

  public unregisterPosition(mint: string): void {
    this.activePositionDevWallets.delete(mint);
  }

  private async refreshDevWalletCache(): Promise<void> {
    try {
      const openTrades = await db.select().from(trades).where(eq(trades.status, 'OPEN'));
      for (const trade of openTrades) {
        const meta = await db.select().from(tokenMetadata)
          .where(eq(tokenMetadata.tokenMint, trade.tokenMint))
          .limit(1).then(r => r[0]);
        if (meta?.mintAuthority) {
          this.activePositionDevWallets.set(trade.tokenMint, meta.mintAuthority);
        }
      }
      this.log('info', `[DevSellMonitor] Cache załadowany: ${this.activePositionDevWallets.size} pozycji.`);
    } catch (err: any) {
      this.log('warn', `[DevSellMonitor] Błąd ładowania cache: ${err.message}`);
    }
  }

  private handleDevSellMonitor(trade: TokenTradeEvent): void {
    if (!this.isRunning || trade.isBuy) return;

    const devWallet = this.activePositionDevWallets.get(trade.mint);
    if (!devWallet) return;

    if (trade.wallet === devWallet) {
      this.log('warn', `[DevSellMonitor] 🚨 DEV SELL WYKRYTY: ${trade.mint} | Dev: ${devWallet} | ${trade.solAmount} SOL`);
      this.emitSignal(
        trade.mint,
        'STRONG_SELL',
        1.0,
        1.0,
        `DEV SELL: Dev wallet ${devWallet.slice(0, 8)}... sprzedał ${trade.solAmount.toFixed(3)} SOL. Natychmiastowe wyjście!`,
        { devWallet, solAmount: trade.solAmount, txHash: trade.txHash }
      );
    }
  }

  // ═══════════════════════════════════════════════════════════
  // Helpers
  // ═══════════════════════════════════════════════════════════
  private async checkBlacklist(mint: string): Promise<boolean> {
    const record = await db.select().from(tokenBlacklist)
      .where(eq(tokenBlacklist.tokenMint, mint)).limit(1).then(r => r[0]);
    return !!record;
  }

  public async addToBlacklist(mint: string, reason: string, meta?: Record<string, any>): Promise<void> {
    try {
      await db.insert(tokenBlacklist).values({
        id: crypto.randomUUID(),
        tokenMint: mint,
        reason,
        detectedBy: this.name,
        metadataJson: meta ? JSON.stringify(meta) : null
      });
      this.unregisterPosition(mint);
      this.log('warn', `[Blacklist] Dodano ${mint} (powód: ${reason})`);
    } catch (_) {}
  }

  private async getPortfolioState(): Promise<{ currentOpen: number; currentExposure: number }> {
    const openTrades = await db.select().from(trades).where(eq(trades.status, 'OPEN'));
    const currentExposure = openTrades.reduce((acc, t) => acc + t.amountSol, 0);
    return { currentOpen: openTrades.length, currentExposure };
  }

  public get isCircuitBreakerActive(): boolean {
    return this.circuitBreakerTripped;
  }
}
