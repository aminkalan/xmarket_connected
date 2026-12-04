import test from 'node:test';
import assert from 'node:assert/strict';
import {
  beijingToUtcMs,
  isSafePublicUrl,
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

test('beijingToUtcMs converts Beijing date and time accurately', () => {
  const ms = beijingToUtcMs('2026-12-04', '23:57:41');
  assert.equal(new Date(ms).toISOString(), '2026-12-04T15:57:41.000Z');
  const msCompact = beijingToUtcMs('2026-12-04', '235800');
  assert.equal(new Date(msCompact).toISOString(), '2026-12-04T15:58:00.000Z');
});

test('parseSinaQuotes extracts LME_3M, SHFE_AL, SHFE_AO, BRENT, and SHFE curve', () => {
  const sample = `
var hq_str_hf_AHD="2849.550,,2848.000,2849.000,2854.000,2798.500,23:57:41,2839.000,2846.000,0,2,17,2026-12-04,伦铝,17805";
var hq_str_nf_AL0="铝连续,235800,20660.000,20700.000,20500.000,0.000,20575.000,20580.000,20575.000,0.000,20615.000,15,21,223761.000,56108,沪,铝,2026-12-04,1,,,,,,,,,20592.879";
var hq_str_nf_AO0="氧化铝连续,235800,2616.000,2620.000,2588.000,0.000,2602.000,2603.000,2603.000,0.000,2628.000,31,70,186009.000,38215,沪,氧化铝,2026-12-04,1,,,,,,,,,2599.280";
var hq_str_nf_AL2612="铝2612,235726,21995.000,22030.000,21900.000,0.000,21965.000,21990.000,21975.000,0.000,21920.000,5,20,22610.000,865,沪,铝,2026-12-04,0";
var hq_str_hf_OIL="90.533,,90.580,90.600,93.170,90.020,23:57:57,92.940,92.900,0,7,7,2026-12-04,布伦特原油,173575";
`;
  const { quotes, shfeCurve } = parseSinaQuotes(sample);
  assert.equal(quotes.length, 4);
  const lme = quotes.find((q) => q.id === 'LME_3M');
  assert.ok(lme);
  assert.equal(lme.v, 2849.55);
  assert.equal(lme.bid, 2848);
  assert.equal(lme.ask, 2849);
  assert.equal(lme.prev, 2839);

  const shfeAl = quotes.find((q) => q.id === 'SHFE_AL');
  assert.ok(shfeAl);
  assert.equal(shfeAl.v, 20575);
  assert.equal(shfeAl.prev, 20615);

  const shfeAo = quotes.find((q) => q.id === 'SHFE_AO');
  assert.ok(shfeAo);
  assert.equal(shfeAo.v, 2603);

  assert.equal(shfeCurve.length, 1);
  assert.equal(shfeCurve[0].tenor, '2026-12');
  assert.equal(shfeCurve[0].v, 21975);
});

test('parseSinaDailyKline parses global and domestic JSONP arrays', () => {
  const globalJsonp = `/*comment*/ var _AHD=([{"date":"2026-12-03","close":"2841.000"},{"date":"2026-12-04","close":"2848.000"}]);`;
  const domJsonp = `var _AL0=([{"d":"2026-12-03","c":"21145.000"},{"d":"2026-12-04","c":"20575.000"}]);`;
  assert.deepEqual(parseSinaDailyKline(globalJsonp), [
    ['2026-12-03', 2841],
    ['2026-12-04', 2848],
  ]);
  assert.deepEqual(parseSinaDailyKline(domJsonp), [
    ['2026-12-03', 21145],
    ['2026-12-04', 20575],
  ]);
});

test('parseWestmetallTable extracts Cash, 3M, and Stock sorted chronologically', () => {
  const html = `
  <table>
    <tr><td>03. December 2026</td><td>2,910.50</td><td>2,807.50</td><td>211,825</td></tr>
    <tr><td>02. December 2026</td><td>2,961.00</td><td>2,845.00</td><td>212,050</td></tr>
  </table>`;
  const parsed = parseWestmetallTable(html);
  assert.deepEqual(parsed.cash, [
    ['2026-12-02', 2961],
    ['2026-12-03', 2910.5],
  ]);
  assert.deepEqual(parsed.threeMonth, [
    ['2026-12-02', 2845],
    ['2026-12-03', 2807.5],
  ]);
  assert.deepEqual(parsed.stock, [
    ['2026-12-02', 212050],
    ['2026-12-03', 211825],
  ]);
});

test('parseYahooChart extracts quote metadata and daily closes', () => {
  const payload = {
    chart: {
      result: [
        {
          meta: {
            symbol: 'AA',
            regularMarketPrice: 37.63,
            regularMarketTime: 1796399830,
            chartPreviousClose: 36.5,
          },
          timestamp: [1796227200, 1796313600],
          indicators: { quote: [{ close: [36.5, 37.1] }] },
        },
      ],
    },
  };
  const { quote, history } = parseYahooChart(payload, 'EQ_AA');
  assert.ok(quote);
  assert.equal(quote.v, 37.63);
  assert.equal(quote.src, 'YAHOO');
  assert.equal(history.length, 2);
});

test('parseTgjuTable converts IRR to IRT and sorts oldest to newest', () => {
  const payload = {
    data: [
      ['2,940,000', '2,940,000', '2,940,500', '2,940,500', '<span>0</span>', '0%', '2026/12/03', '1405/09/12'],
      ['2,950,000', '2,950,000', '2,988,000', '2,950,000', '<span>0</span>', '0%', '2026/12/02', '1405/09/11'],
    ],
  };
  const { quote, history } = parseTgjuTable(payload, 'IRR_FREE', 10);
  assert.ok(quote);
  assert.equal(quote.v, 294050);
  assert.equal(quote.ts, '2026-12-03');
  assert.deepEqual(history, [
    ['2026-12-02', 295000],
    ['2026-12-03', 294050],
  ]);
});

test('parseRssFeed extracts titles, sources, links, and timestamps', () => {
  const xml = `<rss><channel><item><title>LME Aluminium rises on tight supply - Reuters</title><link>https://example.com/news/1</link><pubDate>Fri, 04 Dec 2026 12:00:00 GMT</pubDate><source>Reuters</source></item></channel></rss>`;
  const items = parseRssFeed(xml);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, 'LME Aluminium rises on tight supply');
  assert.equal(items[0].src, 'Reuters');
  assert.equal(items[0].url, 'https://example.com/news/1');
});

