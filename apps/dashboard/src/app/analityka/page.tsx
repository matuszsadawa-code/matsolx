"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Activity, TrendingUp, TrendingDown, RefreshCw, BarChart3, PieChart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis, CartesianGrid } from "recharts";

const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';

interface Trade {
  id: string;
  pnlSol: number | null;
  status: string;
  strategy: string;
  entryTime: number;
}

export default function AnalitykaPage() {
  const [trades, setTrades] = useState<Trade[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchTrades = async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API}/api/trades?limit=500`);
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

  const closedTrades = trades.filter(t => t.status === 'CLOSED');
  const winningTrades = closedTrades.filter(t => (t.pnlSol || 0) > 0);
  const losingTrades = closedTrades.filter(t => (t.pnlSol || 0) <= 0);
  
  const winRate = closedTrades.length > 0 ? (winningTrades.length / closedTrades.length) * 100 : 0;
  const totalPnl = closedTrades.reduce((acc, t) => acc + (t.pnlSol || 0), 0);
  const maxWin = Math.max(0, ...winningTrades.map(t => t.pnlSol || 0));
  const maxLoss = Math.min(0, ...losingTrades.map(t => t.pnlSol || 0));

  // Przygotowanie danych do wykresu PnL per dzień
  const pnlPerDay = closedTrades.reduce((acc, trade) => {
    const date = new Date(trade.entryTime * 1000).toLocaleDateString();
    if (!acc[date]) acc[date] = 0;
    acc[date] += (trade.pnlSol || 0);
    return acc;
  }, {} as Record<string, number>);

  const chartData = Object.entries(pnlPerDay).map(([date, pnl]) => ({
    date,
    pnl: Number(pnl.toFixed(4)),
    fill: pnl >= 0 ? "hsl(var(--chart-2))" : "hsl(var(--chart-1))"
  })).reverse();

  return (
    <div className="space-y-5 animate-slide-up">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10">
            <BarChart3 className="h-5 w-5 text-emerald-400" />
          </div>
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-gradient-brand">Analityka</h2>
            <p className="text-sm text-slate-500">Statystyki i wykresy strategii tradingowej</p>
          </div>
        </div>
        <Button onClick={fetchTrades} disabled={loading} variant="outline" size="sm" className="border-white/10 text-slate-400 hover:text-slate-200">
          <RefreshCw className={`mr-2 h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Odśwież
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card className="stat-card">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-slate-500">Win Rate</CardTitle>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-500/10">
              <PieChart className="h-4 w-4 text-cyan-400" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="font-mono text-2xl font-bold tracking-tight">{winRate.toFixed(1)}<span className="text-sm text-slate-500">%</span></div>
            <p className="mt-1 font-mono text-xs text-slate-500">
              <span className="text-emerald-400">{winningTrades.length}W</span> / <span className="text-red-400">{losingTrades.length}L</span>
            </p>
          </CardContent>
        </Card>
        
        <Card className="stat-card">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-slate-500">Realized PnL</CardTitle>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/10">
              <Activity className="h-4 w-4 text-emerald-400" />
            </div>
          </CardHeader>
          <CardContent>
            <div className={`font-mono text-2xl font-bold tracking-tight ${totalPnl >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
              {totalPnl > 0 ? '+' : ''}{totalPnl.toFixed(4)} <span className="text-sm text-slate-500">SOL</span>
            </div>
            <p className="mt-1 text-xs text-slate-500">Suma zrealizowanych pozycji</p>
          </CardContent>
        </Card>

        <Card className="stat-card">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-slate-500">Best Trade</CardTitle>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/10">
              <TrendingUp className="h-4 w-4 text-emerald-400" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="font-mono text-2xl font-bold tracking-tight text-emerald-400">
              +{maxWin.toFixed(4)} <span className="text-sm text-slate-500">SOL</span>
            </div>
            <p className="mt-1 text-xs text-slate-500">Najlepszy trade</p>
          </CardContent>
        </Card>

        <Card className="stat-card">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-slate-500">Worst Trade</CardTitle>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-red-500/10">
              <TrendingDown className="h-4 w-4 text-red-400" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="font-mono text-2xl font-bold tracking-tight text-red-400">
              {maxLoss.toFixed(4)} <span className="text-sm text-slate-500">SOL</span>
            </div>
            <p className="mt-1 text-xs text-slate-500">Najgorsza strata</p>
          </CardContent>
        </Card>
      </div>

      <Card className="glass">
        <C