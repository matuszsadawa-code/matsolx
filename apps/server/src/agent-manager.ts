import { ScannerAgent, SmartMoneyAgent, TechnicalAgent, SentimentAgent, ExecutorAgent, RiskAgent, OrchestratorAgent, CopycatDetectorAgent, LiquiditySniperAgent, WhaleBehaviorAgent, MetaLearningAgent } from '@slolana/agents';
import { pumpPortalClient, telegramMonitor } from '@slolana/data';
import { rpcPool } from '@slolana/core';
import { db, agentLogs } from '@slolana/db';
import { stateRecovery } from './state-recovery.js';
import { broadcastToDashboard } from './ws-hub.js';
const uuidv4 = () => crypto.randomUUID();

// =============================================================
// SLOLANA — Agent Manager & Watchdog
// =============================================================

export class AgentManager {
  private scanner: ScannerAgent;
  private smartMoney: SmartMoneyAgent;
  private technical: TechnicalAgent;
  private sentiment: SentimentAgent;
  private copycat: CopycatDetectorAgent;
  private liquiditySniper: LiquiditySniperAgent;
  private whaleBehavior: WhaleBehaviorAgent;
  private executor: ExecutorAgent;
  private risk: RiskAgent;
  private metaLearning: MetaLearningAgent;
  
  public orchestrator: OrchestratorAgent;
  
  private watchdogTimer?: NodeJS.Timeout;
  private snapshotTimer?: NodeJS.Timeout;
  private isRunning = false;

  constructor() {
    this.risk = new RiskAgent();
    this.executor = new ExecutorAgent();
    
    this.scanner = new ScannerAgent();
    this.smartMoney = new SmartMoneyAgent();
    this.technical = new TechnicalAgent();
    this.sentiment = new SentimentAgent();
    this.copycat = new CopycatDetectorAgent();
    this.liquiditySniper = new LiquiditySniperAgent();
    this.whaleBehavior = new WhaleBehaviorAgent();
    this.metaLearning = new MetaLearningAgent();

    this.orchestrator = new OrchestratorAgent(this.risk, this.executor, this.technical);

    // Forwarding signals from subagents to Orchestrator
    const signalAgents = [this.scanner, this.smartMoney, this.technical, this.sentiment, this.copycat, this.liquiditySniper, this.whaleBehavior];
    signalAgents.forEach(agent => {
      agent.on('signal:emit', (sig) => this.orchestrator.receiveSignal(sig));
      agent.on('log', (level, msg, meta) => this.forwardLog(agent.name, level, msg, meta));
    });

    // Risk agent STRONG_SELL (circuit breaker, dev sell) also goes to orchestrator
    this.risk.on('signal:emit', (sig) => this.orchestrator.receiveSignal(sig));

    const logAgents = [this.orchestrator, this.executor, this.risk, this.metaLearning];
    logAgents.forEach(agent => {
      agent.on('log', (level, msg, meta) => this.forwardLog(agent.name, level, msg, meta));
    });
  }

  public async startAll() {
    if (this.isRunning) return;
    this.isRunning = true;
    
    console.log('[AgentManager] Starting system...');

    // 1. Połączenia danych
    pumpPortalClient.connect();

    // 2. State Recovery (Crash Recovery)
    await stateRecovery.onStartup();

    // 3. Start Agentów
    await this.risk.start();
    await this.executor.start();
    await this.scanner.start();
    await this.smartMoney.start();
    await this.technical.start();
    await this.sentiment.start();
    await this.copycat.start();
    await this.liquiditySniper.start();
    await this.whaleBehavior.start();
    await this.metaLearning.start();
    
    await this.orchestrator.start();

    // 4. Uruchom Watchdog
    this.startWatchdog();
    
    // 5. Odbijanie snapshotów portfela (Faza 1.6)
    this.snapshotTimer = setInterval(() => {
      if (this.isRunning) stateRecovery.takeSnapshot();
    }, 5 * 60 * 1000);
  }

  public async stopAll() {
    if (!this.isRunning) return;
    this.isRunning = false;
    
    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    if (this.snapshotTimer) {
      clearInterval(this.snapshotTimer);
      this.snapshotTimer = undefined;
    }

    await this.orchestrator.stop();
    await this.scanner.stop();
    await this.smartMoney.stop();
    await this.technical.stop();
    await this.sentiment.stop();
    await this.copycat.stop();
    await this.liquiditySniper.stop();
    await this.whaleBehavior.stop();
    await this.metaLearning.stop();
    await this.executor.stop();
    await this.risk.stop();
    
    this.flushLogs();
    await stateRecovery.onShutdown();
    console.log('[AgentManager] System stopped.');
  }

  private lastPumpPortalEventCheck = 0;

