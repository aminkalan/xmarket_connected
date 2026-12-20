/**
 * Analysis, advisory, research and graph-assistance modes built on the live
 * market snapshot. Shared by the Express server and the Workers entry.
 */
import type { AiConfig, ChatMessage } from './provider.ts';
import { complete } from './provider.ts';
import type { MarketSnapshot } from './context.ts';
import { buildGraphContext, buildMarketContext } from './context.ts';

export type AiMode = 'analyze' | 'advise' | 'research' | 'graph-explain' | 'graph-expand' | 'translate' | 'brief';

export interface AiRequest {
  mode: AiMode;
  question?: string;
  text?: string;
  nodeId?: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
}

export interface GraphProposal {
  source: string;
  target: string;
  label: string;
  mechanism: string;
  sign: '+' | '-' | '0' | '?';
  weight: number;
  confidence?: 'low' | 'medium' | 'high';
  newNode?: { id: string; label: string; cluster: string };
}

export type AiResult =
  | { ok: true; mode: AiMode; text: string; model: string; edges?: GraphProposal[] }
  | { ok: false; status: number; error: string };

const BASE_RULES = `تو تحلیلگر ارشد بازار آلومینیوم و زنجیرهٔ تأمین آن در «ترمینال آلومینیوم» هستی.
قواعد سخت‌گیرانه:
۱) فقط از داده‌ای که در پیام کاربر آمده استفاده کن؛ هیچ عدد، قیمت، تاریخ یا منبعی از خودت نساز.
۲) هر عدد را با منبع و زمانش بیاور (مثلاً «LME 3M = ۲٬۸۸۰٫۷۵ دلار، منبع CNBC، ۲۰۲۶-۱۲-۰۵»).
۳) اگر داده‌ای برای پاسخ نیست، صریح بگو «داده در دسترس نیست» و جایگزین پیشنهاد بده.
۴) خروجی فارسی روان و فشرده، بدون مقدمهٔ تشریفاتی، در قالب بندهای کوتاه با عنوان.
۵) تحلیل را از توصیهٔ سرمایه‌گذاری جدا کن و در پایان یک خط ریسک اضافه کن.`;

