import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { askAi, fetchAiStatus, type AiResponse, type AiStatus } from './aiClient.ts';

type Tab = 'analyze' | 'advise' | 'research' | 'translate' | 'brief' | 'graph';

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'analyze', label: 'تحلیل روز' },
  { id: 'advise', label: 'مشاوره' },
  { id: 'research', label: 'تحقیق' },
  { id: 'translate', label: 'ترجمهٔ خبر' },
  { id: 'brief', label: 'توضیح یکپارچه' },
  { id: 'graph', label: 'گراف' },
];

const S: Record<string, CSSProperties> = {
  fab: {
    position: 'fixed',
    insetInlineStart: '18px',
    insetBlockEnd: '18px',
    zIndex: 2147483000,
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '10px 14px',
    borderRadius: '999px',
    border: '1px solid rgba(255,255,255,0.14)',
    background: 'linear-gradient(135deg,#0f3b32,#155f4e)',
    color: '#f2fbf5',
    fontFamily: 'inherit',
    fontSize: '13px',
    cursor: 'pointer',
    boxShadow: '0 10px 30px rgba(0,0,0,0.28)',
  },
  panel: {
    position: 'fixed',
    insetInlineStart: '18px',
    insetBlockEnd: '70px',
    zIndex: 2147483000,
    width: 'min(420px, calc(100vw - 36px))',
    maxHeight: 'min(72vh, 640px)',
    display: 'flex',
    flexDirection: 'column',
    direction: 'rtl',
    borderRadius: '16px',
    border: '1px solid rgba(0,0,0,0.18)',
    background: '#fbfdf9',
    color: '#152a24',
    boxShadow: '0 24px 60px rgba(0,0,0,0.3)',
    fontFamily: 'inherit',
    fontSize: '13px',
    overflow: 'hidden',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '10px 12px',
    background: '#0f3b32',
    color: '#eaf6ee',
  },
  tabs: { display: 'flex', gap: '4px', padding: '8px 10px', background: '#eef4e9', flexWrap: 'wrap' },
  tab: {
    border: '1px solid transparent',
    background: 'transparent',
    borderRadius: '999px',
    padding: '5px 10px',
    fontSize: '12px',
    cursor: 'pointer',
    color: '#2c4a3f',
    fontFamily: 'inherit',
  },
  tabActive: { background: '#155f4e', color: '#ffffff', borderColor: '#155f4e' },
  body: { padding: '10px 12px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '10px' },
  textarea: {
    width: '100%',
    minHeight: '58px',
    resize: 'vertical',
    borderRadius: '10px',
    border: '1px solid #c3d2c4',
    padding: '8px',
    fontFamily: 'inherit',
    fontSize: '13px',
    boxSizing: 'border-box',
    background: '#ffffff',
    color: '#152a24',
  },
  button: {
    border: '1px solid #155f4e',
    background: '#155f4e',
    color: '#ffffff',
    borderRadius: '10px',
    padding: '7px 12px',
    fontSize: '12px',
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  ghost: {
    border: '1px solid #8fae9c',
    background: '#ffffff',
    color: '#155f4e',
    borderRadius: '10px',
    padding: '7px 12px',
    fontSize: '12px',
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  out: {
    whiteSpace: 'pre-wrap',
    lineHeight: 1.9,
    background: '#ffffff',
    border: '1px solid #dfe8dd',
    borderRadius: '10px',
    padding: '10px',
    minHeight: '40px',
  },
  msgUser: { alignSelf: 'flex-start', background: '#e5efe2', borderRadius: '10px', padding: '7px 10px', maxWidth: '92%' },
  msgAi: { alignSelf: 'flex-end', background: '#ffffff', border: '1px solid #dfe8dd', borderRadius: '10px', padding: '7px 10px', maxWidth: '92%', whiteSpace: 'pre-wrap', lineHeight: 1.85 },
  err: { color: '#a1271d', background: '#fdecea', border: '1px solid #f5c2bd', borderRadius: '8px', padding: '7px 9px', lineHeight: 1.7 },
  edge: { border: '1px solid #dfe8dd', borderRadius: '10px', padding: '8px', background: '#ffffff', display: 'grid', gap: '4px' },
  row: { display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' },
  muted: { color: '#5c7568', fontSize: '11px' },
};

export default function AiPanel() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>('analyze');
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [analysis, setAnalysis] = useState('');
  const [researchQ, setResearchQ] = useState('');
  const [researchOut, setResearchOut] = useState('');
  const [newsText, setNewsText] = useState('');
  const [newsOut, setNewsOut] = useState('');
  const [briefOut, setBriefOut] = useState('');
  const [graphOut, setGraphOut] = useState('');
  const [graphNode, setGraphNode] = useState('');
  const [edges, setEdges] = useState<NonNullable<AiResponse['edges']>>([]);
  const [chat, setChat] = useState<Array<{ role: 'user' | 'assistant'; content: string }>>([]);
  const [draft, setDraft] = useState('');
  const bodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    void fetchAiStatus().then(setStatus).catch(() => setStatus(null));
  }, []);

  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
  }, [chat, analysis, researchOut, graphOut, edges, tab]);

  const call = async (body: Parameters<typeof askAi>[0]) => {
    setBusy(true);
    setError('');
    try {
      const res = await askAi(body);
      if (res.error || !res.ok) {
        setError(res.error || 'پاسخی از مدل دریافت نشد');
        return null;
      }
      return res;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطای شبکه در تماس با دستیار');
      return null;
    } finally {
      setBusy(false);
    }
  };

  const runAnalyze = async () => {
    const res = await call({ mode: 'analyze' });
    if (res) setAnalysis(res.text || '');
  };

  const runResearch = async () => {
    const res = await call({ mode: 'research', question: researchQ.trim() || undefined });
    if (res) setResearchOut(res.text || '');
  };

  const runTranslate = async () => {
    const src = newsText.trim();
    if (!src) return;
    const res = await call({ mode: 'translate', text: src });
    if (res) setNewsOut(res.text || '');
  };

  const runBrief = async () => {
    const res = await call({ mode: 'brief' });
    if (res) setBriefOut(res.text || '');
  };

  const runGraph = async (mode: 'graph-explain' | 'graph-expand') => {
    const res = await call({ mode, nodeId: graphNode.trim() || undefined });
    if (!res) return;
    setGraphOut(res.text || '');
    setEdges(mode === 'graph-expand' ? res.edges || [] : []);
  };

  const sendChat = async () => {
    const q = draft.trim();
    if (!q || busy) return;
    const history = chat.slice(-6);
    setDraft('');
    setChat((prev) => [...prev, { role: 'user', content: q }]);
    const res = await call({ mode: 'advise', question: q, history });
    if (res?.text) {
      setChat((prev) => [...prev, { role: 'assistant', content: res.text as string }]);
    } else {
      setChat((prev) => prev.slice(0, -1));
      setDraft(q);
    }
  };

  const off = status && !status.configured;

  return (
    <>
      <button type="button" style={S.fab} onClick={() => setOpen((v) => !v)} title="دستیار تحلیلی هوش مصنوعی">
        <span style={{ fontSize: '15px' }}>✦</span>
        {open ? 'بستن دستیار' : 'دستیار AI'}
      </button>

      {open && (
        <div style={S.panel}>
          <div style={S.header}>
            <div style={{ display: 'grid', gap: '2px' }}>
              <strong style={{ fontSize: '13px' }}>دستیار تحلیلی بازار</strong>
              <span style={{ fontSize: '11px', opacity: 0.82 }}>
                {status ? `${status.model} · ${status.configured ? 'متصل' : 'کلید تنظیم نشده'}` : 'در حال بررسی وضعیت…'}
              </span>
            </div>
            <button type="button" style={{ ...S.ghost, padding: '4px 8px' }} onClick={() => setOpen(false)}>
              ✕
            </button>
          </div>

          <div style={S.tabs}>
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                style={{ ...S.tab, ...(tab === t.id ? S.tabActive : null) }}
                onClick={() => setTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div style={S.body} ref={bodyRef}>
            {off && (
              <div style={S.err}>
                کلید مدل تنظیم نشده است. مقدار <code>COARENA_API_KEY</code> یا <code>JARVISAI_API_KEY</code> را در Secrets سرور (و در Sites → Secrets برای نسخهٔ منتشرشده) قرار دهید؛ بقیهٔ داده‌ها بدون تغییر کار می‌کنند.
              </div>
            )}
            {error && <div style={S.err}>{error}</div>}

            {tab === 'analyze' && (
              <>
                <div style={S.row}>
                  <button type="button" style={S.button} disabled={busy} onClick={runAnalyze}>
                    {busy ? 'در حال تحلیل…' : 'تحلیل دادهٔ زنده'}
                  </button>
                  <span style={S.muted}>بر پایهٔ قیمت‌ها، منحنی SHFE، همبستگی‌ها و اخبار همین لحظه</span>
                </div>
                {analysis && <div style={S.out}>{analysis}</div>}
              </>
            )}

            {tab === 'advise' && (
              <>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {chat.length === 0 && <span style={S.muted}>پرسش عملیاتی بپرسید؛ پاسخ با دادهٔ زنده و منابع همراه است.</span>}
                  {chat.map((m, i) => (
                    <div key={i} style={m.role === 'user' ? S.msgUser : S.msgAi}>
                      {m.content}
                    </div>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <textarea
                    style={{ ...S.textarea, minHeight: '44px' }}
                    placeholder="مثلاً: با این اسپرد، آیا پنجرهٔ واردات چین باز است؟"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void sendChat();
                      }
                    }}
                  />
                  <button type="button" style={{ ...S.button, alignSelf: 'flex-end' }} disabled={busy} onClick={sendChat}>
                    ارسال
                  </button>
                </div>
              </>
            )}

            {tab === 'research' && (
              <>
                <textarea
                  style={S.textarea}
                  placeholder="موضوع پژوهش: مثلاً اثر قطعی بوکسیت گینه بر حاشیهٔ ذوب چین"
                  value={researchQ}
                  onChange={(e) => setResearchQ(e.target.value)}
                />
                <div style={S.row}>
                  <button type="button" style={S.button} disabled={busy} onClick={runResearch}>
                    {busy ? 'در حال پژوهش…' : 'گزارش پژوهشی'}
                  </button>
                  <button type="button" style={S.ghost} onClick={() => setResearchQ('ساختار فعلی بازار آلومینیوم و محرک‌های اصلی آن')}>
                    موضوع پیشنهادی
                  </button>
                </div>
                {researchOut && <div style={S.out}>{researchOut}</div>}
              </>
            )}

            {tab === 'translate' && (
              <>
                <textarea
                  style={S.textarea}
                  placeholder="متن خبر انگلیسی یا چینی را اینجا بچسبانید تا به فارسی ترجمه شود…"
                  value={newsText}
                  onChange={(e) => setNewsText(e.target.value)}
                />
                <div style={S.row}>
                  <button type="button" style={S.button} disabled={busy || !newsText.trim()} onClick={runTranslate}>
                    {busy ? 'در حال ترجمه…' : 'ترجمه به فارسی'}
                  </button>
                  <span style={S.muted}>عنوان، اعداد و منابع حفظ می‌شوند</span>
                </div>
                {newsOut && <div style={S.out}>{newsOut}</div>}
              </>
            )}

            {tab === 'brief' && (
              <>
                <div style={S.row}>
                  <button type="button" style={S.button} disabled={busy} onClick={runBrief}>
                    {busy ? 'در حال تهیهٔ توضیح…' : 'توضیح یکپارچهٔ بازار'}
                  </button>
                  <span style={S.muted}>زنجیرهٔ بوکسیت تا شمش، محرک‌ها و ریسک‌ها در یک نگاه</span>
                </div>
                {briefOut && <div style={S.out}>{briefOut}</div>}
              </>
            )}

            {tab === 'graph' && (
              <>
                <input
                  style={{ ...S.textarea, minHeight: '36px' }}
                  placeholder="شناسهٔ گره (اختیاری) مانند LME_3M یا SHFE_AO"
                  value={graphNode}
                  onChange={(e) => setGraphNode(e.target.value)}
                />
                <div style={S.row}>
                  <button type="button" style={S.button} disabled={busy} onClick={() => runGraph('graph-explain')}>
                    توضیح شبکه
                  </button>
                  <button type="button" style={S.ghost} disabled={busy} onClick={() => runGraph('graph-expand')}>
                    پیشنهاد گسترش گراف
                  </button>
                </div>
                {graphOut && <div style={S.out}>{graphOut}</div>}
                {edges.length > 0 && (
                  <div style={{ display: 'grid', gap: '6px' }}>
                    <span style={S.muted}>یال‌های پیشنهادی مدل برای افزودن به گراف:</span>
                    {edges.map((e, i) => (
                      <div key={i} style={S.edge}>
                        <div style={S.row}>
                          <strong>
                            {e.source} → {e.target}
                          </strong>
                          <span style={{ ...S.muted, border: '1px solid #cfdccd', borderRadius: '999px', padding: '0 6px' }}>
                            {e.sign === '+' ? 'تقویتی' : e.sign === '-' ? 'کاهنده' : 'نامشخص'}
                          </span>
                          <span style={S.muted}>وزن {e.weight.toFixed(2)}</span>
                          {e.confidence && <span style={S.muted}>اطمینان {e.confidence}</span>}
                        </div>
                        <div>{e.label}</div>
                        {e.mechanism && <div style={S.muted}>{e.mechanism}</div>}
                        {e.newNode && <div style={S.muted}>گرهٔ تازه: {e.newNode.id} — {e.newNode.label} ({e.newNode.cluster})</div>}
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
