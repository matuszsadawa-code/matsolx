import { queues } from '@slolana/core';
import { VersionedTransaction } from '@solana/web3.js';

// =============================================================
// SLOLANA — Jupiter Ultra API Client
// =============================================================

export interface JupiterQuoteParams {
  inputMint: string;
  outputMint: string;
  amountLamports: bigint;
  slippageBps?: number;
}

export interface JupiterExecuteParams {
  signedTransaction: string; // base64
}

export class JupiterClient {
  private readonly baseUrl = 'https://api.jup.ag/ultra/v1';

  /**
   * Pobiera quote + transakcję do podpisania z Jupiter Ultra API.
   * Transakcja ma wbudowaną ochronę MEV i potencjalnie jest gasless.
   */
  public async getOrder(params: JupiterQuoteParams): Promise<any> {
    return queues.jupiter.enqueue(async () => {
      const response = await fetch(`${this.baseUrl}/order`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          inputMint: params.inputMint,
          outputMint: params.outputMint,
          amount: params.amountLamports.toString(),
          slippageBps: params.slippageBps || 50 // Domyślnie 0.5%
        })
      });

      if (!response.ok) {
        if (response.status === 429) throw response;
        throw new Error(`Jupiter Ultra API error (/order): ${response.status} ${response.statusText}`);
      }

      return response.json();
    }, 'CRITICAL'); // Krytyczny priorytet dla tradingu
  }

  /**
   * Wysyła podpisaną transakcję do wykonania przez Jupiter Ultra (0-1 block landing).
   */
  public async executeOrder(params: JupiterExecuteParams): Promise<any> {
    return queues.jupiter.enqueue(async () => {
      const response = await fetch(`${this.baseUrl}/execute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          signedTransaction: params.signedTransaction
        })
      });

      if (!response.ok) {
        if (response.status === 429) throw response;
        throw new Error(`Jupiter Ultra API error (/execute): ${response.status} ${response.statusText}`);
      }

      return response.json();
    }, 'CRITICAL');
  }
}

export const jupiterClient = new JupiterClient();
