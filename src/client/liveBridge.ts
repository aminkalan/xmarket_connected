export function resolveWsUrl(protocol: string, host: string, savedUrl?: string): string {
  const wsProto = protocol === 'https:' ? 'wss:' : 'ws:';
  const fallback = host ? `${wsProto}//${host}/ws` : 'ws://127.0.0.1:3000/ws';
  const trimmed = (savedUrl || '').trim();
  if (!trimmed || trimmed === 'ws://127.0.0.1:8765/ws' || trimmed === 'ws://localhost:8765/ws') {
    return fallback;
  }
  return trimmed;
}

export interface RefreshResponse {
  ok: boolean;
  error?: string;
  bootstrap?: unknown;
}

export async function triggerServerRefresh(adapter?: string, withHistory = false): Promise<RefreshResponse> {
  const res = await fetch('/api/live/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ adapter: adapter || undefined, withHistory }),
  });
  return (await res.json()) as RefreshResponse;
}