test('isSafePublicUrl blocks loopback and private network addresses', () => {
  assert.equal(isSafePublicUrl('https://api.frankfurter.dev/v1/latest'), true);
  assert.equal(isSafePublicUrl('http://127.0.0.1:8765/secret'), false);
  assert.equal(isSafePublicUrl('http://169.254.169.254/latest/meta-data'), false);
  assert.equal(isSafePublicUrl('http://192.168.1.10/api'), false);
  assert.equal(isSafePublicUrl('ftp://example.com/file'), false);
});

test('parseFiscalAvgRates extracts latest record_date Notes, Bonds, and Bills average rates', () => {
  const payload = {
    data: [
      { record_date: '2026-10-31', security_desc: 'Treasury Bills', avg_interest_rate_amt: '4.014' },
      { record_date: '2026-10-31', security_desc: 'Treasury Notes', avg_interest_rate_amt: '3.399' },
      { record_date: '2026-10-31', security_desc: 'Treasury Bonds', avg_interest_rate_amt: '3.483' },
      { record_date: '2026-09-30', security_desc: 'Treasury Notes', avg_interest_rate_amt: '3.350' },
    ],
  };
  const summary = parseFiscalAvgRates(payload);
  assert.ok(summary);
  assert.equal(summary.recordDate, '2026-10-31');
  assert.equal(summary.notesAvg, 3.399);
  assert.equal(summary.bondsAvg, 3.483);
  assert.equal(summary.billsAvg, 4.014);
});

test('parseTreasuryYieldCsv parses official 10 Yr daily yields chronologically and builds UST10 quote', () => {
  const csv = [
    'Date,"1 Mo","2 Yr","10 Yr","30 Yr"',
    '12/03/2026,4.29,4.86,5.08,5.42',
    '12/02/2026,4.30,4.84,5.07,5.41',
    '12/01/2026,4.31,4.80,5.06,5.40',
  ].join('\n');
  const parsed = parseTreasuryYieldCsv(csv, 400, { recordDate: '2026-10-31', notesAvg: 3.399 });
  assert.ok(parsed.quote);
  assert.equal(parsed.quote.id, 'UST10');
  assert.equal(parsed.quote.v, 5.08);
  assert.equal(parsed.quote.prev, 5.07);
  assert.equal(parsed.quote.ts, '2026-12-03');
  assert.equal(parsed.quote.src, 'TREASURY');
  assert.match(parsed.quote.note || '', /Fiscal Data Notes Avg: 3\.399%/);
  assert.deepEqual(parsed.history, [
    ['2026-12-01', 5.06],
    ['2026-12-02', 5.07],
    ['2026-12-03', 5.08],
  ]);
});

