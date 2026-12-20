/**
 * Abuse controls for the paid model endpoints: only same-origin browsers may
 * call them, and each visitor plus the whole site gets a daily ceiling.
 *
 * Counters must outlive an isolate, so the Workers entry stores them in D1 and
 * the dev server keeps them in memory. Only a pseudonymous hash of the client
 * address is stored, never the address itself.
 */

export interface Limits {
  perVisitor: number;
  global: number;
}

const DEFAULT_PER_VISITOR = 20;
const DEFAULT_GLOBAL = 300;
const SALT = 'aluminium-terminal-v1';

function positiveInt(raw: unknown, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : fallback;
}

export function readLimits(env: Record<string, string | undefined>): Limits {
  return {
    perVisitor: positiveInt(env.AI_DAILY_PER_VISITOR, DEFAULT_PER_VISITOR),
    global: positiveInt(env.AI_DAILY_GLOBAL, DEFAULT_GLOBAL),
  };
}

/** Quotas reset at 00:00 UTC and never accumulate between days. */
export function utcDay(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

/**
 * Blocks a request that provably comes from another site: a browser sends
 * Origin on cross-origin POSTs and marks them `sec-fetch-site: cross-site`.
 * Non-browser clients are caught by the quota instead.
 */
export function crossOriginReason(headers: Headers, url: URL): string | null {
  const site = (headers.get('sec-fetch-site') || '').toLowerCase();
  if (site === 'cross-site') return 'درخواست از دامنهٔ دیگر مسدود شد';

  const origin = headers.get('origin');
  if (origin) {
    let host = '';
    try {
      host = new URL(origin).host.toLowerCase();
    } catch {
      return 'مبدأ درخواست نامعتبر است';
    }
    if (host !== url.host.toLowerCase()) return 'درخواست از دامنهٔ دیگر مسدود شد';
  }
  return null;
}

/** Stable per-address identifier; the raw address is never stored or logged. */
export function visitorId(headers: Headers, salt = SALT): string {
  const forwarded = (headers.get('x-forwarded-for') || '').split(',')[0].trim();
  const address = headers.get('cf-connecting-ip') || forwarded || 'unknown';
  const input = `${salt}:${address}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 16777619) >>> 0;
    h2 = Math.imul(h2 + code, 2246822519) >>> 0;
  }
  return `${h1.toString(16)}${h2.toString(16)}`;
}

export interface UsageStore {
  /** Adds one use and returns the new count, or null when the ceiling is reached. */
  bump(key: string, cap: number): Promise<number | null>;
}

export type QuotaResult =
  | { ok: true; remaining: number }
  | { ok: false; error: string };

/**
 * Counts the request before the model is called. A refused request is not
 * counted twice: the store only increments while the key is under its cap.
 */
export async function checkAiQuota(store: UsageStore, headers: Headers, limits: Limits): Promise<QuotaResult> {
  const day = utcDay();

  const used = await store.bump(`v:${day}:${visitorId(headers)}`, limits.perVisitor);
  if (used === null) {
    return { ok: false, error: `سقف روزانهٔ شما (${limits.perVisitor} درخواست) پر شده است؛ فردا دوباره تلاش کنید` };
  }

  const total = await store.bump(`g:${day}`, limits.global);
  if (total === null) {
    return { ok: false, error: 'سقف کلی روزانهٔ تحلیل به پایان رسید؛ فردا دوباره تلاش کنید' };
  }

  return { ok: true, remaining: Math.max(0, limits.perVisitor - used) };
}

/** Dev server only: one process, so a Map is an exact counter. */
export class MemoryUsageStore implements UsageStore {
  private counts = new Map<string, number>();
  private day = utcDay();

  async bump(key: string, cap: number): Promise<number | null> {
    const today = utcDay();
    if (today !== this.day) {
      this.counts.clear();
      this.day = today;
    }
    const next = (this.counts.get(key) || 0) + 1;
    if (next > cap) return null;
    this.counts.set(key, next);
    return next;
  }
}
