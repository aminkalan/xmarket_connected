export type GraphNodeCategory = 'price' | 'macro' | 'derived' | 'actor' | 'event';
export type GraphEdgeCategory = 'causal' | 'derived' | 'corr' | 'news';
export type GraphSign = '+' | '-' | '0' | '?';
export type AlertLevel = 'ok' | 'info' | 'yellow' | 'red' | 'na';

export interface LiveInstrumentSnapshot {
  id: string;
  short: string;
  label: string;
  group: string;
  unit: string;
  dp: number;
  value: number | null;
  prevClose: number | null;
  chgPct: number | null;
  zScore: number | null;
  ts: number | null;
  src: string;
  freshCode: string;
  alertLevel: AlertLevel;
  alertText: string;
  series: Array<[string, number]>; // [YYYY-MM-DD, value]
}

export interface LiveNewsArticle {
  id?: string;
  t: number;
  title: string;
  src: string;
  url?: string;
  sum?: string;
}

export interface GraphClusterSpec {
  id: string;
  label: string;
  enLabel: string;
  color: string;
}

export interface GraphNodeSpec {
  id: string;
  cluster: string;
  category: GraphNodeCategory;
  label: string;
  short: string;
  subtitle: string;
  instrumentId?: string;
  unit?: string;
  value: number | null;
  valueText: string;
  chgPct: number | null;
  chgText: string;
  zScore: number | null;
  freshCode: string;
  src: string;
  ts: number | null;
  alertLevel: AlertLevel;
  alertText: string;
  heatScore: number; // 0..1 normalized volatility / alert / recency weight
  degree: number;
  url?: string;
  sentiment?: GraphSign;
  matchedTargets?: string[];
}

export interface GraphEdgeSpec {
  id: string;
  source: string;
  target: string;
  category: GraphEdgeCategory;
  sign: GraphSign;
  weight: number; // 0..1
  label: string;
  mechanism: string;
  corrR?: number;
  corrN?: number;
  corrWindow?: string;
}

export interface LiveGraphFilterOptions {
  layers: {
    market: boolean;   // price + macro
    derived: boolean;  // derived indicators & spreads
    actors: boolean;   // producers, exchanges, supply/policy actors
    news: boolean;     // live RSS news nodes
    corr: boolean;     // live rolling correlation edges
  };
  corrThreshold: number; // 0.3 .. 0.95
  newsWindowHours: number; // 24 | 72 | 168 | 0 (all)
  maxNewsNodes?: number;
  searchQuery?: string;
}

export interface LiveGraphOutput {
  clusters: GraphClusterSpec[];
  nodes: GraphNodeSpec[];
  edges: GraphEdgeSpec[];
  stats: {
    totalNodes: number;
    totalEdges: number;
    liveNodes: number;
    corrEdges: number;
    newsNodes: number;
    activeAlerts: number;
  };
}

export interface CorrelationStats {
  a: string;
  b: string;
  r: number;
  n: number;
  start: string;
  end: string;
  mode: 'return' | 'diff';
}

export interface ShockImpactEntry {
  nodeId: string;
  hop: number;
  direction: 'downstream' | 'upstream' | 'corr';
  effectiveSign: GraphSign;
  strength: number;
  viaEdgeId: string;
  mechanism: string;
}

export interface ShockPropagationResult {
  originId: string;
  originShock: 1 | -1;
  impacts: Record<string, ShockImpactEntry>;
  highlightedEdgeIds: string[];
}

export const GRAPH_CLUSTERS: GraphClusterSpec[] = [
  { id: 'CL_GLOBAL', label: 'بورس‌ها و بنچمارک جهانی', enLabel: 'GLOBAL BENCHMARKS & EXCHANGES', color: '#ff9f1c' },
  { id: 'CL_UPSTREAM', label: 'زنجیرهٔ تأمین: بوکسیت، آلومینا و انرژی', enLabel: 'UPSTREAM RAW & ENERGY', color: '#38bdf8' },
  { id: 'CL_CHINA', label: 'بازار چین، شانگهای و آربیتراژ', enLabel: 'CHINA SHFE & ARB', color: '#f87171' },
  { id: 'CL_MACRO', label: 'کلان، نرخ ارز و بازده اوراق', enLabel: 'MACRO & FX', color: '#a78bfa' },
  { id: 'CL_PRODUCERS', label: 'سهام تولیدکنندگان جهانی', enLabel: 'GLOBAL SMELTERS', color: '#34d399' },
  { id: 'CL_IRAN', label: 'ایران: بورس کالا، ارز و ذوب', enLabel: 'IRAN MARKET & FX', color: '#fbbf24' },
  { id: 'CL_EVENTS', label: 'اخبار و شوک‌های زنده (RSS)', enLabel: 'LIVE NEWS & EVENTS', color: '#fb7185' },
];

interface StaticActorDef {
  id: string;
  cluster: string;
  label: string;
  short: string;
  subtitle: string;
  instrumentId?: string;
}

export const GRAPH_ACTORS: StaticActorDef[] = [
  { id: 'ACT_LME', cluster: 'CL_GLOBAL', label: 'بورس فلزات لندن (LME)', short: 'LME', subtitle: 'مرجع قیمت‌گذاری جهانی و وارانت انبارها' },
  { id: 'ACT_SHFE', cluster: 'CL_CHINA', label: 'بورس آتی شانگهای (SHFE)', short: 'SHFE', subtitle: 'مرجع داخلی چین و قراردادهای AL / AO' },
  { id: 'ACT_CME', cluster: 'CL_GLOBAL', label: 'بورس کالای شیکاگو (CME)', short: 'CME', subtitle: 'قرارداد آتی آلومینیوم و پریمیوم میدوست' },
  { id: 'ACT_GUINEA', cluster: 'CL_UPSTREAM', label: 'کریدور بوکسیت گینه', short: 'GUINEA', subtitle: 'تأمین‌کنندهٔ اصلی بوکسیت وارداتی چین' },
  { id: 'ACT_CBAM', cluster: 'CL_UPSTREAM', label: 'تعرفه و کربن (CBAM / Sec.232)', short: 'CBAM', subtitle: 'تنظیم‌گر هزینهٔ کربن و تعرفهٔ واردات' },
  { id: 'ACT_IRN_SMELTER', cluster: 'CL_IRAN', label: 'واحدهای ذوب ایران', short: 'IR SMELTER', subtitle: 'ذوب داخلی: حساس به آلومینا، برق و شکاف ارزی' },
  // Live equity-backed producers
  { id: 'EQ_AA', cluster: 'CL_PRODUCERS', label: 'آلکوآ (Alcoa)', short: 'AA US', subtitle: 'تولیدکنندهٔ یکپارچه آلومینا و آلومینیوم آمریکا', instrumentId: 'EQ_AA' },
  { id: 'EQ_CENX', cluster: 'CL_PRODUCERS', label: 'سنچری آلومینیوم (Century)', short: 'CENX US', subtitle: 'ذوب‌کنندهٔ آمریکایی حساس به پریمیوم MWP و برق', instrumentId: 'EQ_CENX' },
  { id: 'EQ_NHY', cluster: 'CL_PRODUCERS', label: 'نورسک هیدرو (Norsk Hydro)', short: 'NHY NO', subtitle: 'تولیدکنندهٔ اروپایی کم‌کربن و حساس به EUA', instrumentId: 'EQ_NHY' },
  { id: 'EQ_RUSAL', cluster: 'CL_PRODUCERS', label: 'روسال (UC Rusal)', short: '486 HK', subtitle: 'تولیدکنندهٔ بزرگ حساس به تحریم و بازار آسیا/لندن', instrumentId: 'EQ_RUSAL' },
  { id: 'EQ_CHALCO', cluster: 'CL_PRODUCERS', label: 'چالکو (Chalco)', short: '2600 HK', subtitle: 'بزرگ‌ترین غول دولتی آلومینا و شمش چین', instrumentId: 'EQ_CHALCO' },
  { id: 'EQ_HONGQ', cluster: 'CL_PRODUCERS', label: 'چاینا هونگ‌چیائو', short: '1378 HK', subtitle: 'تولیدکنندهٔ خصوصی چین؛ حساس به بوکسیت و زغال‌سنگ', instrumentId: 'EQ_HONGQ' },
  { id: 'EQ_S32', cluster: 'CL_PRODUCERS', label: 'ساوث۳۲ (South32)', short: 'S32 AU', subtitle: 'تأمین‌کنندهٔ آلومینا و ذوب در استرالیا و آفریقا', instrumentId: 'EQ_S32' },
];

