"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Radar,
  Wallet,
  MessageSquare,
  History,
  Activity,
  ShieldAlert,
  Settings,
  Bot,
  Timer,
  Zap
} from "lucide-react";
import { cn } from "@/lib/utils";

const navigation = [
  { name: "Panel Główny", href: "/", icon: LayoutDashboard },
  { name: "Skaner Live", href: "/skaner", icon: Radar },
  { name: "Smart Money", href: "/smart-money", icon: Wallet },
  { name: "Telegram Sygnały", href: "/telegram", icon: MessageSquare },
  { name: "Historia", href: "/historia", icon: History },
  { name: "Agenci", href: "/agenci", icon: Bot },
  { name: "Analityka", href: "/analityka", icon: Activity },
  { name: "Operacje", href: "/operacje", icon: Timer },
  { name: "Blacklista", href: "/blacklista", icon: ShieldAlert },
  { name: "Ustawienia", href: "/ustawienia", icon: Settings },
];

export function Sidebar() {
  const pathname = usePathname();

  return (
    <div className="flex h-full w-[260px] flex-col border-r border-white/4 bg-[#0c1017] px-3 py-5">
      {/* Brand */}
      <div className="mb-8 flex items-center gap-3 px-3">
        <div className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-linear-to-br from-emerald-500 to-cyan-500 font-mono text-sm font-black text-white shadow-lg shadow-emerald-500/20">
          S
          <div className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#0c1017] bg-emerald-400 animate-pulse" />
        </div>
        <div>
          <h1 className="text-lg font-bold tracking-tight text-gradient-brand">SLOLANA</h1>
          <p className="text-[10px] font-medium uppercase tracking-widest text-muted-foreground">Trading Agent</p>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 space-y-0.5">
        {navigation.map((item) => {
          const isActive = pathname === item.href;
          return (
            <Link
              key={item.name}
              href={item.href}
              className={cn(
                "group relative flex items-center rounded-lg px-3 py-2.5 text-[13px] font-medium transition-all duration-200",
                isActive
                  ? "bg-emerald-500/10 text-emerald-400"
                  : "text-slate-400 hover:bg-white/4 hover:text-slate-200"
              )}
            >
              {isActive && (
                <div className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]" />
              )}
              <item.icon
                className={cn(
                  "mr-3 h-[18px] w-[18px] shrink-0 transition-colors",
                  isActive ? "text-emerald-400" : "text-slate-500 group-hover:text-slate-300"
                )}
                aria-hidden="true"
              />
              {item.name}
            </Link>
          );
        })}
      </nav>

      {/* Footer status */}
      <div className="mt-auto space-y-3 border-t border-white/4 pt-4">
        <div className="mx-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="relative">
              <div className="h-2 w-2 rounded-full bg-emerald-500" />
              <div className="absolute inset-0 h-2 w-2 animate-ping rounded-full bg-emerald-500 opacity-40" />
            </div>
            <span className="text-xs text-slate-500">Online</span>
          </div>
          <div className="flex items-center gap-1.5 rounded-md bg-white/4 px-2 py-1 text-[10px] font-mono text-slate-500">
            <Zap className="h-3 w-3 text-emerald-500" />
            v2.0
          </div>
        </div>
      </div>
    </div>
  );
}
