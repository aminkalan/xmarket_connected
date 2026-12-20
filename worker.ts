/**
 * Cloudflare Workers entry point for the Aluminium Terminal.
 *
 * The Express development server (server.ts) keeps the WebSocket live feed.
 * This entry reuses the exact same adapters and parsers, but is stateless per
 * request and quota-aware, which is what a hosted deployment needs.
 */
import type {
  AdapterStatus,
  BootstrapPayload,
  CurvePayload,
  HistorySeries,
  MarketQuote,
  NewsArticle,
} from './src/server/types.ts';
import {
  fetchCnbc,
  fetchErApi,
  fetchFrankfurter,
  fetchFred,
  fetchMetalCharts,
  fetchNews,
  fetchShfeOfficial,
  fetchSinaHistories,
  fetchSinaRealtime,
  fetchTgju,
  fetchTreasury,
  fetchTwelveData,
  fetchWestmetall,
  fetchYahoo,
} from './src/server/providers/fetchers.ts';
import { isSafePublicUrl } from './src/server/providers/parsers.ts';
import { DEFAULT_BASE_URL, DEFAULT_MODEL, readAiConfig } from './src/server/ai/provider.ts';
import { runAi, type AiMode, type AiRequest } from './src/server/ai/service.ts';
import { checkAiQuota, crossOriginReason, readLimits, type UsageStore } from './src/server/ai/guard.ts';

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  METALCHARTS_API_KEY?: string;
  TWELVEDATA_API_KEY?: string;
  METALCHARTS_POLL_MINUTES?: string;
  COARENA_API_KEY?: string;
  COARENA_BASE_URL?: string;
  COARENA_MODEL?: string;
  AI_DAILY_PER_VISITOR?: string;
  AI_DAILY_GLOBAL?: string;
  DB?: D1Like;
}

/** Minimal D1 surface used here, so the bundle needs no Workers type package. */
interface D1Like {
  prepare(sql: string): {
    bind(...values: unknown[]): { first<T = unknown>(): Promise<T | null>; run(): Promise<unknown> };
    run(): Promise<unknown>;
  };
}

let usageSchema: Promise<void> | null = null;

function ensureUsageSchema(db: D1Like): Promise<void> {
  if (!usageSchema) {
    usageSchema = db
      .prepare('CREATE TABLE IF NOT EXISTS ai_usage (k TEXT PRIMARY KEY, n INTEGER NOT NULL)')
      .run()
      .then(() => undefined)
      .catch((err: unknown) => {
        usageSchema = null;
        throw err;
      });
  }
  return usageSchema;
}

/** D1 counter: shared by every isolate, so the daily ceilings actually hold. */
class D1UsageStore implements UsageStore {
  constructor(private db: D1Like) {}

  async bump(key: string, cap: number): Promise<number | null> {
    // Increment only while under the cap, atomically: a refused request leaves
    // the row untouched and returns no row.
    const row = await this.db
      .prepare(
        'INSERT INTO ai_usage (k, n) VALUES (?1, 1) ON CONFLICT(k) DO UPDATE SET n = n + 1 WHERE n < ?2 RETURNING n'
      )
      .bind(key, cap)
      .first<{ n: number }>();
    if (!row) return null;
    const n = Number(row.n);
    return Number.isFinite(n) ? n : null;
  }
}

const quotes = new Map<string, MarketQuote>();
const histories = new Map<string, HistorySeries>();
const lastRun: Record<string, number> = {};
let news: NewsArticle[] = [];
let curve: CurvePayload | null = null;
let refreshing: Promise<void> | null = null;
let adapters: Record<string, AdapterStatus> = buildAdapters();

function hasKey(env: Env, name: 'METALCHARTS_API_KEY' | 'TWELVEDATA_API_KEY', placeholder: string): boolean {
  const value = String(env[name] || '').trim();
  return Boolean(value && value !== placeholder);
}

function metalChartsPollMs(env: Env): number {
  const raw = Number(env.METALCHARTS_POLL_MINUTES);
  const minutes = Number.isFinite(raw) && raw >= 1 ? raw : 240;
  return minutes * 60_000;
}

