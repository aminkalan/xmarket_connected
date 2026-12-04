import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LiveMarketHub } from './src/server/hub.ts';
import { isSafePublicUrl } from './src/server/providers/parsers.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';

async function main() {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  const hub = new LiveMarketHub();
  void hub.start();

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