test('parseTwelveDataQuotes handles mixed valid quotes and plan-restricted errors cleanly', () => {
  const symToId = {
    AA: 'EQ_AA',
    CENX: 'EQ_CENX',
    '0486:HKEX': 'EQ_RUSAL',
  };
  const payload = {
    AA: {
      symbol: 'AA',
      exchange: 'NYSE',
      currency: 'USD',
      datetime: '2026-12-03',
      timestamp: 1796313600,
      open: '36.90',
      high: '37.90',
      low: '36.50',
      close: '37.63',
      previous_close: '36.50',
      is_market_open: false,
    },
    CENX: {
      symbol: 'CENX',
      exchange: 'NASDAQ',
      currency: 'USD',
      datetime: '2026-12-03',
      close: '24.15',
      previous_close: '23.80',
      is_market_open: true,
    },
    '0486:HKEX': {
      code: 403,
      message: 'HKEX is available starting with Grow plan',
      status: 'error',
    },
  };
  const res = parseTwelveDataQuotes(payload, symToId);
  assert.equal(res.quotes.length, 2);
  assert.equal(res.errors.length, 1);
  assert.equal(res.errors[0].id, 'EQ_RUSAL');
  const aa = res.quotes.find((q) => q.id === 'EQ_AA');
  assert.ok(aa);
  assert.equal(aa.v, 37.63);
  assert.equal(aa.src, 'TWELVEDATA');
  assert.equal(aa.cad, 'd');
  const cenx = res.quotes.find((q) => q.id === 'EQ_CENX');
  assert.ok(cenx);
  assert.equal(cenx.cad, 'rt');
});

test('parseTwelveDataSeries sorts daily closes chronologically', () => {
  const payload = {
    status: 'ok',
    values: [
      { datetime: '2026-12-03', close: '37.63' },
      { datetime: '2026-12-02', close: '37.10' },
      { datetime: '2026-12-01', close: '36.50' },
    ],
  };
  assert.deepEqual(parseTwelveDataSeries(payload), [
    ['2026-12-01', 36.5],
    ['2026-12-02', 37.1],
    ['2026-12-03', 37.63],
  ]);
});

test('parseMetalChartsPrices extracts ALI LME_3M live quote with bid/ask/prev', () => {
  const payload = {
    success: true,
    count: 13,
    data: {
      ALI: {
        symbol: 'ALI',
        price: 2845.23977,
        change24h: 3.050119,
        high24h: 2852.86135,
        low24h: 2799.89227,
        exchange: 'LME',
        marketType: 'futures',
        timestamp: '2026-12-04T16:51:41.038Z',
        bid: 2843.1058,
        ask: 2847.3737,
        stale: false,
        currency: 'USD',
        unit: 'mt',
      },
    },
  };
  const parsed = parseMetalChartsPrices(payload);
  assert.ok(parsed.quote);
  assert.equal(parsed.quote.id, 'LME_3M');
  assert.equal(parsed.quote.src, 'METALCHARTS');
  assert.equal(parsed.quote.cad, 'rt');
  assert.equal(parsed.quote.v, 2845.24);
  assert.equal(parsed.quote.bid, 2843.11);
  assert.equal(parsed.quote.ask, 2847.37);
  assert.equal(parsed.quote.prev, 2842.19);
  assert.match(parsed.summary, /ALI = \$2845\.24\/mt/);
});

test('parseMetalChartsHistory parses daily ALI history chronologically', () => {
  const payload = {
    success: true,
    data: [
      { timestamp: '2026-11-04T00:00:00.000Z', close: 3071.19498 },
      { timestamp: '2026-11-02T00:00:00.000Z', close: 3093.94653 },
      { timestamp: '2026-11-03T00:00:00.000Z', close: 3045.9711 },
    ],
  };
  assert.deepEqual(parseMetalChartsHistory(payload), [
    ['2026-11-02', 3093.95],
    ['2026-11-03', 3045.97],
    ['2026-11-04', 3071.19],
  ]);
});
