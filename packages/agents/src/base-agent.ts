import { EventEmitter } from 'eventemitter3';
import type { AgentName, AgentSignal } from '@slolana/core';

// =============================================================
// SLOLANA — Base Agent
// =============================================================

export interface AgentEvents {
  'signal:emit': (signal: AgentSignal) => void;
  'log': (level: 'info' | 'warn' | 'error', message: string, meta?: any) => void;
  'error': (error: Error) => void;
}

export abstract class BaseAgent extends EventEmitter<AgentEvents> {
  public readonly name: AgentName;
  protected isRunning: boolean = false;

  constructor(name: AgentName) {
    super();
    this.name = name;
  }

  /**
   * Uruchamia agenta i jego wewnętrzne nasłuchiwania/pętle
   */
  public async start(): Promise<void> {
    if (this.isRunning) return;
    this.isRunning = true;
    this.log('info', `Agent ${this.name} started`);
    await this.onStart();
  }

  /**
   * Zatrzymuje agenta i czyści nasłuchiwania
   */
  public async stop(): Promise<void> {
    if (!this.isRunning) return;
    this.isRunning = false;
    this.log('info', `Agent ${this.name} stopped`);
    await this.onStop();
    this.removeAllListeners();
  }

  public get isHealthy(): boolean {
    return this.isRunning;
  }

  protected emitSignal(
    tokenMint: string, 
    signalType: AgentSignal['signalType'], 
    score: number, 
    confidence: number, 
    reasoning: string, 
    metadata?: Record<string, any>
  ): AgentSignal {
    const signal: AgentSignal = {
      agentName: this.name,
      tokenMint,
      signalType,
      score,
      confidence,
      reasoning,
      metadata,
      timestamp: Date.now()
    };
    
    this.emit('signal:emit', signal);
    this.log('info', `Emitted ${signalType} for ${tokenMint} (Score: ${score})`);
    return signal;
  }

  protected log(level: 'info' | 'warn' | 'error', message: string, meta?: any): void {
    this.emit('log', level, message, meta);
  }

  // Do implementacji przez konkretnych agentów
  protected abstract onStart(): Promise<void>;
  protected abstract onStop(): Promise<void>;
}
