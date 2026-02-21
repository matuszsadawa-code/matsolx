"use client";

import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Radar, Zap, ExternalLink, Wrench, RefreshCcw } from "lucide-react";
import { useEffect, useState } from "react";
import { useWebSocket } from "@/lib/websocket";

const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';
const MAX_TOKENS = 50;

interface LiveToken {
  mint: string;
  symbol?: string;
  name?: string;
  signalType?: string;
  score?: number;
  reasoning?: string;
  agentName?: string;
  detectedAt: number;
}

type JsonRecord = Record<string, unknown>;

interface ScannerDiagnostics {
  feedStatus: "active" | "empty";
  latestScannerSignalAt: number | null;
  recentSignals: {
    scanner: number;
    liquiditySniper: number;
    uniqueMints: number;
  };
  health?: {
    connections?: {
      pumpPortal?: boolean;
    };
  };
}

export default function SkanerPage() {
  const { isConnected, lastMessage } = useWebSocket();
  const [tokens, setTokens] = useState<LiveToken[]>([]);
  const [diagnostics, setDiagnostics] = useState<ScannerDiagnostics | null>(null);
  const [loadingDiagnostics, setLoadingDiagnostics] = useState(true);
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [runningDeepScan, setRunningDeepScan] = useState(false);

  const errMsg = (err: unknown, fallback: string) => {
    if (err instanceof Error && err.message) return err.message;
    return fallback;
  };

  useEffect(() => {
    const fetchDiagnostics = async () => {
      setLoadingDiagnostics(true);
      try {
        const res = await fetch(`${API}/api/scanner/diagnostics`);
        if (!res.ok) return;
        setDiagnostics(await res.json());
      } catch (err) {
        console.error("Failed to fetch scanner diagnostics", err);
      } finally {
        setLoadingDiagnostics(false);
      }
    };

    fetchDiagnostics();
    const t = setInterval(fetchDiagnostics, 10_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const fetchSignals = async () => {
      try {
        const res = await fetch(`${API}/api/signals?limit=100`);
        if (!res.ok) return;
        const sigs = (await res.json()) as JsonRecord[];
        const items: LiveToken[] = sigs
          .filter(s => s.agentName === 'Scanner' || s.agentName === 'LiquiditySniper')
          .map(s => {
            let meta: JsonRecord = {};
            try {
              if (typeof s.metadataJson === 'string') meta = JSON.parse(s.metadataJson) as JsonRecord;
            } catch {}
            return {
              mint: String(s.tokenMint ?? ''),
              symbol: String(meta.symbol ?? 'UNK'),
              name: String(meta.name ?? 'Unknown'),
              signalType: typeof s.signalType === 'string' ? s.signalType : undefined,
              score: typeof s.score === 'number' ? s.score : undefined,
              agentName: typeof s.agentName === 'string' ? s.agentName : undefined,
              reasoning: typeof s.reasoning === 'string' ? s.reasoning : undefined,
              detectedAt: Number(s.createdAt ?? 0) * 1000
            };
          });

        const unique = items.reduce((acc, current) => {
          if (!acc.find(item => item.mint === current.mint)) acc.push(current);
          return acc;
        }, [] as LiveToken[]);

        setTokens(unique.slice(0, MAX_TOKENS));
      } catch (err) {
        console.error("Failed to fetch recent scanner signals", err);
      }
    };
    fetchSignals();
  }, []);

  useEffect(() => {
    if (!lastMessage) return;

    const msg = (lastMessage ?? {}) as { topic?: string; data?: JsonRecord };
    const topic = msg?.topic;
    if (topic !== 'signal:new' && topic !== 'signal') return;

    const data = msg?.data;
    if (!data) return;
    if (data.agentName !== 'Scanner' && data.agentName !== 'LiquiditySniper') return;

    setTokens(prev => {
      if (prev.some(t => t.mint === data.tokenMint)) return prev;

      const newToken: LiveToken = {
        mint: String(data.tokenMint ?? ''),
        name: String((data.metadata as JsonRecord | undefined)?.name ?? 'Unknown'),
        symbol: String((data.metadata as JsonRecord | undefined)?.symbol ?? 'UNK'),
        signalType: typeof data.signalType === 'string' ? data.signalType : undefined,
        score: typeof data.score === 'number' ? data.score : undefined,
        agentName: typeof data.agentName === 'string' ? data.agentName : undefined,
        reasoning: typeof data.reasoning === 'string' ? data.reasoning : undefined,
        detectedAt: Date.now()
      };

      return [newToken, ...prev].slice(0, MAX_TOKENS);
    });
  }, [lastMessage]);

  const scoreLabel = (score?: number) => {
    if (typeof score !== "number") return "—";
    return `${(score * 100).toFixed(0)}/100`;
  };

  const runDeepScan = async () => {
    setRunningDeepScan(true);
    setScanMessage(null);
    setScanError(null);
    try {
      const res = await fetch(`${API}/api/scanner/deep-scan`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestedBy: "dashboard-skaner" })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? "Deep scan failed");
      setScanMessage(`Deep scan uruchomiony (run: ${data.runId}).`);
    } catch (err: unknown) {
      setScanError(errMsg(err, "Nie udało się uruchomić deep scan"));
    } finally {
      setRunningDeepScan(false);
    }
  };

  return (
    <div className="space-y-5 animate-slide-up">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-cyan-500/10">
            <Radar className="h-5 w-5 text-cyan-400" />
          </div>
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-gradient-brand">Skaner Live</h2>
            <p className="text-sm text-slate-500">Real-time token discovery feed</p>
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
          <CardTitle className="flex items-center gap-2 text-sm font-semibold text-slate-300">
            <Wrench className="h-4 w-4 text-slate-400" /> Diagnostyka feedu
          </CardTitle>
          <CardDescription className="text-slate-500">Status połączeń i szybkie akcje naprawcze</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {loadingDiagnostics ? (
            <p className="text-slate-500">Ładowanie diagnostyki...</p>
          ) : !diagnostics ? (
            <p className="text-red-400">Brak danych diagnostycznych.</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" className={diagnostics.feedStatus === "active" ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400" : "border-amber-500/30 bg-amber-500/10 text-amber-400"}>
                  Feed: {diagnostics.feedStatus === "active" ? "AKTYWNY" : "PUSTY"}
                </Badge>
                <Badge variant="outline" className={diagnostics.health?.connections?.pumpPortal ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400" : "border-red-500/30 bg-red-500/10 text-red-400"}>
                  PumpPortal: {diagnostics.health?.connections?.pumpPortal ? "OK" : "DOWN"}
                </Badge>
                <span className="font-mono text-xs text-slate-500">
                  10m: S={diagnostics.recentSignals.scanner} LS={diagnostics.recentSignals.liquiditySniper} U={diagnostics.recentSignals.uniqueMints}
                </span>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button onClick={runDeepScan} disabled={runningDeepScan} size="sm">
                  {runningDeepScan ? "Uruchamianie..." : "Deep Scan"}
                </Button>
                <Button variant="outline" size="sm" onClick={() => window.location.reload()}>
                  <RefreshCcw className="mr-2 h-3.5 w-3.5" /> Odśwież
                </Button>
                <Button variant="ghost" size="sm" asChild>
                  <Link href="/operacje">Operacje</Link>
                </Button>
              </div>
            </>
          )}

          {scanMessage && <p className="text-emerald-400 text-xs">{scanMessage}</p>}
          {scanError && <p className="text-red-400 text-xs">{scanError}</p>}
        </CardContent>
      </Card>

      <Card className="glass">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-semibold text-slate-300">Ostatnio wykryte tokeny</CardTitle>
          <CardDescription className="text-slate-500">
            Live feed z PumpPortal &middot; Scanner / LiquiditySniper
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ScrollArea className="h-[600px] w-full rounded-lg border border-white/4 p-3">
            <div className="space-y-2">
              {tokens.length === 0 ? (
                <div className="flex flex-col items-center justify-center pt-24 text-slate-500">
                  <Radar className="mb-4 h-12 w-12 opacity-15" />
                  <p className="text-sm">Brak sygnałów</p>
                  <p className="text-xs text-slate-600">Uruchom serwer i odczekaj chwilę...</p>
                </div>
              ) : (
                tokens.map((token, idx) => (
                  <div key={`${token.mint}-${idx}`} className="feed-item rounded-lg p-3">
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-sm font-bold text-slate-200">${token.symbol ?? 'UNK'}</span>
                        <span className="truncate text-xs text-slate-500">{token.name ?? 'Unknown'}</span>
                        <Badge variant="outline" className={token.agentName === 'LiquiditySniper' ? 'border-violet-500/30 bg-violet-500/10 text-violet-400 text-[10px]' : 'border-cyan-500/30 bg-cyan-500/10 text-cyan-400 text-[10px]'}>
                          {token.agentName ?? 'Scanner'}
                        </Badge>
                        {typeof token.score === 'number' && token.score > 0.6 && (
                          <Badge variant="outline" className="border-emerald-500/30 bg-emerald-500/10 text-emerald-400 text-[10px]">
                            <Zap className="mr-1 h-3 w-3" />
                            High
                          </Badge>
                        )}
                      </div>
                      <span className="shrink-0 font-mono text-[10px] text-slate-600">
                        {new Date(token.detectedAt).toLocaleTimeString()}
                      </span>
                    </div>

                    <p className="break-all font-mono text-[10px] text-slate-600">{token.mint}</p>

                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="font-mono text-xs text-slate-400">Score: <strong className="text-slate-200">{scoreLabel(token.score)}</strong></span>
                      <div className="flex gap-3 text-[11px]">
                        <a href={`https://dexscreener.com/solana/${token.mint}`} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-slate-500 hover:text-emerald-400 transition-colors">
                          DexScreener <ExternalLink className="h-3 w-3" />
                        </a>
                        <a href={`https://pump.fun/${token.mint}`} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-slate-500 hover:text-emerald-400 transition-colors">
                          Pump.fun <ExternalLink className="h-3 w-3" />
                        </a>
                      </div>
                    </div>

                    {token.reasoning && (
                      <p className="mt-2 text-xs leading-relaxed text-slate-400">{token.reasoning}</p>
                    )}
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
