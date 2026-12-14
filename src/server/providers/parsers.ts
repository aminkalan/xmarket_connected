import type { CurvePoint, MarketQuote, NewsArticle } from '../types.ts';

const MONTHS: Record<string, string> = {
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
};

/**
 * Converts a Beijing local date + HH:MM:SS string into UTC epoch milliseconds.
 */
export function beijingToUtcMs(dateStr: string, timeStr = '15:00:00'): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) return NaN;
  const cleanTime = /^(\d{2}):(\d{2}):(\d{2})$/.exec(timeStr.trim())
    ? timeStr.trim()
    : /^(\d{6})$/.test(timeStr.trim())
      ? `${timeStr.slice(0, 2)}:${timeStr.slice(2, 4)}:${timeStr.slice(4, 6)}`
      : '15:00:00';
  const iso = `${m[1]}-${m[2]}-${m[3]}T${cleanTime}+08:00`;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : NaN;
}

/**
 * Parses Sina `hq_str_*` responses for LME 3M (hf_AHD), Brent (hf_OIL),
 * SHFE Aluminium (nf_AL0), SHFE Alumina (nf_AO0), and SHFE forward contracts (nf_ALYYMM).
 */
export function parseSinaQuotes(body: string): {
  quotes: MarketQuote[];
  shfeCurve: CurvePoint[];
} {
  const quotes: MarketQuote[] = [];
  const shfeCurve: CurvePoint[] = [];
  const re = /var\s+hq_str_([a-zA-Z0-9_]+)\s*=\s*"([^"]*)"/g;
  let match: RegExpExecArray | null;

  while ((match = re.exec(body)) !== null) {
    const sym = match[1];
    const raw = match[2];
    if (!raw) continue;
    const cols = raw.split(',');

    if (sym === 'hf_AHD' || sym === 'hf_OIL') {
      const last = Number(cols[0]);
      if (!Number.isFinite(last) || last <= 0) continue;
      const bid = Number(cols[2]);
      const ask = Number(cols[3]);
      const high = Number(cols[4]);
      const low = Number(cols[5]);
      const timeStr = cols[6] || '15:00:00';
      const prev = Number(cols[7]);
      const open = Number(cols[8]);
      const dateStr = cols[12] || '';
      const ts = beijingToUtcMs(dateStr, timeStr);
      if (!Number.isFinite(ts)) continue;

      quotes.push({
        id: sym === 'hf_AHD' ? 'LME_3M' : 'BRENT',
        v: last,
        ts,
        src: 'SINA',
        cad: 'rt',
        bid: Number.isFinite(bid) && bid > 0 ? bid : undefined,
        ask: Number.isFinite(ask) && ask > 0 ? ask : undefined,
        open: Number.isFinite(open) && open > 0 ? open : undefined,
        high: Number.isFinite(high) && high > 0 ? high : undefined,
        low: Number.isFinite(low) && low > 0 ? low : undefined,
        prev: Number.isFinite(prev) && prev > 0 ? prev : undefined,
        note: sym === 'hf_AHD' ? 'Sina Global Futures · LME 3M Aluminium' : 'Sina Global Futures · Brent',
      });
    } else if (sym.startsWith('nf_')) {
      const code = sym.slice(3);
      const timeRaw = cols[1] || '';
      const open = Number(cols[2]);
      const high = Number(cols[3]);
      const low = Number(cols[4]);
      const bid = Number(cols[6]);
      const ask = Number(cols[7]);
      const last = Number(cols[8]);
      const settle = Number(cols[9]);
      const prevSettle = Number(cols[10]);
      const dateStr = cols[17] || '';
      const price = Number.isFinite(last) && last > 0 ? last : settle;
      if (!Number.isFinite(price) || price <= 0) continue;
      const ts = beijingToUtcMs(dateStr, timeRaw);
      if (!Number.isFinite(ts)) continue;

      if (code === 'AL0' || code === 'AO0') {
        quotes.push({
          id: code === 'AL0' ? 'SHFE_AL' : 'SHFE_AO',
          v: price,
          ts,
          src: 'SHFE:SINA',
          cad: 'rt',
          bid: Number.isFinite(bid) && bid > 0 ? bid : undefined,
          ask: Number.isFinite(ask) && ask > 0 ? ask : undefined,
          open: Number.isFinite(open) && open > 0 ? open : undefined,
          high: Number.isFinite(high) && high > 0 ? high : undefined,
          low: Number.isFinite(low) && low > 0 ? low : undefined,
          prev: Number.isFinite(prevSettle) && prevSettle > 0 ? prevSettle : undefined,
          note: code === 'AL0' ? 'SHFE Aluminium Continuous (Sina)' : 'SHFE Alumina Continuous (Sina)',
        });
      } else {
        const cm = /^AL(\d{2})(\d{2})$/.exec(code);
        if (cm) {
          shfeCurve.push({
            tenor: `20${cm[1]}-${cm[2]}`,
            ticker: `AL${cm[1]}${cm[2]} SHFE`,
            v: price,
            date: dateStr,
          });
        }
      }
    }
  }

  return { quotes, shfeCurve };
}

