import { WebSocketServer, WebSocket } from 'ws';

// Globalna instancja wss i funkcja rozgłaszania
export let wss: WebSocketServer | null = null;

export function initWsHub(server: any) {
  wss = new WebSocketServer({ server });
  
  wss.on('connection', (ws: WebSocket) => {
    console.log('[WS Hub] Dashboard podłączony');
    ws.on('close', () => console.log('[WS Hub] Dashboard rozłączony'));
  });
  
  return wss;
}

export function broadcastToDashboard(topic: string, data: any) {
  if (!wss) return;
  const payload = JSON.stringify({ topic, data });
  wss.clients.forEach(client => {
    if (client.readyState === 1 /* WebSocket.OPEN */) client.send(payload);
  });
}
