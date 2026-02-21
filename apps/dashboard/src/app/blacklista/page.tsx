"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useEffect, useState, useCallback } from "react";

const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';

interface BlacklistEntry {
  id: string;
  tokenMint: string;
  reason: string;
  detectedBy: string;
  createdAt: number;
}

function fmtTime(unix?: number | null) {
  if (!unix) return '—';
  return new Date(unix * 1000).toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

const REASON_VARIANT: Record<string, 'destructive' | 'secondary' | 'outline'> = {
  honeypot: 'destructive',
  rug_pull: 'destructive',
  manual: 'secondary',
  default: 'outline'
};

export default function BlacklistaPage() {
  const [entries, setEntries] = useState<BlacklistEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [addMint, setAddMint] = useState('');
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`${API}/api/blacklist`);
      if (res.ok) setEntries(await res.json());
    } catch {}
    setLoading(false);
  }, []);

  useEffect(() => { load(); const t = setInterval(load, 15_000); return () => clearInterval(t); }, [load]);

  const removeEntry = async (mint: string) => {
    await fetch(`${API}/api/blacklist/${encodeURIComponent(mint)}`, { method: 'DELETE' });
    setEntries(e => e.filter(x => x.tokenMint !== mint));
  };

  const addEntry = async () => {
    const mint = addMint.trim();
    if (!mint) return;
    setAdding(true);
    await fetch(`${API}/api/blacklist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mint, reason: 'manual' })
    });
    setAddMint('');
    setAdding(false);
    await load();
  };

  const dayStart = Math.floor(new Date().setHours(0, 0, 0, 0) / 1000);
  const todayCount = entries.filter(e => (e.createdAt ?? 0) >= dayStart).length;

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-end">
        <div>
          <h2 className="text-3xl font-bold tracking-tight">Blacklista</h2>
          <p className="text-muted-foreground">Baza zbanowanych tokenów — ochrona przed honeypotami i rug pullami.</p>
        </div>
        <div className="flex gap-2">
          <input
            className="border rounded px-2 py-1 text-sm font-mono w-64 bg-background"
            placeholder="Mint address..."
            value={addMint}
            onChange={e => setAddMint(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && addEntry()}
          />
          <Button variant="destructive" size="sm" onClick={addEntry} disabled={adding || !addMint.trim()}>
            {adding ? 'Dodaję...' : 'Dodaj'}
          </Button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader><CardTitle>Zablokowane Tokeny</CardTitle></CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-red-500">{entries.length}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Dziś Dodano</CardTitle></CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">{todayCount}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Honeypoty</CardTitle></CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-orange-500">
              {entries.filter(e => e.reason === 'honeypot').length}
            </div>
            <p className="text-xs text-muted-foreground">Wykryte przez Risk Agent</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Ostatnio Zablokowane ({entries.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-sm text-muted-foreground py-4">Ładowanie...</p>
          ) : entries.length === 0 ? (
            <p className="text-sm text-muted-foreground py-4">Brak wpisów na blackliście.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Czas</TableHead>
                  <TableHead>Token Mint</TableHead>
                  <TableHead>Powód</TableHead>
                  <TableHead>Źródło</TableHead>
                  <TableHead className="text-right">Akcja</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {entries.map(row => (
                  <TableRow key={row.id}>
                    <TableCell className="text-muted-foreground text-xs">{fmtTime(row.createdAt)}</TableCell>
                    <TableCell className="font-mono text-xs">{row.tokenMint.slice(0, 12)}…</TableCell>
                    <TableCell>
                      <Badge variant={REASON_VARIANT[row.reason] ?? REASON_VARIANT.default}>
                        {row.reason}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs">{row.detectedBy}</TableCell>
                    <TableCell className="text-right">
                      <Button variant="outline" size="sm" onClick={() => removeEntry(row.tokenMint)}>
                        Usuń
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