export const INSTRUMENT_CLUSTER_MAP: Record<string, string> = {
  LME_3M: 'CL_GLOBAL',
  LME_CASH: 'CL_GLOBAL',
  LME_15M: 'CL_GLOBAL',
  LME_DEC27: 'CL_GLOBAL',
  LME_STOCK: 'CL_GLOBAL',
  LME_CANCEL: 'CL_GLOBAL',
  COMEX_AL: 'CL_GLOBAL',
  SPREAD_C3: 'CL_GLOBAL',
  SPREAD_3M_DEC27: 'CL_GLOBAL',
  CANCEL_PCT: 'CL_GLOBAL',
  ROT_DP: 'CL_GLOBAL',
  ROT_DUP: 'CL_GLOBAL',
  MWP: 'CL_GLOBAL',
  MJP: 'CL_GLOBAL',
  BDI: 'CL_UPSTREAM',
  SHFE_AL: 'CL_CHINA',
  SHFE_AO: 'CL_CHINA',
  SMM_AO: 'CL_CHINA',
  AO_BASIS: 'CL_CHINA',
  AO_WARRANT: 'CL_CHINA',
  CN_AO_STOCK: 'CL_CHINA',
  CN_PREM: 'CL_CHINA',
  SHFE_USD: 'CL_CHINA',
  IMPORT_ARB: 'CL_CHINA',
  AO_RATIO: 'CL_CHINA',
  AO_EXPWIN: 'CL_CHINA',
  WA_FOB: 'CL_UPSTREAM',
  AUS_FRT: 'CL_UPSTREAM',
  BAUX_CIF: 'CL_UPSTREAM',
  BAUX_FOB: 'CL_UPSTREAM',
  GUINEA_SHIP: 'CL_UPSTREAM',
  ANODE_TENDER: 'CL_UPSTREAM',
  BRENT: 'CL_UPSTREAM',
  EUA: 'CL_UPSTREAM',
  USDCNY: 'CL_MACRO',
  DXY: 'CL_MACRO',
  EURUSD: 'CL_MACRO',
  UST10: 'CL_MACRO',
  IRR_FREE: 'CL_IRAN',
  IRR_CEX: 'CL_IRAN',
  IME_AL: 'CL_IRAN',
  FX_GAP: 'CL_IRAN',
  IME_IMPLIED: 'CL_IRAN',
};

interface CausalDef {
  source: string;
  target: string;
  category: 'causal' | 'derived';
  sign: GraphSign;
  weight: number;
  label: string;
  mechanism: string;
}

