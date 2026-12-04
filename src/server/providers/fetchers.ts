import type { CurvePayload, HistorySeries, MarketQuote, NewsArticle } from '../types.ts';
import {
  parseFiscalAvgRates,
  parseMetalChartsHistory,
  parseMetalChartsPrices,
  parseRssFeed,
  parseSinaDailyKline,
  parseSinaQuotes,
  parseTgjuTable,
  parseTreasuryYieldCsv,
  parseTwelveDataQuotes,
  parseTwelveDataSeries,
  parseWestmetallTable,
  parseYahooChart,
} from './parsers.ts';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

async function fetchText(url: string, headers: Record<string, string> = {}, timeoutMs = 10000): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': UA, ...headers },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson<T = unknown>(url: string, headers: Record<string, string> = {}, timeoutMs = 10000): Promise<T> {
  const text = await fetchText(url, headers, timeoutMs);
  return JSON.parse(text) as T;
}

export async function fetchSinaRealtime(): Promise<{
  quotes: MarketQuote[];
  shfeCurve: CurvePayload | null;
}> {
  const syms = [
    'hf_AHD',
    'hf_OIL',
    'nf_AL0',
    'nf_AO0',
    'nf_AL2612',
    'nf_AL2701',
    'nf_AL2702',
    'nf_AL2703',
    'nf_AL2704',
    'nf_AL2705',
    'nf_AL2706',
    'nf_AL2707',
    'nf_AL2708',
  ].join(',');
  const body = await fetchText(`https://hq.sinajs.cn/list=${syms}`, {
    Referer: 'https://finance.sina.com.cn/',
  });
  const { quotes, shfeCurve } = parseSinaQuotes(body);
  const curvePayload: CurvePayload | null = shfeCurve.length
    ? {
        name: 'SHFE Aluminium Forward Curve',
        ts: new Date().toISOString(),
        points: shfeCurve.sort((a, b) => a.tenor.localeCompare(b.tenor)),
      }
    : null;
  return { quotes, shfeCurve: curvePayload };
}

export async function fetchSinaHistories(): Promise<HistorySeries[]> {
  const jobs: Array<{ id: string; url: string; src: string }> = [
    {
      id: 'LME_3M',
      url: 'https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20_AHD=/GlobalFuturesService.getGlobalFuturesDailyKLine?symbol=AHD',
      src: 'SINA',
    },
    {
      id: 'SHFE_AL',
      url: 'https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20_AL0=/InnerFuturesNewService.getDailyKLine?symbol=AL0',
      src: 'SHFE:SINA',
    },
    {
      id: 'SHFE_AO',
      url: 'https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20_AO0=/InnerFuturesNewService.getDailyKLine?symbol=AO0',
      src: 'SHFE:SINA',
    },
  ];
  const results = await Promise.allSettled(
    jobs.map(async (j) => {
      const text = await fetchText(j.url, { Referer: 'https://finance.sina.com.cn/' }, 12000);
      const points = parseSinaDailyKline(text, 400);
      return { id: j.id, src: j.src, points } as HistorySeries;
    })
  );
  return results
    .filter((r): r is PromiseFulfilledResult<HistorySeries> => r.status === 'fulfilled' && r.value.points.length > 0)
    .map((r) => r.value);
}

export async function fetchWestmetall(): Promise<{
  quotes: MarketQuote[];
  histories: HistorySeries[];
}> {
  const html = await fetchText('https://www.westmetall.com/en/markdaten.php?action=table&field=LME_Al_cash', {}, 12000);
  const { cash, threeMonth, stock } = parseWestmetallTable(html);
  const quotes: MarketQuote[] = [];
  const histories: HistorySeries[] = [];

  if (cash.length) {
    const [d, v] = cash[cash.length - 1];
    quotes.push({ id: 'LME_CASH', v, ts: d, src: 'WESTMETALL', cad: 'd', note: 'Westmetall Official Cash-Settlement' });
    histories.push({ id: 'LME_CASH', src: 'WESTMETALL', points: cash });
  }
  if (threeMonth.length) {
    const [d, v] = threeMonth[threeMonth.length - 1];
    quotes.push({ id: 'LME_3M', v, ts: d, src: 'WESTMETALL', cad: 'd', note: 'Westmetall Official 3-Month' });
    histories.push({ id: 'LME_3M', src: 'WESTMETALL', points: threeMonth });
  }
  if (stock.length) {
    const [d, v] = stock[stock.length - 1];
    quotes.push({ id: 'LME_STOCK', v, ts: d, src: 'WESTMETALL', cad: 'd', note: 'Westmetall LME Warehouse Stock' });
    histories.push({ id: 'LME_STOCK', src: 'WESTMETALL', points: stock });
  }

  return { quotes, histories };
}

