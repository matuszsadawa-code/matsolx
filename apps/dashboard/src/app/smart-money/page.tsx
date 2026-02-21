"use client";

import { useEffect, useState, useRef } from "react";
import { useWebSocket } from "@/lib/websocket";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Wallet as WalletIcon, ExternalLink, AlertTriangle } from "lucide-react";

const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';

interface SmartMoneySignal {
  id: string;
  mint: string;
  wallet: string;
  tier: string;
  isBuy: boolean;
  solAmount: number;
  tokenAmount: number;
  urgency?: string;
  extremeConviction?: boolean;
  reasoning: string;
  detectedAt: number;
}

export default function SmartMoneyPage() {
  const { isConnected, lastMessage } = useWebSocket();
  const [signals, setSignals] = useState<SmartMoneySignal[]>([]);

  useEffect(() => {
    const fetchSignals = async () => {
      try {
        const res = await fetch(`${API}/api/signals?limit=100`);
        if (!res.ok) return;
        const sigs: any[] = await res.json();
        
        const items = sigs
          .filter(s => s.agentName === 'SmartMoney' || s.agentName === 'WhaleBehavior')
          .map(s => {
            let meta: any = {};
            try { if (s.metadataJson) meta = JSON.parse(s.metadataJson); } catch {}
            return {
              id: s.id,
              mint: s.tokenMint,
              wallet: meta.wallet || 'Unknown',
              tier: meta.tier || 'C',
              isBuy: meta.isBuy ?? (s.signalType === 'STRONG_BUY' || s.signalType === 'BUY'),
              solAmount: meta.solAmount || 0,
              tokenAmount: meta.tokenAmount || 0,
              urgency: meta.urgency,
              extremeConviction: meta.extremeConviction,
              reasoning: s.reasoning,
              detectedAt: s.createdAt * 1000
            };
          });

        setSignals(items);
      } catch (err) {
        console.error("Failed to fetch smart money signals", err);
      }
    };
    fetchSignals();
  }, []);

  const pendingSmRef = useRef<SmartMoneySignal | null>(null);

  useEffect(() => {
    if (!lastMessage) return;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const msg = lastMessage as any;
    const topic = msg?.topic;
    if (topic !== 'signal:new' && topic !== 'signal') return;

    const data = msg?.data;
    if (!data) return;
    if (data.agentName !== 'SmartMoney' && data.agentName !== 'WhaleBehavior') return;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let meta: any = {};
    try { if (data.metadata) meta = data.metadata; } catch { /* */ }

    pendingSmRef.current = {
      id: data.id || Math.random().toString(),
      mint: data.tokenMint,
      wallet: meta.wallet || 'Unknown',
      tier: meta.tier || 'C',
      isBuy: meta.isBuy ?? (data.signalType === 'STRONG_BUY' || data.signalType === 'BUY'),
      solAmount: meta.solAmount || 0,
      tokenAmount: meta.tokenAmount || 0,
      urgency: meta.urgency,
      extremeConviction: meta.extremeConviction,
      reasoning: data.reasoning,
      detectedAt: Date.now()
    };
  }, [lastMessage]);

  useEffect(() => {
    if (!pendingSmRef.current) return;
    const newSig = pendingSmRef.current;
    pendingSmRef.current = null;
    setSignals(prev => {
      if (prev.some(s => s.id === newSig.id)) return prev;
      return [newSig, ...prev].slice(0, 50);
    });
  });

  const getTierColor = (tier: string) => {
    switch (tier) {
      case 'S': return 'bg-yellow-500/20 text-yellow-500 border-yellow-500/50';
      case 'A': return 'bg-purple-500/20 text-purple-400 border-purple-500/30';
      case 'B': return 'bg-blue-500/20 text-blue-400 border-blue-500/30';
      default: return 'bg-gray-500/20 text-gray-400 border-gray-500/30';
    }
  };

  return (
    <div className="space-y-5 animate-slide-up">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/10">
            <WalletIcon className="h-5 w-5 text-amber-400" />
          </div>
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-gradient-brand">Smart Money</h2>
            <p className="text-sm text-slate-500">Whale & insider transaction tracking</p>
          </div>
        </div>
        <Badge
          variant="outline"
          className={isConnected
            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
            : 'border-red-500/30 bg-red-500/10 text-red-400'
          }
        >
          <span className={`mr-2 inline-flex h-2 w-2 rounded-full ${isConnected ? 'bg-emerald-500 animate-pulse' : 'bg-red-500'}`} />
          {isConnected ? 'Live Feed' : 'Disconnected'}
        </Badge>
      </div>

      <Card className="glass">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-semibold text-slate-300">Ruchy Wielorybów i Insiderów</CardTitle>
          <CardDescription className="text-slate-500">
            Live tracking portfeli sklasyfikowanych jako Smart Money
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ScrollArea className="h-[650px] w-full rounded-lg border border-white/4 p-3">
            <div className="space-y-2">
              {signals.length === 0 ? (
                <div className="flex flex-col items-center justify-center pt-24 text-slate-500">
                  <WalletIcon className="mb-4 h-12 w-12 opacity-15" />
                  <p className="text-sm">Oczekiwanie na ruchy wielorybów...</p>
                </div>
              ) : (
                signals.map((sig, idx) => (
                  <div key={`${sig.id}-${idx}`} className={`feed-item rounded-lg p-4 ${sig.urgency === 'CRITICAL' ? 'border-red-500/30 glow-red' : ''}`}>
                    <div className="flex items-start justify-between">
                      <div className="space-y-2 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge variant="outline" className={getTierColor(sig.tier)}>
                            Tier {sig.tier}
                          </Badge>
                          <span className="font-mono text-xs text-slate-500">
                            {sig.wallet.substring(0, 6)}...{sig.wallet.substring(sig.wallet.length - 4)}
                          </span>
                          
                          <Badge variant="outline" className={sig.isBuy ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400' : 'border-red-500/30 bg-red-500/10 text-red-400'}>
                            {sig.isBuy ? 'BUY' : 'SELL'}
                          </Badge>
                          
                          {sig.solAmount > 0 && (
                            <span className="font-mono text-sm font-bold text-slate-200">
                              {sig.solAmount.toFixed(2)} SOL
                            </span>
                          )}

                          {sig.extremeConviction && (
                            <Badge variant="outline" className="border-red-500/50 bg-red-500/10 text-red-400 animate-pulse text-[10px]">
                              EXTREME
                            </Badge>
                          )}
                          {sig.urgency === 'CRITICAL' && (
                            <Badge variant="outline" className="border-red-500/50 bg-red-500/10 text-red-400 animate-pulse text-[10px] flex items-center gap-1">
                              <AlertTriangle className="h-3 w-3" /> CRITICAL
                            </Badge>
                          )}
                        </div>
                        
                        <div className="flex items-center gap-2 text-xs">
                          <span className="text-slate-500">Token:</span>
                          <span className="font-mono rounded bg-white/4 px-1.5 py-0.5 text-slate-400">{sig.mint}</span>
                          <a href={`https://dexscreener.com/solana/${sig.mint}`} target="_blank" rel="noreferrer" className="text-slate-500 hover:text-emerald-400 transition-colors">
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        </div>

                        <p className="text-xs leading-relaxed text-slate-400 border-l-2 border-emerald-500/20 pl-3 italic">
                          &ldquo;{sig.reasoning}&rdquo;
                        </p>
                      </div>
                      
                      <span className="font-mono text-[10px] text-slate-600 ml-4">
                        {new Date(sig.detectedAt).toLocaleTimeString()}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </ScrollArea>
        </CardContent>
      </Card>
    </div>
  );
}