/**
 * Parses Sina daily K-line JSONP for global (`AHD`) or domestic (`AL0`, `AO0`) futures.
 */
export function parseSinaDailyKline(body: string, limit = 400): [string, number][] {
  const start = body.indexOf('[');
  const end = body.lastIndexOf(']');
  if (start === -1 || end <= start) return [];
  try {
    const arr = JSON.parse(body.slice(start, end + 1)) as Array<Record<string, string | number>>;
    const out: [string, number][] = [];
    for (const row of arr) {
      const d = String(row.date || row.d || '').slice(0, 10);
      const c = Number(row.close ?? row.c);
      if (/^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(c) && c > 0) {
        out.push([d, c]);
      }
    }
    return out.slice(-limit);
  } catch {
    return [];
  }
}

/**
 * Parses Westmetall HTML table for LME Aluminium Cash, 3-Month, and Total Stock.
 */
export function parseWestmetallTable(html: string): {
  cash: [string, number][];
  threeMonth: [string, number][];
  stock: [string, number][];
} {
  const cash: [string, number][] = [];
  const threeMonth: [string, number][] = [];
  const stock: [string, number][] = [];

  const rowRe = /<tr>\s*<td[^>]*>([^<]+)<\/td>\s*<td[^>]*>([^<]+)<\/td>\s*<td[^>]*>([^<]+)<\/td>\s*<td[^>]*>([^<]+)<\/td>/gi;
  let m: RegExpExecArray | null;
  while ((m = rowRe.exec(html)) !== null) {
    const rawDate = m[1].trim();
    const dm = /^(\d{1,2})\.\s*([A-Za-z]+)\s+(\d{4})$/.exec(rawDate);
    if (!dm) continue;
    const mo = MONTHS[dm[2].toLowerCase()];
    if (!mo) continue;
    const iso = `${dm[3]}-${mo}-${dm[1].padStart(2, '0')}`;

    const parseNum = (s: string) => {
      const cleaned = s.replace(/,/g, '').trim();
      if (!cleaned || cleaned === '-') return NaN;
      return Number(cleaned);
    };

    const c = parseNum(m[2]);
    const t3 = parseNum(m[3]);
    const stk = parseNum(m[4]);
    if (Number.isFinite(c) && c > 0) cash.push([iso, c]);
    if (Number.isFinite(t3) && t3 > 0) threeMonth.push([iso, t3]);
    if (Number.isFinite(stk) && stk > 0) stock.push([iso, stk]);
  }

  cash.sort((a, b) => a[0].localeCompare(b[0]));
  threeMonth.sort((a, b) => a[0].localeCompare(b[0]));
  stock.sort((a, b) => a[0].localeCompare(b[0]));
  return { cash, threeMonth, stock };
}

/**
 * Parses Yahoo Finance v8 chart JSON into a latest quote + daily close history.
 */