export async function fetchFrankfurter(withHistory: boolean): Promise<{
  quotes: MarketQuote[];
  histories: HistorySeries[];
}> {
  const latest = await fetchJson<{ date: string; rates?: { CNY?: number; EUR?: number } }>(
    'https://api.frankfurter.dev/v1/latest?from=USD&to=CNY,EUR'
  );
  const quotes: MarketQuote[] = [];
  if (latest.rates?.CNY) {
    quotes.push({
      id: 'USDCNY',
      v: latest.rates.CNY,
      ts: latest.date,
      src: 'ECB',
      cad: 'd',
      note: 'ECB Reference via Frankfurter',
    });
  }
  if (latest.rates?.EUR) {
    quotes.push({
      id: 'EURUSD',
      v: +(1 / latest.rates.EUR).toFixed(5),
      ts: latest.date,
      src: 'ECB',
      cad: 'd',
      note: 'ECB Reference via Frankfurter',
    });
  }

  const histories: HistorySeries[] = [];
  if (withHistory) {
    const start = new Date(Date.now() - 400 * 86400e3).toISOString().slice(0, 10);
    const hist = await fetchJson<{ rates?: Record<string, { CNY?: number; EUR?: number }> }>(
      `https://api.frankfurter.dev/v1/${start}..?from=USD&to=CNY,EUR`
    );
    const cny: [string, number][] = [];
    const eur: [string, number][] = [];
    for (const [d, o] of Object.entries(hist.rates || {}).sort((a, b) => a[0].localeCompare(b[0]))) {
      if (o.CNY) cny.push([d, o.CNY]);
      if (o.EUR) eur.push([d, +(1 / o.EUR).toFixed(5)]);
    }
    if (cny.length) histories.push({ id: 'USDCNY', src: 'ECB', points: cny });
    if (eur.length) histories.push({ id: 'EURUSD', src: 'ECB', points: eur });
  }

  return { quotes, histories };
}

const YAHOO_MAP: Array<{ id: string; symbol: string; cad: 'rt' | 'd'; delayed?: boolean }> = [
  { id: 'DXY', symbol: 'DX-Y.NYB', cad: 'd', delayed: true },
  { id: 'BRENT', symbol: 'BZ=F', cad: 'd', delayed: true },
  { id: 'UST10', symbol: '^TNX', cad: 'd', delayed: true },
  { id: 'EUA', symbol: 'CO2.L', cad: 'd', delayed: true },
  { id: 'COMEX_AL', symbol: 'ALI=F', cad: 'd', delayed: true },
  { id: 'EQ_AA', symbol: 'AA', cad: 'd', delayed: true },
  { id: 'EQ_CENX', symbol: 'CENX', cad: 'd', delayed: true },
  { id: 'EQ_NHY', symbol: 'NHY.OL', cad: 'd', delayed: true },
  { id: 'EQ_RUSAL', symbol: '0486.HK', cad: 'd', delayed: true },
  { id: 'EQ_CHALCO', symbol: '2600.HK', cad: 'd', delayed: true },
  { id: 'EQ_HONGQ', symbol: '1378.HK', cad: 'd', delayed: true },
  { id: 'EQ_S32', symbol: 'S32.AX', cad: 'd', delayed: true },
];

