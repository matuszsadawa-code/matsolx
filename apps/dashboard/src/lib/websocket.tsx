"use client";

import { createContext, useContext, useEffect, useState, ReactNode, useRef } from 'react';

interface WebSocketContextType {
  isConnected: boolean;
  lastMessage: unknown | null;
  sendMessage: (msg: unknown) => void;
}

const WebSocketContext = createContext<WebSocketContextType>({
  isConnected: false,
  lastMessage: null,
  sendMessage: () => {},
});

export function WebSocketProvider({ children }: { children: ReactNode }) {
  const wsRef = useRef<WebSocket | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [lastMessage, setLastMessage] = useState<unknown>(null);

  useEffect(() => {
    let socket: WebSocket;
    let reconnectTimeout: NodeJS.Timeout;

    const connect = () => {
      const apiUrl = process.env.NEXT_PUBLIC_API_URL;
      const source = apiUrl && apiUrl.trim().length > 0
        ? apiUrl
        : (typeof window !== 'undefined'
            ? `${window.location.protocol}//${window.location.hostname}:3001`
            : 'http://localhost:3001');

      const normalized = source
        .replace(/^http:/i, 'ws:')
        .replace(/^https:/i, 'wss:');

      socket = new WebSocket(normalized);

      socket.onopen = () => {
        console.log('[Dashboard] Connected to Backend WS');
        setIsConnected(true);
      };

      socket.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          setLastMessage(data);
        } catch (err) {
          console.error('Failed to parse WS message', err);
        }
      };

      socket.onclose = () => {
        console.log('[Dashboard] Disconnected from Backend WS');
        setIsConnected(false);
        // Prosty auto-reconnect w dashboardzie
        reconnectTimeout = setTimeout(() => {
          connect();
        }, 3000);
      };

      wsRef.current = socket;
    };

    connect();

    return () => {
      clearTimeout(reconnectTimeout);
      if (wsRef.current) {
        wsRef.current.close();
      }
    };
  }, []);

  const sendMessage = (msg: unknown) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(msg));
    }
  };

  return (
    <WebSocketContext.Provider value={{ isConnected, lastMessage, sendMessage }}>
      {children}
    </WebSocketContext.Provider>
  );
}

export const useWebSocket = () => useContext(WebSocketContext);
