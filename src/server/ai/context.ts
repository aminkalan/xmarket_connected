/**
 * Turns the live market snapshot into compact, token-efficient context for the
 * model. Every number carries its source and observation time so the model can
 * cite rather than invent.
 */
import type {
  AdapterStatus,
  CurvePayload,
  HistorySeries,
  MarketQuote,
  NewsArticle,
} from '../types.ts';
import { CURATED_EDGES, INSTRUMENT_CLUSTER_MAP, computeRollingCorrelation } from '../../client/liveGraphModel.ts';

export interface MarketSnapshot {
  generatedAt: number;
  quotes: MarketQuote[];
  histories: HistorySeries[];
  news: NewsArticle[];
  shfeCurve: CurvePayload | null;
  adapters: Record<string, AdapterStatus>;
}

const CORR_CANDIDATES = [
  'LME_3M', 'LME_CASH', 'LME_STOCK', 'SHFE_AL', 'SHFE_AO',
  'DXY', 'USDCNY', 'EURUSD', 'BRENT', 'UST10', 'EUA',
  'EQ_AA', 'EQ_CENX', 'EQ_NHY', 'EQ_RUSAL', 'EQ_CHALCO', 'EQ_HONGQ', 'EQ_S32',
  'IRR_FREE', 'IRR_CEX',
];

function tsText(ts: number | string | undefined): string {
  if (typeof ts === 'number' && Number.isFinite(ts)) {
    return new Date(ts).toISOString().slice(0, 16).replace('T', ' ');
  }
  return String(ts || '');
}

function num(v: number, dp = 2): string {
  return Number.isFinite(v) ? v.toLocaleString('en-US', { maximumFractionDigits: dp }) : '—';
}

interface InstrumentView {
  id: string;
  v: number;
  src: string;
  ts: number | string;
  changePct: number | null;
  note?: string;
}

function freshest(quotes: MarketQuote[]): Map<string, InstrumentView> {
  const out = new Map<string, InstrumentView>();
  for (const q of quotes) {
    const prev = [...out.values()].find((x) => x.id === q.id);
    if (prev) {
      const prevMs = typeof prev.ts === 'number' ? prev.ts : Date.parse(String(prev.ts));
      const nextMs = typeof q.ts === 'number' ? q.ts : Date.parse(String(q.ts));
      if (Number.isFinite(prevMs) && Number.isFinite(nextMs) && nextMs < prevMs) continue;
    }
    out.set(q.id, {
      id: q.id,
      v: q.v,
      src: q.src,
      ts: q.ts,
      changePct: q.prev && q.prev > 0 ? ((q.v - q.prev) / q.prev) * 100 : null,
      note: q.note,
    });
  }
  return out;
}

/** Fallback change% from the last two daily points when a quote has no prev close. */
function changeFromHistory(series: [string, number][] | undefined): number | null {
  if (!series || series.length < 2) return null;
  const a = series[series.length - 2][1];
  const b = series[series.length - 1][1];
  if (!a || !b) return null;
  return ((b - a) / a) * 100;
}

function topCorrelations(histories: HistorySeries[]): string[] {
  const byId = new Map<string, [string, number][]>();
  for (const h of histories) {
    const existing = byId.get(h.id);
    if (!existing || h.points.length > existing.length) byId.set(h.id, h.points);
  }
  const ids = CORR_CANDIDATES.filter((id) => (byId.get(id)?.length || 0) >= 12);
  const pairs: Array<{ a: string; b: string; r: number; n: number }> = [];
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const res = computeRollingCorrelation(byId.get(ids[i])!, byId.get(ids[j])!, 10, 'return');
      if (res && Math.abs(res.r) >= 0.45) pairs.push({ a: ids[i], b: ids[j], r: res.r, n: res.n });
    }
  }
  return pairs
    .sort((x, y) => Math.abs(y.r) - Math.abs(x.r))
    .slice(0, 8)
    .map((p) => `${p.a} ~ ${p.b}: r=${p.r.toFixed(2)} (n=${p.n})`);
}

