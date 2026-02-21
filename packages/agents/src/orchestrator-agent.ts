import { BaseAgent } from './base-agent.js';
import type { AgentSignal, OrchestratorDecision } from '@slolana/core';
import { db, signals as dbSignals, agentWeights, agentWeightOverrides } from '@slolana/db';
import { v4 as uuidv4 } from 'uuid';
import { TtlCache } from '@slolana/core';
import { RiskAgent } from './risk-agent.js';
import { ExecutorAgent } from './executor-agent.js';
import { TechnicalAgent } from './technical-agent.js';
import { desc } from 'drizzle-orm';

// =============================================================
// SLOLANA — Orchestrator Agent (Decision Engine & Throttle)
// =============================================================

// Minimalny typ potrzebny do resumeMonitoring
type RecoverableTrade = {
  id: string; tokenMint: string; priceEntry: number; amountSol: number;
  amountTokensRaw: string; tokenDecimals: number; strategy: string;
};

export class OrchestratorAgent extends BaseAgent {
  private activeSignals: TtlCache<string, AgentSignal[]>;

  private riskAgent: RiskAgent;
  private executorAgent: ExecutorAgent;
  private technicalAgent?: TechnicalAgent;

  private decisionQueue: OrchestratorDecision[] = [];
  private isExecuting = false;
  private readonly MIN_INTERVAL_MS = 1000;
  private readonly STALE_DECISION_TTL_MS = 15000;
  private readonly MAX_QUEUE_SIZE = 10;
  private readonly MAX_TRADE_SOL = parseFloat(process.env.MAX_TRADE_SOL || '0.1');
  private weightsCache: Record<string, number> | null = null;
  private lastWeightsLoad = 0;

  constructor(
    riskAgent: RiskAgent,
    executorAgent: ExecutorAgent,
    technicalAgent?: TechnicalAgent
  ) {
    super('Orchestrator');
    this.activeSignals = new TtlCache(15000, 5000);
    this.riskAgent = riskAgent;
    this.executorAgent = executorAgent;
    this.technicalAgent = technicalAgent;
  }

  private async getScoreWeights(): Promise<{
    scanner: number;
    smartMoney: number;
    technical: number;
  }> {
    const now = Date.now();
    if (this.weightsCache && now - this.lastWeightsLoad < 60_000) {
      return {
        scanner: this.weightsCache.scanner ?? 0.25,
        smartMoney: this.weightsCache.smartMoney ?? 0.35,
        technical: this.weightsCache.technical ?? 0.20
      };
    }

    try {
      const baseRows = await db
        .select()
        .from(agentWeights)
        .orderBy(desc(agentWeights.updatedAt))
        .limit(100);

      const overrideRows = await db
        .select()
        .from(agentWeightOverrides)
        .orderBy(desc(agentWeightOverrides.updatedAt))
        .limit(100);

      const baseMap = new Map<string, number>();
      for (const row of baseRows) {
        if (!baseMap.has(row.agentName)) {
          baseMap.set(row.agentName, row.weight);
        }
      }

      const overrideMap = new Map<string, number>();
      for (const row of overrideRows) {
        if (!overrideMap.has(row.agentName)) {
          overrideMap.set(row.agentName, row.weight);
        }
      }

      const resolveWeight = (agentName: string): number => {
        const override = overrideMap.get(agentName);
        if (typeof override === 'number') return override;
        return baseMap.get(agentName) ?? 0;
      };

      if (baseMap.size > 0 || overrideMap.size > 0) {
        const raw = {
          scanner: resolveWeight('Scanner') + resolveWeight('LiquiditySniper') + resolveWeight('CopycatDetector'),
          smartMoney: resolveWeight('SmartMoney') + resolveWeight('WhaleBehavior'),
          technical: resolveWeight('Technical')
        };

        const sum = raw.scanner + raw.smartMoney + raw.technical;
        if (sum > 0) {
          const normalized = {
            scanner: (raw.scanner / sum) * 0.8,
            smartMoney: (raw.smartMoney / sum) * 0.8,
            technical: (raw.technical / sum) * 0.8
          };
          this.weightsCache = normalized;
          this.lastWeightsLoad = now;
          return normalized;
        }
      }
    } catch {
      // fallback na domyślne
    }

    const fallback = {
      scanner: 0.25,
      smartMoney: 0.35,
      technical: 0.20
    };
    this.weightsCache = fallback;
    this.lastWeightsLoad = now;
    return fallback;
  }