function buildAdapters(): Record<string, AdapterStatus> {
  return {
    sina: {
      id: 'sina',
      name: 'Sina Futures (LME 3M & SHFE)',
      state: 'warn',
      msg: 'در انتظار همگام‌سازی اولیه',
      count: 0,
      instruments: ['LME_3M', 'SHFE_AL', 'SHFE_AO', 'BRENT'],
      sourceUrl: 'https://hq.sinajs.cn',
    },
    shfe: {
      id: 'shfe',
      name: 'SHFE Official Daily (Settlement & Open Interest)',
      state: 'warn',
      msg: 'در انتظار همگام‌سازی اولیه',
      count: 0,
      instruments: ['SHFE_AL', 'SHFE_AO'],
      sourceUrl: 'https://www.shfe.com.cn/data/tradedata/future/dailydata/',
    },
    cnbc: {
      id: 'cnbc',
      name: 'CNBC (CME Aluminium & US Producers)',
      state: 'warn',
      msg: 'در انتظار همگام‌سازی اولیه',
      count: 0,
      instruments: ['COMEX_AL', 'EQ_AA', 'EQ_CENX'],
      sourceUrl: 'https://quote.cnbc.com',
    },
    westmetall: {
      id: 'westmetall',
      name: 'Westmetall Official LME',
      state: 'warn',
      msg: 'در انتظار همگام‌سازی اولیه',
      count: 0,
      instruments: ['LME_CASH', 'LME_3M', 'LME_STOCK'],
      sourceUrl: 'https://www.westmetall.com/en/markdaten.php?action=table&field=LME_Al_cash',
    },
    frankfurter: {
      id: 'frankfurter',
      name: 'ECB / Frankfurter FX',
      state: 'warn',
      msg: 'در انتظار همگام‌سازی اولیه',
      count: 0,
      instruments: ['USDCNY', 'EURUSD'],
      sourceUrl: 'https://api.frankfurter.dev/v1/latest',
    },
    erapi: {
      id: 'erapi',
      name: 'open.er-api.com (Keyless FX)',
      state: 'warn',
      msg: 'در انتظار همگام‌سازی اولیه',
      count: 0,
      instruments: ['USDCNY', 'EURUSD'],
      sourceUrl: 'https://open.er-api.com/v6/latest/USD',
    },
    fred: {
      id: 'fred',
      name: 'FRED / St. Louis Fed (FX History)',
      state: 'warn',
      msg: 'در انتظار همگام‌سازی اولیه',
      count: 0,
      instruments: ['US_IR', 'USDCNY', 'EURUSD'],
      sourceUrl: 'https://fred.stlouisfed.org/graph/fredgraph.csv',
    },
    yahoo: {
      id: 'yahoo',
      name: 'Yahoo Finance (Macro & Producers)',
      state: 'warn',
      msg: 'در انتظار همگام‌سازی اولیه',
      count: 0,
      instruments: [
        'DXY', 'BRENT', 'UST10', 'EUA', 'COMEX_AL',
        'EQ_AA', 'EQ_CENX', 'EQ_NHY', 'EQ_RUSAL', 'EQ_CHALCO', 'EQ_HONGQ', 'EQ_S32',
      ],
      sourceUrl: 'https://query1.finance.yahoo.com',
    },
    treasury: {
      id: 'treasury',
      name: 'US Treasury (Yield Curve + Fiscal Data)',
      state: 'warn',
      msg: 'در انتظار همگام‌سازی اولیه',
      count: 0,
      instruments: ['UST10'],
      sourceUrl: 'https://api.fiscaldata.treasury.gov',
    },
    twelvedata: {
      id: 'twelvedata',
      name: 'Twelve Data (۷ سهم تولیدکننده)',
      state: 'off',
      configured: false,
      msg: 'کلید TWELVEDATA_API_KEY تنظیم نشده است — پشتیبان فعال: Yahoo Finance',
      count: 0,
      instruments: ['EQ_AA', 'EQ_CENX', 'EQ_NHY', 'EQ_RUSAL', 'EQ_CHALCO', 'EQ_HONGQ', 'EQ_S32'],
      sourceUrl: 'https://twelvedata.com/pricing',
    },
    metalcharts: {
      id: 'metalcharts',
      name: 'MetalCharts API (LME Aluminium)',
      state: 'off',
      configured: false,
      msg: 'کلید METALCHARTS_API_KEY تنظیم نشده است — پشتیبان فعال: Sina & Westmetall',
      count: 0,
      instruments: ['LME_3M'],
      sourceUrl: 'https://metalcharts.org',
    },
    tgju: {
      id: 'tgju',
      name: 'TGJU نرخ ارز ایران',
      state: 'warn',
      msg: 'در انتظار همگام‌سازی اولیه',
      count: 0,
      instruments: ['IRR_FREE', 'IRR_CEX'],
      sourceUrl: 'https://api.tgju.org',
    },
    news: {
      id: 'news',
      name: 'Google News RSS (EN + FA)',
      state: 'warn',
      msg: 'در انتظار همگام‌سازی اولیه',
      count: 0,
      instruments: ['NEWS'],
      sourceUrl: 'https://news.google.com/rss',
    },
  };
}