export async function fetchYahoo(withHistory: boolean): Promise<{
  quotes: MarketQuote[];
  histories: HistorySeries[];
}> {
  const range = withHistory ? '1y' : '5d';
  const results = await Promise.allSettled(
    YAHOO_MAP.map(async (item) => {
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(item.symbol)}?range=${range}&interval=1d`;
      const json = await fetchJson(url, {}, 9000);
      const parsed = parseYahooChart(json, item.id, item.cad);
      if (parsed.quote && item.delayed) parsed.quote.delayed = true;
      return { item, parsed };
    })
  );

  const quotes: MarketQuote[] = [];
  const histories: HistorySeries[] = [];
  for (const r of results) {
    if (r.status !== 'fulfilled') continue;
    if (r.value.parsed.quote) quotes.push(r.value.parsed.quote);
    if (r.value.parsed.history.length) {
      histories.push({ id: r.value.item.id, src: 'YAHOO', points: r.value.parsed.history });
    }
  }
  return { quotes, histories };
}

export async function fetchTgju(): Promise<{
  quotes: MarketQuote[];
  histories: HistorySeries[];
}> {
  const targets: Array<{ id: string; slug: string }> = [
    { id: 'IRR_FREE', slug: 'price_dollar_rl' },
    { id: 'IRR_CEX', slug: 'nima_buy_usd' },
  ];
  const results = await Promise.allSettled(
    targets.map(async (t) => {
      const json = await fetchJson(`https://api.tgju.org/v1/market/indicator/summary-table-data/${t.slug}`, {}, 12000);
      return { id: t.id, parsed: parseTgjuTable(json, t.id, 10, 400) };
    })
  );

  const quotes: MarketQuote[] = [];
  const histories: HistorySeries[] = [];
  for (const r of results) {
    if (r.status !== 'fulfilled') continue;
    if (r.value.parsed.quote) quotes.push(r.value.parsed.quote);
    if (r.value.parsed.history.length) {
      histories.push({ id: r.value.id, src: 'TGJU', points: r.value.parsed.history });
    }
  }
  return { quotes, histories };
}

export async function fetchNews(): Promise<NewsArticle[]> {
  const feeds = [
    {
      url: 'https://news.google.com/rss/search?q=aluminium+OR+%22LME+aluminium%22+OR+alumina+OR+bauxite&hl=en-US&gl=US&ceid=US:en',
      src: 'Google News',
    },
    {
      url: 'https://news.google.com/rss/search?q=aluminium+CBAM+OR+SHFE+OR+Rusal+OR+%22Section+232%22&hl=en-US&gl=US&ceid=US:en',
      src: 'Google News',
    },
    {
      url: 'https://news.google.com/rss/search?q=%D8%A2%D9%84%D9%88%D9%85%DB%8C%D9%86%DB%8C%D9%88%D9%85+OR+%D8%A8%D9%88%D8%B1%D8%B3+%DA%A9%D8%A7%D9%84%D8%A7+OR+%D8%A2%D9%84%D9%88%D9%85%DB%8C%D9%86%D8%A7&hl=fa&gl=IR&ceid=IR:fa',
      src: 'خبر فارسی',
    },
  ];

  const results = await Promise.allSettled(feeds.map((f) => fetchText(f.url, {}, 10000).then((xml) => parseRssFeed(xml, f.src))));
  const seen = new Set<string>();
  const all: NewsArticle[] = [];
  for (const r of results) {
    if (r.status !== 'fulfilled') continue;
    for (const item of r.value) {
      const key = item.title.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      all.push(item);
    }
  }
  all.sort((a, b) => b.t - a.t);
  return all.slice(0, 120);
}

