"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Activity, Wallet, Target, AlertTriangle, TrendingUp, TrendingDown, ArrowUpRight, ArrowDownRight, Shield, ShieldCheck } from "lucide-react";
import { useState, useEffect, useCallback } from "react";
import { useWebSocket } from "@/lib/websocket";
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip } from "recharts";

const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';

interface Stats {
  totalSol: number;
  totalPnl: number;
  dailyPnl: number;
  winRate: number;
  totalTrades: number;
  openPositions: number;
  unrealizedPnl: number;
  circuitBreakerActive: boolean;
}

interface Trade {
  id: string;
  tokenMint: string;
  action: string;
  amountSol: number;
  status: string;
  pnlSol?: number;
  pnlPercent?: number;
  entryTime: number;
  strategy?: string;
}

interface Snapshot { snapshotTime: number; totalSol: number; }

export default function DashboardPage() {
  const { lastMessage, isConnected } = useWebSocket();
  const [stats, setStats] = useState<Stats | null>(null);
  const [recentTrades, setRecentTrades] = useState<Trade[]>([]);
  const [equityCurve, setEquityCurve] = useState<{ t: string; sol: number }[]>([]);

  const fetchStats = useCallback(async () => {
    try {
      const [statsRes, tradesRes, snapshotsRes] = await Promise.all([
        fetch(`${API}/api/stats`),
        fetch(`${API}/api/trades?limit=5`),
        fetch(`${API}/api/portfolio/snapshots?limit=48`)
      ]);
      if (statsRes.ok) setStats(await statsRes.json());
      if (tradesRes.ok) setRecentTrades(await tradesRes.json());
      if (snapshotsRes.ok) {
        const snaps: Snapshot[] = await snapshotsRes.json();
        setEquityCurve(
          snaps.reverse().map(s => ({
            t: new Date(s.snapshotTime * 1000).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' }),
            sol: parseFloat(s.totalSol.toFixed(4))
          }))
        );
      }
    } catch {}
  }, []);

  useEffect(() => {
    fetchStats();
    const interval = setInterval(fetchStats, 10_000);
    return () => clearInterval(interval);
  }, [fetchStats]);

  // Odśwież przy nowym sygnale WS
  useEffect(() => {
    if (lastMessage && typeof lastMessage === 'object') {
      const msg = lastMessage as { topic: string };
      if (msg.topic === 'health' || msg.topic === 'log') fetchStats();
    }
  }, [lastMessage, fetchStats]);

  const pnlColor = (v?: number | null) =>
    !v ? 'text-slate-500' : v >= 0 ? 'text-emerald-400' : 'text-red-400';

  const msSince = (unix: number) => {
    const d = Math.floor((Date.now() / 1000 - unix) / 60);
    if (d < 1) return 'przed chwilą';
    if (d < 60) return `${d}m temu`;
    return `${Math.floor(d / 60)}h temu`;
  };

  return (
    <div className="space-y-6 animate-slide-up">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-gradient-brand">Panel Główny</h2>
          <p className="mt-1 text-sm text-slate-500">Przegląd portfela i aktualnych wyników agenta</p>
        </div>
        <Badge
          variant="outline"
          className={isConnected
            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
            : 'border-red-500/30 bg-red-500/10 text-red-400'
          }
        >
          <span className={`mr-2 inline-flex h-2 w-2 rounded-full ${isConnected ? 'bg-emerald-500 animate-pulse' : 'bg-red-500'}`} />
          {isConnected ? 'Live' : 'Offline'}
        </Badge>
      </div>

      {/* Stat cards */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card className="stat-card">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-slate-500">Balans Portfela</CardTitle>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/10">
              <Wallet className="h-4 w-4 text-emerald-400" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="font-mono text-2xl font-bold tracking-tight">{stats ? stats.totalSol.toFixed(4) : '—'} <span className="text-sm text-slate-500">SOL</span></div>
            <p className={`mt-1 flex items-center gap-1 text-xs font-medium ${pnlColor(stats?.totalPnl)}`}>
              {stats && stats.totalPnl >= 0 ? <ArrowUpRight className="h-3 w-3" /> : stats ? <ArrowDownRight className="h-3 w-3" /> : null}
              P&L: {stats ? (stats.totalPnl >= 0 ? '+' : '') + stats.totalPnl.toFixed(4) : '—'} SOL
            </p>
          </CardContent>
        </Card>

        <Card className="stat-card">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-slate-500">Dzisiejszy P&L</CardTitle>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-500/10">
              <Activity className="h-4 w-4 text-cyan-400" />
            </div>
          </CardHeader>
          <CardContent>
            <div className={`font-mono text-2xl font-bold tracking-tight ${pnlColor(stats?.dailyPnl)}`}>
              {stats ? (stats.dailyPnl >= 0 ? '+' : '') + stats.dailyPnl.toFixed(4) : '—'} <span className="text-sm text-slate-500">SOL</span>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Win rate: <span className="font-mono font-medium text-slate-300">{stats ? `${stats.winRate}%` : '—'}</span> ({stats?.totalTrades ?? 0} tradów)
            </p>
          </CardContent>
        </Card>

        <Card className="stat-card">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-slate-500">Otwarte Pozycje</CardTitle>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-500/10">
              <Target className="h-4 w-4 text-violet-400" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="font-mono text-2xl font-bold tracking-tight">{stats?.openPositions ?? 0} <span className="text-base text-slate-500">/ 5</span></div>
            <p className={`mt-1 flex items-center gap-1 text-xs font-medium ${pnlColor(stats?.unrealizedPnl)}`}>
              {stats && stats.unrealizedPnl >= 0 ? <ArrowUpRight className="h-3 w-3" /> : stats ? <ArrowDownRight className="h-3 w-3" /> : null}
              Unrealized: {stats ? (stats.unrealizedPnl >= 0 ? '+' : '') + stats.unrealizedPnl.toFixed(4) : '—'} SOL
            </p>
          </CardContent>
        </Card>

        <Card className={`stat-card ${stats?.circuitBreakerActive ? 'glow-red' : ''}`}>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-slate-500">Status Ryzyka</CardTitle>
            <div className={`flex h-8 w-8 items-center justify-center rounded-lg ${stats?.circuitBreakerActive ? 'bg-red-500/10' : 'bg-emerald-500/10'}`}>
              {stats?.circuitBreakerActive
                ? <Shield className="h-4 w-4 text-red-400" />
                : <ShieldCheck className="h-4 w-4 text-emerald-400" />
              }
            </div>
          </CardHeader>
          <CardContent>
            <div className={`text-lg font-bold ${stats?.circuitBreakerActive ? 'text-red-400' : 'text-emerald-400'}`}>
              {stats?.circuitBreakerActive ? 'Circuit Breaker' : 'Bezpieczny'}
            </div>
            <p className="mt-1 text-xs text-slate-500">Daily loss limit: <span className="font-mono font-medium text-slate-400">10%</span></p>
          </CardContent>
        </Card>
      </div>

      {/* Chart + Recent trades */}
      <div className="grid gap-4 lg:grid-cols-7">
        <Card className="glass lg:col-span-4">
          <CardHeader>
            <CardTitle className="text-sm font-semibold text-slate-300">Equity Curve</CardTitle>
          </CardHeader>
          <CardContent>
            {equityCurve.length > 1 ? (
              <ResponsiveContainer width="100%" height={280}>
                <AreaChart data={equityCurve}>
                  <defs>
                    <linearGradient id="solGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#10b981" stopOpacity={0.25} />
                      <stop offset="100%" stopColor="#10b981" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="t" tick={{ fontSize: 10, fill: '#64748b' }} tickLine={false} axisLine={false} interval="preserveStartEnd" />
                  <YAxis tick={{ fontSize: 10, fill: '#64748b' }} tickLine={false} axisLine={false} domain={['auto', 'auto']} />
                  <Tooltip
                    contentStyle={{ background: 'rgba(15,20,25,0.95)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '8px', fontSize: '12px' }}
                    itemStyle={{ color: '#e2e8f0' }}
                    labelStyle={{ color: '#64748b' }}
                    formatter={(v: number) => [`${v.toFixed(4)} SOL`, 'Balans']}
                  />
                  <Area type="monotone" dataKey="sol" stroke="#10b981" fill="url(#solGrad)" strokeWidth={2} dot={false} />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-[280px] flex-col items-center justify-center text-slate-500">
                <Activity className="mb-3 h-10 w-10 opacity-20" />
                <p className="text-sm">Brak danych snapshotu portfela</p>
                <p className="text-xs text-slate-600">Uruchom agenta aby zbierać dane</p>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="glass lg:col-span-3">
          <CardHeader>
            <CardTitle className="text-sm font-semibold text-slate-300">Ostatnie Transakcje</CardTitle>
          </CardHeader>
          <CardContent>
            {recentTrades.length === 0 ? (
              <div className="flex h-[240px] flex-col items-center justify-center text-slate-500">
                <TrendingUp className="mb-3 h-10 w-10 opacity-20" />
                <p className="text-sm">Brak transakcji</p>
              </div>
            ) : (
              <div className="space-y-3">
                {recentTrades.map(t => (
                  <div key={t.id} className="feed-item rounded-lg p-3">
                    <div className="flex items-start justify-between">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <Badge
                            variant="outline"
                            className={t.action === 'BUY'
                              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400 text-[11px]'
                              : 'border-red-500/30 bg-red-500/10 text-red-400 text-[11px]'
                            }
                          >
                            {t.action}
                          </Badge>
                          <span className="font-mono text-xs text-slate-400">{t.tokenMint.slice(0, 8)}…</span>
                          <Badge variant="outline" className="border-white/10 text-[10px] text-slate-500">
                            {t.status}
                          </Badge>
                        </div>
                        <p className="flex items-center gap-2 font-mono text-xs text-slate-500">
                          {t.amountSol.toFixed(3)} SOL
                          {t.pnlSol != null && (
                            <span className={`font-medium ${pnlColor(t.pnlSol)}`}>
                              {t.pnlSol >= 0 ? '+' : ''}{t.pnlSol.toFixed(4)} SOL
                            </span>
                          )}
                        </p>
                      </div>
                      <span className="text-[11px] text-slate-600 whitespace-nowrap">{msSince(t.entryTime)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