function mergeQuotes(items: MarketQuote[]): void {
  for (const q of items) quotes.set(`${q.id}::${q.src}`, q);
}

function mergeHistories(items: HistorySeries[]): void {
  for (const h of items) histories.set(`${h.id}::${h.src}`, h);
}

function snapshot(): BootstrapPayload {
  return {
    generatedAt: Date.now(),
    quotes: [...quotes.values()],
    histories: [...histories.values()],
    adapters: JSON.parse(JSON.stringify(adapters)) as Record<string, AdapterStatus>,
    news,
    shfeCurve: curve,
  };
}

// Order matters: a Worker invocation may make only 50 subrequests, so the feeds
// that matter most (US rate, SHFE, LME, Treasury) run in the first batches.
const REFRESH_ORDER = [
  'fred',
  'treasury',
  'westmetall',
  'sina',
  'shfe',
  'cnbc',
  'erapi',
  'yahoo',
  'frankfurter',
  'tgju',
  'news',
  'twelvedata',
  'metalcharts',
];

/**
 * Isolates are not guaranteed to be reused, so module state cannot enforce the
 * MetalCharts monthly quota. The Cache API can: one shared timestamp per site.
 */
const METALCHARTS_CACHE_KEY = 'https://aluminium-terminal.internal/metalcharts-last-run';

function cacheStore() {
  return (
    globalThis as {
      caches?: {
        default?: {
          match(key: string): Promise<Response | undefined>;
          put(key: string, response: Response): Promise<void>;
        };
      };
    }
  ).caches?.default;
}

async function metalChartsQuotaAllows(env: Env): Promise<boolean> {
  const store = cacheStore();
  if (!store) return true;
  try {
    const hit = await store.match(METALCHARTS_CACHE_KEY);
    if (!hit) return true;
    const last = Number(await hit.text());
    return !Number.isFinite(last) || last <= 0 || Date.now() - last >= metalChartsPollMs(env);
  } catch {
    return true;
  }
}

async function markMetalChartsRun(): Promise<void> {
  const store = cacheStore();
  if (!store) return;
  try {
    await store.put(
      METALCHARTS_CACHE_KEY,
      new Response(String(Date.now()), {
        headers: { 'content-type': 'text/plain', 'cache-control': 'max-age=2592000' },
      })
    );
  } catch {
    /* quota bookkeeping is best-effort */
  }
}

function minIntervalMs(id: string, env: Env): number {
  switch (id) {
    case 'sina': return 25_000;
    case 'cnbc': return 30_000;
    case 'yahoo': return 60_000;
    case 'tgju': return 3 * 60_000;
    case 'news': return 5 * 60_000;
    case 'twelvedata': return 30 * 60_000;
    case 'shfe': return 10 * 60_000;
    case 'westmetall': return 15 * 60_000;
    case 'frankfurter': return 15 * 60_000;
    case 'treasury': return 15 * 60_000;
    case 'erapi': return 30 * 60_000;
    case 'fred': return 6 * 3600_000;
    case 'metalcharts': return metalChartsPollMs(env);
    default: return 60_000;
  }
}

function isDue(id: string, env: Env): boolean {
  const last = lastRun[id] || 0;
  return Date.now() - last >= minIntervalMs(id, env);
}

