/**
 * Coarena model API client (OpenAI-compatible `/chat/completions`).
 * The key is read from the environment only — never from source or the browser.
 */

export interface AiConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
}

export type Env = Record<string, string | undefined>;

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface CompletionResult {
  text: string;
  model: string;
  usage?: unknown;
}

export const DEFAULT_BASE_URL = 'https://jarvisai.to/v1';
export const DEFAULT_MODEL = 'gpt-6-astra';

export function readAiConfig(env: Env): AiConfig | null {
  const apiKey = String(env.COARENA_API_KEY || env.JARVISAI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_COARENA_KEY') return null;
  return {
    apiKey,
    baseUrl: String(env.COARENA_BASE_URL || env.JARVISAI_BASE_URL || DEFAULT_BASE_URL).trim().replace(/\/+$/, ''),
    model: String(env.COARENA_MODEL || env.JARVISAI_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL,
  };
}

function extractText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && typeof (part as { text?: string }).text === 'string') {
          return (part as { text: string }).text;
        }
        return '';
      })
      .join('');
  }
  return '';
}

export async function complete(
  cfg: AiConfig,
  messages: ChatMessage[],
  opts: { maxTokens?: number; temperature?: number; timeoutMs?: number } = {}
): Promise<CompletionResult> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 45_000);

  try {
    const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: cfg.model,
        messages,
        temperature: opts.temperature ?? 0.25,
        max_tokens: opts.maxTokens ?? 1600,
        stream: false,
      }),
    });

    const raw = await res.text();
    let data: {
      error?: { message?: string; type?: string };
      choices?: Array<{ message?: { content?: unknown }; text?: string }>;
      model?: string;
      usage?: unknown;
    } = {};
    try {
      data = JSON.parse(raw) as typeof data;
    } catch {
      if (!res.ok) throw new Error(`پاسخ نامعتبر از سرویس مدل (HTTP ${res.status})`);
    }

    if (!res.ok) {
      const msg = data.error?.message || `HTTP ${res.status}`;
      throw new Error(`سرویس مدل: ${msg}`);
    }

    const choice = data.choices?.[0];
    const text = (extractText(choice?.message?.content) || choice?.text || '').trim();
    if (!text) throw new Error('پاسخ خالی از سرویس مدل دریافت شد');

    return { text, model: data.model || cfg.model, usage: data.usage };
  } finally {
    clearTimeout(timer);
  }
}
