import { queues } from '@slolana/core';
import { VersionedTransaction } from '@solana/web3.js';

// =============================================================
// SLOLANA — Jito Bundle Client (Anti-MEV)
// =============================================================

export class JitoClient {
  // Publiczne Jito Block Engine endpointy dla bundli
  private readonly jitoEndpoints = [
    'https://mainnet.block-engine.jito.wtf/api/v1/bundles',
    'https://amsterdam.mainnet.block-engine.jito.wtf/api/v1/bundles',
    'https://frankfurt.mainnet.block-engine.jito.wtf/api/v1/bundles',
    'https://ny.mainnet.block-engine.jito.wtf/api/v1/bundles',
    'https://tokyo.mainnet.block-engine.jito.wtf/api/v1/bundles'
  ];

  /**
   * Zwraca konto tipów Jito
   */
  public getTipAccount(): string {
    // Standardowe Jito tip accounts, wybieramy jedno losowo
    const accounts = [
      "96gYZGLnJYVFmbjzopPSU6QiEV5fGqZNyN9nmNhvrZU5",
      "HFqU5x63VTqvQss8hp11i4wVV8bD44PvwucfZ2bU7gRe",
      "Cw8CFyM9FkoMi7K7Crf6HNQqf4uEMzpKw6QNghXLvVkY",
      "ADaUMid9yfUytqMBgopwjb2DTLSokTSzL1zt6iMgaSbg",
      "DfXygSm4jMy81w1TMEFCPoF2BqVPT9AARuM7m9GjJjP",
      "ADuUkR4vqLUMWXxW9gh6D6L8pMSawimctcNZ5pGwPe1",
      "DttWaMuVvTiduZRnguLF7FsBogWA9DoyCRe9oHD24vB"
    ];
    return accounts[Math.floor(Math.random() * accounts.length)];
  }

  /**
   * Wysyła transakcję jako Bundle (z Tipem) do wszystkich endpointów Jito.
   * Zakładamy, że podana transakcja zawiera już odpowiednią instrukcję transferu tipu.
   */
  public async sendBundle(tx: VersionedTransaction): Promise<string> {
    const rawTx = bs58.encode(tx.serialize());
    
    // Budujemy payload dla Jito
    const payload = {
      jsonrpc: "2.0",
      id: 1,
      method: "sendBundle",
      params: [
        [rawTx]
      ]
    };

    return queues.jupiter.enqueue(async () => {
      // Fan-out: wysyłamy do wszystkich regionów na raz
      const promises = this.jitoEndpoints.map(async (endpoint) => {
        try {
          const resp = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          
          if (!resp.ok) return null;
          const data = await resp.json() as any;
          if (data.error) return null;
          
          // Zwracamy Jito bundle UUID (to NIE JEST hash solany, ale użyjemy go jako potwerdzenia wysłania)
          return data.result as string;
        } catch {
          return null;
        }
      });

      const results = await Promise.all(promises);
      const successfulBundle = results.find(r => r !== null);
      
      if (!successfulBundle) {
        throw new Error('Failed to submit bundle to any Jito Block Engine');
      }

      const signature = bs58.encode(tx.signatures[0]);
      
      // Zwracamy signature, by kod wywołujący wiedział, co śledzić
      return signature;
    }, 'CRITICAL');
  }
}

import bs58 from 'bs58';
export const jitoClient = new JitoClient();