async function runAdapter(id: string, withHistory: boolean, env: Env): Promise<void> {
  const st = adapters[id];
  if (!st) return;
  st.lastAttempt = Date.now();
  lastRun[id] = st.lastAttempt;

  const updatedQuotes: MarketQuote[] = [];
  const updatedHistories: HistorySeries[] = [];

  try {
    if (id === 'sina') {
      const rt = await fetchSinaRealtime();
      updatedQuotes.push(...rt.quotes);
      if (rt.shfeCurve) curve = rt.shfeCurve;
      if (withHistory) updatedHistories.push(...(await fetchSinaHistories()));
    } else if (id === 'shfe') {
      const sh = await fetchShfeOfficial();
      const fresh = (q: MarketQuote) =>
        [...quotes.values()].some(
          (x) => x.id === q.id && x.cad === 'rt' && Date.now() - Number(x.ts) < 3 * 3600_000
        );
      const newQuotes = sh.quotes.filter((q) => !fresh(q));
      updatedQuotes.push(...newQuotes);
      if (sh.curve?.length && !curve) {
        curve = {
          name: 'SHFE Aluminium Forward Curve (Official Settlement)',
          ts: sh.tradeDate,
          points: sh.curve,
        };
      }
      st.detail = `${sh.tradeDate} · ${sh.contractCount} قرارداد آلومینیوم`;
    } else if (id === 'cnbc') {
      updatedQuotes.push(...(await fetchCnbc()).quotes);
    } else if (id === 'westmetall') {
      const wm = await fetchWestmetall();
      updatedQuotes.push(...wm.quotes);
      updatedHistories.push(...wm.histories);
    } else if (id === 'frankfurter') {
      const ff = await fetchFrankfurter(withHistory);
      updatedQuotes.push(...ff.quotes);
      updatedHistories.push(...ff.histories);
    } else if (id === 'erapi') {
      updatedQuotes.push(...(await fetchErApi()).quotes);
    } else if (id === 'fred') {
      const fd = await fetchFred(withHistory);
      updatedQuotes.push(...fd.quotes);
      updatedHistories.push(...fd.histories);
    } else if (id === 'yahoo') {
      const yh = await fetchYahoo(withHistory);
      updatedQuotes.push(...yh.quotes);
      updatedHistories.push(...yh.histories);
    } else if (id === 'treasury') {
      const tr = await fetchTreasury(withHistory);
      updatedQuotes.push(...tr.quotes);
      updatedHistories.push(...tr.histories);
      st.detail = tr.fiscalSummary;
    } else if (id === 'twelvedata') {
      const td = await fetchTwelveData(withHistory);
      st.configured = td.configured;
      if (!td.configured) {
        st.state = 'off';
        st.msg = td.msg;
        return;
      }
      updatedQuotes.push(...td.quotes);
      updatedHistories.push(...td.histories);
      st.detail = td.msg;
    } else if (id === 'metalcharts') {
      if (!hasKey(env, 'METALCHARTS_API_KEY', 'MY_METALCHARTS_API_KEY')) {
        st.state = 'off';
        st.configured = false;
        st.msg = 'کلید METALCHARTS_API_KEY تنظیم نشده است — پشتیبان فعال: Sina & Westmetall';
        return;
      }
      if (!(await metalChartsQuotaAllows(env))) {
        st.configured = true;
        st.state = st.lastOk ? 'ok' : 'warn';
        st.msg = `داخل بازهٔ سهمیهٔ پلن؛ به‌روزرسانی بعدی تا ${Math.round(metalChartsPollMs(env) / 60000)} دقیقهٔ دیگر`;
        return;
      }
      const mc = await fetchMetalCharts(withHistory);
      st.configured = mc.configured;
      if (!mc.configured) {
        st.state = 'off';
        st.msg = mc.msg;
        return;
      }
      await markMetalChartsRun();
      updatedQuotes.push(...mc.quotes);
      updatedHistories.push(...mc.histories);
      st.detail = mc.msg;
    } else if (id === 'tgju') {
      const tg = await fetchTgju();
      updatedQuotes.push(...tg.quotes);
      updatedHistories.push(...tg.histories);
    } else if (id === 'news') {
      const articles = await fetchNews();
      if (!articles.length) {
        st.state = 'warn';
        st.msg = 'فیدهای خبری (RSS/GDELT) از این شبکه پاسخ ندادند؛ سایر منابع فعال‌اند';
        return;
      }
      news = articles;
      st.state = 'ok';
      st.lastOk = Date.now();
      st.count += articles.length;
      st.msg = `${articles.length} خبر تازه دریافت شد`;
      return;
    }

    mergeQuotes(updatedQuotes);
    mergeHistories(updatedHistories);
    st.state = updatedQuotes.length || updatedHistories.length ? 'ok' : 'warn';
    if (updatedQuotes.length || updatedHistories.length) st.lastOk = Date.now();
    st.count += updatedQuotes.length;
    st.msg = st.detail && (id === 'twelvedata' || id === 'metalcharts' || id === 'treasury' || id === 'shfe')
      ? st.detail
      : `${updatedQuotes.length} نماد به‌روز شد`;
  } catch (err) {
    st.state = 'err';
    st.msg = err instanceof Error ? err.message : 'خطای دریافت داده';
    // Retry a failed feed on the next request, but not more than once a minute.
    lastRun[id] = Date.now() - minIntervalMs(id, env) + 60_000;
  }
}

