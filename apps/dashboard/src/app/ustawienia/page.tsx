"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

const errMsg = (err: unknown, fallback: string) => {
  if (err instanceof Error && err.message) return err.message;
  return fallback;
};

interface WeightRow {
  agentName: string;
  weight: number;
  baseWeight: number | null;
  overrideWeight: number | null;
  winRate: number | null;
  wins: number;
  losses: number;
  sampleSize: number;
  updatedAt: number | null;
}

interface WeightsResponse {
  hasOverride: boolean;
  rows: WeightRow[];
  grouped: {
    scanner: number;
    smartMoney: number;
    technical: number;
  };
}

interface ScanJobSummary {
  id: string;
  enabled: boolean;
  mode: "interval" | "cron";
}

interface ConfigResponse {
  paperTrading: boolean;
  maxOpenPositions: number;
  maxTradeSol: number;
  dailyLossLimit: number;
  maxFdvUsd: number;
  maxTokenAgeMinutes: number;
  minLiquidityUsd: number;
  requireMultiAgent: boolean;
}

export default function UstawieniaPage() {
  const [weights, setWeights] = useState<WeightRow[]>([]);
  const [config, setConfig] = useState<ConfigResponse | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [hasOverride, setHasOverride] = useState(false);
  const [loadingWeights, setLoadingWeights] = useState(true);
  const [savingOverride, setSavingOverride] = useState(false);
  const [resettingOverride, setResettingOverride] = useState(false);
  const [scanJobs, setScanJobs] = useState<ScanJobSummary[]>([]);
  const [runningQuickScan, setRunningQuickScan] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const totalDraft = useMemo(() => {
    return Object.values(draft).reduce((sum, value) => {
      const parsed = Number.parseFloat(value);
      return Number.isFinite(parsed) && parsed >= 0 ? sum + parsed : sum;
    }, 0);
  }, [draft]);

  const mapRowsToDraft = (rows: WeightRow[]) => {
    const next: Record<string, string> = {};
    for (const row of rows) {
      next[row.agentName] = row.weight.toFixed(6);
    }
    return next;
  };

  const fetchWeights = async () => {
    setLoadingWeights(true);
    setError(null);
    try {
      const res = await fetch(`${API}/api/meta-learning/weights`);
      const data = (await res.json()) as WeightsResponse | { error: string };
      if (!res.ok) {
        const msg = "error" in data ? data.error : "Nie udało się pobrać wag.";
        throw new Error(msg);
      }
      const payload = data as WeightsResponse;
      setWeights(payload.rows);
      setHasOverride(payload.hasOverride);
      setDraft(mapRowsToDraft(payload.rows));
    } catch (err: unknown) {
      setError(errMsg(err, "Błąd pobierania wag."));
    } finally {
      setLoadingWeights(false);
    }
  };

  const fetchScanJobs = async () => {
    try {
      const res = await fetch(`${API}/api/scan-jobs`);
      if (!res.ok) return;
      setScanJobs(await res.json());
    } catch {
      // no-op in settings summary
    }
  };

  const fetchConfig = async () => {
    try {
      const res = await fetch(`${API}/api/config`);
      if (!res.ok) return;
      setConfig(await res.json());
    } catch {
      // no-op
    }
  };

  const togglePaperTrading = async (enabled: boolean) => {
    try {
      const res = await fetch(`${API}/api/config/toggle-paper`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled })
      });
      if (!res.ok) throw new Error("Failed to toggle paper trading");
      
      // Update local state optimistic
      setConfig(prev => prev ? { ...prev, paperTrading: enabled } : null);
    } catch (err: unknown) {
      setError(errMsg(err, "Nie udało się przełączyć trybu Paper Trading"));
    }
  };

  useEffect(() => {
    fetchWeights();
    fetchScanJobs();
    fetchConfig();
  }, []);

  const runQuickDeepScan = async () => {
    setRunningQuickScan(true);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch(`${API}/api/scanner/deep-scan`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestedBy: "dashboard-ustawienia" })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? "Deep scan failed");
      setMessage(`Deep scan uruchomiony (run: ${data.runId}).`);
    } catch (err: unknown) {
      setError(errMsg(err, "Nie udało się uruchomić deep scan"));
    } finally {
      setRunningQuickScan(false);
    }
  };

  const updateDraft = (agent: string, value: string) => {
    setDraft((prev) => ({ ...prev, [agent]: value }));
  };

  const saveOverride = async () => {
    setSavingOverride(true);
    setMessage(null);
    setError(null);
    try {
      const weightsPayload: Record<string, number> = {};
      for (const [agent, value] of Object.entries(draft)) {
        const parsed = Number.parseFloat(value);
        if (!Number.isFinite(parsed)) throw new Error(`Nieprawidłowa wartość dla ${agent}.`);
        if (parsed < 0 || parsed > 1) throw new Error(`Waga ${agent} musi być z zakresu 0..1.`);
        weightsPayload[agent] = parsed;
      }

      const res = await fetch(`${API}/api/meta-learning/weights/override`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ weights: weightsPayload })
      });
      const data = (await res.json()) as WeightsResponse | { error: string };
      if (!res.ok) {
        const msg = "error" in data ? data.error : "Nie udało się zapisać override.";
        throw new Error(msg);
      }

      const payload = data as WeightsResponse;
      setWeights(payload.rows);
      setHasOverride(payload.hasOverride);
      setDraft(mapRowsToDraft(payload.rows));
      setMessage("Override wag zapisany.");
    } catch (err: unknown) {
      setError(errMsg(err, "Błąd zapisu override."));
    } finally {
      setSavingOverride(false);
    }
  };

  const resetOverride = async () => {
    setResettingOverride(true);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch(`${API}/api/meta-learning/weights/override`, { method: "DELETE" });
      const data = (await res.json()) as WeightsResponse | { error: string };
      if (!res.ok) {
        const msg = "error" in data ? data.error : "Nie udało się zresetować override.";
        throw new Error(msg);
      }

      const payload = data as WeightsResponse;
      setWeights(payload.rows);
      setHasOverride(payload.hasOverride);
      setDraft(mapRowsToDraft(payload.rows));
      setMessage("Override został usunięty. Aktywne są wagi auto.");
    } catch (err: unknown) {
      setError(errMsg(err, "Błąd resetu override."));
    } finally {
      setResettingOverride(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-3xl font-bold tracking-tight">Ustawienia Systemu</h2>
        <p className="text-muted-foreground">
          Konfiguracja parametrów ryzyka, limitów i API.
        </p>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Limity Ryzyka</CardTitle>
            <CardDescription>Ochrona portfela przed wyzerowaniem</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex justify-between items-center">
              <div>
                <p className="font-medium">Tryb Paper Trading</p>
                <p className="text-sm text-muted-foreground">Symulacja handlu bez prawdziwych środków (tylko z pliku .env)</p>
              </div>
              <div className="flex items-center gap-3">
                <Switch 
                  checked={config?.paperTrading ?? false} 
                  onCheckedChange={togglePaperTrading}
                  disabled={config === null}
                />
                <div className={`font-bold px-3 py-1 rounded text-xs ${config?.paperTrading ? 'bg-amber-500/20 text-amber-500' : 'bg-green-500/20 text-green-500'}`}>
                  {config?.paperTrading ? 'Symulacja' : 'LIVE'}
                </div>
              </div>
            </div>
            <div className="flex justify-between items-center">
              <div>
                <p className="font-medium">Wymagane Multi-Agent</p>
                <p className="text-sm text-muted-foreground">Wymaga zgody &ge; 2 agentów przed zakupem</p>
              </div>
              <div className={`font-bold px-3 py-1 rounded ${config?.requireMultiAgent ? 'bg-green-500/20 text-green-500' : 'bg-muted text-muted-foreground'}`}>
                {config?.requireMultiAgent ? 'TAK' : 'NIE (Single Agent Opcjonalnie)'}
              </div>
            </div>
            <div className="flex justify-between items-center">
              <div>
                <p className="font-medium">Max otwartych pozycji</p>
                <p className="text-sm text-muted-foreground">Jednocześnie</p>
              </div>
              <div className="font-bold bg-muted px-3 py-1 rounded">{config?.maxOpenPositions ?? 5}</div>
            </div>
            <div className="flex justify-between items-center">
              <div>
                <p className="font-medium">Max SOL per trade</p>
                <p className="text-sm text-muted-foreground">Wielkość pojedynczego wejścia</p>
              </div>
              <div className="font-bold bg-muted px-3 py-1 rounded">{config?.maxTradeSol ?? 0.1} SOL</div>
            </div>
            <div className="flex justify-between items-center">
              <div>
                <p className="font-medium">Daily Loss Limit</p>
                <p className="text-sm text-muted-foreground">Circuit breaker po przekroczeniu</p>
              </div>
              <div className="font-bold bg-destructive text-destructive-foreground px-3 py-1 rounded">{config?.dailyLossLimit ?? 10}%</div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Anti-FOMO Filtry</CardTitle>
            <CardDescription>Zabezpieczenie przed kupowaniem górek</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex justify-between items-center">
              <div>
                <p className="font-medium">Max FDV (Fully Diluted Value)</p>
                <p className="text-sm text-muted-foreground">Odrzucaj jeśli wyższe niż</p>
              </div>
              <div className="font-bold bg-muted px-3 py-1 rounded">${((config?.maxFdvUsd ?? 5000000) / 1000000).toFixed(1)}M</div>
            </div>
            <div className="flex justify-between items-center">
              <div>
                <p className="font-medium">Max wiek tokenu</p>
                <p className="text-sm text-muted-foreground">Od momentu startu puli</p>
              </div>
              <div className="font-bold bg-muted px-3 py-1 rounded">{config?.maxTokenAgeMinutes ?? 10} min</div>
            </div>
            <div className="flex justify-between items-center">
              <div>
                <p className="font-medium">Wymagane liquidity</p>
                <p className="text-sm text-muted-foreground">Minimalna płynność (DEX)</p>
              </div>
              <div className="font-bold bg-muted px-3 py-1 rounded">&gt; ${config?.minLiquidityUsd ?? 2500}</div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>API & RPC Pool</CardTitle>
            <CardDescription>Zarządzanie połączeniami do sieci Solana</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex justify-between items-center">
              <div>
                <p className="font-medium flex items-center gap-2">Helius Free <span className="h-2 w-2 rounded-full bg-green-500" /></p>
                <p className="text-xs text-muted-foreground font-mono">https://mainnet.helius-rpc...</p>
              </div>
              <div className="text-sm text-muted-foreground">Latency: 24ms</div>
            </div>
            <div className="flex justify-between items-center border-t pt-3">
              <div>
                <p className="font-medium flex items-center gap-2">Chainstack Free <span className="h-2 w-2 rounded-full bg-green-500" /></p>
                <p className="text-xs text-muted-foreground font-mono">https://solana-mainnet.core...</p>
              </div>
              <div className="text-sm text-muted-foreground">Latency: 41ms</div>
            </div>
            <div className="flex justify-between items-center border-t pt-3">
              <div>
                <p className="font-medium flex items-center gap-2">Public Fallback <span className="h-2 w-2 rounded-full bg-yellow-500" /></p>
                <p className="text-xs text-muted-foreground font-mono">api.mainnet-beta.solana.com</p>
              </div>
              <div className="text-sm text-muted-foreground">Latency: 850ms</div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Operacje — Skrót</CardTitle>
            <CardDescription>Szybki deep scan i status schedulerów bez opuszczania ustawień.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap gap-2 text-sm text-muted-foreground">
              <span>Aktywne joby: {scanJobs.filter(j => j.enabled).length}</span>
              <span>Interval: {scanJobs.filter(j => j.mode === "interval").length}</span>
              <span>Cron: {scanJobs.filter(j => j.mode === "cron").length}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={runQuickDeepScan} disabled={runningQuickScan}>
                {runningQuickScan ? "Uruchamianie..." : "Uruchom Deep Scan"}
              </Button>
              <Button variant="outline" asChild>
                <Link href="/operacje">Otwórz pełny panel Operacje</Link>
              </Button>
              <Button variant="ghost" onClick={fetchScanJobs}>Odśwież status</Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Telegram Signal Monitor</CardTitle>
            <CardDescription>Konfiguracja śledzonych grup alpha</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-col space-y-2">
              <div className="flex justify-between items-center bg-muted p-2 rounded">
                <span className="font-medium">@Cryptocalls</span>
                <Button variant="ghost" size="sm" className="h-6 text-destructive">Usuń</Button>
              </div>
              <div className="flex justify-between items-center bg-muted p-2 rounded">
                <span className="font-medium">-1001234567890</span>
                <Button variant="ghost" size="sm" className="h-6 text-destructive">Usuń</Button>
              </div>
            </div>
            <Button variant="outline" className="w-full">Dodaj nową grupę</Button>
          </CardContent>
        </Card>

        <Card className="md:col-span-2">
          <CardHeader>
            <CardTitle>MetaLearning — Wagi Agentów</CardTitle>
            <CardDescription>
              Podgląd i ręczny override wag per-agent używanych przez Orchestratora.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className={`rounded px-2 py-1 font-medium ${hasOverride ? "bg-amber-500/20 text-amber-400" : "bg-green-500/20 text-green-400"}`}>
                {hasOverride ? "TRYB OVERRIDE" : "TRYB AUTO"}
              </span>
              <span className="text-muted-foreground">
                Suma aktualnego draftu: {totalDraft.toFixed(6)}
              </span>
            </div>

            {message && <p className="text-sm text-green-500">{message}</p>}
            {error && <p className="text-sm text-destructive">{error}</p>}

            {loadingWeights ? (
              <p className="text-sm text-muted-foreground">Ładowanie wag...</p>
            ) : weights.length === 0 ? (
              <p className="text-sm text-muted-foreground">Brak danych wag. Poczekaj na analizę MetaLearning lub dodaj override.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Agent</TableHead>
                    <TableHead>Waga aktywna</TableHead>
                    <TableHead>WinRate</TableHead>
                    <TableHead>W/L</TableHead>
                    <TableHead>Sample</TableHead>
                    <TableHead>Override</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {weights.map((row) => (
                    <TableRow key={row.agentName}>
                      <TableCell className="font-medium">{row.agentName}</TableCell>
                      <TableCell>{row.weight.toFixed(6)}</TableCell>
                      <TableCell>{row.winRate === null ? "—" : `${(row.winRate * 100).toFixed(1)}%`}</TableCell>
                      <TableCell>{row.wins}/{row.losses}</TableCell>
                      <TableCell>{row.sampleSize}</TableCell>
                      <TableCell className="w-44">
                        <Input
                          value={draft[row.agentName] ?? row.weight.toFixed(6)}
                          onChange={(e) => updateDraft(row.agentName, e.target.value)}
                          inputMode="decimal"
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}

            <div className="flex flex-wrap gap-2">
              <Button onClick={saveOverride} disabled={savingOverride || loadingWeights || weights.length === 0}>
                {savingOverride ? "Zapisywanie..." : "Zapisz override"}
              </Button>
              <Button variant="outline" onClick={fetchWeights} disabled={loadingWeights}>
                Odśwież
              </Button>
              <Button variant="destructive" onClick={resetOverride} disabled={resettingOverride || !hasOverride}>
                {resettingOverride ? "Resetowanie..." : "Reset do auto"}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