export const CURATED_EDGES: CausalDef[] = [
  // Exchange governance & benchmark structure
  { source: 'ACT_LME', target: 'LME_3M', category: 'causal', sign: '+', weight: 0.7, label: 'کشـف قیمت مرجع', mechanism: 'قرارداد سه‌ماههٔ LME مرجع اصلی قیمت‌گذاری جهانی است.' },
  { source: 'ACT_LME', target: 'LME_STOCK', category: 'causal', sign: '+', weight: 0.65, label: 'آمار انبار و وارانت', mechanism: 'تغییرات وارانت ابطالی و موجودی LME تعادل نقدی را مشخص می‌کند.' },
  { source: 'ACT_SHFE', target: 'SHFE_AL', category: 'causal', sign: '+', weight: 0.7, label: 'قرارداد آتی چین', mechanism: 'آتی شانگهای بازتاب تقاضای فیزیکی و توازن چین است.' },
  { source: 'ACT_SHFE', target: 'SHFE_AO', category: 'causal', sign: '+', weight: 0.65, label: 'آتی آلومینا', mechanism: 'قرارداد آتی آلومینا در SHFE نوسان سمت عرضهٔ خوراک را نشان می‌دهد.' },
  { source: 'ACT_CME', target: 'COMEX_AL', category: 'causal', sign: '+', weight: 0.65, label: 'معاملات آمریکا', mechanism: 'قرارداد آتی COMEX جریان معاملات آمریکای شمالی را بازتاب می‌دهد.' },
  { source: 'ACT_CME', target: 'MWP', category: 'causal', sign: '+', weight: 0.6, label: 'پریمیوم میدوست', mechanism: 'پوشش ریسک پریمیوم تحویل فیزیکی آمریکا در CME انجام می‌شود.' },

  // Upstream supply chain: Guinea -> Bauxite -> Alumina -> Smelting -> LME/SHFE
  { source: 'ACT_GUINEA', target: 'GUINEA_SHIP', category: 'causal', sign: '+', weight: 0.85, label: 'حجم صادرات هفتگی', mechanism: 'اختلال بارگیری یا باران فصلی در گینه مستقیماً صادرات هفتگی را کم می‌کند.' },
  { source: 'GUINEA_SHIP', target: 'BAUX_FOB', category: 'causal', sign: '-', weight: 0.82, label: 'کمبود عرضه ← قیمت', mechanism: 'کاهش ارسال بوکسیت گینه قیمت FOB گینه را بالا می‌برد.' },
  { source: 'BAUX_FOB', target: 'BAUX_CIF', category: 'causal', sign: '+', weight: 0.88, label: 'انتقال به CIF چین', mechanism: 'افزایش FOB گینه همراه با کرایه دریایی، بهای واردات چین را افزایش می‌دهد.' },
  { source: 'BDI', target: 'AUS_FRT', category: 'causal', sign: '+', weight: 0.76, label: 'هزینه حمل فله', mechanism: 'رشد شاخص بالتیک هزینه حمل دریایی بوکسیت و آلومینا را افزایش می‌دهد.' },
  { source: 'BDI', target: 'BAUX_CIF', category: 'causal', sign: '+', weight: 0.65, label: 'حمل بوکسیت', mechanism: 'کرایه کشتی‌های کیپ‌سایز جزء اصلی شکاف FOB تا CIF بوکسیت است.' },
  { source: 'BRENT', target: 'AUS_FRT', category: 'causal', sign: '+', weight: 0.65, label: 'سوخت بانکر و حمل', mechanism: 'افزایش قیمت نفت برنت هزینه سوخت ناوگان و کرایه مسیرهای دریایی را بالا می‌برد.' },
  { source: 'BAUX_CIF', target: 'SMM_AO', category: 'causal', sign: '+', weight: 0.84, label: 'بهای تمام‌شده پالایش', mechanism: 'تقریباً ۲.۴ تن بوکسیت برای هر تن آلومینا لازم است؛ رشد بوکسیت بهای SMM آلومینا را بالا می‌برد.' },
  { source: 'SMM_AO', target: 'SHFE_AO', category: 'causal', sign: '+', weight: 0.85, label: 'همگرایی نقدی و آتی', mechanism: 'قیمت نقدی SMM آلومینا لنگر تسویه قرارداد آتی SHFE AO است.' },
  { source: 'WA_FOB', target: 'AO_EXPWIN', category: 'derived', sign: '+', weight: 0.8, label: 'مبنای صادراتی WA', mechanism: 'قیمت آلومینای غرب استرالیا تعیین‌کننده رقابت‌پذیری صادرات آلومینای چین است.' },
  { source: 'AUS_FRT', target: 'AO_EXPWIN', category: 'derived', sign: '+', weight: 0.65, label: 'کرایه استرالیا-چین', mechanism: 'کرایه دریایی به FOB غرب استرالیا اضافه می‌شود.' },
  { source: 'SMM_AO', target: 'AO_EXPWIN', category: 'derived', sign: '-', weight: 0.8, label: 'هزینه داخلی چین', mechanism: 'افزایش قیمت داخلی چین پنجره صادرات آلومینا را می‌بندد.' },
  { source: 'SMM_AO', target: 'AO_RATIO', category: 'derived', sign: '+', weight: 0.8, label: 'صورت نسبت AO/AL', mechanism: 'رشد سریع‌تر آلومینا نسبت به شمش، فشار هزینه بر ذوب‌کنندگان را تشدید می‌کند.' },
  { source: 'SHFE_AL', target: 'AO_RATIO', category: 'derived', sign: '-', weight: 0.72, label: 'مخرج نسبت AO/AL', mechanism: 'افزایش قیمت شمش شانگهای نسبت هزینه آلومینا را متعادل می‌کند.' },

  // Energy, Carbon & Macro drivers
  { source: 'BRENT', target: 'LME_3M', category: 'causal', sign: '+', weight: 0.62, label: 'کف هزینه انرژی ذوب', mechanism: 'انرژی حدود ۳۰ تا ۴۰٪ بهای تمام‌شده ذوب است؛ شوک انرژی کف هزینه جهانی را بالا می‌برد.' },
  { source: 'BRENT', target: 'ANODE_TENDER', category: 'causal', sign: '+', weight: 0.7, label: 'کک نفتی و قیر', mechanism: 'مواد اولیه آند کربنی مشتق از پالایش نفت هستند و با رشد نفت گران می‌شوند.' },
  { source: 'EUA', target: 'ROT_DP', category: 'causal', sign: '+', weight: 0.72, label: 'هزینه کربن واردات اروپا', mechanism: 'قیمت بالای کربن اروپا هزینه CBAM و پریمیوم روتردام را تقویت می‌کند.' },
  { source: 'ACT_CBAM', target: 'EUA', category: 'causal', sign: '+', weight: 0.75, label: 'سیاست کربن مرزی', mechanism: 'تشدید قوانین کربن اروپا تقاضای گواهی EUA را بالا نگه می‌دارد.' },
  { source: 'ACT_CBAM', target: 'MWP', category: 'causal', sign: '+', weight: 0.75, label: 'تعرفه واردات آمریکا', mechanism: 'تعرفه‌های Section 232 مستقیماً پریمیوم تحویل میدوست را بالا می‌برد.' },
  { source: 'DXY', target: 'LME_3M', category: 'causal', sign: '-', weight: 0.85, label: 'فشار شاخص دلار', mechanism: 'تقویت دلار خرید کامودیتی‌های دلاری برای خریداران غیرآمریکایی را گران‌تر کرده و بر LME فشار می‌آورد.' },
  { source: 'EURUSD', target: 'DXY', category: 'causal', sign: '-', weight: 0.9, label: 'وزن ۵۷٪ در DXY', mechanism: 'یورو بزرگ‌ترین جزء سبد DXY است و رابطهٔ معکوس ساختاری دارد.' },
  { source: 'UST10', target: 'DXY', category: 'causal', sign: '+', weight: 0.74, label: 'جذابیت بازده دلار', mechanism: 'افزایش بازده اوراق ۱۰ ساله آمریکا جریان سرمایه به دلار را تقویت می‌کند.' },
  { source: 'UST10', target: 'LME_3M', category: 'causal', sign: '-', weight: 0.6, label: 'نرخ بهره و هزینه نگهداری', mechanism: 'نرخ بهره بالاتر هزینه تامین مالی موجودی فلزات و فشار انقباضی تقاضا را افزایش می‌دهد.' },
  { source: 'USDCNY', target: 'SHFE_USD', category: 'derived', sign: '-', weight: 0.85, label: 'تبدیل یوان به دلار', mechanism: 'تضعیف یوان (افزایش USDCNY) ارزش دلاری قیمت شانگهای را کاهش می‌دهد.' },
  { source: 'SHFE_AL', target: 'SHFE_USD', category: 'derived', sign: '+', weight: 0.9, label: 'پایه شانگهای', mechanism: 'قیمت داخلی شانگهای پس از کسر VAT و تقسیم بر USDCNY مبنای دلاری می‌سازد.' },

  // LME structure, stocks, spreads & China arbitrage
  { source: 'LME_STOCK', target: 'SPREAD_C3', category: 'causal', sign: '-', weight: 0.82, label: 'تنگی موجودی ← بک‌واردیشن', mechanism: 'کاهش شدید موجودی LME عرضه نقدی را محدود و اسپرد Cash−3M را به بک‌واردیشن می‌برد.' },
  { source: 'LME_CANCEL', target: 'CANCEL_PCT', category: 'derived', sign: '+', weight: 0.85, label: 'حجم وارانت ابطالی', mechanism: 'افزایش ابطال وارانت نشانه خروج قریب‌الوقوع فلز از انبارهای LME است.' },
  { source: 'LME_STOCK', target: 'CANCEL_PCT', category: 'derived', sign: '-', weight: 0.75, label: 'موجودی کل انبار', mechanism: 'با کوچک شدن کل موجودی، سهم وارانت ابطال‌شده جهش می‌کند.' },
  { source: 'CANCEL_PCT', target: 'SPREAD_C3', category: 'causal', sign: '+', weight: 0.78, label: 'فشار تحویل فوری', mechanism: 'سهم بالای وارانت ابطال‌شده عرضه آزاد نقد را تنگ و اسپرد Cash−3M را مثبت می‌کند.' },
  { source: 'LME_CASH', target: 'SPREAD_C3', category: 'derived', sign: '+', weight: 0.88, label: 'قیمت نقدی', mechanism: 'جزء مثبت اسپرد Cash − 3M.' },
  { source: 'LME_3M', target: 'SPREAD_C3', category: 'derived', sign: '-', weight: 0.88, label: 'قیمت سه‌ماهه', mechanism: 'جزء کاهنده اسپرد Cash − 3M.' },
  { source: 'LME_3M', target: 'COMEX_AL', category: 'causal', sign: '+', weight: 0.9, label: 'هم‌حرکتی آربیتراژی', mechanism: 'بهای پایه COMEX همگام با بنچمارک سه‌ماهه لندن حرکت می‌کند.' },
  { source: 'LME_3M', target: 'IMPORT_ARB', category: 'derived', sign: '-', weight: 0.88, label: 'مبنای جهانی آربیتراژ', mechanism: 'جهش LME نسبت به SHFE پنجره واردات چین را می‌بندد.' },
  { source: 'SHFE_AL', target: 'IMPORT_ARB', category: 'derived', sign: '+', weight: 0.88, label: 'مبنای داخلی چین', mechanism: 'رشد SHFE نسبت به LME آربیتراژ واردات شمش به چین را باز می‌کند.' },
  { source: 'USDCNY', target: 'IMPORT_ARB', category: 'derived', sign: '-', weight: 0.78, label: 'نرخ ارز آربیتراژ', mechanism: 'رشد USDCNY قدرت وارداتی خریداران چینی را کم می‌کند.' },
  { source: 'IMPORT_ARB', target: 'MJP', category: 'causal', sign: '+', weight: 0.7, label: 'کشش تقاضای آسیا', mechanism: 'باز شدن پنجره واردات چین تقاضای شمش در شرق آسیا و پریمیوم MJP را بالا می‌برد.' },
  { source: 'IMPORT_ARB', target: 'LME_STOCK', category: 'causal', sign: '-', weight: 0.65, label: 'جذب موجودی آسیا', mechanism: 'واردات چین موجودی انبارهای آسیایی LME را تخلیه می‌کند.' },

  // Producers linkage
  { source: 'LME_3M', target: 'EQ_AA', category: 'causal', sign: '+', weight: 0.84, label: 'اهرم قیمت شمش', mechanism: 'درآمد فروش شمش و آلومینای آلکوآ همبستگی مستقیم با LME دارد.' },
  { source: 'WA_FOB', target: 'EQ_AA', category: 'causal', sign: '+', weight: 0.72, label: 'فروش آلومینای پالایشگاه‌ها', mechanism: 'آلکوآ صادرکننده بزرگ آلومیناست و از قیمت بالای WA FOB سود می‌برد.' },
  { source: 'LME_3M', target: 'EQ_CENX', category: 'causal', sign: '+', weight: 0.82, label: 'اهرم عملیاتی ذوب', mechanism: 'سنچری ذوب‌کننده با حاشیه حساس به LME و قیمت برق است.' },
  { source: 'MWP', target: 'EQ_CENX', category: 'causal', sign: '+', weight: 0.84, label: 'پریمیوم داخلی آمریکا', mechanism: 'بخش مهم درآمد سنچری از پریمیوم میدوست MWP تأمین می‌شود.' },
  { source: 'LME_3M', target: 'EQ_NHY', category: 'causal', sign: '+', weight: 0.8, label: 'فروش بنچمارک لندن', mechanism: 'فروش آلومینیوم نورسک هیدرو مبتنی بر LME و پریمیوم اروپاست.' },
  { source: 'EUA', target: 'EQ_NHY', category: 'causal', sign: '+', weight: 0.58, label: 'مزیت آلومینیوم کم‌کربن', mechanism: 'ذوب هیدروالکتریک نروژ در فضای سخت‌گیری کربن CBAM مزیت رقابتی می‌گیرد.' },
  { source: 'ROT_DP', target: 'EQ_NHY', category: 'causal', sign: '+', weight: 0.72, label: 'پریمیوم تحویل اروپا', mechanism: 'تقویت پریمیوم روتردام مستقیم سودآوری فروش اروپایی هیدرو را بالا می‌برد.' },
  { source: 'LME_3M', target: 'EQ_RUSAL', category: 'causal', sign: '+', weight: 0.76, label: 'قیمت پایه جهانی', mechanism: 'درآمد فروش صادراتی روسال تابعی از LME با تعدیل تخفیف تحریمی است.' },
  { source: 'SHFE_AL', target: 'EQ_CHALCO', category: 'causal', sign: '+', weight: 0.85, label: 'درآمد داخلی چین', mechanism: 'چالکو اصلی‌ترین سهم آلومینیوم داخلی چین را دارد و با SHFE AL هم‌حرکت است.' },
  { source: 'SMM_AO', target: 'EQ_CHALCO', category: 'causal', sign: '+', weight: 0.74, label: 'مازاد ظرفیت آلومینا', mechanism: 'چالکو خالص مازاد تولید آلومینا دارد و از گرانی SMM AO منتفع می‌شود.' },
  { source: 'SHFE_AL', target: 'EQ_HONGQ', category: 'causal', sign: '+', weight: 0.85, label: 'حاشیه ذوب چین', mechanism: 'درآمد هونگ‌چیائو وابسته به قیمت داخلی شمش چین است.' },
  { source: 'BAUX_CIF', target: 'EQ_HONGQ', category: 'causal', sign: '-', weight: 0.72, label: 'هزینه بوکسیت وارداتی', mechanism: 'افزایش بوکسیت وارداتی گینه هزینه خوراک زنجیره هونگ‌چیائو را بالا می‌برد.' },
  { source: 'WA_FOB', target: 'EQ_S32', category: 'causal', sign: '+', weight: 0.8, label: 'آلومینای استرالیا', mechanism: 'South32 سهم بزرگی از تولید آلومینای صادراتی استرالیا و آفریقا دارد.' },
  { source: 'LME_3M', target: 'EQ_S32', category: 'causal', sign: '+', weight: 0.7, label: 'درآمد ذوب فلز', mechanism: 'فروش شمش ذوب‌های South32 متأثر از LME 3M است.' },

  // Iran market links
  { source: 'IRR_FREE', target: 'FX_GAP', category: 'derived', sign: '+', weight: 0.85, label: 'نرخ دلار آزاد', mechanism: 'رشد نرخ آزاد نسبت به مرکز مبادله شکاف ارزی صادرکننده را باز می‌کند.' },
  { source: 'IRR_CEX', target: 'FX_GAP', category: 'derived', sign: '-', weight: 0.85, label: 'نرخ مرکز مبادله', mechanism: 'نزدیک شدن نرخ مبادله به بازار آزاد رانت یا شکاف ارزی را کاهش می‌دهد.' },
  { source: 'LME_3M', target: 'IME_AL', category: 'causal', sign: '+', weight: 0.78, label: 'پایه دلاری جهانی', mechanism: 'کشف قیمت پایه شمش در بورس کالا بر مبنای نرخ جهانی LME و دلار انجام می‌شود.' },
  { source: 'IRR_CEX', target: 'IME_AL', category: 'causal', sign: '+', weight: 0.76, label: 'ضریب تسعیر پایه IME', mechanism: 'تسعیر ریالی شمش بورس کالا متأثر از نرخ رسمی/توافقی مرکز مبادله است.' },
  { source: 'IRR_FREE', target: 'IME_AL', category: 'causal', sign: '+', weight: 0.74, label: 'انتظارات تورمی و تقاضا', mechanism: 'رشد دلار آزاد تقاضای سرمایه‌ای و بهای بازار داخلی فلز را بالا می‌برد.' },
  { source: 'IME_AL', target: 'IME_IMPLIED', category: 'derived', sign: '+', weight: 0.88, label: 'صورت دلار ضمنی', mechanism: 'قیمت شمش بورس کالا تقسیم بر LME 3M دلار ضمنی فلز را می‌دهد.' },
  { source: 'LME_3M', target: 'IME_IMPLIED', category: 'derived', sign: '-', weight: 0.88, label: 'مخرج دلار ضمنی', mechanism: 'نسبت ریال بر دلار جهانی شمش.' },
  { source: 'WA_FOB', target: 'ACT_IRN_SMELTER', category: 'causal', sign: '-', weight: 0.82, label: 'هزینه واردات آلومینا', mechanism: 'رشد قیمت آلومینای وارداتی حاشیه سود ذوب‌های ایران را فشرده می‌کند.' },
  { source: 'IME_AL', target: 'ACT_IRN_SMELTER', category: 'causal', sign: '+', weight: 0.85, label: 'درآمد فروش داخلی', mechanism: 'فروش در بورس کالا درآمد ریالی اصلی کارخانه‌های ذوب ایران است.' },
  { source: 'FX_GAP', target: 'ACT_IRN_SMELTER', category: 'causal', sign: '-', weight: 0.75, label: 'فشار هزینه-درآمد ارزی', mechanism: 'شکاف بالای ارز آزاد و رفع تعهد صادراتی مدل حاشیه صادراتی ذوب ایران را تحت فشار قرار می‌دهد.' },
];