  protected async onStart(): Promise<void> {
    this.processDecisionQueue();
  }

  protected async onStop(): Promise<void> {
    this.decisionQueue = [];
  }

  /**
   * Odbiera sygnały od WSZYSTKICH subagentów i agreguje je
   */
  public receiveSignal(signal: AgentSignal): void {
    if (!this.isRunning) return;

    // 1. Zapis do bazy danych dla Meta-Learningu
    db.insert(dbSignals).values({
      id: uuidv4(),
      tokenMint: signal.tokenMint,
      agentName: signal.agentName,
      signalType: signal.signalType,
      score: signal.score,
      confidence: signal.confidence,
      reasoning: signal.reasoning,
      metadataJson: signal.metadata ? JSON.stringify(signal.metadata) : null,
      createdAt: Math.floor(Date.now() / 1000)
    }).execute().catch(err => {
      this.log('error', `Failed to save signal: ${err.message}`);
    });

    // 2. Twardy ODRZUT (np. Wash Trading, Honeypot)
    if (signal.signalType === 'REJECT') {
      this.log('warn', `[Orchestrator] HARD REJECT od ${signal.agentName} dla ${signal.tokenMint}. Anulowanie.`);
      this.activeSignals.delete(signal.tokenMint);
      return;
    }

    // 3a. Natychmiastowe wyjście jeśli DevSell lub Circuit Breaker
    if (signal.signalType === 'STRONG_SELL' && signal.metadata?.['circuitBreaker'] !== true) {
      this.log('warn', `[Orchestrator] STRONG_SELL od ${signal.agentName} dla ${signal.tokenMint}. Natychmiastowe wyjście.`);
      this.executorAgent.executeSell(signal.tokenMint, 100, signal.reasoning).catch(() => {});
      return;
    }

    // 3. Dodaj do aktywnych sygnałów dla danego tokena
    const currentSignals = this.activeSignals.get(signal.tokenMint) || [];
    currentSignals.push(signal);
    this.activeSignals.set(signal.tokenMint, currentSignals);

    // 4. Ewaluacja - Sprawdzamy czy mamy wystarczająco danych by podjąć decyzję
    this.evaluateToken(signal.tokenMint, currentSignals);
  }