const MODE_PROMPTS: Record<Exclude<AiMode, 'graph-expand'>, { system: string; task: (req: AiRequest) => string; maxTokens: number }> = {
  analyze: {
    system: `${BASE_RULES}
خروجی: ۱) خلاصهٔ وضعیت در ۳ خط ۲) محرک‌های امروز (حداکثر ۴ مورد، هرکدام با عدد و منبع) ۳) ریسک‌ها و ناهمخوانی‌ها ۴) سه شاخصی که باید پایش شود. حداکثر ۳۵۰ کلمه.`,
    task: () => 'بر اساس دادهٔ زندهٔ زیر، گزارش تحلیل روزانهٔ بازار آلومینیوم را بنویس.',
    maxTokens: 1200,
  },
  advise: {
    system: `${BASE_RULES}
نقش تو مشاور عملیاتی است. پاسخ را کوتاه، تصمیم‌محور و مرحله‌ای بده و صریح بگو کدام بخش پاسخ مبتنی بر داده است و کدام بخش قضاوت حرفه‌ای.`,
    task: (req) => `پرسش کاربر: ${req.question?.trim() || 'وضعیت فعلی را برای تصمیم‌گیری عملیاتی خلاصه کن.'}`,
    maxTokens: 1000,
  },
  research: {
    system: `${BASE_RULES}
نقش تو پژوهشگر بازار است. پاسخ را ساختارمند بده: ۱) یافته‌های کلیدی از داده ۲) زنجیرهٔ اثر (بوکسیت → آلومینا → شمش → پریمیوم) ۳) نقاط کور داده ۴) پرسش‌های پژوهشی بعدی.`,
    task: (req) => `موضوع پژوهش: ${req.question?.trim() || 'ساختار فعلی بازار آلومینیوم و محرک‌های اصلی آن'}`,
    maxTokens: 1400,
  },
  'graph-explain': {
    system: `${BASE_RULES}
نقش تو مفسر گراف دانش بازار است. گراف شامل گره‌های قیمتی/کلان، بازیگران ساختاری و یال‌های علّی با وزن است.
خروجی: ۱) توضیح سه یال مهم با جهت اثر و وزن ۲) یک مسیر انتشار شوک (مثلاً بوکسیت → آلومینا → شمش) با ذکر گره‌ها ۳) گره‌هایی که داده‌شان ضعیف است. حداکثر ۳۰۰ کلمه.`,
    task: (req) =>
      req.nodeId
        ? `گراف را با تمرکز بر گرهٔ ${req.nodeId} توضیح بده.`
        : 'ساختار گراف زنده و روابط کلیدی آن را توضیح بده.',
    maxTokens: 1100,
  },
  translate: {
    system: `${BASE_RULES}
نقش تو مترجم حرفه‌ای اخبار صنعت آلومینیوم هستی. متن خبر را به فارسی روان و دقیق ترجمه کن.
قواعد: اعداد، نام شرکت‌ها، واحدها و تاریخ‌ها را دقیق نگه دار؛ عنوان کوتاه و خلاصهٔ سه‌خطی در ابتدا بیاور؛ هیچ اطلاعاتی به متن اضافه نکن.`,
    task: (req) => `این خبر را به فارسی ترجمه کن:\n\n${(req.text || req.question || '').trim()}`,
    maxTokens: 1400,
  },
  brief: {
    system: `${BASE_RULES}
نقش تو تحلیلگر یکپارچهٔ بازار آلومینیوم هستی. همهٔ داده‌های زنده را در یک تصویر منسجم خلاصه کن.
خروجی: ۱) تصویر کلی بازار در ۲ خط ۲) زنجیرهٔ بوکسیت → آلومینا → شمش → پریمیوم ۳) مهم‌ترین محرک‌ها با عدد و منبع ۴) ریسک‌ها و ابهام‌های داده ۵) اقدام‌های پیشنهادی پایش. حداکثر ۴۰۰ کلمه.`,
    task: () => 'یک توضیح یکپارچه و کاربردی از وضعیت فعلی بازار ارائه بده.',
    maxTokens: 1300,
  },
};