interface NewsRule {
  pattern: RegExp;
  targets: string[];
  label: string;
}

const NEWS_ENTITY_RULES: NewsRule[] = [
  { pattern: /\bLME\b|London Metal|لندن|وارانت|انبار.*لندن/i, targets: ['ACT_LME', 'LME_3M', 'LME_STOCK'], label: 'LME' },
  { pattern: /backwardation|contango|spread|cash.?3m|اسپرد|بک.?واردیشن/i, targets: ['SPREAD_C3', 'LME_CASH', 'LME_3M'], label: 'اسپرد' },
  { pattern: /SHFE|Shanghai|شانگهای|چین|China/i, targets: ['ACT_SHFE', 'SHFE_AL', 'IMPORT_ARB'], label: 'چین/SHFE' },
  { pattern: /alumina|آلومینا|smm/i, targets: ['SHFE_AO', 'SMM_AO', 'WA_FOB'], label: 'آلومینا' },
  { pattern: /bauxite|Guinea|بوکسیت|گینه/i, targets: ['ACT_GUINEA', 'BAUX_CIF', 'GUINEA_SHIP'], label: 'بوکسیت/گینه' },
  { pattern: /\bAlcoa\b|آلکوآ/i, targets: ['EQ_AA'], label: 'Alcoa' },
  { pattern: /Century Aluminum|\bCENX\b/i, targets: ['EQ_CENX', 'MWP'], label: 'Century' },
  { pattern: /Norsk Hydro|\bHydro\b|نورسک هیدرو/i, targets: ['EQ_NHY', 'EUA'], label: 'Hydro' },
  { pattern: /\bRusal\b|روسال/i, targets: ['EQ_RUSAL', 'LME_3M'], label: 'Rusal' },
  { pattern: /\bChalco\b|چالکو/i, targets: ['EQ_CHALCO', 'SHFE_AL'], label: 'Chalco' },
  { pattern: /Hongqiao|هونگ.?چیائو/i, targets: ['EQ_HONGQ', 'SHFE_AL'], label: 'Hongqiao' },
  { pattern: /South32|S32/i, targets: ['EQ_S32', 'WA_FOB'], label: 'South32' },
  { pattern: /Iran|ایران|\bIME\b|بورس کالا|تهران|ایرالکو|هرمز/i, targets: ['ACT_IRN_SMELTER', 'IME_AL', 'IRR_FREE'], label: 'ایران/IME' },
  { pattern: /sanction|tariff|CBAM|Section 232|تحریم|تعرفه|کربن/i, targets: ['ACT_CBAM', 'EUA', 'MWP'], label: 'تحریم/CBAM' },
  { pattern: /dollar|\bDXY\b|\bFed\b|treasury|yield|نرخ بهره|فدرال رزرو|دلار/i, targets: ['DXY', 'UST10'], label: 'کلان/دلار' },
  { pattern: /oil|Brent|energy|power|electricity|نفت|برنت|برق|انرژی|سوخت/i, targets: ['BRENT', 'LME_3M'], label: 'انرژی/نفت' },
  { pattern: /freight|shipping|vessel|Hormuz|کرایه|کشتی|حمل/i, targets: ['BDI', 'AUS_FRT'], label: 'لجستیک' },
  { pattern: /COMEX|CME|Midwest|میدوست/i, targets: ['ACT_CME', 'COMEX_AL', 'MWP'], label: 'CME/آمریکا' },
];

