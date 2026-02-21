"use client";

import { useEffect, useState, useRef } from "react";
import { useWebSocket } from "@/lib/websocket";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { MessageSquare, ExternalLink, TrendingUp, TrendingDown, Star } from "lucide-react";

const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';

interface TelegramSignal {
  id: string;
  mint: string;
  caller: string;
  groupName: string;
  action: string;
  score: number;
  reasoning: string;
  detectedAt: number;
}

export default function TelegramPage() {
  const { isConnected, lastMessage } = useWebSocket();
  const [signals, setSignals] = useState<TelegramSignal[]>([]);

  useEffect(() => {
    const fetchSignals = async () => {
      try {
        const res = await fetch(`${API}/api/signals?limit=100`);
        if (!res.ok) return;
        const sigs: Record<string, unknown>[] = await res.json();
        
        const items = sigs
          .filter(s => s.agentName === 'Sentiment' && String(s.reasoning ?? '').includes('Telegram'))
          .map(s => {
            let meta: Record<string, string> = {};
            try { if (s.metadataJson) meta = JSON.parse(s.metadataJson as string); } catch { /* */ }
            return {
              id: s.id as string,
              mint: s.tokenMint as string,
              caller: meta.caller || 'Unknown',
              groupName: meta.groupName || 'TG Group',
              action: meta.action || (s.signalType === 'STRONG_BUY' || s.signalType === 'BUY' ? 'BUY' : 'SELL'),
              score: s.score as number,
              reasoning: s.reasoning as string,
              detectedAt: (s.createdAt as number) * 1000
            };
          });

        setSignals(items);
      } catch (err) {
        console.error("Failed to fetch telegram signals", err);
      }
    };
    fetchSignals();
  }, []);

  const pendingRef = useRef<TelegramSignal | null>(null);

  useEffect(() => {
    if (!lastMessage) return;

    const msg = lastMessage as Record<string, unknown>;
    const topic = (msg as Record<string, string>)?.topic;
    if (topic !== 'signal:new' && topic !== 'signal') return;

    const data = msg?.data as Record<string, unknown> | undefined;
    if (!data) return;
    if (data.agentName !== 'Sentiment' || !String(data.reasoning ?? '').includes('Telegram')) return;

    let meta: Record<string, string> = {};
    try { if (data.metadata) meta = data.metadata as Record<string, string>; } catch { /* */ }

    pendingRef.current = {
      id: (data.id as string) || Math.random().toString(),
      mint: data.tokenMint as string,
      caller: meta.caller || 'Unknown',
      groupName: meta.groupName || 'TG Group',
      action: meta.action || (data.signalType === 'STRONG_BUY' || data.signalType === 'BUY' ? 'BUY' : 'SELL'),
      score: data.score as number,
      reasoning: data.reasoning as string,
      detectedAt: Date.now()
    };
  }, [lastMessage]);

  useEffect(() => {
    if (!pendingRef.current) return;
    const newSig = pendingRef.current;
    pendingRef.current = null;
    setSignals(prev => {
      if (prev.some(s => s.id === newSig.id)) return prev;
      return [newSig, ...prev].slice(0, 50);
    });
  });

  return (
    <div className="flex-1 space-y-4 p-4 md:p-8 pt-6">
      <div className="flex items-center justify-between space-y-2">
        <h2 className="text-3xl font-bold tracking-tight flex items-center gap-2">
          <MessageSquare className="h-8 w-8 text-primary" />
          Sygnały Telegram
        </h2>
        <div className="flex items-center space-x-2">
          {isConnected ? (
            <Badge variant="outline" className="bg-green-500/10 text-green-500 border-green-500/20">
              <span className="flex h-2 w-2 rounded-full bg-green-500 mr-2 animate-pulse"></span>
              Live Feed Active
            </Badge>
          ) : (
            <Badge variant="outline" className="bg-red-500/10 text-red-500 border-red-500/20">
              <span className="flex h-2 w-2 rounded-full bg-red-500 mr-2"></span>
              Disconnected
            </Badge>
          )}
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-1 lg:grid-cols-3">
        <div className="col-span-3">
          <Card>
            <CardHeader>
              <CardTitle>Alpha Calls</CardTitle>
              <CardDescription>
                Wiadomości przechwycone na żywo z podłączonych grup Telegram z analizą zaufania.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[650px] w-full rounded-md border p-4">
                <div className="space-y-4">
                  {signals.length === 0 ? (
                    <div className="flex flex-col items-center justify-center h-full text-muted-foreground pt-20">
                      <MessageSquare className="h-12 w-12 mb-4 opacity-20" />
                      <p>Oczekiwanie na sygnały z Telegrama...</p>
                    </div>
                  ) : (
                    signals.map((sig, idx) => (
                      <div key={`${sig.id}-${idx}`} className="flex items-start justify-between p-4 rounded-lg border bg-card/50 hover:bg-accent/50 transition-colors">
                        <div className="space-y-2 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <Badge variant="secondary" className="bg-blue-500/20 text-blue-400 border-blue-500/30 font-mono">
                              @{sig.caller}
                            </Badge>
                            <span className="text-sm text-muted-foreground italic">
                              w {sig.groupName}
                            </span>
                            
                            <Badge className={sig.action === 'BUY' ? 'bg-green-500/20 text-green-500 border-green-500/30' : 'bg-red-500/20 text-red-500 border-red-500/30'}>
                              {sig.action === 'BUY' ? <TrendingUp className="h-3 w-3 mr-1" /> : <TrendingDown className="h-3 w-3 mr-1" />}
                              {sig.action}
                            </Badge>
                            
                            {sig.score > 0.8 && (
                              <Badge className="bg-yellow-500/20 text-yellow-500 border-yellow-500/50">
                                <Star className="h-3 w-3 mr-1 fill-current" /> High Trust
                              </Badge>
                            )}
                          </div>
                          
                          <div className="flex items-center gap-2 text-sm mt-1">
                            <span className="text-muted-foreground">Token:</span>
                            <span className="font-mono bg-accent px-1 rounded">{sig.mint}</span>
                            <a href={`https://dexscreener.com/solana/${sig.mint}`} target="_blank" rel="noreferrer" className="text-muted-foreground hover:text-primary transition-colors">
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          </div>

                          <p className="text-sm text-foreground/80 mt-2 border-l-2 border-primary/30 pl-3">
                            {sig.reasoning}
                          </p>
                        </div>
                        
                        <div className="flex flex-col items-end gap-2 text-xs text-muted-foreground ml-4">
                          <span>{new Date(sig.detectedAt).toLocaleTimeString()}</span>
                          <span className={`font-bold ${sig.score > 0.7 ? 'text-green-500' : 'text-yellow-500'}`}>
                            Score: {(sig.score * 100).toFixed(0)}/100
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
      </div>
    </div>
  );
}