/**
 * Rough outbound request count per adapter. A Worker invocation may make only 50
 * subrequests, so a single refresh never runs every adapter on a cold start.
 */
const SUBREQUEST_COST: Record<string, number> = {
  sina: 4,
  shfe: 8,
  fred: 3,
  yahoo: 12,
  cnbc: 1,
  westmetall: 1,
  treasury: 3,
  erapi: 1,
  frankfurter: 2,
  tgju: 2,
  news: 8,
  twelvedata: 0,
  metalcharts: 1,
};
const SUBREQUEST_BUDGET = 20;

async function refresh(env: Env, opts: { force?: boolean; adapter?: string; withHistory?: boolean } = {}): Promise<void> {
  // The first paint must be fast: history downloads (multi-year CSVs) are left to
  // explicit refreshes, while westmetall/treasury still contribute daily series.
  const withHistory = opts.withHistory ?? false;
  const ids = opts.adapter ? [opts.adapter] : REFRESH_ORDER.filter((id) => adapters[id]);
  const due = ids.filter((id) => adapters[id] && (opts.force || isDue(id, env)));
  // Later requests pick up the adapters this invocation leaves out.
  const targets: string[] = [];
  let cost = 0;
  for (const id of due) {
    const idCost = SUBREQUEST_COST[id] ?? 2;
    if (targets.length && cost + idCost > SUBREQUEST_BUDGET) break;
    targets.push(id);
    cost += idCost;
  }
  if (!targets.length) return;

  // Batched: Workers cap simultaneous outbound connections (Yahoo alone fans out
  // to a dozen symbols), so adapters run three at a time.
  for (let i = 0; i < targets.length; i += 3) {
    // Sina daily candles feed the SHFE 7/30 day series, so they are always fetched.
    await Promise.allSettled(
      targets.slice(i, i + 3).map((id) => runAdapter(id, withHistory || id === 'sina', env))
    );
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Returns as soon as the refresh finishes or the deadline passes; anything still
 * running is handed to waitUntil so the first paint is not blocked by slow feeds.
 */
async function withDeadline(
  work: Promise<void>,
  ms: number,
  ctx?: { waitUntil(promise: Promise<unknown>): void }
): Promise<void> {
  let done = false;
  const tracked = work.finally(() => {
    done = true;
  });
  await Promise.race([tracked, sleep(ms)]);
  if (!done && ctx) ctx.waitUntil(tracked);
}

async function ensureFresh(env: Env, ctx?: { waitUntil(promise: Promise<unknown>): void }): Promise<void> {
  if (refreshing) {
    await withDeadline(refreshing, 25_000, ctx);
    return;
  }
  refreshing = refresh(env).finally(() => {
    refreshing = null;
  });
  await withDeadline(refreshing, 25_000, ctx);
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export default {
  async fetch(request: Request, env: Env, ctx?: { waitUntil(promise: Promise<unknown>): void }): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/health') {
      return json({ ok: true, ts: Date.now(), adapters: JSON.parse(JSON.stringify(adapters)) });
    }

    if (url.pathname === '/api/live/bootstrap') {
      await ensureFresh(env, ctx);
      return json(snapshot());
    }

    if (url.pathname === '/api/live/status') {
      return json({ ts: Date.now(), adapters: JSON.parse(JSON.stringify(adapters)) });
    }

    if (url.pathname.startsWith('/api/ai/')) {
      const blocked = crossOriginReason(request.headers, url);
      if (blocked) return json({ ok: false, error: blocked }, 403);
    }

    if (url.pathname === '/api/ai/status') {
      const cfg = readAiConfig(env as unknown as Record<string, string | undefined>);
      return json({
        configured: Boolean(cfg),
        model: cfg?.model || DEFAULT_MODEL,
        baseUrl: cfg?.baseUrl || DEFAULT_BASE_URL,
        dailyLimit: readLimits(env as unknown as Record<string, string | undefined>).perVisitor,
      });
    }

    if (url.pathname === '/api/ai/analyze' && request.method === 'POST') {
      const cfg = readAiConfig(env as unknown as Record<string, string | undefined>);
      if (!cfg) {
        return json({ ok: false, error: 'کلید COARENA_API_KEY یا JARVISAI_API_KEY تنظیم نشده است' }, 503);
      }

      const body = (await request.json().catch(() => ({}))) as {
        mode?: string;
        question?: string;
        text?: string;
        nodeId?: string;
        history?: Array<{ role?: string; content?: string }>;
      };
      const allowed: AiMode[] = ['analyze', 'advise', 'research', 'graph-explain', 'graph-expand', 'translate', 'brief'];
      const mode = String(body.mode || 'analyze') as AiMode;
      if (!allowed.includes(mode)) {
        return json({ ok: false, error: 'حالت درخواست نامعتبر است' }, 400);
      }

      const limits = readLimits(env as unknown as Record<string, string | undefined>);
      const db = env.DB;
      if (!db) {
        // Never fall back to unlimited model calls: an unbounded route spends real credit.
        return json({ ok: false, error: 'سقف مصرف تحلیل پیکربندی نشده است' }, 503);
      }
      let quota;
      try {
        await ensureUsageSchema(db);
        quota = await checkAiQuota(new D1UsageStore(db), request.headers, limits);
      } catch {
        return json({ ok: false, error: 'بررسی سقف مصرف ممکن نشد؛ درخواست ارسال نشد' }, 503);
      }
      if (!quota.ok) {
        return json({ ok: false, error: quota.error, limit: limits.perVisitor }, 429);
      }

      const history = Array.isArray(body.history)
        ? body.history.slice(-8).map((m) => ({
            role: m?.role === 'assistant' ? ('assistant' as const) : ('user' as const),
            content: String(m?.content || '').slice(0, 4000),
          }))
        : [];

      const aiReq: AiRequest = {
        mode,
        question: typeof body.question === 'string' ? body.question.slice(0, 2000) : undefined,
        text: typeof body.text === 'string' ? body.text.slice(0, 6000) : undefined,
        nodeId: typeof body.nodeId === 'string' ? body.nodeId.slice(0, 40) : undefined,
        history,
      };

      await ensureFresh(env, ctx);
      // Workers requests are cut well before the model's own timeout.
      const result = await runAi(cfg, snapshot(), aiReq, { timeoutMs: 26_000 });
      if (!result.ok) {
        return json({ ok: false, error: result.error }, result.status);
      }
      return json({
        ok: true,
        mode: result.mode,
        model: result.model,
        text: result.text,
        edges: result.edges,
        remaining: quota.remaining,
      });
    }

    if (url.pathname === '/api/live/refresh' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        adapter?: string;
        withHistory?: boolean;
      };
      const adapter = typeof body.adapter === 'string' ? body.adapter : '';
      if (adapter && !adapters[adapter]) {
        return json({ ok: false, error: 'آداپتور یافت نشد' }, 404);
      }
      await refresh(env, { force: true, adapter: adapter || undefined, withHistory: !!body.withHistory });
      return json({ ok: true, bootstrap: snapshot() });
    }

    if (url.pathname === '/api/live/proxy' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as { url?: string };
      const target = typeof body.url === 'string' ? body.url.trim() : '';
      if (!isSafePublicUrl(target)) {
        return json({ ok: false, error: 'آدرس URL نامعتبر یا غیرمجاز است' }, 400);
      }
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 9000);
      try {
        const upstream = await fetch(target, {
          signal: ctrl.signal,
          headers: { 'User-Agent': 'Mozilla/5.0 (compatible; AluminiumTerminal/1.0)' },
        });
        if (!upstream.ok) {
          return json({ ok: false, error: `HTTP ${upstream.status}` }, upstream.status);
        }
        return json({ ok: true, data: await upstream.json() });
      } catch (err) {
        return json(
          { ok: false, error: err instanceof Error ? err.message : 'خطا در دریافت از سرویس خارجی' },
          502
        );
      } finally {
        clearTimeout(timer);
      }
    }

    if (url.pathname === '/ws') {
      // The WebSocket live feed lives on the Express server (server.ts), not on
      // this stateless Worker. Returning JSON (not the SPA) keeps the browser
      // WebSocket handshake from receiving an HTML 200 response.
      return json({ ok: false, error: 'WebSocket gateway is not available on this host' }, 426);
    }

    return env.ASSETS.fetch(request);
  },
};
