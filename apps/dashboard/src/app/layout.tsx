import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { Sidebar } from "@/components/layout/sidebar";
import { WebSocketProvider } from "@/lib/websocket";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
});

export const metadata: Metadata = {
  title: "SLOLANA Dashboard",
  description: "Solana Memecoin Scalp Trading Agent",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pl" className="dark">
      <body className={`${inter.variable} ${jetbrainsMono.variable} font-sans min-h-screen bg-background text-foreground antialiased`}>
        <WebSocketProvider>
          <div className="flex h-screen overflow-hidden">
            <Sidebar />
            <main className="relative flex-1 overflow-y-auto">
              <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(16,185,129,0.04)_0%,transparent_50%)]" />
              <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_bottom_left,rgba(6,182,212,0.03)_0%,transparent_50%)]" />
              <div className="relative z-10 mx-auto max-w-7xl p-6 lg:p-8">
                {children}
              </div>
            </main>
          </div>
        </WebSocketProvider>
      </body>
    </html>
  );
}
