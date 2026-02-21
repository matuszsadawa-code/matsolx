import { Keypair, PublicKey } from '@solana/web3.js';
import bs58 from 'bs58';
import * as dotenv from 'dotenv';
import path from 'path';
import { rpcPool } from './rpc-pool.js';

// Ładujemy zmienne z głównego katalogu projektu
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

// Domyślny virtualny balans paper trading (SOL)
const PAPER_TRADING_INITIAL_BALANCE = parseFloat(process.env.PAPER_INITIAL_BALANCE || '10');

export class WalletManager {
  private keypair: Keypair;
  public readonly publicKey: PublicKey;
  public isPaperTrading: boolean;
  
  private cachedBalanceSol: number = 0;
  private lastBalanceFetch: number = 0;

  // Paper trading virtual portfolio
  private paperBalanceSol: number = PAPER_TRADING_INITIAL_BALANCE;

  constructor() {
    const pkBase58 = process.env.SOLANA_PRIVATE_KEY;
    if (!pkBase58) {
      throw new Error('FATAL: SOLANA_PRIVATE_KEY not found in .env');
    }

    try {
      this.keypair = Keypair.fromSecretKey(bs58.decode(pkBase58));
      this.publicKey = this.keypair.publicKey;
    } catch (err) {
      throw new Error(`FATAL: Invalid SOLANA_PRIVATE_KEY format. Must be base58 string.`);
    }

    this.isPaperTrading = process.env.PAPER_TRADING === 'true';
    
    console.log(`[Wallet] Initialized. Pubkey: ${this.publicKey.toBase58()}`);
    console.log(`[Wallet] Paper Trading mode: ${this.isPaperTrading ? 'ENABLED (Simulation)' : 'DISABLED (LIVE MONEY)'}`);
  }

  /**
   * Zwraca Keypair (tylko dla operacji wymagających podpisu)
   */
  public getKeypair(): Keypair {
    return this.keypair;
  }

  /**
   * Zwraca publiczny adres portfela jako string (Base58)
   */
  public getAddress(): string {
    return this.publicKey.toBase58();
  }

  /**
   * Pobiera aktualny balans SOL portfela.
   * Paper trading: zwraca virtualny balans.
   * Live: keszowany na 10 sekund, pobierany z RPC.
   */
  public async getBalanceSol(): Promise<number> {
    if (this.isPaperTrading) {
      return this.paperBalanceSol;
    }

    const now = Date.now();
    if (now - this.lastBalanceFetch < 10000 && this.cachedBalanceSol > 0) {
      return this.cachedBalanceSol;
    }
    
    try {
      const conn = rpcPool.getConnection('read');
      const balanceLamports = await conn.getBalance(this.publicKey);
      this.cachedBalanceSol = balanceLamports / 1e9;
      this.lastBalanceFetch = now;
    } catch (err: any) {
      console.warn(`[Wallet] Failed to fetch balance: ${err.message}`);
      if (this.cachedBalanceSol === 0) {
        this.cachedBalanceSol = 1.0;
      }
    }
    
    return this.cachedBalanceSol;
  }

  /**
   * Aktualizuje virtualny balans paper trading (dodaje lub odejmuje SOL)
   */
  public adjustPaperBalance(deltaSol: number): void {
    if (!this.isPaperTrading) return;
    this.paperBalanceSol += deltaSol;
    console.log(`[Wallet:Paper] Balance: ${this.paperBalanceSol.toFixed(4)} SOL (delta: ${deltaSol >= 0 ? '+' : ''}${deltaSol.toFixed(4)})`);
  }

  public getPaperBalance(): number {
    return this.paperBalanceSol;
  }
}

// Globalny singleton do użycia w całym systemie
export const walletManager = new WalletManager();