function stripFences(text: string): string {
  return text.replace(/```json/gi, '```').replace(/```/g, '').trim();
}

function parseProposal(text: string): { edges: GraphProposal[]; notes: string } | null {
  const raw = stripFences(text);
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
  const root = parsed as { edges?: unknown; notes?: unknown };
  if (!Array.isArray(root.edges)) return null;

  const edges: GraphProposal[] = [];
  for (const item of root.edges) {
    if (!item || typeof item !== 'object') continue;
    const e = item as Record<string, unknown>;
    const source = String(e.source || '').trim();
    const target = String(e.target || '').trim();
    if (!source || !target || source === target) continue;
    const signRaw = String(e.sign || '?');
    const sign: GraphProposal['sign'] = signRaw === '+' || signRaw === '-' || signRaw === '0' ? signRaw : '?';
    const weightRaw = Number(e.weight);
    const confidenceRaw = String(e.confidence || '').toLowerCase();
    const newNodeRaw = e.newNode as Record<string, unknown> | undefined;
    const newNode =
      newNodeRaw && typeof newNodeRaw === 'object' && newNodeRaw.id && newNodeRaw.label
        ? {
            id: String(newNodeRaw.id).slice(0, 40),
            label: String(newNodeRaw.label).slice(0, 80),
            cluster: String(newNodeRaw.cluster || 'CL_UPSTREAM').slice(0, 20),
          }
        : undefined;
    edges.push({
      source: source.slice(0, 40),
      target: target.slice(0, 40),
      label: String(e.label || 'رابطهٔ پیشنهادی').slice(0, 80),
      mechanism: String(e.mechanism || '').slice(0, 400),
      sign,
      weight: Number.isFinite(weightRaw) ? Math.min(1, Math.max(0, weightRaw)) : 0.5,
      confidence: ['low', 'medium', 'high'].includes(confidenceRaw)
        ? (confidenceRaw as GraphProposal['confidence'])
        : 'medium',
      newNode,
    });
    if (edges.length >= 8) break;
  }

  if (!edges.length) return null;
  return { edges, notes: String(root.notes || '').slice(0, 1200) };
}

export async function runAi(
  cfg: AiConfig,
  snapshot: MarketSnapshot,
  req: AiRequest,
  opts: { timeoutMs?: number } = {}
): Promise<AiResult> {
  const budget = opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {};
  try {
    if (req.mode === 'graph-expand') {
      const messages: ChatMessage[] = [
        {
          role: 'system',
          content: `${BASE_RULES}
نقش تو توسعه‌دهندهٔ گراف دانش بازار است. فقط JSON خالص برگردان، بدون متن اضافه و بدون بلوک کد.
ساختار:
{"edges":[{"source":"<شناسه گره موجود یا گره جدید>","target":"<شناسه گره موجود یا گره جدید>","label":"<برچسب فارسی کوتاه>","mechanism":"<سازوکار علّی با اشاره به داده>","sign":"+"|"-"|"0","weight":0.0,"confidence":"low"|"medium"|"high","newNode":{"id":"ACT_X","label":"<نام فارسی>","cluster":"CL_GLOBAL|CL_UPSTREAM|CL_CHINA|CL_MACRO|CL_PRODUCERS|CL_IRAN"} }],"notes":"<یک پاراگراف کوتاه>"}
قواعد: حداکثر ۶ یال؛ فقط روابطی که از داده یا سازوکار شناخته‌شده پشتیبانی می‌شوند؛ شناسهٔ گره‌های موجود را تغییر نده؛ برای گرهٔ تازه newNode بده و شناسهٔ یکتا با پیشوند ACT_ یا ID_ بساز. اگر رابطهٔ تازه‌ای نمی‌یابی، edges را خالی بگذار.`,
        },
        {
          role: 'user',
          content: `${buildGraphContext(snapshot)}\n\n# دادهٔ بازار\n${buildMarketContext(snapshot)}\n\nبر اساس این داده، کدام روابط علّی تازه را می‌توان به گراف افزود؟`,
        },
      ];
      const out = await complete(cfg, messages, { maxTokens: 1400, temperature: 0.2, ...budget });
      const proposal = parseProposal(out.text);
      if (!proposal) {
        return {
          ok: true,
          mode: req.mode,
          model: out.model,
          text: out.text,
          edges: [],
        };
      }
      return {
        ok: true,
        mode: req.mode,
        model: out.model,
        text: proposal.notes || `${proposal.edges.length} رابطهٔ پیشنهادی`,
        edges: proposal.edges,
      };
    }

    if (req.mode === 'translate') {
      const spec = MODE_PROMPTS.translate;
      const source = (req.text || req.question || '').trim();
      if (!source) return { ok: false, status: 400, error: 'متن خبر برای ترجمه ارسال نشده است' };
      const messages: ChatMessage[] = [
        { role: 'system', content: spec.system },
        { role: 'user', content: spec.task({ ...req, text: source }) },
      ];
      const out = await complete(cfg, messages, { maxTokens: spec.maxTokens, temperature: 0.2, ...budget });
      return { ok: true, mode: req.mode, model: out.model, text: out.text };
    }

    const spec = MODE_PROMPTS[req.mode];
    const graphFirst = req.mode === 'graph-explain';
    const context = [graphFirst ? buildGraphContext(snapshot) : '', buildMarketContext(snapshot)]
      .filter(Boolean)
      .join('\n\n');

    const messages: ChatMessage[] = [{ role: 'system', content: spec.system }];
    for (const turn of req.history || []) {
      if (!turn?.content) continue;
      messages.push({ role: turn.role === 'assistant' ? 'assistant' : 'user', content: String(turn.content).slice(0, 4000) });
    }
    messages.push({ role: 'user', content: `${spec.task(req)}\n\n# دادهٔ زنده\n${context}` });

    const out = await complete(cfg, messages, { maxTokens: spec.maxTokens, temperature: 0.25, ...budget });
    return { ok: true, mode: req.mode, model: out.model, text: out.text };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'خطای سرویس مدل';
    const status = /401|invalid_api_key|No API key/i.test(message) ? 401 : 502;
    return { ok: false, status, error: message };
  }
}