const BULLISH_RE = /\b(surge|jump|rally|rise|soar|tight|shortage|deficit|disruption|cut|ban|halt|sanction|tariff|squeeze|higher|spike)\b|افزایش|رشد|جهش|کمبود|توقف|اختلال|تحریم|محدودیت|تقویت/i;
const BEARISH_RE = /\b(drop|fall|slump|decline|plunge|surplus|glut|oversupply|weak|ease|cut output demand|recession|lower)\b|کاهش|افت|ریزش|مازاد|رکود|تضعیف|فشار نزولی/i;

export function formatShortNum(v: number | null, dp: number): string {
  if (v == null || !Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  if (abs >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (abs >= 100_000) return Math.round(v).toLocaleString('en-US');
  return v.toLocaleString('en-US', {
    minimumFractionDigits: Math.min(dp, 2),
    maximumFractionDigits: Math.min(dp, 3),
  });
}

export function computeRollingCorrelation(
  seriesA: Array<[string, number]>,
  seriesB: Array<[string, number]>,
  minPairs = 10,
  mode: 'return' | 'diff' = 'return',
): Omit<CorrelationStats, 'a' | 'b'> | null {
  if (!seriesA?.length || !seriesB?.length) return null;
  const mapA = new Map<string, number>();
  for (const [d, v] of seriesA) {
    if (d && Number.isFinite(v)) mapA.set(d.slice(0, 10), v);
  }
  const aligned: Array<[string, number, number]> = [];
  for (const [d, vb] of seriesB) {
    const dk = d?.slice(0, 10);
    if (!dk || !Number.isFinite(vb)) continue;
    const va = mapA.get(dk);
    if (va != null && Number.isFinite(va)) aligned.push([dk, va, vb]);
  }
  aligned.sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
  if (aligned.length < minPairs + 1) return null;

  const xs: number[] = [];
  const ys: number[] = [];
  const dates: string[] = [];

  for (let i = 1; i < aligned.length; i++) {
    const [, a0, b0] = aligned[i - 1];
    const [d1, a1, b1] = aligned[i];
    let dx: number;
    let dy: number;
    if (mode === 'return' && a0 > 0 && a1 > 0 && b0 > 0 && b1 > 0) {
      dx = Math.log(a1 / a0);
      dy = Math.log(b1 / b0);
    } else {
      dx = a1 - a0;
      dy = b1 - b0;
    }
    if (Number.isFinite(dx) && Number.isFinite(dy)) {
      xs.push(dx);
      ys.push(dy);
      dates.push(d1);
    }
  }

  const n = xs.length;
  if (n < minPairs) return null;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += xs[i];
    my += ys[i];
  }
  mx /= n;
  my /= n;

  let s = 0;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < n; i++) {
    const u = xs[i] - mx;
    const v = ys[i] - my;
    s += u * v;
    sx += u * u;
    sy += v * v;
  }
  const denom = Math.sqrt(sx) * Math.sqrt(sy);
  if (!Number.isFinite(denom) || denom <= 1e-12) return null;
  const r = Math.max(-1, Math.min(1, s / denom));
  return {
    r,
    n,
    start: dates[0],
    end: dates[dates.length - 1],
    mode,
  };
}

