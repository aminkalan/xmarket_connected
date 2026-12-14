export type AdapterHealthState = 'ok' | 'warn' | 'err' | 'off';

export interface MarketQuote {
  id: string;
  v: number;
  ts: number | string;
  src: string;
  cad?: 'rt' | 'd' | 'w' | 'm' | 'q';
  bid?: number;
  ask?: number;
  open?: number;
  high?: number;
  low?: number;
  prev?: number;
  delayed?: boolean;
  note?: string;
}

export interface HistorySeries {
  id: string;
  src: string;
  points: [string, number][];
}

export interface CurvePoint {
  tenor: string;
  ticker: string;
  v: number;
  date: string;
}

export interface CurvePayload {
  name: string;
  ts: string;
  points: CurvePoint[];
}

export interface NewsArticle {
  t: number;
  title: string;
  src: string;
  url: string;
  summary: string;
  priority?: number;
}

export interface AdapterStatus {
  id: string;
  name: string;
  state: AdapterHealthState;
  msg: string;
  lastOk?: number;
  lastAttempt?: number;
  count: number;
  instruments: string[];
  sourceUrl: string;
  configured?: boolean;
  detail?: string;
}

export interface BootstrapPayload {
  generatedAt: number;
  quotes: MarketQuote[];
  histories: HistorySeries[];
  adapters: Record<string, AdapterStatus>;
  news: NewsArticle[];
  shfeCurve: CurvePayload | null;
}