  private startWatchdog() {
    this.watchdogTimer = setInterval(async () => {
      // 1. Sprawdzenie połączeń PumpPortal
      const ppMetrics = pumpPortalClient.getMetrics();
      
      if (!ppMetrics.isConnected) {
        console.warn('[Watchdog] PumpPortal WS rozłączony! Reconnect...');
        pumpPortalClient.connect();
      } else {
        // Sprawdzenie czy otrzymujemy eventy (timeout 2 min)
        const now = Date.now();
        const noEventsForMs = ppMetrics.lastEventAt > 0 ? now - ppMetrics.lastEventAt : 0;
        
        if (ppMetrics.lastEventAt > 0 && noEventsForMs > 120_000) {
          console.warn(`[Watchdog] PumpPortal brak eventów od ${Math.round(noEventsForMs/1000)}s! Force reconnect...`);
          pumpPortalClient.connect();
          pumpPortalClient.subscribeNewTokens();
          pumpPortalClient.subscribeMigrations();
        }
        
        // Log metryk co 30s
        if (now - this.lastPumpPortalEventCheck >= 30_000) {
          console.log(`[Watchdog] PumpPortal stats: tokens=${ppMetrics.tokenNewCount}, migrations=${ppMetrics.migrationCount}, trades=${ppMetrics.tradeCount}`);
          this.lastPumpPortalEventCheck = now;
        }
      }

      // 2. Sprawdzenie wszystkich agentów
      const allAgents = [
        this.scanner, this.smartMoney, this.technical, this.sentiment,
        this.copycat, this.liquiditySniper, this.whaleBehavior,
        this.executor, this.risk, this.orchestrator
      ];
      for (const agent of allAgents) {
        if (!agent.isHealthy) {
          console.error(`[Watchdog] Agent ${agent.name} nieżywy — restart...`);
          try {
            await agent.stop();
            await agent.start();
          } catch (e: any) {
            console.error(`[Watchdog] Restart ${agent.name} nie powiodł się: ${e.message}`);
          }
        }
      }

      // 3. Broadcast health
      const health = await this.getSystemHealth();
      broadcastToDashboard('health', health);

    }, 30_000);
  }

  public async getSystemHealth() {
    return {
      status: this.isRunning ? 'healthy' : 'stopped',
      uptime: process.uptime(),
      memory: process.memoryUsage(),
      agents: {
        orchestrator: this.orchestrator.isHealthy,
        scanner: this.scanner.isHealthy,
        smartMoney: this.smartMoney.isHealthy,
        technical: this.technical.isHealthy,
        sentiment: this.sentiment.isHealthy,
        executor: this.executor.isHealthy,
        risk: this.risk.isHealthy,
        copycat: this.copycat.isHealthy,
        liquiditySniper: this.liquiditySniper.isHealthy,
        whaleBehavior: this.whaleBehavior.isHealthy
      },
      connections: {
        pumpPortal: pumpPortalClient.getMetrics().isConnected,
        pumpPortalMetrics: pumpPortalClient.getMetrics(),
        telegram: telegramMonitor['client']?.connected ?? false,
        rpcPoolHealthy: (rpcPool as any).endpoints?.filter((e: any) => e.isHealthy).length ?? 0
      }
    };
  }

  public async forceDeepScan(trigger: string) {
    const startedAt = Date.now();
    const actions: string[] = [];

    // Reset metryk przed deep scan
    pumpPortalClient.resetMetrics();
    actions.push('pumpPortal:resetMetrics');

    if (!pumpPortalClient.getMetrics().isConnected) {
      pumpPortalClient.connect();
      actions.push('pumpPortal:connect');
    }

    pumpPortalClient.subscribeNewTokens();
    pumpPortalClient.subscribeMigrations();
    actions.push('pumpPortal:subscribe:newTokens');
    actions.push('pumpPortal:subscribe:migrations');

    if (!this.scanner.isHealthy) {
      await this.scanner.start();
      actions.push('scanner:start');
    }

    this.forwardLog('AgentManager', 'info', `Deep scan trigger received: ${trigger}`, {
      trigger,
      actions,
      startedAt
    });

    return {
      startedAt,
      actions,
      scannerHealthy: this.scanner.isHealthy,
      pumpPortalConnected: pumpPortalClient['ws']?.isConnected ?? false
    };
  }

  private logBuffer: Array<typeof agentLogs.$inferInsert> = [];
  private logFlushTimer?: NodeJS.Timeout;

  private forwardLog(agentName: string, level: string, message: string, meta?: any) {
    if (level === 'error') console.error(`[${agentName}] ${message}`, meta ?? '');
    else if (level === 'warn')  console.warn(`[${agentName}] ${message}`, meta ?? '');
    else console.log(`[${agentName}] ${message}`);

    broadcastToDashboard('log', { agentName, level, message, timestamp: Date.now() });

    // Buforowanie logów — flush do DB co 5s lub przy 50 wpisach
    this.logBuffer.push({
      id: uuidv4(),
      agentName,
      level,
      message: message.slice(0, 500),
      metadataJson: meta ? JSON.stringify(meta).slice(0, 200) : null
    });

    if (!this.logFlushTimer) {
      this.logFlushTimer = setTimeout(() => this.flushLogs(), 5_000);
    }
    if (this.logBuffer.length >= 50) {
      this.flushLogs();
    }
  }

  private flushLogs() {
    if (this.logFlushTimer) { clearTimeout(this.logFlushTimer); this.logFlushTimer = undefined; }
    if (this.logBuffer.length === 0) return;
    const batch = this.logBuffer.splice(0);
    db.insert(agentLogs).values(batch).execute().catch(() => {});
  }
}

export const agentManager = new AgentManager();