export function parseYahooChart(
  json: unknown,
  id: string,
  cad: 'rt' | 'd' = 'rt'
): { quote: MarketQuote | null; history: [string, number][] } {
  const root = json as {
    chart?: {
      result?: Array<{
        meta?: {
          regularMarketPrice?: number;
          regularMarketTime?: number;
          chartPreviousClose?: number;
          previousClose?: number;
          regularMarketDayHigh?: number;
          regularMarketDayLow?: number;
          exchangeName?: string;
          symbol?: string;
        };
        timestamp?: number[];
        indicators?: {
          quote?: Array<{ close?: Array<number | null> }>;
        };
      }>;
    };
  };

  const res = root?.chart?.result?.[0];
  if (!res) return { quote: null, history: [] };

  const timestamps = res.timestamp || [];
  const closes = res.indicators?.quote?.[0]?.close || [];
  const byDay = new Map<string, number>();

  for (let i = 0; i < timestamps.length; i++) {
    const t = timestamps[i];
    const v = closes[i];
    if (typeof t === 'number' && typeof v === 'number' && Number.isFinite(v) && v > 0) {
      const day = new Date(t * 1000).toISOString().slice(0, 10);
      byDay.set(day, v);
    }
  }

  const history = [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const meta = res.meta || {};
  const lastPrice = Number(meta.regularMarketPrice);
  const marketMs =
    typeof meta.regularMarketTime === 'number' && Number.isFinite(meta.regularMarketTime)
      ? meta.regularMarketTime * 1000
      : history.length
        ? Date.parse(history[history.length - 1][0] + 'T16:00:00Z')
        : NaN;

  const fallbackVal = history.length ? history[history.length - 1][1] : NaN;
  const v = Number.isFinite(lastPrice) && lastPrice > 0 ? lastPrice : fallbackVal;

  if (!Number.isFinite(v) || !Number.isFinite(marketMs)) {
    return { quote: null, history };
  }

  const prev = Number(meta.previousClose ?? meta.chartPreviousClose);
  const high = Number(meta.regularMarketDayHigh);
  const low = Number(meta.regularMarketDayLow);

  return {
    quote: {
      id,
      v,
      ts: marketMs,
      src: 'YAHOO',
      cad,
      prev: Number.isFinite(prev) && prev > 0 ? prev : undefined,
      high: Number.isFinite(high) && high > 0 ? high : undefined,
      low: Number.isFinite(low) && low > 0 ? low : undefined,
      note: `Yahoo Finance (${meta.symbol || id})`,
    },
    history,
  };
}

/**
 * Parses TGJU summary-table-data JSON into a latest quote + daily series.
 * Converts IRR to IRT when divisor = 10.
 */
export function parseTgjuTable(
  json: unknown,
  id: string,
  divisor = 10,
  limit = 400
): { quote: MarketQuote | null; history: [string, number][] } {
  const root = json as { data?: Array<Array<string>> };
  const rows = Array.isArray(root?.data) ? root.data : [];
  const byDay = new Map<string, number>();

  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 7) continue;
    const rawClose = Number(String(row[3] ?? row[0]).replace(/,/g, '').trim());
    const rawDate = String(row[6] || '').replace(/\//g, '-').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) continue;
    if (!Number.isFinite(rawClose) || rawClose <= 0) continue;
    const val = +(rawClose / divisor).toFixed(0);
    if (!byDay.has(rawDate)) byDay.set(rawDate, val);
  }

  const history = [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-limit);
  if (!history.length) return { quote: null, history: [] };

  const [latestDate, latestVal] = history[history.length - 1];
  return {
    quote: {
      id,
      v: latestVal,
      ts: latestDate,
      src: 'TGJU',
      cad: 'd',
      note: id === 'IRR_FREE' ? 'TGJU Free Market USD (IRT)' : 'TGJU NIMA/CEX USD (IRT)',
    },
    history,
  };
}

function decodeXml(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .trim();
}

/**
 * Parses standard RSS 2.0 XML (e.g. Google News RSS) into normalized NewsArticle items.
 */