export interface MatchedNewsEvent {
  id: string;
  title: string;
  shortTitle: string;
  src: string;
  url?: string;
  t: number;
  targets: string[];
  tags: string[];
  sentiment: GraphSign;
  recencyWeight: number;
}

export function extractNewsEntitiesAndSentiment(
  articles: LiveNewsArticle[],
  nowMs: number,
  windowHours = 72,
  maxEvents = 10,
): MatchedNewsEvent[] {
  const cutoff = windowHours > 0 ? nowMs - windowHours * 3600_000 : 0;
  const out: MatchedNewsEvent[] = [];
  const seen = new Set<string>();

  const sorted = [...articles]
    .filter((a) => a && a.title && (!cutoff || a.t >= cutoff))
    .sort((a, b) => (b.t || 0) - (a.t || 0));

  for (let idx = 0; idx < sorted.length; idx++) {
    const art = sorted[idx];
    const normTitle = art.title.trim().toLowerCase();
    if (seen.has(normTitle)) continue;
    const text = `${art.title} ${art.sum || ''}`;
    const targets = new Set<string>();
    const tags: string[] = [];

    for (const rule of NEWS_ENTITY_RULES) {
      if (rule.pattern.test(text)) {
        rule.targets.forEach((t) => targets.add(t));
        tags.push(rule.label);
      }
    }

    if (targets.size === 0) continue;
    seen.add(normTitle);

    const bull = BULLISH_RE.test(text);
    const bear = BEARISH_RE.test(text);
    const sentiment: GraphSign = bull && !bear ? '+' : bear && !bull ? '-' : '0';

    const ageHours = Math.max(0, (nowMs - (art.t || nowMs)) / 3600_000);
    const recencyWeight = Math.max(0.25, Math.min(1, Math.exp(-ageHours / 48)));

    const words = art.title.trim().split(/\s+/);
    const shortTitle = words.length > 5 ? `${words.slice(0, 5).join(' ')}…` : art.title.trim();

    out.push({
      id: `NEWS_${out.length + 1}`,
      title: art.title.trim(),
      shortTitle,
      src: art.src || 'Google News RSS',
      url: art.url,
      t: art.t || nowMs,
      targets: [...targets].slice(0, 4),
      tags: tags.slice(0, 3),
      sentiment,
      recencyWeight,
    });

    if (out.length >= maxEvents) break;
  }

  return out;
}

const CORR_CANDIDATE_IDS = [
  'LME_3M', 'LME_CASH', 'LME_STOCK', 'SHFE_AL', 'SHFE_AO', 'SMM_AO',
  'DXY', 'USDCNY', 'EURUSD', 'BRENT', 'UST10', 'EUA',
  'EQ_AA', 'EQ_CENX', 'EQ_NHY', 'EQ_RUSAL', 'EQ_CHALCO', 'EQ_HONGQ', 'EQ_S32',
  'SPREAD_C3', 'IMPORT_ARB', 'IRR_FREE', 'IME_AL',
];

