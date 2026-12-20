export interface AiStatus {
  configured: boolean;
  model: string;
  baseUrl: string;
}

export async function fetchAiStatus(): Promise<AiStatus> {
  const res = await fetch('/api/ai/status', { cache: 'no-store' });
  return (await res.json()) as AiStatus;
}

export interface AiResponse {
  ok: boolean;
  text?: string;
  model?: string;
  error?: string;
  edges?: Array<{
    source: string;
    target: string;
    label: string;
    mechanism: string;
    sign: string;
    weight: number;
    confidence?: string;
    newNode?: { id: string; label: string; cluster: string };
  }>;
}

export async function askAi(body: {
  mode: 'analyze' | 'advise' | 'research' | 'graph-explain' | 'graph-expand' | 'translate' | 'brief';
  question?: string;
  text?: string;
  nodeId?: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
}): Promise<AiResponse> {
  const res = await fetch('/api/ai/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as AiResponse;
  if (!res.ok && !data.error) data.error = `HTTP ${res.status}`;
  return data;
}
