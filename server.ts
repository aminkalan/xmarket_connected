import 'dotenv/config';
import dns from 'node:dns';
import net from 'node:net';
import express from 'express';
import type { Request as ExpressRequest } from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LiveMarketHub } from './src/server/hub.ts';
import { isSafePublicUrl } from './src/server/providers/parsers.ts';
import { DEFAULT_BASE_URL, DEFAULT_MODEL, readAiConfig } from './src/server/ai/provider.ts';
import { runAi, type AiMode, type AiRequest } from './src/server/ai/service.ts';
import { checkAiQuota, crossOriginReason, MemoryUsageStore, readLimits } from './src/server/ai/guard.ts';

// Some upstream feeds (e.g. SHFE) publish IPv6 records on a network that cannot reach them.
// Prefer IPv4 and skip Happy-Eyeballs so fetch() does not hang on the unreachable family.
dns.setDefaultResultOrder('ipv4first');
net.setDefaultAutoSelectFamily(false);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';

/** Express headers in the Web Headers shape the shared guards expect. */
function toHeaders(req: ExpressRequest): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (typeof value === 'string') headers.set(name, value);
    else if (Array.isArray(value)) headers.set(name, value.join(', '));
  }
  return headers;
}

function requestUrl(req: ExpressRequest): URL {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost');
  return new URL(req.originalUrl || '/', `http://${host}`);
}

async function main() {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  const hub = new LiveMarketHub();
  void hub.start();

  const aiLimits = readLimits(process.env);
  const aiUsage = new MemoryUsageStore();

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, ts: Date.now(), adapters: hub.getAdaptersSnapshot() });
  });

  app.get('/api/live/bootstrap', async (_req, res) => {
    await hub.waitForReady(4500);
    res.json(hub.getBootstrap());
  });

  app.get('/api/live/status', (_req, res) => {
    res.json({ ts: Date.now(), adapters: hub.getAdaptersSnapshot() });
  });

  app.post('/api/live/refresh', async (req, res) => {
    const adapter = typeof req.body?.adapter === 'string' ? req.body.adapter : '';
    const withHistory = req.body?.withHistory !== false;
    if (adapter) {
      const st = await hub.runAdapter(adapter, withHistory);
      if (!st) {
        res.status(404).json({ ok: false, error: 'آداپتور یافت نشد' });
        return;
      }
      res.json({ ok: true, adapter: st, bootstrap: hub.getBootstrap() });
      return;
    }
    await hub.refreshAll(withHistory);
    res.json({ ok: true, bootstrap: hub.getBootstrap() });
  });

  app.use('/api/ai', (req, res, next) => {
    const blocked = crossOriginReason(toHeaders(req), requestUrl(req));
    if (blocked) {
      res.status(403).json({ ok: false, error: blocked });
      return;
    }
    next();
  });

  app.get('/api/ai/status', (_req, res) => {
    const cfg = readAiConfig(process.env);
    res.json({
      configured: Boolean(cfg),
      model: cfg?.model || DEFAULT_MODEL,
      baseUrl: cfg?.baseUrl || DEFAULT_BASE_URL,
      dailyLimit: aiLimits.perVisitor,
    });
  });

  app.post('/api/ai/analyze', async (req, res) => {
    const cfg = readAiConfig(process.env);
    if (!cfg) {
      res.status(503).json({ ok: false, error: 'کلید COARENA_API_KEY یا JARVISAI_API_KEY تنظیم نشده است' });
      return;
    }

    const allowed: AiMode[] = ['analyze', 'advise', 'research', 'graph-explain', 'graph-expand', 'translate', 'brief'];
    const mode = String(req.body?.mode || 'analyze') as AiMode;
    if (!allowed.includes(mode)) {
      res.status(400).json({ ok: false, error: 'حالت درخواست نامعتبر است' });
      return;
    }

    const quota = await checkAiQuota(aiUsage, toHeaders(req), aiLimits);
    if (!quota.ok) {
      res.status(429).json({ ok: false, error: quota.error, limit: aiLimits.perVisitor });
      return;
    }

    const history = Array.isArray(req.body?.history)
      ? req.body.history
          .filter((m: unknown) => Boolean(m && typeof m === 'object'))
          .slice(-8)
          .map((m: { role?: string; content?: string }) => ({
            role: m.role === 'assistant' ? ('assistant' as const) : ('user' as const),
            content: String(m.content || '').slice(0, 4000),
          }))
      : [];

    const aiReq: AiRequest = {
      mode,
      question: typeof req.body?.question === 'string' ? req.body.question.slice(0, 2000) : undefined,
      text: typeof req.body?.text === 'string' ? req.body.text.slice(0, 6000) : undefined,
      nodeId: typeof req.body?.nodeId === 'string' ? req.body.nodeId.slice(0, 40) : undefined,
      history,
    };

    await hub.waitForReady(4500);
    const result = await runAi(cfg, hub.getBootstrap(), aiReq);
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    res.json({
      ok: true,
      mode: result.mode,
      model: result.model,
      text: result.text,
      edges: result.edges,
      remaining: quota.remaining,
    });
  });

  app.post('/api/live/proxy', async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!isSafePublicUrl(rawUrl)) {
      res.status(400).json({ ok: false, error: 'آدرس URL نامعتبر یا غیرمجاز است' });
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    try {
      const upstream = await fetch(rawUrl, {
        signal: ctrl.signal,
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; AluminiumTerminal/1.0)' },
      });
      if (!upstream.ok) {
        res.status(upstream.status).json({ ok: false, error: `HTTP ${upstream.status}` });
        return;
      }
      const data = await upstream.json();
      res.json({ ok: true, data });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'خطا در دریافت از سرویس خارجی',
      });
    } finally {
      clearTimeout(timer);
    }
  });

  const server = http.createServer(app);
  server.on('upgrade', (req, socket, head) => {
    const urlPath = (req.url || '').split('?')[0];
    if (urlPath === '/ws') {
      hub.handleUpgrade(req, socket, head);
    }
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Aluminium Terminal Live Server running on http://0.0.0.0:${PORT}`);
  });
}

main().catch((err) => {
  console.error('Fatal server error:', err);
  process.exit(1);
});