export function buildLiveKnowledgeGraph(input: {
  instruments: Record<string, LiveInstrumentSnapshot>;
  news: LiveNewsArticle[];
  filters: LiveGraphFilterOptions;
  nowMs?: number;
}): LiveGraphOutput {
  const nowMs = input.nowMs ?? Date.now();
  const { instruments, news, filters } = input;
  const nodesMap = new Map<string, GraphNodeSpec>();
  const actorInstSet = new Set(GRAPH_ACTORS.filter((a) => a.instrumentId).map((a) => a.instrumentId!));

  // 1. Add Instrument nodes (skipping equities handled as actors so no duplicate IDs)
  for (const inst of Object.values(instruments)) {
    if (actorInstSet.has(inst.id)) continue;
    const isDerived = inst.group === 'DRV';
    const isMacro = inst.group === 'MAC' || inst.id === 'IRR_FREE' || inst.id === 'IRR_CEX';
    const category: GraphNodeCategory = isDerived ? 'derived' : isMacro ? 'macro' : 'price';

    if (isDerived && !filters.layers.derived) continue;
    if (!isDerived && !filters.layers.market) continue;

    const cluster = INSTRUMENT_CLUSTER_MAP[inst.id] || 'CL_GLOBAL';
    const alertBoost = inst.alertLevel === 'red' ? 0.5 : inst.alertLevel === 'yellow' ? 0.3 : 0;
    const moveBoost = inst.chgPct != null ? Math.min(0.5, Math.abs(inst.chgPct) / 6) : 0;
    const chgText = inst.chgPct == null ? inst.freshCode : `${inst.chgPct >= 0 ? '+' : ''}${inst.chgPct.toFixed(2)}%`;

    nodesMap.set(inst.id, {
      id: inst.id,
      cluster,
      category,
      label: inst.label,
      short: inst.short,
      subtitle: `${inst.unit} · ${inst.src || '—'}`,
      instrumentId: inst.id,
      unit: inst.unit,
      value: inst.value,
      valueText: formatShortNum(inst.value, inst.dp),
      chgPct: inst.chgPct,
      chgText,
      zScore: inst.zScore,
      freshCode: inst.freshCode,
      src: inst.src,
      ts: inst.ts,
      alertLevel: inst.alertLevel,
      alertText: inst.alertText,
      heatScore: Math.min(1, 0.15 + alertBoost + moveBoost),
      degree: 0,
    });
  }

  // 2. Add Actors (Exchanges, Geopolitics, Producers backed by equity quotes)
  if (filters.layers.actors) {
    for (const act of GRAPH_ACTORS) {
      const inst = act.instrumentId ? instruments[act.instrumentId] : undefined;
      const alertBoost = inst?.alertLevel === 'red' ? 0.45 : inst?.alertLevel === 'yellow' ? 0.25 : 0;
      const moveBoost = inst?.chgPct != null ? Math.min(0.45, Math.abs(inst.chgPct) / 6) : 0;
      nodesMap.set(act.id, {
        id: act.id,
        cluster: act.cluster,
        category: 'actor',
        label: act.label,
        short: act.short,
        subtitle: inst ? `${inst.unit} · ${inst.src || '—'}` : act.subtitle,
        instrumentId: act.instrumentId,
        unit: inst?.unit,
        value: inst?.value ?? null,
        valueText: inst ? formatShortNum(inst.value, inst.dp) : 'ACTOR',
        chgPct: inst?.chgPct ?? null,
        chgText: inst ? (inst.chgPct == null ? inst.freshCode : `${inst.chgPct >= 0 ? '+' : ''}${inst.chgPct.toFixed(2)}%`) : 'ساختاری',
        zScore: inst?.zScore ?? null,
        freshCode: inst?.freshCode || 'LIVE',
        src: inst?.src || 'MARKET STRUCTURE',
        ts: inst?.ts ?? null,
        alertLevel: inst?.alertLevel || 'ok',
        alertText: inst?.alertText || act.subtitle,
        heatScore: Math.min(1, 0.2 + alertBoost + moveBoost),
        degree: 0,
      });
    }
  }

  // 3. Add Live News Event nodes
  let matchedEvents: MatchedNewsEvent[] = [];
  if (filters.layers.news) {
    matchedEvents = extractNewsEntitiesAndSentiment(
      news,
      nowMs,
      filters.newsWindowHours,
      filters.maxNewsNodes ?? 10,
    );
    for (const ev of matchedEvents) {
      const activeTargets = ev.targets.filter((t) => nodesMap.has(t));
      if (!activeTargets.length) continue;
      nodesMap.set(ev.id, {
        id: ev.id,
        cluster: 'CL_EVENTS',
        category: 'event',
        label: ev.title,
        short: ev.shortTitle,
        subtitle: `${ev.src} · ${ev.tags.join(' / ')}`,
        value: null,
        valueText: ev.tags[0] || 'NEWS',
        chgPct: null,
        chgText: ev.sentiment === '+' ? 'اثر تقویتی' : ev.sentiment === '-' ? 'فشار نزولی' : 'رویداد زنده',
        zScore: null,
        freshCode: 'RSS',
        src: ev.src,
        ts: ev.t,
        alertLevel: ev.recencyWeight > 0.7 ? 'yellow' : 'info',
        alertText: ev.title,
        heatScore: ev.recencyWeight,
        degree: 0,
        url: ev.url,
        sentiment: ev.sentiment,
        matchedTargets: activeTargets,
      });
    }
  }

  // 4. Filter by search query if active (keep matched nodes + 1-hop neighbors)
  const q = (filters.searchQuery || '').trim().toLowerCase();
  const edges: GraphEdgeSpec[] = [];
  const edgePairKeys = new Set<string>();

  for (let i = 0; i < CURATED_EDGES.length; i++) {
    const ce = CURATED_EDGES[i];
    if (!nodesMap.has(ce.source) || !nodesMap.has(ce.target)) continue;
    edges.push({
      id: `E_${ce.category}_${ce.source}_${ce.target}`,
      source: ce.source,
      target: ce.target,
      category: ce.category,
      sign: ce.sign,
      weight: ce.weight,
      label: ce.label,
      mechanism: ce.mechanism,
    });
    edgePairKeys.add(`${ce.source}|${ce.target}`);
    edgePairKeys.add(`${ce.target}|${ce.source}`);
  }

  // 5. Compute live rolling correlations across active histories
  let corrCount = 0;
  if (filters.layers.corr) {
    const corrCandidates = CORR_CANDIDATE_IDS.filter(
      (id) => nodesMap.has(id) && instruments[id]?.series?.length >= 11,
    );
    const computedCorrs: Array<{
      a: string;
      b: string;
      res: Omit<CorrelationStats, 'a' | 'b'>;
    }> = [];

    for (let i = 0; i < corrCandidates.length; i++) {
      for (let j = i + 1; j < corrCandidates.length; j++) {
        const idA = corrCandidates[i];
        const idB = corrCandidates[j];
        const instA = instruments[idA];
        const instB = instruments[idB];
        const useDiff = instA.group === 'DRV' || instB.group === 'DRV' || instA.unit === '%' || instB.unit === '%';
        const res = computeRollingCorrelation(instA.series, instB.series, 10, useDiff ? 'diff' : 'return');
        if (!res) continue;
        if (Math.abs(res.r) >= filters.corrThreshold) {
          computedCorrs.push({ a: idA, b: idB, res });
        }
      }
    }

    computedCorrs.sort((x, y) => Math.abs(y.res.r) - Math.abs(x.res.r));
    const maxCorrEdges = 28;
    for (const item of computedCorrs.slice(0, maxCorrEdges)) {
      const sign: GraphSign = item.res.r >= 0 ? '+' : '-';
      const rPct = `${item.res.r >= 0 ? '+' : ''}${item.res.r.toFixed(2)}`;
      edges.push({
        id: `E_corr_${item.a}_${item.b}`,
        source: item.a,
        target: item.b,
        category: 'corr',
        sign,
        weight: Math.min(1, Math.abs(item.res.r)),
        label: `r = ${rPct}`,
        mechanism: `همبستگی آماری زنده (${item.res.mode === 'return' ? 'بازده روزانه' : 'تفاضل روزانه'}) بر اساس ${item.res.n} نقطهٔ هم‌تاریخ از ${item.res.start} تا ${item.res.end}.`,
        corrR: item.res.r,
        corrN: item.res.n,
        corrWindow: `${item.res.start} .. ${item.res.end}`,
      });
      corrCount++;
    }
  }

  // 6. Add News -> Impacted Nodes edges
  for (const ev of matchedEvents) {
    const evNode = nodesMap.get(ev.id);
    if (!evNode) continue;
    for (const target of evNode.matchedTargets || []) {
      if (!nodesMap.has(target)) continue;
      edges.push({
        id: `E_news_${ev.id}_${target}`,
        source: ev.id,
        target,
        category: 'news',
        sign: ev.sentiment,
        weight: ev.recencyWeight,
        label: ev.sentiment === '+' ? 'خبر صعودی' : ev.sentiment === '-' ? 'خبر فشاری' : 'پوشش خبری',
        mechanism: `${ev.title} (${ev.src})`,
      });
    }
  }

  // Apply search filtering if query present
  let visibleNodeIds: Set<string>;
  if (q) {
    const directMatches = new Set<string>();
    for (const n of nodesMap.values()) {
      const hay = `${n.id} ${n.short} ${n.label} ${n.subtitle} ${n.alertText}`.toLowerCase();
      if (hay.includes(q)) directMatches.add(n.id);
    }
    visibleNodeIds = new Set(directMatches);
    for (const e of edges) {
      if (directMatches.has(e.source)) visibleNodeIds.add(e.target);
      if (directMatches.has(e.target)) visibleNodeIds.add(e.source);
    }
  } else {
    visibleNodeIds = new Set(nodesMap.keys());
  }

  const finalEdges = edges.filter((e) => visibleNodeIds.has(e.source) && visibleNodeIds.has(e.target));
  for (const e of finalEdges) {
    const sn = nodesMap.get(e.source);
    const tn = nodesMap.get(e.target);
    if (sn) sn.degree++;
    if (tn) tn.degree++;
  }

  const finalNodes = [...nodesMap.values()].filter((n) => visibleNodeIds.has(n.id));
  const usedClusters = new Set(finalNodes.map((n) => n.cluster));
  const activeClusters = GRAPH_CLUSTERS.filter((c) => usedClusters.has(c.id));

  const liveNodes = finalNodes.filter((n) => ['LIVE', 'EOD', 'DLY', 'RSS'].includes(n.freshCode)).length;
  const activeAlerts = finalNodes.filter((n) => n.alertLevel === 'red' || n.alertLevel === 'yellow').length;
  const newsNodes = finalNodes.filter((n) => n.category === 'event').length;

  return {
    clusters: activeClusters,
    nodes: finalNodes,
    edges: finalEdges,
    stats: {
      totalNodes: finalNodes.length,
      totalEdges: finalEdges.length,
      liveNodes,
      corrEdges: finalEdges.filter((e) => e.category === 'corr').length,
      newsNodes,
      activeAlerts,
    },
  };
}

