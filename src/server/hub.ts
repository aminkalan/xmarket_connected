import { WebSocketServer, WebSocket } from 'ws';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type {
  AdapterStatus,
  BootstrapPayload,
  CurvePayload,
  HistorySeries,
  MarketQuote,
  NewsArticle,
} from './types.ts';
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
} from './providers/fetchers.ts';

function hasTwelveDataKey(): boolean {
  const k = (process.env.TWELVEDATA_API_KEY || '').trim();
  return Boolean(k && k !== 'MY_TWELVE_DATA_API_KEY');
}

function hasMetalChartsKey(): boolean {
  const k = (process.env.METALCHARTS_API_KEY || '').trim();
  return Boolean(k && k !== 'MY_METALCHARTS_API_KEY');
}

/**
 * MetalCharts' free plan allows 200 requests a month (10 a minute), so the poll
 * cadence is quota-aware and configurable: METALCHARTS_POLL_MINUTES.
 */
function metalChartsPollMs(): number {
  const raw = Number(process.env.METALCHARTS_POLL_MINUTES);
  const minutes = Number.isFinite(raw) && raw >= 1 ? raw : 240;
  return minutes * 60_000;
}

export class LiveMarketHub {
  private quotes = new Map<string, MarketQuote>();
  private histories = new Map<string, HistorySeries>();
  private shfeCurve: CurvePayload | null = null;
  private news: NewsArticle[] = [];
  private adapters: Record<string, AdapterStatus> = {
    sina: {
      id: 'sina',
      name: 'Sina Futures (LME 3M & SHFE)',
      state: 'warn',
      msg: 'در انتظار همگام‌سازی اولیه',
      count: 0,
      instruments: ['LME_3M', 'SHFE_AL', 'SHFE_AO', 'BRENT'],
      sourceUrl: 'https://hq.sinajs.cn',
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
    yahoo: {
      id: 'yahoo',
      name: 'Yahoo Finance (Macro & Producers)',
      state: 'warn',
      msg: 'در انتظار همگام‌سازی اولیه',
      count: 0,
      instruments: ['DXY', 'BRENT', 'UST10', 'EUA', 'COMEX_AL', 'EQ_AA', 'EQ_CENX', 'EQ_NHY', 'EQ_RUSAL', 'EQ_CHALCO', 'EQ_HONGQ', 'EQ_S32'],
      sourceUrl: 'https://query1.finance.yahoo.com',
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
    fred: {
      id: 'fred',
      name: 'FRED / St. Louis Fed (FX History)',
      state: 'warn',
      msg: 'در انتظار همگام‌سازی اولیه',
      count: 0,
      instruments: ['US_IR', 'USDCNY', 'EURUSD'],
      sourceUrl: 'https://fred.stlouisfed.org/graph/fredgraph.csv',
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
      state: hasTwelveDataKey() ? 'warn' : 'off',
      configured: hasTwelveDataKey(),
      msg: hasTwelveDataKey()
        ? 'در انتظار همگام‌سازی اولیه'
        : 'کلید TWELVEDATA_API_KEY در Secrets سرور تنظیم نشده است — پشتیبان فعال: Yahoo Finance',
      count: 0,
      instruments: ['EQ_AA', 'EQ_CENX', 'EQ_NHY', 'EQ_RUSAL', 'EQ_CHALCO', 'EQ_HONGQ', 'EQ_S32'],
      sourceUrl: 'https://twelvedata.com/pricing',
    },
    metalcharts: {
      id: 'metalcharts',
      name: 'MetalCharts API (LME Aluminium)',
      state: hasMetalChartsKey() ? 'warn' : 'off',
      configured: hasMetalChartsKey(),
      msg: hasMetalChartsKey()
        ? 'در انتظار همگام‌سازی اولیه'
        : 'کلید METALCHARTS_API_KEY در Secrets سرور تنظیم نشده است — پشتیبان فعال: Sina & Westmetall',
      count: 0,
      instruments: ['LME_3M'],
      sourceUrl: 'https://api.metalcharts.org/v1/prices',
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

  private wss = new WebSocketServer({ noServer: true });
  private timers: NodeJS.Timeout[] = [];
  private started = false;
  private bootPromise: Promise<void> | null = null;

  constructor() {
    this.wss.on('connection', (ws) => {
      this.onClientConnect(ws);
    });
  }

  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    this.wss.handleUpgrade(req, socket, head, (ws) => {
      this.wss.emit('connection', ws, req);
    });
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;

    this.bootPromise = this.refreshAll(true).catch((err) => {
      console.error('Initial bootstrap error:', err);
    });

    this.timers.push(setInterval(() => { void this.runAdapter('sina', false); }, 25_000));
    this.timers.push(setInterval(() => { void this.runAdapter('cnbc', false); }, 30_000));
    this.timers.push(setInterval(() => { void this.runAdapter('metalcharts', false); }, metalChartsPollMs()));
    this.timers.push(setInterval(() => { void this.runAdapter('yahoo', false); }, 60_000));
    this.timers.push(setInterval(() => { void this.runAdapter('tgju', false); }, 3 * 60_000));
    this.timers.push(setInterval(() => { void this.runAdapter('news', false); }, 5 * 60_000));
    this.timers.push(setInterval(() => { void this.runAdapter('twelvedata', false); }, 5 * 60_000));
    this.timers.push(setInterval(() => { void this.runAdapter('westmetall', false); }, 15 * 60_000));
    this.timers.push(setInterval(() => { void this.runAdapter('frankfurter', false); }, 15 * 60_000));
    this.timers.push(setInterval(() => { void this.runAdapter('treasury', false); }, 15 * 60_000));
    this.timers.push(setInterval(() => { void this.runAdapter('shfe', false); }, 10 * 60_000));
    this.timers.push(setInterval(() => { void this.runAdapter('erapi', false); }, 30 * 60_000));
    this.timers.push(setInterval(() => { void this.runAdapter('fred', true); }, 6 * 3600_000));
    this.timers.push(setInterval(() => { void this.runAdapter('sina', true); }, 6 * 3600_000));
  }

  async waitForReady(timeoutMs = 6000): Promise<void> {
    if (!this.bootPromise) return;
    await Promise.race([
      this.bootPromise,
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  }

  stop(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    this.wss.close();
  }

  async refreshAll(withHistory = true): Promise<void> {
    await Promise.allSettled([
      this.runAdapter('sina', withHistory),
      this.runAdapter('shfe', withHistory),
      this.runAdapter('cnbc', withHistory),
      this.runAdapter('metalcharts', withHistory),
      this.runAdapter('westmetall', withHistory),
      this.runAdapter('frankfurter', withHistory),
      this.runAdapter('erapi', withHistory),
      this.runAdapter('fred', withHistory),
      this.runAdapter('treasury', withHistory),
      this.runAdapter('yahoo', withHistory),
      this.runAdapter('twelvedata', withHistory),
      this.runAdapter('tgju', withHistory),
      this.runAdapter('news', withHistory),
    ]);
  }

  async runAdapter(id: string, withHistory = false): Promise<AdapterStatus | null> {
    const st = this.adapters[id];
    if (!st) return null;
    st.lastAttempt = Date.now();

    try {
      const updatedQuotes: MarketQuote[] = [];
      const updatedHistories: HistorySeries[] = [];

      if (id === 'sina') {
        const rt = await fetchSinaRealtime();
        updatedQuotes.push(...rt.quotes);
        if (rt.shfeCurve) {
          this.shfeCurve = rt.shfeCurve;
          this.broadcast({ type: 'shfe_curve', curve: rt.shfeCurve });
        }
        if (withHistory) {
          const hs = await fetchSinaHistories();
          updatedHistories.push(...hs);
        }
      } else if (id === 'shfe') {
        const sh = await fetchShfeOfficial();
        const hasFreshRealtime = (q: MarketQuote) =>
          [...this.quotes.values()].some(
            (x) => x.id === q.id && x.cad === 'rt' && Date.now() - Number(x.ts) < 3 * 3600_000
          );
        const newQuotes = sh.quotes.filter((q) => !hasFreshRealtime(q));
        updatedQuotes.push(...newQuotes);
        if (sh.curve?.length && !this.shfeCurve) {
          this.shfeCurve = {
            name: 'SHFE Aluminium Forward Curve (Official Settlement)',
            ts: sh.tradeDate,
            points: sh.curve,
          };
          this.broadcast({ type: 'shfe_curve', curve: this.shfeCurve });
        }
        st.state = 'ok';
        st.lastOk = Date.now();
        st.count += sh.quotes.length;
        st.detail = `${sh.tradeDate} · ${sh.contractCount} قرارداد آلومینیوم`;
        st.msg = newQuotes.length
          ? `تسویهٔ رسمی ${sh.tradeDate} · ${newQuotes.length} نماد ثبت شد`
          : `تسویهٔ رسمی ${sh.tradeDate} ثبت شد (قیمت لحظه‌ای Sina فعال است)`;
        for (const q of newQuotes) this.quotes.set(`${q.id}::${q.src}`, q);
        if (newQuotes.length) this.broadcast({ type: 'batch', quotes: newQuotes });
        this.broadcastStatus();
        return st;
      } else if (id === 'cnbc') {
        const cb = await fetchCnbc();
        updatedQuotes.push(...cb.quotes);
      } else if (id === 'fred') {
        const fd = await fetchFred(withHistory);
        updatedQuotes.push(...fd.quotes);
        updatedHistories.push(...fd.histories);
      } else if (id === 'erapi') {
        const er = await fetchErApi();
        updatedQuotes.push(...er.quotes);
      } else if (id === 'westmetall') {
        const wm = await fetchWestmetall();
        updatedQuotes.push(...wm.quotes);
        updatedHistories.push(...wm.histories);
      } else if (id === 'frankfurter') {
        const ff = await fetchFrankfurter(withHistory);
        updatedQuotes.push(...ff.quotes);
        updatedHistories.push(...ff.histories);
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
          st.detail = 'پشتیبان Yahoo Finance برای همهٔ ۷ سهم فعال است';
          this.broadcastStatus();
          return st;
        }
        updatedQuotes.push(...td.quotes);
        updatedHistories.push(...td.histories);
        st.detail = td.msg;
      } else if (id === 'metalcharts') {
        const mc = await fetchMetalCharts(withHistory);
        st.configured = mc.configured;
        if (!mc.configured) {
          st.state = 'off';
          st.msg = mc.msg;
          st.detail = 'پشتیبان Sina & Westmetall برای LME_3M فعال است';
          this.broadcastStatus();
          return st;
        }
        updatedQuotes.push(...mc.quotes);
        updatedHistories.push(...mc.histories);
        st.detail = mc.msg;
      } else if (id === 'tgju') {
        const tg = await fetchTgju();
        updatedQuotes.push(...tg.quotes);
        updatedHistories.push(...tg.histories);
      } else if (id === 'news') {
        const articles = await fetchNews();
        if (articles.length) {
          this.news = articles;
          this.broadcast({ type: 'news', items: articles });
        }
        st.state = 'ok';
        st.lastOk = Date.now();
        st.count += articles.length;
        st.msg = `${articles.length} خبر تازه دریافت شد`;
        this.broadcastStatus();
        return st;
      }

      for (const q of updatedQuotes) {
        this.quotes.set(`${q.id}::${q.src}`, q);
      }
      for (const h of updatedHistories) {
        this.histories.set(`${h.id}::${h.src}`, h);
      }

      if (updatedHistories.length) {
        for (const h of updatedHistories) {
          this.broadcast({ type: 'history', id: h.id, src: h.src, points: h.points });
        }
      }
      if (updatedQuotes.length) {
        this.broadcast({ type: 'batch', quotes: updatedQuotes });
      }

      st.state = updatedQuotes.length || updatedHistories.length ? 'ok' : 'warn';
      st.lastOk = Date.now();
      st.count += updatedQuotes.length;
      if (id === 'treasury' && updatedQuotes[0]) {
        st.msg = `UST10 = ${updatedQuotes[0].v}% (${updatedQuotes[0].ts}) · ${st.detail || ''}`;
      } else if ((id === 'twelvedata' || id === 'metalcharts') && st.detail) {
        st.msg = st.detail;
      } else {
        st.msg = `${updatedQuotes.length} نماد به‌روز شد`;
      }
    } catch (err) {
      st.state = 'err';
      st.msg = err instanceof Error ? err.message : 'خطای دریافت داده';
    }

    this.broadcastStatus();
    return st;
  }

  getBootstrap(): BootstrapPayload {
    return {
      generatedAt: Date.now(),
      quotes: [...this.quotes.values()],
      histories: [...this.histories.values()],
      adapters: this.getAdaptersSnapshot(),
      news: this.news,
      shfeCurve: this.shfeCurve,
    };
  }

  getAdaptersSnapshot(): Record<string, AdapterStatus> {
    return JSON.parse(JSON.stringify(this.adapters)) as Record<string, AdapterStatus>;
  }

  private broadcastStatus(): void {
    this.broadcast({ type: 'status', adapters: this.getAdaptersSnapshot() });
  }

  private broadcast(payload: unknown): void {
    const raw = JSON.stringify(payload);
    for (const client of this.wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(raw);
      }
    }
  }

  private onClientConnect(ws: WebSocket): void {
    const snap = this.getBootstrap();
    ws.send(JSON.stringify({ type: 'hello', version: '2.1-live', adapters: snap.adapters }));
    for (const h of snap.histories) {
      ws.send(JSON.stringify({ type: 'history', id: h.id, src: h.src, points: h.points }));
    }
    if (snap.quotes.length) {
      ws.send(JSON.stringify({ type: 'batch', quotes: snap.quotes }));
    }
    if (snap.shfeCurve) {
      ws.send(JSON.stringify({ type: 'shfe_curve', curve: snap.shfeCurve }));
    }
    if (snap.news.length) {
      ws.send(JSON.stringify({ type: 'news', items: snap.news }));
    }

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(String(data)) as { type?: string; t?: number; adapter?: string; withHistory?: boolean };
        if (msg.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong', t: msg.t }));
        } else if (msg.type === 'refresh') {
          if (msg.adapter && this.adapters[msg.adapter]) {
            void this.runAdapter(msg.adapter, !!msg.withHistory);
          } else {
            void this.refreshAll(!!msg.withHistory);
          }
        }
      } catch {
        ws.send(JSON.stringify({ type: 'error', msg: 'Invalid JSON payload' }));
      }
    });
  }
}