  /**
   * Oblicza finalny score na podstawie wag agentów
   */
  private async evaluateToken(mint: string, signals: AgentSignal[]): Promise<void> {
    const uniqueAgents = new Set(signals.map(s => s.agentName));
    
    // Single-agent mode: wystarczy jeden agent z score >= 0.50 i sygnałem BUY/STRONG_BUY
    // Multi-agent mode: standardowy próg przy 2+ agentach
    const SINGLE_AGENT_MODE = process.env.REQUIRE_MULTI_AGENT !== 'true';
    const hasStrongSingleSignal = signals.some(s => s.score >= 0.50 && 
      (s.signalType === 'STRONG_BUY' || s.signalType === 'BUY'));
    
    if (uniqueAgents.size < 2 && !(SINGLE_AGENT_MODE && hasStrongSingleSignal)) {
      return;
    }

    let scannerScore = 0, smartMoneyScore = 0, techScore = 0;

    for (const s of signals) {
      if (s.agentName === 'Scanner' || s.agentName === 'LiquiditySniper' || s.agentName === 'CopycatDetector') scannerScore = Math.max(scannerScore, s.score);
      if (s.agentName === 'SmartMoney' || s.agentName === 'WhaleBehavior') smartMoneyScore = Math.max(smartMoneyScore, s.score);
      if (s.agentName === 'Technical') techScore = Math.max(techScore, s.score);
      // Telegram sentiment signals boost scanner score
      if (s.agentName === 'Sentiment') scannerScore = Math.max(scannerScore, s.score * 0.8);
    }

    // ─── Parallel Agent Voting (On-demand) z Timeoutem 500ms ─────
    const TIMEOUT_MS = 500;
    const withTimeout = <T>(promise: Promise<T>, ms: number) => {
      return Promise.race([
        promise,
        new Promise<T>((_, reject) => setTimeout(() => reject(new Error('TIMEOUT')), ms))
      ]);
    };

    const tasks = [];
    if (techScore === 0 && this.technicalAgent) {
      tasks.push(withTimeout(this.technicalAgent.analyzeToken(mint), TIMEOUT_MS).then(sig => {
        if (sig) { techScore = sig.score; signals.push(sig); }
      }));
    }

    if (tasks.length > 0) {
      await Promise.allSettled(tasks);
    }

    const weights = await this.getScoreWeights();

    // Wagi: scanner/smartMoney/technical = 0.8 łącznie, reszta 0.2 na RiskGate
    let FINAL_SCORE_PRE_RISK = 0;
    
    if (SINGLE_AGENT_MODE && hasStrongSingleSignal) {
      // W trybie single-agent używamy po prostu najwyższego score z dostarczonych sygnałów, nawet jeśli jest więcej agentów
      FINAL_SCORE_PRE_RISK = Math.max(...signals.map(s => s.score));
    } else {
      FINAL_SCORE_PRE_RISK =
        scannerScore    * weights.scanner +
        smartMoneyScore * weights.smartMoney +
        techScore       * weights.technical;
    }
    // (skala 0–0.8 przed risk gate, który doda ostatnie 0.2, w single-agent używamy pełnego score agenta)

    if (FINAL_SCORE_PRE_RISK > 0.45) { // 0.45 threshold — aggressive scalping
      if (this.decisionQueue.some(d => d.tokenMint === mint)) return;

      this.log('info', `[Orchestrator] Próg przekroczony dla ${mint} (Score: ${FINAL_SCORE_PRE_RISK.toFixed(2)}). Kolejkowanie.`);

      this.enqueueDecision({
        tokenMint: mint,
        action: 'BUY',
        finalScore: FINAL_SCORE_PRE_RISK,
        positionSizeSol: this.MAX_TRADE_SOL,
        reasoning: `Scan:${scannerScore.toFixed(2)} SM:${smartMoneyScore.toFixed(2)} Tech:${techScore.toFixed(2)}`,
        signals: [...signals],
        timestamp: Date.now()
      });

      this.activeSignals.delete(mint);
    }
  }

  /**
   * Dodaje decyzję do kolejki i usuwa przestarzałe/nadmiarowe
   */
  private enqueueDecision(decision: OrchestratorDecision): void {
    if (this.decisionQueue.length >= this.MAX_QUEUE_SIZE) {
      // Jeśli kolejka jest pełna, usuwamy decyzje o najniższym score
      this.decisionQueue.sort((a, b) => b.finalScore - a.finalScore);
      const dropped = this.decisionQueue.pop();
      if (dropped) {
         this.log('warn', `[Orchestrator] Queue full. Dropped decision for ${dropped.tokenMint} (Score: ${dropped.finalScore.toFixed(2)})`);
      }
    }
    
    this.decisionQueue.push(decision);
  }

