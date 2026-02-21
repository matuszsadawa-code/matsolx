"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PlayCircle, RefreshCcw, Timer } from "lucide-react";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

const errMsg = (err: unknown, fallback: string) => {
  if (err instanceof Error && err.message) return err.message;
  return fallback;
};

type JobMode = "interval" | "cron";

interface ScanJob {
  id: string;
  name: string;
  mode: JobMode;
  intervalSeconds: number | null;
  cronExpr: string | null;
  enabled: boolean;
  lastRunAt: number | null;
  nextRunAt: number | null;
}

interface ScanRun {
  id: string;
  triggerType: "manual" | "scheduler";
  status: "RUNNING" | "SUCCESS" | "FAILED";
  startedAt: number;
  finishedAt: number | null;
  discoveredTokens: number;
  requestedBy: string;
  notes: string | null;
}

export default function OperacjePage() {
  const [jobs, setJobs] = useState<ScanJob[]>([]);
  const [runs, setRuns] = useState<ScanRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [manualRunning, setManualRunning] = useState(false);
  const [mode, setMode] = useState<JobMode>("interval");
  const [name, setName] = useState("");
  const [intervalSeconds, setIntervalSeconds] = useState("300");
  const [cronExpr, setCronExpr] = useState("*/15 * * * *");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    try {
      const [jobsRes, runsRes] = await Promise.all([
        fetch(`${API}/api/scan-jobs`),
        fetch(`${API}/api/scan-runs?limit=50`)
      ]);

      if (jobsRes.ok) {
        setJobs(await jobsRes.json());
      }
      if (runsRes.ok) {
        setRuns(await runsRes.json());
      }
    } catch (err) {
      console.error("Failed to fetch operations", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
    const t = setInterval(fetchData, 10_000);
    return () => clearInterval(t);
  }, [fetchData]);

  const triggerDeepScan = async () => {
    setManualRunning(true);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch(`${API}/api/scanner/deep-scan`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestedBy: "dashboard-operacje" })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? "Deep scan failed");
      setMessage(`Deep scan uruchomiony. Run ID: ${data.runId}`);
      await fetchData();
    } catch (err: unknown) {
      setError(errMsg(err, "Błąd uruchamiania deep scan"));
    } finally {
      setManualRunning(false);
    }
  };

  const createJob = async () => {
    setSubmitting(true);
    setMessage(null);
    setError(null);

    try {
      const payload = {
        name,
        mode,
        intervalSeconds: mode === "interval" ? Number.parseInt(intervalSeconds, 10) : undefined,
        cronExpr: mode === "cron" ? cronExpr : undefined,
        enabled: true
      };

      const res = await fetch(`${API}/api/scan-jobs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? "Nie udało się utworzyć joba");

      setMessage("Job został utworzony.");
      setName("");
      await fetchData();
    } catch (err: unknown) {
      setError(errMsg(err, "Błąd tworzenia joba"));
    } finally {
      setSubmitting(false);
    }
  };

  const toggleJob = async (job: ScanJob) => {
    const res = await fetch(`${API}/api/scan-jobs/${job.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: !job.enabled })
    });
    if (res.ok) await fetchData();
  };

  const deleteJob = async (job: ScanJob) => {
    const res = await fetch(`${API}/api/scan-jobs/${job.id}`, { method: "DELETE" });
    if (res.ok) await fetchData();
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-3xl font-bold tracking-tight">Operacje</h2>
        <p className="text-muted-foreground">Deep scan, harmonogram zadań i historia runów.</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><PlayCircle className="h-5 w-5" /> Deep Scan (manual)</CardTitle>
          <CardDescription>Ręczne wymuszenie rozszerzonego skanowania feedu.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3">
          <Button onClick={triggerDeepScan} disabled={manualRunning}>
            {manualRunning ? "Uruchamianie..." : "Uruchom Deep Scan"}
          </Button>
          <Button variant="outline" onClick={fetchData}><RefreshCcw className="mr-2 h-4 w-4" /> Odśwież</Button>
          <Button variant="secondary" asChild><Link href="/ustawienia">Skrót w Ustawieniach</Link></Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Timer className="h-5 w-5" /> Scheduler (interval + cron)</CardTitle>
          <CardDescription>Tworzenie i zarządzanie zadaniami cyklicznymi.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 md:grid-cols-4">
            <Input placeholder="Nazwa joba" value={name} onChange={(e) => setName(e.target.value)} />
            <select
              className="h-10 rounded-md border bg-background px-3 text-sm"
              value={mode}
              onChange={(e) => setMode(e.target.value as JobMode)}
            >
              <option value="interval">Interval</option>
              <option value="cron">Cron</option>
            </select>
            {mode === "interval" ? (
              <Input value={intervalSeconds} onChange={(e) => setIntervalSeconds(e.target.value)} placeholder="Sekundy (>=30)" />
            ) : (
              <Input value={cronExpr} onChange={(e) => setCronExpr(e.target.value)} placeholder="Cron (5 pól)" />
            )}
            <Button onClick={createJob} disabled={submitting || !name.trim()}>{submitting ? "Zapisywanie..." : "Dodaj job"}</Button>
          </div>

          {loading ? (
            <p className="text-sm text-muted-foreground">Ładowanie jobów...</p>
          ) : jobs.length === 0 ? (
            <p className="text-sm text-muted-foreground">Brak zaplanowanych zadań.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nazwa</TableHead>
                  <TableHead>Tryb</TableHead>
                  <TableHead>Konfiguracja</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Następny run</TableHead>
                  <TableHead>Akcje</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {jobs.map((job) => (
                  <TableRow key={job.id}>
                    <TableCell className="font-medium">{job.name}</TableCell>
                    <TableCell>{job.mode}</TableCell>
                    <TableCell>{job.mode === "interval" ? `${job.intervalSeconds ?? "-"}s` : (job.cronExpr ?? "-")}</TableCell>
                    <TableCell>
                      <Badge variant={job.enabled ? "default" : "secondary"}>{job.enabled ? "ENABLED" : "DISABLED"}</Badge>
                    </TableCell>
                    <TableCell>{job.nextRunAt ? new Date(job.nextRunAt * 1000).toLocaleString() : "-"}</TableCell>
                    <TableCell className="space-x-2">
                      <Button size="sm" variant="outline" onClick={() => toggleJob(job)}>{job.enabled ? "Wyłącz" : "Włącz"}</Button>
                      <Button size="sm" variant="destructive" onClick={() => deleteJob(job)}>Usuń</Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Historia runów (audit trail)</CardTitle>
          <CardDescription>Ostatnie uruchomienia deep scan, manualne i schedulerowe.</CardDescription>
        </CardHeader>
        <CardContent>
          {runs.length === 0 ? (
            <p className="text-sm text-muted-foreground">Brak runów.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Start</TableHead>
                  <TableHead>Trigger</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Discovered</TableHead>
                  <TableHead>Requested By</TableHead>
                  <TableHead>Notatka</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {runs.map((run) => (
                  <TableRow key={run.id}>
                    <TableCell>{new Date(run.startedAt * 1000).toLocaleString()}</TableCell>
                    <TableCell>{run.triggerType}</TableCell>
                    <TableCell>
                      <Badge variant={run.status === "SUCCESS" ? "default" : run.status === "FAILED" ? "destructive" : "secondary"}>{run.status}</Badge>
                    </TableCell>
                    <TableCell>{run.discoveredTokens}</TableCell>
                    <TableCell>{run.requestedBy}</TableCell>
                    <TableCell className="max-w-[340px] truncate" title={run.notes ?? ""}>{run.notes ?? "-"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {message && <p className="text-sm text-green-500">{message}</p>}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