export function parseRssFeed(xml: string, fallbackSource = 'RSS'): NewsArticle[] {
  const items: NewsArticle[] = [];
  const itemRe = /<item>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;

  while ((m = itemRe.exec(xml)) !== null) {
    const block = m[1];
    const tag = (name: string) => {
      const mm = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, 'i').exec(block);
      return mm ? decodeXml(mm[1]) : '';
    };
    const rawTitle = tag('title');
    const link = tag('link');
    const pubDate = tag('pubDate');
    const sourceTag = tag('source');

    if (!rawTitle) continue;
    let title = rawTitle;
    let src = sourceTag || fallbackSource;
    const dashIdx = rawTitle.lastIndexOf(' - ');
    if (!sourceTag && dashIdx > 12) {
      title = rawTitle.slice(0, dashIdx).trim();
      src = rawTitle.slice(dashIdx + 3).trim();
    } else if (sourceTag && rawTitle.endsWith(' - ' + sourceTag)) {
      title = rawTitle.slice(0, rawTitle.length - sourceTag.length - 3).trim();
    }

    const t = Date.parse(pubDate);
    items.push({
      t: Number.isFinite(t) ? t : Date.now(),
      title,
      src,
      url: /^https?:\/\//i.test(link) ? link : '',
      summary: '',
    });
  }

  return items;
}

/**
 * Parses GDELT `doc` API article lists (`mode=artlist&format=json`), used as a
 * JSON news fallback where RSS feeds are blocked.
 */