export async function fetchTreasury(withHistory: boolean): Promise<{
  quotes: MarketQuote[];
  histories: HistorySeries[];
  fiscalSummary: string;
}> {
  const year = new Date().getUTCFullYear();
  const csvUrl = (y: number) =>
    `https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/${y}/all?type=daily_treasury_yield_curve&field_tdr_date_value=${y}&page&_format=csv`;
  const fiscalUrl =
    'https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v2/accounting/od/avg_interest_rates?sort=-record_date&page[size]=10';

  const [currCsvRes, prevCsvRes, fiscalRes] = await Promise.allSettled([
    fetchText(csvUrl(year), {}, 12000),
    withHistory ? fetchText(csvUrl(year - 1), {}, 12000) : Promise.resolve(''),
    fetchJson(fiscalUrl, {}, 10000),
  ]);

  const fiscal = fiscalRes.status === 'fulfilled' ? parseFiscalAvgRates(fiscalRes.value) : null;
  const fiscalSummary = fiscal?.notesAvg !== undefined
    ? `Fiscal Data Notes Avg ${fiscal.notesAvg}% (${fiscal.recordDate})`
    : fiscal
      ? `Fiscal Data ${fiscal.recordDate}`
      : 'Fiscal Data آماده';

  const currParsed =
    currCsvRes.status === 'fulfilled'
      ? parseTreasuryYieldCsv(currCsvRes.value, 400, fiscal)
      : { quote: null, history: [], latestTenors: {} };

  if (!currParsed.quote) {
    throw new Error('دادهٔ منحنی بازده روزانه خزانه آمریکا دریافت نشد');
  }

  let history = currParsed.history;
  if (withHistory && prevCsvRes.status === 'fulfilled' && prevCsvRes.value) {
    const prevParsed = parseTreasuryYieldCsv(prevCsvRes.value, 400, fiscal);
    if (prevParsed.history.length) {
      const merged = new Map<string, number>();
      for (const [d, v] of prevParsed.history) merged.set(d, v);
      for (const [d, v] of currParsed.history) merged.set(d, v);
      history = [...merged.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-400);
    }
  }

  return {
    quotes: [currParsed.quote],
    histories: history.length ? [{ id: 'UST10', src: 'TREASURY', points: history }] : [],
    fiscalSummary,
  };
}

export const TWELVEDATA_PRODUCERS: Array<{
  id: string;
  symbol: string;
  exchange: string;
  currency: string;
  usFreeTier: boolean;
}> = [
  { id: 'EQ_AA', symbol: 'AA', exchange: 'NYSE', currency: 'USD', usFreeTier: true },
  { id: 'EQ_CENX', symbol: 'CENX', exchange: 'NASDAQ', currency: 'USD', usFreeTier: true },
  { id: 'EQ_NHY', symbol: 'NHY:OSE', exchange: 'OSE', currency: 'NOK', usFreeTier: false },
  { id: 'EQ_RUSAL', symbol: '0486:HKEX', exchange: 'HKEX', currency: 'HKD', usFreeTier: false },
  { id: 'EQ_CHALCO', symbol: '2600:HKEX', exchange: 'HKEX', currency: 'HKD', usFreeTier: false },
  { id: 'EQ_HONGQ', symbol: '1378:HKEX', exchange: 'HKEX', currency: 'HKD', usFreeTier: false },
  { id: 'EQ_S32', symbol: 'S32:ASX', exchange: 'ASX', currency: 'AUD', usFreeTier: false },
];