  /**
   * Pętla procesująca decyzje z zachowaniem Rate Limitu
   */
  private async processDecisionQueue(): Promise<void> {
    if (!this.isRunning) return;

    if (this.decisionQueue.length > 0 && !this.isExecuting) {
      this.isExecuting = true;

      // Sortuj kolejkę po score (najlepsze najpierw)
      this.decisionQueue.sort((a, b) => b.finalScore - a.finalScore);
      
      const decision = this.decisionQueue.shift()!;

      // Sprawdź czy decyzja nie jest przestarzała (rynek krypto jest zbyt szybki)
      if (Date.now() - decision.timestamp > this.STALE_DECISION_TTL_MS) {
        this.log('warn', `[Orchestrator] Decision for ${decision.tokenMint} is stale (>${this.STALE_DECISION_TTL_MS}ms). Discarding.`);
      } else {
        await this.executeDecisionWithRiskGate(decision);
      }

      // Throttle (np. czekaj 3 sekundy przed kolejną transakcją)
      setTimeout(() => {
        this.isExecuting = false;
        this.processDecisionQueue();
      }, this.MIN_INTERVAL_MS);

    } else {
      // Brak decyzji, czekaj i sprawdź znowu
      setTimeout(() => this.processDecisionQueue(), 500);
    }
  }

  /**
   * Kluczowy moment: Ostateczne przejście przez Risk Agenta ZANIM poleci na łańcuch.
   */
  private async executeDecisionWithRiskGate(decision: OrchestratorDecision): Promise<void> {
    try {
      this.log('info', `[Orchestrator] Evaluating ${decision.action} for ${decision.tokenMint} at RiskGate...`);
      
      const riskEvaluation = await this.riskAgent.evaluateTrade(decision.tokenMint, decision.positionSizeSol || 0);

      if (!riskEvaluation.passed) {
        this.log('warn', `[Orchestrator] Trade REJECTED by RiskGate for ${decision.tokenMint}: ${riskEvaluation.reason}`);
        return;
      }

      // Obliczamy ostateczny score uwzględniając ocenę z bramki ryzyka
      // Poprzedni wynik mnożymy przez 0.8, ryzyko przez 0.2 (zgodnie z planem)
      const ultimateScore = (decision.finalScore * 0.8) + (riskEvaluation.score * 0.2);

      this.log('info', `[Orchestrator] RiskGate PASSED! Ultimate Score: ${ultimateScore.toFixed(2)}. Sending to Executor...`);

      const lane = ultimateScore >= 0.75 ? 'ultra_fast' : ultimateScore <= 0.55 ? 'safe' : 'balanced';

      // Zarejestruj w RiskAgent dev wallet (jeśli mamy)
      const devWallet = decision.signals.find(s => s.metadata?.['devWallet'])?.metadata?.['devWallet'] as string | undefined;
      await this.riskAgent.registerOpenPosition(decision.tokenMint, devWallet);

      // 💥 EGZEKUCJA 💥
      const result = await this.executorAgent.executeBuy(
        decision.tokenMint,
        decision.positionSizeSol ?? this.MAX_TRADE_SOL,
        `Multi-Agent Score: ${ultimateScore.toFixed(2)}`,
        {
          lane,
          signalCreatedAtMs: decision.timestamp
        }
      );

      if (!result.success) {
        this.log('error', `[Orchestrator] executeBuy nieudany dla ${decision.tokenMint}: ${result.error}`);
        this.riskAgent.unregisterPosition(decision.tokenMint);
      }

    } catch (err: any) {
      this.log('error', `[Orchestrator] Execution chain failed for ${decision.tokenMint}: ${err.message}`);
    }
  }

  /**
   * Wznawianie monitoringu pozycji po restarcie (wywoływane przez StateRecovery)
   */
  public resumePositionMonitoring(trade: RecoverableTrade): void {
    this.executorAgent.resumeMonitoring(trade);
    this.riskAgent.registerOpenPosition(trade.tokenMint).catch(() => {});
    this.log('info', `[Orchestrator] Wznowiono monitoring: ${trade.tokenMint}`);
  }
}