export function computeShockPropagation(
  edges: GraphEdgeSpec[],
  originId: string,
  originShock: 1 | -1 = 1,
  maxHops = 2,
): ShockPropagationResult {
  const impacts: Record<string, ShockImpactEntry> = {};
  const highlightedEdgeSet = new Set<string>();

  // Downstream BFS along directed causal/derived/news edges
  const queueDown: Array<{ id: string; hop: number; sign: 1 | -1; strength: number }> = [
    { id: originId, hop: 0, sign: originShock, strength: 1 },
  ];
  const visitedDown = new Map<string, number>([[originId, 1]]);

  while (queueDown.length > 0) {
    const cur = queueDown.shift()!;
    if (cur.hop >= maxHops) continue;

    for (const e of edges) {
      if (e.category === 'corr') continue;
      if (e.source !== cur.id) continue;
      const edgeMul: 1 | -1 | 0 = e.sign === '-' ? -1 : e.sign === '+' ? 1 : 0;
      const nextSignNum: 1 | -1 = edgeMul === 0 ? cur.sign : ((cur.sign * edgeMul) as 1 | -1);
      const nextStrength = +(cur.strength * Math.max(0.35, e.weight) * 0.85).toFixed(3);
      const prevStrength = visitedDown.get(e.target) ?? 0;

      highlightedEdgeSet.add(e.id);
      if (e.target !== originId && nextStrength > prevStrength) {
        visitedDown.set(e.target, nextStrength);
        impacts[e.target] = {
          nodeId: e.target,
          hop: cur.hop + 1,
          direction: 'downstream',
          effectiveSign: edgeMul === 0 ? '?' : nextSignNum > 0 ? '+' : '-',
          strength: nextStrength,
          viaEdgeId: e.id,
          mechanism: e.mechanism,
        };
        queueDown.push({ id: e.target, hop: cur.hop + 1, sign: nextSignNum, strength: nextStrength });
      }
    }
  }

  // Upstream drivers (1-2 hops incoming)
  const queueUp: Array<{ id: string; hop: number; strength: number }> = [
    { id: originId, hop: 0, strength: 1 },
  ];
  const visitedUp = new Set<string>([originId]);
  while (queueUp.length > 0) {
    const cur = queueUp.shift()!;
    if (cur.hop >= maxHops) continue;
    for (const e of edges) {
      if (e.category === 'corr') continue;
      if (e.target !== cur.id) continue;
      highlightedEdgeSet.add(e.id);
      if (!visitedUp.has(e.source)) {
        visitedUp.add(e.source);
        const st = +(cur.strength * Math.max(0.35, e.weight) * 0.8).toFixed(3);
        if (!impacts[e.source]) {
          impacts[e.source] = {
            nodeId: e.source,
            hop: cur.hop + 1,
            direction: 'upstream',
            effectiveSign: e.sign,
            strength: st,
            viaEdgeId: e.id,
            mechanism: e.mechanism,
          };
        }
        queueUp.push({ id: e.source, hop: cur.hop + 1, strength: st });
      }
    }
  }

  // 1-hop statistical correlations directly touching origin
  for (const e of edges) {
    if (e.category !== 'corr') continue;
    if (e.source === originId || e.target === originId) {
      const other = e.source === originId ? e.target : e.source;
      highlightedEdgeSet.add(e.id);
      if (!impacts[other]) {
        impacts[other] = {
          nodeId: other,
          hop: 1,
          direction: 'corr',
          effectiveSign: e.sign,
          strength: e.weight,
          viaEdgeId: e.id,
          mechanism: e.mechanism,
        };
      }
    }
  }

  return {
    originId,
    originShock,
    impacts,
    highlightedEdgeIds: [...highlightedEdgeSet],
  };
}
