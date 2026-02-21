"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { History, ExternalLink, ArrowUpRight, ArrowDownRight, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';

interface Trade {
  id: string;
  tokenMint: string;
  action: string;
  amountSol: number;
  priceEntry: number;
  priceExit: number | null;
  pnlSol: number | null;
  pnlPercent: number | null;
  status: string;
  strategy: string;
  entryTime: number;
  exitTime: number | null;
  txHashBuy: string | null;
  txHashSell: string | null;
}

export default function HistoriaPage() {
  const [trades, setTrades] = useState<Trade[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchTrades = async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API}/api/trades?limit=100`);
      if (res.ok) {
        setTrades(await res.json());
      }
    } catch (err) {
      console.error("Failed to fetch trades", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTrades();
  }, []);

  const formatDuration = (start: number, end: number | null) => {
    if (!end) return "Trwa...";
    const diff = end - start;
    if (diff < 60) return `${diff}s`;
    const m = Math.floor(diff / 60);
    const s = diff % 60;
    return `${m}m ${s}s`;
  };

  return (
    <div className="flex-1 space-y-4 p-4 md:p-8 pt-6">
      <div className="flex items-center justify-between space-y-2">
        <h2 className="text-3xl font-bold tracking-tight flex items-center gap-2">
          <History className="h-8 w-8 text-primary" />
          Historia Transakcji
        </h2>
        <Button onClick={fetchTrades} disabled={loading} variant="outline" size="sm">
          <RefreshCw className={`mr-2 h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          Odśwież
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Ostatnie 100 transakcji</CardTitle>
          <CardDescription>
            Lista zrealizowanych i otwartych trade'ów przez Orchestratora.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="rounded-md border">
            <div className="w-full overflow-auto">
              <table className="w-full text-sm text-left">
                <thead className="text-xs text-muted-foreground bg-muted/50 border-b">
                  <tr>
                    <th className="px-4 py-3 font-medium">Czas / Token</th>
                    <th className="px-4 py-3 font-medium">Typ / Strategia</th>
                    <th className="px-4 py-3 font-medium">Kwota (SOL)</th>
                    <th className="px-4 py-3 font-medium">Czas Trwania</th>
                    <th className="px-4 py-3 font-medium text-right">Wynik (PnL)</th>
                    <th className="px-4 py-3 font-medium text-right">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {trades.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                        Brak zapisanych transakcji w bazie danych.
                      </td>
                    </tr>
                  ) : (
                    trades.map((trade) => (
                      <tr key={trade.id} className="border-b last:border-0 hover:bg-muted/30 transition-colors">
                        <td className="px-4 py-3">
                          <div className="flex flex-col">
                            <span className="font-mono text-xs text-muted-foreground mb-1">
                              {new Date(trade.entryTime * 1000).toLocaleString()}
                            </span>
                            <div className="flex items-center gap-2">
                              <span className="font-medium bg-accent px-1.5 py-0.5 rounded text-xs">{trade.tokenMint.slice(0, 8)}...</span>
                              <a href={`https://dexscreener.com/solana/${trade.tokenMint}`} target="_blank" rel="noreferrer" className="text-muted-foreground hover:text-primary">
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-col gap-1 items-start">
                            <Badge variant="outline" className="font-mono">{trade.strategy}</Badge>
                            {trade.txHashBuy && (
                              <a href={`https://solscan.io/tx/${trade.txHashBuy}`} target="_blank" rel="noreferrer" className="text-[10px] text-muted-foreground hover:text-primary flex items-center">
                                Buy TX <ExternalLink className="ml-1 h-2 w-2" />
                              </a>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-medium">
                          {trade.amountSol.toFixed(3)}
                        </td>
                        <td className="px-4 py-3 text-muted-foreground text-xs">
                          {formatDuration(trade.entryTime, trade.exitTime)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {trade.status === 'CLOSED' ? (
                            <div className="flex flex-col items-end gap-1">
                              <span className={`font-bold flex items-center ${(trade.pnlSol ?? 0) >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                                {(trade.pnlSol ?? 0) >= 0 ? <ArrowUpRight className="h-3 w-3 mr-1" /> : <ArrowDownRight className="h-3 w-3 mr-1" />}
                                {(trade.pnlSol ?? 0) > 0 ? '+' : ''}{(trade.pnlSol ?? 0).toFixed(4)} SOL
                              </span>
                              <Badge className={(trade.pnlPercent ?? 0) >= 0 ? 'bg-green-500/20 text-green-500 hover:bg-green-500/20 border-green-500/30' : 'bg-red-500/20 text-red-500 hover:bg-red-500/20 border-red-500/30'}>
                                {(trade.pnlPercent ?? 0) > 0 ? '+' : ''}{(trade.pnlPercent ?? 0).toFixed(2)}%
                              </Badge>
                            </div>
                          ) : (
                            <span className="text-muted-foreground italic">W toku...</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Badge className={trade.status === 'OPEN' ? 'bg-blue-500 hover:bg-blue-600' : 'bg-zinc-500 hover:bg-zinc-600'}>
                            {trade.status}
                          </Badge>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