export function parseGdeltArticles(json: unknown): NewsArticle[] {
  const root = json as {
    articles?: Array<{ url?: string; title?: string; seendate?: string; domain?: string }>;
  };
  const rows = Array.isArray(root?.articles) ? root.articles : [];
  const out: NewsArticle[] = [];

  for (const row of rows) {
    const title = String(row.title || '').trim();
    if (!title) continue;
    const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(String(row.seendate || '').trim());
    const t = m ? Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`) : NaN;
    const url = String(row.url || '');
    out.push({
      t: Number.isFinite(t) ? t : Date.now(),
      title,
      src: String(row.domain || 'GDELT'),
      url: /^https?:\/\//i.test(url) ? url : '',
      summary: '',
    });
  }

  return out;
}

/**
 * Parses Yahoo Finance search results (`/v1/finance/search`) into NewsArticle items.
 */
export function parseYahooNews(json: unknown, fallbackSource = 'Yahoo Finance'): NewsArticle[] {
  const root = json as {
    news?: Array<{
      title?: string;
      link?: string;
      publisher?: string;
      providerPublishTime?: number;
    }>;
  };
  const rows = Array.isArray(root?.news) ? root.news : [];
  const out: NewsArticle[] = [];
  for (const row of rows) {
    const title = String(row.title || '').trim();
    if (!title) continue;
    const ts = Number(row.providerPublishTime);
    const link = String(row.link || '');
    out.push({
      t: Number.isFinite(ts) && ts > 0 ? ts * 1000 : Date.now(),
      title,
      src: String(row.publisher || fallbackSource),
      url: /^https?:\/\//i.test(link) ? link : '',
      summary: '',
    });
  }
  return out;
}

/**
 * SSRF guard for custom HTTP/JSON proxy connectors.
 */
export function isSafePublicUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (!['http:', 'https:'].includes(u.protocol)) return false;
    const host = u.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === '::1' ||
      host === '0.0.0.0'
    ) {
      return false;
    }
    const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
    if (ipv4) {
      const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
      if (
        a === 10 ||
        a === 127 ||
        a === 0 ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168)
      ) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

export interface FiscalAvgRatesSummary {
  recordDate: string;
  notesAvg?: number;
  bondsAvg?: number;
  billsAvg?: number;
}

/**
 * Parses US Treasury Fiscal Data `v2/accounting/od/avg_interest_rates` JSON.
 */
export function parseFiscalAvgRates(json: unknown): FiscalAvgRatesSummary | null {
  const root = json as {
    data?: Array<{
      record_date?: string;
      security_desc?: string;
      avg_interest_rate_amt?: string | number;
    }>;
  };
  const rows = Array.isArray(root?.data) ? root.data : [];
  if (!rows.length) return null;

  const latestDate = String(rows[0]?.record_date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(latestDate)) return null;

  const out: FiscalAvgRatesSummary = { recordDate: latestDate };
  for (const r of rows) {
    if (String(r.record_date || '').slice(0, 10) !== latestDate) continue;
    const rate = Number(r.avg_interest_rate_amt);
    if (!Number.isFinite(rate)) continue;
    const desc = String(r.security_desc || '').toLowerCase();
    if (desc === 'treasury notes') out.notesAvg = rate;
    else if (desc === 'treasury bonds') out.bondsAvg = rate;
    else if (desc === 'treasury bills') out.billsAvg = rate;
  }
  return out;
}

/**
 * Parses official US Department of the Treasury Daily Par Yield Curve CSV (`10 Yr` column -> UST10).
 */
export function parseTreasuryYieldCsv(
  csv: string,
  limit = 400,
  fiscal?: FiscalAvgRatesSummary | null
): {
  quote: MarketQuote | null;
  history: [string, number][];
  latestTenors: Record<string, number>;
} {
  const lines = String(csv || '')
    .replace(/^\uFEFF/, '')
    .trim()
    .split(/\r?\n/)
    .filter(Boolean);
  if (lines.length < 2) {
    return { quote: null, history: [], latestTenors: {} };
  }

  const splitCols = (line: string) =>
    line.split(',').map((c) => c.replace(/^"|"$/g, '').trim());

  const headers = splitCols(lines[0]);
  const dateIdx = headers.findIndex((h) => /^date$/i.test(h));
  const y10Idx = headers.findIndex((h) => /^10\s*yr$/i.test(h));
  const y2Idx = headers.findIndex((h) => /^2\s*yr$/i.test(h));
  const y30Idx = headers.findIndex((h) => /^30\s*yr$/i.test(h));

  if (dateIdx === -1 || y10Idx === -1) {
    return { quote: null, history: [], latestTenors: {} };
  }

  const byDay = new Map<string, { y10: number; y2?: number; y30?: number }>();
  for (let i = 1; i < lines.length; i++) {
    const cols = splitCols(lines[i]);
    const rawDate = cols[dateIdx] || '';
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(rawDate);
    if (!m) continue;
    const iso = `${m[3]}-${m[1]}-${m[2]}`;
    const y10 = Number(cols[y10Idx]);
    if (!Number.isFinite(y10) || y10 <= 0) continue;
    const y2 = y2Idx >= 0 ? Number(cols[y2Idx]) : NaN;
    const y30 = y30Idx >= 0 ? Number(cols[y30Idx]) : NaN;
    byDay.set(iso, {
      y10,
      y2: Number.isFinite(y2) && y2 > 0 ? y2 : undefined,
      y30: Number.isFinite(y30) && y30 > 0 ? y30 : undefined,
    });
  }

  const sorted = [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-limit);
  if (!sorted.length) {
    return { quote: null, history: [], latestTenors: {} };
  }

  const history: [string, number][] = sorted.map(([d, o]) => [d, o.y10]);
  const [latestDate, latestObj] = sorted[sorted.length - 1];
  const prevObj = sorted.length > 1 ? sorted[sorted.length - 2][1] : undefined;

  const latestTenors: Record<string, number> = { '10 Yr': latestObj.y10 };
  if (latestObj.y2 !== undefined) latestTenors['2 Yr'] = latestObj.y2;
  if (latestObj.y30 !== undefined) latestTenors['30 Yr'] = latestObj.y30;

  const parts = [`US Treasury Daily 10Y Par Yield (${latestDate})`];
  if (latestObj.y2 !== undefined) parts.push(`2Y: ${latestObj.y2}%`);
  if (fiscal?.notesAvg !== undefined) {
    parts.push(`Fiscal Data Notes Avg: ${fiscal.notesAvg}% (${fiscal.recordDate})`);
  }

  return {
    quote: {
      id: 'UST10',
      v: latestObj.y10,
      ts: latestDate,
      src: 'TREASURY',
      cad: 'd',
      prev: prevObj?.y10,
      note: parts.join(' · '),
    },
    history,
    latestTenors,
  };
}

interface TwelveDataQuoteEntry {
  status?: string;
  code?: number;
  message?: string;
  symbol?: string;
  exchange?: string;
  currency?: string;
  datetime?: string;
  timestamp?: number;
  open?: string | number;
  high?: string | number;
  low?: string | number;
  close?: string | number;
  previous_close?: string | number;
  is_market_open?: boolean;
}

/**
 * Parses Twelve Data `/quote` single-symbol or multi-symbol batch JSON.
 */
export function parseTwelveDataQuotes(
  json: unknown,
  symbolToId: Record<string, string>
): {
  quotes: MarketQuote[];
  errors: Array<{ symbol: string; id: string; code?: number; message: string }>;
} {
  const quotes: MarketQuote[] = [];
  const errors: Array<{ symbol: string; id: string; code?: number; message: string }> = [];
  if (!json || typeof json !== 'object') return { quotes, errors };

  const root = json as Record<string, unknown>;
  const entries: Array<[string, TwelveDataQuoteEntry]> =
    typeof root.symbol === 'string'
      ? [[root.symbol, root as TwelveDataQuoteEntry]]
      : root.status === 'error' && !Object.values(root).some((v) => v && typeof v === 'object')
        ? [['*', root as TwelveDataQuoteEntry]]
        : Object.entries(root).filter(([, v]) => Boolean(v && typeof v === 'object')) as Array<
            [string, TwelveDataQuoteEntry]
          >;

  for (const [key, item] of entries) {
    const sym = String(item.symbol || key);
    const id = symbolToId[key] || symbolToId[sym] || '';
    if (item.status === 'error') {
      errors.push({
        symbol: sym,
        id: id || sym,
        code: item.code,
        message: item.message || 'Twelve Data error',
      });
      continue;
    }
    if (!id) continue;

    const close = Number(item.close);
    if (!Number.isFinite(close) || close <= 0) continue;

    const ts: number | string =
      typeof item.timestamp === 'number' && Number.isFinite(item.timestamp) && item.timestamp > 0
        ? item.timestamp * 1000
        : item.datetime && /^\d{4}-\d{2}-\d{2}/.test(item.datetime)
          ? item.datetime.slice(0, 10)
          : Date.now();

    const prev = Number(item.previous_close);
    const open = Number(item.open);
    const high = Number(item.high);
    const low = Number(item.low);

    quotes.push({
      id,
      v: close,
      ts,
      src: 'TWELVEDATA',
      cad: item.is_market_open ? 'rt' : 'd',
      open: Number.isFinite(open) && open > 0 ? open : undefined,
      high: Number.isFinite(high) && high > 0 ? high : undefined,
      low: Number.isFinite(low) && low > 0 ? low : undefined,
      prev: Number.isFinite(prev) && prev > 0 ? prev : undefined,
      note: `Twelve Data (${sym}${item.exchange ? ' · ' + item.exchange : ''}${item.currency ? ' · ' + item.currency : ''})`,
    });
  }

  return { quotes, errors };
}

/**
 * Parses Twelve Data `/time_series` single-symbol JSON into chronological [YYYY-MM-DD, close] tuples.
 */
export function parseTwelveDataSeries(json: unknown, limit = 400): [string, number][] {
  const root = json as {
    status?: string;
    values?: Array<{ datetime?: string; close?: string | number }>;
  };
  if (!root || root.status === 'error' || !Array.isArray(root.values)) return [];
  const byDay = new Map<string, number>();
  for (const row of root.values) {
    const d = String(row.datetime || '').slice(0, 10);
    const c = Number(row.close);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(c) && c > 0) {
      byDay.set(d, c);
    }
  }
  return [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-limit);
}

interface MetalChartsItem {
  symbol?: string;
  price?: number | string;
  change24h?: number | string;
  changePercent24h?: number | string;
  high24h?: number | string;
  low24h?: number | string;
  open24h?: number | string;
  bid?: number | string;
  ask?: number | string;
  exchange?: string;
  marketType?: string;
  timestamp?: string;
  stale?: boolean;
  currency?: string;
  unit?: string;
}

/**
 * Parses MetalCharts `/v1/prices` JSON into an LME_3M MarketQuote from the `ALI` contract.
 */
export function parseMetalChartsPrices(json: unknown): {
  quote: MarketQuote | null;
  summary: string;
} {
  const root = json as {
    success?: boolean;
    error?: string;
    message?: string;
    count?: number;
    data?: Record<string, MetalChartsItem>;
  };

  if (!root || root.success === false || !root.data || typeof root.data !== 'object') {
    return { quote: null, summary: root?.message || root?.error || '' };
  }

  const ali = root.data.ALI;
  if (!ali) {
    return { quote: null, summary: 'نماد ALI در پاسخ MetalCharts یافت نشد' };
  }

  const price = Number(ali.price);
  if (!Number.isFinite(price) || price <= 0) {
    return { quote: null, summary: 'قیمت نامعتبر برای ALI از MetalCharts' };
  }

  const bid = Number(ali.bid);
  const ask = Number(ali.ask);
  const high = Number(ali.high24h);
  const low = Number(ali.low24h);
  const open = Number(ali.open24h);
  const chg24 = Number(ali.change24h);
  const computedPrev =
    Number.isFinite(open) && open > 0
      ? open
      : Number.isFinite(chg24) && price - chg24 > 0
        ? +(price - chg24).toFixed(4)
        : undefined;

  const parsedTs = ali.timestamp ? Date.parse(ali.timestamp) : NaN;
  const ts = Number.isFinite(parsedTs) ? parsedTs : Date.now();
  const exchange = ali.exchange || 'LME';
  const currency = ali.currency || 'USD';
  const unit = ali.unit || 'mt';
  const totalCount = typeof root.count === 'number' ? root.count : Object.keys(root.data).length;

  const quote: MarketQuote = {
    id: 'LME_3M',
    v: +price.toFixed(2),
    ts,
    src: 'METALCHARTS',
    cad: ali.stale ? 'd' : 'rt',
    bid: Number.isFinite(bid) && bid > 0 ? +bid.toFixed(2) : undefined,
    ask: Number.isFinite(ask) && ask > 0 ? +ask.toFixed(2) : undefined,
    open: Number.isFinite(open) && open > 0 ? +open.toFixed(2) : undefined,
    high: Number.isFinite(high) && high > 0 ? +high.toFixed(2) : undefined,
    low: Number.isFinite(low) && low > 0 ? +low.toFixed(2) : undefined,
    prev: computedPrev !== undefined ? +computedPrev.toFixed(2) : undefined,
    note: `Metal prices by MetalCharts (${exchange} ${ali.symbol || 'ALI'} · ${currency}/${unit}) · metalcharts.org`,
  };

  return {
    quote,
    summary: `ALI = $${quote.v.toFixed(2)}/${unit} (${exchange}) · ${totalCount} فلز دریافت شد`,
  };
}

/**
 * Parses MetalCharts `/v1/history/ALI` JSON into chronological [YYYY-MM-DD, close] tuples.
 */
export function parseMetalChartsHistory(json: unknown, limit = 400): [string, number][] {
  const root = json as {
    success?: boolean;
    data?: Array<{ timestamp?: string; close?: number | string; price?: number | string }>;
  };
  if (!root || root.success === false || !Array.isArray(root.data)) return [];
  const byDay = new Map<string, number>();
  for (const row of root.data) {
    const d = String(row.timestamp || '').slice(0, 10);
    const val = Number(row.close ?? row.price);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(val) && val > 0) {
      byDay.set(d, +val.toFixed(2));
    }
  }
  return [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-limit);
}

/**
 * Parses a single-series FRED CSV (`observation_date,SERIES`) into chronological points.
 * FRED marks missing observations with `.`.
 */
export function parseFredCsv(csv: string, limit = 400): [string, number][] {
  const lines = String(csv || '')
    .replace(/^\uFEFF/, '')
    .trim()
    .split(/\r?\n/);
  const byDay = new Map<string, number>();
  for (let i = 1; i < lines.length; i++) {
    const [rawDate, rawVal] = lines[i].split(',');
    const d = (rawDate || '').trim();
    const v = Number((rawVal || '').trim());
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(v) && v > 0) {
      byDay.set(d, v);
    }
  }
  return [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-limit);
}

interface CnbcQuoteItem {
  symbol?: string;
  name?: string;
  last?: string;
  change?: string;
  change_pct?: string;
  open?: string;
  high?: string;
  low?: string;
  previous_day_closing?: string;
  last_time?: string;
  realTime?: string;
  exchange?: string;
  currencyCode?: string;
}

/**
 * Parses CNBC `restQuote` JSON (`FormattedQuoteResult.FormattedQuote`).
 * Covers exchange-traded futures (e.g. CME aluminium `@AL.1`) and equities.
 */
export function parseCnbcQuotes(json: unknown, symbolToId: Record<string, string>): MarketQuote[] {
  const root = json as { FormattedQuoteResult?: { FormattedQuote?: CnbcQuoteItem[] | CnbcQuoteItem } };
  const raw = root?.FormattedQuoteResult?.FormattedQuote;
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const num = (s?: string): number =>
    Number(String(s ?? '').replace(/[,%+\s]/g, '').trim());

  const quotes: MarketQuote[] = [];
  for (const item of list) {
    const sym = String(item.symbol || '');
    const id = symbolToId[sym];
    if (!id) continue;

    const last = num(item.last);
    if (!Number.isFinite(last) || last <= 0) continue;

    const open = num(item.open);
    const high = num(item.high);
    const low = num(item.low);
    const prev = num(item.previous_day_closing);
    const realTime = item.realTime === 'true';
    const rawDate = String(item.last_time || '').slice(0, 10);
    const ts = realTime
      ? Date.now()
      : /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
        ? Date.parse(`${rawDate}T21:00:00Z`)
        : Date.now();

    quotes.push({
      id,
      v: last,
      ts: Number.isFinite(ts) ? ts : Date.now(),
      src: 'CNBC',
      cad: realTime ? 'rt' : 'd',
      open: Number.isFinite(open) && open > 0 ? open : undefined,
      high: Number.isFinite(high) && high > 0 ? high : undefined,
      low: Number.isFinite(low) && low > 0 ? low : undefined,
      prev: Number.isFinite(prev) && prev > 0 ? prev : undefined,
      note: `CNBC (${item.name || sym}${item.exchange ? ' · ' + item.exchange : ''})`,
    });
  }

  return quotes;
}

export interface ShfeContract {
  month: string;
  settlement: number;
  close: number;
  openInterest: number;
  volume: number;
}

/**
 * Parses the official SHFE daily futures JSON (`/data/tradedata/future/dailydata/kxYYYYMMDD.dat`),
 * keeping the `al` (aluminium) and `ao` (alumina) contract groups.
 */
export function parseShfeDaily(json: unknown): { al: ShfeContract[]; ao: ShfeContract[] } {
  const root = json as { o_curinstrument?: Array<Record<string, unknown>> };
  const rows = Array.isArray(root?.o_curinstrument) ? root.o_curinstrument : [];
  const al: ShfeContract[] = [];
  const ao: ShfeContract[] = [];

  for (const row of rows) {
    const group = String(row.PRODUCTGROUPID ?? '').trim().toLowerCase();
    if (group !== 'al' && group !== 'ao') continue;
    const rawMonth = String(row.DELIVERYMONTH ?? '').trim();
    if (!/^\d{4}$/.test(rawMonth)) continue;

    const settlement = Number(row.SETTLEMENTPRICE);
    const close = Number(row.CLOSEPRICE);
    const price = Number.isFinite(settlement) && settlement > 0 ? settlement : close;
    if (!Number.isFinite(price) || price <= 0) continue;

    const oi = Number(row.OPENINTEREST);
    const vol = Number(row.VOLUME);
    const contract: ShfeContract = {
      month: `20${rawMonth.slice(0, 2)}-${rawMonth.slice(2)}`,
      settlement: Number.isFinite(settlement) && settlement > 0 ? settlement : price,
      close: Number.isFinite(close) && close > 0 ? close : price,
      openInterest: Number.isFinite(oi) && oi > 0 ? oi : 0,
      volume: Number.isFinite(vol) && vol > 0 ? vol : 0,
    };
    (group === 'al' ? al : ao).push(contract);
  }

  return { al, ao };
}