async function fetchTwelveDataJson(url: string, apiKey: string, timeoutMs = 10000): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'User-Agent': UA,
        Authorization: `apikey ${apiKey}`,
      },
    });
    const text = await res.text();
    try {
      return JSON.parse(text) as unknown;
    } catch {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      throw new Error('پاسخ نامعتبر از Twelve Data');
    }
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchTwelveData(withHistory: boolean): Promise<{
  configured: boolean;
  quotes: MarketQuote[];
  histories: HistorySeries[];
  errors: Array<{ symbol: string; id: string; code?: number; message: string }>;
  msg: string;
}> {
  const apiKey = (process.env.TWELVEDATA_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_TWELVE_DATA_API_KEY') {
    return {
      configured: false,
      quotes: [],
      histories: [],
      errors: [],
      msg: 'کلید TWELVEDATA_API_KEY در Secrets سرور تنظیم نشده است — پشتیبان فعال: Yahoo Finance',
    };
  }

  const symToId = Object.fromEntries(TWELVEDATA_PRODUCERS.map((p) => [p.symbol, p.id]));
  const allSyms = TWELVEDATA_PRODUCERS.map((p) => p.symbol).join(',');
  const quoteJson = await fetchTwelveDataJson(
    `https://api.twelvedata.com/quote?symbol=${encodeURIComponent(allSyms)}`,
    apiKey
  );

  let parsed = parseTwelveDataQuotes(quoteJson, symToId);
  if (!parsed.quotes.length && parsed.errors.some((e) => e.symbol === '*' && e.code !== 401)) {
    const usSyms = TWELVEDATA_PRODUCERS.filter((p) => p.usFreeTier).map((p) => p.symbol).join(',');
    const usJson = await fetchTwelveDataJson(
      `https://api.twelvedata.com/quote?symbol=${encodeURIComponent(usSyms)}`,
      apiKey
    );
    const usParsed = parseTwelveDataQuotes(usJson, symToId);
    parsed = {
      quotes: usParsed.quotes,
      errors: parsed.errors.concat(usParsed.errors),
    };
  }

  if (!parsed.quotes.length && parsed.errors.some((e) => e.code === 401)) {
    throw new Error('کلید TWELVEDATA_API_KEY نامعتبر است (HTTP 401)');
  }

  const histories: HistorySeries[] = [];
  if (withHistory && parsed.quotes.length) {
    const okProducers = TWELVEDATA_PRODUCERS.filter((p) =>
      parsed.quotes.some((q) => q.id === p.id)
    );
    const seriesResults = await Promise.allSettled(
      okProducers.map(async (p) => {
        const sJson = await fetchTwelveDataJson(
          `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(p.symbol)}&interval=1day&outputsize=180`,
          apiKey
        );
        const pts = parseTwelveDataSeries(sJson, 400);
        return { id: p.id, src: 'TWELVEDATA', points: pts } as HistorySeries;
      })
    );
    for (const r of seriesResults) {
      if (r.status === 'fulfilled' && r.value.points.length) {
        histories.push(r.value);
      }
    }
  }

  const count = parsed.quotes.length;
  const fallbackCount = TWELVEDATA_PRODUCERS.length - count;
  const msg = count
    ? fallbackCount > 0
      ? `${count} از ۷ سهم از Twelve Data به‌روز شد (${fallbackCount} سهم بین‌المللی روی Yahoo Finance)`
      : 'هر ۷ سهم تولیدکننده از Twelve Data به‌روز شد'
    : parsed.errors[0]?.message || 'پاسخ معتبری از Twelve Data دریافت نشد';

  return {
    configured: true,
    quotes: parsed.quotes,
    histories,
    errors: parsed.errors,
    msg,
  };
}

export async function fetchMetalCharts(withHistory: boolean): Promise<{
  configured: boolean;
  quotes: MarketQuote[];
  histories: HistorySeries[];
  msg: string;
}> {
  const apiKey = (process.env.METALCHARTS_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_METALCHARTS_API_KEY') {
    return {
      configured: false,
      quotes: [],
      histories: [],
      msg: 'کلید METALCHARTS_API_KEY در Secrets سرور تنظیم نشده است — پشتیبان فعال: Sina & Westmetall',
    };
  }

  const headers = {
    Authorization: `Bearer ${apiKey}`,
    Accept: 'application/json',
  };

  const [pricesRes, histRes] = await Promise.allSettled([
    fetchJson('https://api.metalcharts.org/v1/prices', headers, 10000),
    withHistory ? fetchJson('https://api.metalcharts.org/v1/history/ALI', headers, 10000) : Promise.resolve(null),
  ]);

  if (pricesRes.status === 'rejected') {
    throw pricesRes.reason instanceof Error
      ? pricesRes.reason
      : new Error('خطا در دریافت داده از MetalCharts');
  }

  const parsed = parseMetalChartsPrices(pricesRes.value);
  if (!parsed.quote) {
    throw new Error(parsed.summary || 'پاسخ معتبری از MetalCharts دریافت نشد');
  }

  const histories: HistorySeries[] = [];
  if (withHistory && histRes.status === 'fulfilled' && histRes.value) {
    const pts = parseMetalChartsHistory(histRes.value, 400);
    if (pts.length) {
      histories.push({ id: 'LME_3M', src: 'METALCHARTS', points: pts });
    }
  }

  return {
    configured: true,
    quotes: [parsed.quote],
    histories,
    msg: parsed.summary,
  };
}