export function buildMarketContext(snapshot: MarketSnapshot): string {
  const views = freshest(snapshot.quotes);
  const historyById = new Map(snapshot.histories.map((h) => [h.id, h.points]));

  const lines: string[] = [];
  lines.push(`# وضعیت لحظه‌ای بازار (UTC ${new Date(snapshot.generatedAt).toISOString().slice(0, 16).replace('T', ' ')})`);

  for (const view of views.values()) {
    const chg = view.changePct ?? changeFromHistory(historyById.get(view.id));
    lines.push(
      `- ${view.id}: ${num(view.v)} | منبع ${view.src} | زمان ${tsText(view.ts)} | تغییر ${chg == null ? '—' : `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%`}`
    );
  }

  const series = (id: string) => historyById.get(id);
  const extra: string[] = [];
  const cash = views.get('LME_CASH');
  const threeMonth = views.get('LME_3M');
  if (cash && threeMonth) extra.push(`اسپرد Cash−3M: ${num(cash.v - threeMonth.v)} دلار`);

  const shfe = views.get('SHFE_AL');
  const usdcny = views.get('USDCNY');
  if (shfe && usdcny && usdcny.v > 0) {
    // SHFE quotes include 13% VAT; strip it to compare with LME.
    extra.push(`معادل دلاری SHFE (بدون VAT): ${num(shfe.v / 1.13 / usdcny.v)} دلار بر تن`);
  }
  const ao = views.get('SHFE_AO');
  if (ao && shfe && shfe.v > 0) extra.push(`نسبت آلومینا/آلومینیوم (SHFE AO ÷ AL): ${(ao.v / shfe.v).toFixed(3)}`);

  const usdCnyHistory = series('USDCNY');
  if (usdCnyHistory && usdCnyHistory.length > 1) {
    const first = usdCnyHistory[0][1];
    const last = usdCnyHistory[usdCnyHistory.length - 1][1];
    if (first > 0) extra.push(`تغییر USD/CNY در بازهٔ سری (${usdCnyHistory[0][0]} تا ${usdCnyHistory[usdCnyHistory.length - 1][0]}): ${(((last - first) / first) * 100).toFixed(2)}%`);
  }
  if (extra.length) {
    lines.push('', '# مشتقات و نسبت‌ها (محاسبه‌شده از دادهٔ بالا)');
    for (const e of extra) lines.push(`- ${e}`);
  }

  if (snapshot.shfeCurve?.points.length) {
    lines.push('', `# منحنی آتی SHFE (${snapshot.shfeCurve.name}، تاریخ ${snapshot.shfeCurve.ts})`);
    lines.push(snapshot.shfeCurve.points.map((p) => `${p.tenor}: ${num(p.v, 0)}`).join(' | '));
  }

  const corr = topCorrelations(snapshot.histories);
  if (corr.length) {
    lines.push('', '# همبستگی بازده روزانه (≥۰٫۴۵، محاسبه‌شده از سری‌های تاریخی)');
    for (const c of corr) lines.push(`- ${c}`);
  }

  const statuses = Object.values(snapshot.adapters);
  lines.push('', '# وضعیت منابع');
  lines.push(
    statuses
      .map((s) => `${s.id}:${s.state}${s.state === 'ok' ? ` (${s.count})` : ` (${s.msg})`}`)
      .join(' | ')
  );

  if (snapshot.news.length) {
    lines.push('', '# تازه‌ترین اخبار (عنوان | منبع | زمان)');
    for (const n of snapshot.news.slice(0, 14)) {
      lines.push(`- ${n.title} | ${n.src} | ${new Date(n.t).toISOString().slice(0, 16).replace('T', ' ')}`);
    }
  }

  return lines.join('\n');
}

export function buildGraphContext(snapshot: MarketSnapshot): string {
  const views = freshest(snapshot.quotes);
  const known = new Set<string>([...views.keys(), ...CURATED_EDGES.flatMap((e) => [e.source, e.target])]);

  const nodeLines = [...views.values()].slice(0, 40).map((v) => {
    const cluster = INSTRUMENT_CLUSTER_MAP[v.id] || 'CL_GLOBAL';
    return `- ${v.id} (${cluster}) = ${num(v.v)} منبع ${v.src}`;
  });

  const edges = CURATED_EDGES.filter((e) => known.has(e.source) && known.has(e.target))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 30)
    .map((e) => `- ${e.source} → ${e.target} [${e.category} ${e.sign} w=${e.weight}] ${e.label}: ${e.mechanism}`);

  const actorIds = [...new Set(CURATED_EDGES.map((e) => e.source).filter((s) => s.startsWith('ACT_')))];
  return [
    '# گره‌های زندهٔ گراف (شناسه، خوشه، آخرین مقدار)',
    ...nodeLines,
    '',
    '# گره‌های ساختاری (بازیگران بدون قیمت)',
    actorIds.map((a) => `- ${a}`).join(' '),
    '',
    '# یال‌های علّی/مشتق موجود در گراف (وزن ۰ تا ۱)',
    ...edges,
  ].join('\n');
}
