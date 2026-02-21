"use client";

import { useEffect, useState } from "react";
import { useWebSocket } from "@/lib/websocket";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Cpu, Terminal, CheckCircle2, AlertCircle } from "lucide-react";

const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';

interface AgentStatus {
  name: string;
  healthy: boolean;
}

interface LogEntry {
  id: string;
  agentName: string;
  level: string;
  message: string;
  createdAt: number;
}

export default function AgenciPage() {
  const { isConnected, lastMessage } = useWebSocket();
  const [agents, setAgents] = useState<AgentStatus[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const mapHealthToAgents = (healthData: any): AgentStatus[] => {
    const entries = Object.entries(healthData?.agents ?? {}) as Array<[string, unknown]>;
    return entries.map(([name, healthy]) => ({
      name,
      healthy: Boolean(healthy)
    }));
  };

  useEffect(() => {
    const fetchData = async () => {
      try {
        const [healthRes, logsRes] = await Promise.all([
          fetch(`${API}/api/health`),
          fetch(`${API}/api/logs?limit=100`)
        ]);
        
        if (healthRes.ok) {
          const healthData = await healthRes.json();
          setAgents(mapHealthToAgents(healthData));
        }

        if (logsRes.ok) {
          setLogs(await logsRes.json());
        }
      } catch (err) {
        console.error("Failed to fetch agents data", err);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
    const t = setInterval(fetchData, 10000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!lastMessage) return;

    const msg = lastMessage as any;
    const topic = msg?.topic;
    if (topic !== 'log' && topic !== 'log:new') return;

    const data = msg?.data;
    if (!data) return;

    setLogs(prev => {
      const newLog: LogEntry = {
        id: Math.random().toString(),
        agentName: String(data.agentName ?? 'System'),
        level: String(data.level ?? 'info'),
        message: String(data.message ?? ''),
        createdAt: Math.floor(Date.now() / 1000)
      };
      return [newLog, ...prev].slice(0, 200);
    });
  }, [lastMessage]);

  const getStatusIcon = (healthy: boolean) => {
    return healthy
      ? <CheckCircle2 className="h-4 w-4 text-green-500" />
      : <AlertCircle className="h-4 w-4 text-red-500" />;
  };

  const getLogLevelColor = (level: string) => {
    switch (level) {
      case 'error': return 'text-red-500';
      case 'warn': return 'text-yellow-500';
      case 'info': return 'text-blue-400';
      default: return 'text-muted-foreground';
    }
  };

  return (
    <div className="space-y-5 animate-slide-up">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-500/10">
            <Cpu className="h-5 w-5 text-violet-400" />
          </div>
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-gradient-brand">Monitor Agentów</h2>
            <p className="text-sm text-slate-500">Status i logi systemu multi-agent</p>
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
          {isConnected ? 'Connected' : 'Disconnected'}
        </Badge>
      </div>

      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
        {loading ? (
          <div className="col-span-4 glass rounded-lg p-8 text-center text-slate-500">
            Ładowanie stanu agentów...
          </div>
        ) : agents.length === 0 ? (
          <div className="col-span-4 glass rounded-lg p-8 text-center text-slate-500">
            Brak danych o agentach. Upewnij się, że serwer działa.
          </div>
        ) : (
          agents.map((agent) => (
            <Card key={agent.name} className={`stat-card ${agent.healthy ? '' : 'glow-red'}`}>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-xs font-medium uppercase tracking-wider text-slate-500">{agent.name}</CardTitle>
                {getStatusIcon(agent.healthy)}
              </CardHeader>
              <CardContent>
                <Badge variant="outline" className={agent.healthy ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400' : 'border-red-500/30 bg-red-500/10 text-red-400'}>
                  {agent.healthy ? "ONLINE" : "OFFLINE"}
                </Badge>
              </CardContent>
            </Card>
          ))
        )}
      </div>

      <Card className="glass">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold text-slate-300">
            <Terminal className="h-4 w-4 text-slate-400" />
            Logi Agentów
          </CardTitle>
        </CardHeader>
        <CardContent>
          <ScrollArea className="h-[420px] rounded-lg border border-white/4 p-2">
            <div className="space-y-1">
              {logs.length === 0 ? (
                <p className="p-4 text-center text-sm text-slate-500">Brak logów.</p>
              ) : (
                logs.map((log) => (
                  <div key={log.id} className="feed-item rounded-md px-3 py-2 text-xs">
                    <div className="mb-0.5 flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-300">{log.agentName}</span>
                      <span className={getLogLevelColor(log.level)}>{log.level.toUpperCase()}</span>
                    </div>
                    <p className="text-slate-500 leading-relaxed">{log.message}</p>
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
