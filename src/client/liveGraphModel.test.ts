import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLiveKnowledgeGraph,
  computeRollingCorrelation,
  computeShockPropagation,
  extractNewsEntitiesAndSentiment,
  type LiveInstrumentSnapshot,
  type LiveNewsArticle,
} from './liveGraphModel.ts';

function makeSeries(base: number, deltas: number[]): Array<[string, number]> {
  const out: Array<[string, number]> = [];
  let v = base;
  for (let i = 0; i < deltas.length; i++) {
    const day = String(i + 1).padStart(2, '0');
    v += deltas[i];
    out.push([`2026-11-${day}`, +v.toFixed(4)]);
  }
  return out;
}

function makeInst(
  id: string,
  opts: Partial<LiveInstrumentSnapshot> = {},
): LiveInstrumentSnapshot {
  return {
    id,
    short: id,
    label: id,
    group: 'LME',
    unit: 'USD/t',
    dp: 1,
    value: 2800,
    prevClose: 2780,
    chgPct: 0.72,
    zScore: 0.4,
    ts: Date.now(),
    src: 'SINA',
    freshCode: 'LIVE',
    alertLevel: 'ok',
    alertText: '',
    series: [],
    ...opts,
  };
}

test('computeRollingCorrelation returns strong positive and negative correlations accurately', () => {
  const s1 = makeSeries(100, [2, -1, 3, -2, 4, -1, 2, 3, -3, 1, 2, -2, 3]);
  const s2 = makeSeries(200, [4, -2, 6, -4, 8, -2, 4, 6, -6, 2, 4, -4, 6]);
  const s3 = makeSeries(200, [-4, 2, -6, 4, -8, 2, -4, -6, 6, -2, -4, 4, -6]);

  const pos = computeRollingCorrelation(s1, s2, 10, 'return');
  assert.ok(pos);
  assert.ok(pos.r > 0.99, `expected r near +1, got ${pos.r}`);
  assert.equal(pos.n, 12);

  const neg = computeRollingCorrelation(s1, s3, 10, 'return');
  assert.ok(neg);
  assert.ok(neg.r < -0.99, `expected r near -1, got ${neg.r}`);
});

test('extractNewsEntitiesAndSentiment matches EN and FA news to market/actor nodes with time-window filtering', () => {
  const now = Date.UTC(2026, 11, 4, 12, 0, 0);
  const articles: LiveNewsArticle[] = [
    {
      t: now - 2 * 3600_000,
      title: 'LME aluminium surges as Guinea bauxite shipment disruption squeezes supply',
      src: 'Reuters RSS',
      url: 'https://example.com/1',
    },
    {
      t: now - 5 * 3600_000,
      title: 'تحریم جدید و افزایش نرخ ارز در بورس کالای ایران IME',
      src: 'خبر فارسی',
      url: 'https://example.com/2',
    },
    {
      t: now - 100 * 3600_000,
      title: 'Old Alcoa report outside 24h window',
      src: 'Archive',
      url: 'https://example.com/3',
    },
  ];

  const matched24h = extractNewsEntitiesAndSentiment(articles, now, 24, 10);
  assert.equal(matched24h.length, 2);
  assert.equal(matched24h[0].sentiment, '+');
  assert.ok(matched24h[0].targets.includes('LME_3M'));
  assert.ok(matched24h[0].targets.includes('ACT_GUINEA'));
  assert.ok(matched24h[1].targets.includes('ACT_IRN_SMELTER'));
  assert.ok(matched24h[1].targets.includes('ACT_CBAM'));

  const matchedAll = extractNewsEntitiesAndSentiment(articles, now, 0, 10);
  assert.equal(matchedAll.length, 3);
});

test('buildLiveKnowledgeGraph combines markets, derived alerts, actors, rolling correlations, and live news', () => {
  const now = Date.UTC(2026, 11, 4, 12, 0, 0);
  const sUp = makeSeries(2800, [10, -5, 14, -8, 18, -6, 12, 9, -11, 7, 15, -4, 12]);
  const sInv = makeSeries(100, [-0.5, 0.25, -0.7, 0.4, -0.9, 0.3, -0.6, -0.45, 0.55, -0.35, -0.75, 0.2, -0.6]);

  const instruments: Record<string, LiveInstrumentSnapshot> = {
    LME_3M: makeInst('LME_3M', { short: 'LME 3M', group: 'LME', series: sUp, alertLevel: 'yellow' }),
    LME_CASH: makeInst('LME_CASH', { short: 'LME CASH', group: 'LME' }),
    DXY: makeInst('DXY', { short: 'DXY', group: 'MAC', unit: 'idx', value: 98.2, series: sInv }),
    SPREAD_C3: makeInst('SPREAD_C3', { short: 'C-3M', group: 'DRV', value: 160, alertLevel: 'red' }),
    EQ_AA: makeInst('EQ_AA', { short: 'AA US', group: 'EQT', value: 44.5 }),
  };

  const news: LiveNewsArticle[] = [
    { t: now - 3600_000, title: 'Alcoa rallies on LME aluminium backwardation', src: 'MarketFeed', url: 'https://example.com/a' },
  ];

  const graph = buildLiveKnowledgeGraph({
    instruments,
    news,
    nowMs: now,
    filters: {
      layers: { market: true, derived: true, actors: true, news: true, corr: true },
      corrThreshold: 0.6,
      newsWindowHours: 72,
    },
  });

  assert.ok(graph.nodes.some((n) => n.id === 'LME_3M'));
  assert.ok(graph.nodes.some((n) => n.id === 'SPREAD_C3' && n.alertLevel === 'red'));
  assert.ok(graph.nodes.some((n) => n.id === 'EQ_AA' && n.category === 'actor' && n.value === 44.5));
  assert.ok(graph.nodes.some((n) => n.category === 'event'));
  assert.ok(graph.edges.some((e) => e.category === 'corr' && e.sign === '-' && Math.abs(e.corrR || 0) > 0.9));
  assert.ok(graph.edges.some((e) => e.category === 'news'));
  assert.ok(graph.stats.activeAlerts >= 2);
});

test('computeShockPropagation propagates signed multi-hop downstream and upstream impacts', () => {
  const instruments: Record<string, LiveInstrumentSnapshot> = {
    DXY: makeInst('DXY', { group: 'MAC' }),
    LME_3M: makeInst('LME_3M', { group: 'LME' }),
    COMEX_AL: makeInst('COMEX_AL', { group: 'LME' }),
    EQ_AA: makeInst('EQ_AA', { group: 'EQT' }),
    GUINEA_SHIP: makeInst('GUINEA_SHIP', { group: 'RAW' }),
    BAUX_FOB: makeInst('BAUX_FOB', { group: 'RAW' }),
    BAUX_CIF: makeInst('BAUX_CIF', { group: 'RAW' }),
  };

  const graph = buildLiveKnowledgeGraph({
    instruments,
    news: [],
    filters: {
      layers: { market: true, derived: true, actors: true, news: false, corr: false },
      corrThreshold: 0.5,
      newsWindowHours: 72,
    },
  });

  // Positive shock on DXY -> negative on LME_3M -> negative on EQ_AA (2 hops!)
  const shock = computeShockPropagation(graph.edges, 'DXY', 1, 2);
  assert.equal(shock.impacts['LME_3M']?.direction, 'downstream');
  assert.equal(shock.impacts['LME_3M']?.effectiveSign, '-');
  assert.equal(shock.impacts['EQ_AA']?.direction, 'downstream');
  assert.equal(shock.impacts['EQ_AA']?.hop, 2);
  assert.equal(shock.impacts['EQ_AA']?.effectiveSign, '-');
});
