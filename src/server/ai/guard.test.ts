import test from 'node:test';
import assert from 'node:assert/strict';
import { checkAiQuota, crossOriginReason, MemoryUsageStore, readLimits, visitorId } from './guard.ts';

function headers(init: Record<string, string> = {}): Headers {
  const h = new Headers();
  for (const [k, v] of Object.entries(init)) h.set(k, v);
  return h;
}

test('crossOriginReason allows same-origin browsers and keyless server clients', () => {
  const url = new URL('https://terminal.example/api/ai/analyze');
  assert.equal(crossOriginReason(headers({ origin: 'https://terminal.example' }), url), null);
  assert.equal(crossOriginReason(headers(), url), null);
  assert.equal(crossOriginReason(headers({ 'sec-fetch-site': 'same-origin' }), url), null);
});

test('crossOriginReason blocks another site by Origin and by Sec-Fetch-Site', () => {
  const url = new URL('https://terminal.example/api/ai/analyze');
  assert.match(String(crossOriginReason(headers({ origin: 'https://evil.example' }), url)), /مسدود/);
  assert.match(String(crossOriginReason(headers({ 'sec-fetch-site': 'cross-site' }), url)), /مسدود/);
  assert.match(String(crossOriginReason(headers({ origin: 'not a url' }), url)), /نامعتبر/);
});

test('checkAiQuota stops a visitor at the daily cap without counting the refused request', async () => {
  const store = new MemoryUsageStore();
  const limits = { perVisitor: 2, global: 100 };
  const h = headers({ 'cf-connecting-ip': '203.0.113.9' });

  assert.deepEqual(await checkAiQuota(store, h, limits), { ok: true, remaining: 1 });
  assert.deepEqual(await checkAiQuota(store, h, limits), { ok: true, remaining: 0 });

  const denied = await checkAiQuota(store, h, limits);
  assert.equal(denied.ok, false);
  if (!denied.ok) assert.match(denied.error, /2/);

  // A different address keeps its own budget.
  const other = headers({ 'cf-connecting-ip': '198.51.100.4' });
  assert.equal((await checkAiQuota(store, other, limits)).ok, true);
});

test('checkAiQuota enforces the site-wide ceiling', async () => {
  const store = new MemoryUsageStore();
  const limits = { perVisitor: 10, global: 2 };
  assert.equal((await checkAiQuota(store, headers({ 'cf-connecting-ip': 'a' }), limits)).ok, true);
  assert.equal((await checkAiQuota(store, headers({ 'cf-connecting-ip': 'b' }), limits)).ok, true);
  const denied = await checkAiQuota(store, headers({ 'cf-connecting-ip': 'c' }), limits);
  assert.equal(denied.ok, false);
  if (!denied.ok) assert.match(denied.error, /سقف کلی/);
});

test('visitorId hashes the address instead of using it as the key', () => {
  const h = headers({ 'cf-connecting-ip': '203.0.113.9' });
  const id = visitorId(h);
  assert.ok(!id.includes('203.0.113.9'));
  assert.equal(visitorId(h), id);
  assert.notEqual(visitorId(headers({ 'cf-connecting-ip': '203.0.113.10' })), id);
  assert.equal(
    visitorId(headers({ 'x-forwarded-for': '198.51.100.7, 10.0.0.1' })),
    visitorId(headers({ 'x-forwarded-for': '198.51.100.7' }))
  );
});

test('readLimits defaults to 20 per visitor and 300 per day, and accepts overrides', () => {
  assert.deepEqual(readLimits({}), { perVisitor: 20, global: 300 });
  assert.deepEqual(readLimits({ AI_DAILY_PER_VISITOR: '5', AI_DAILY_GLOBAL: '40' }), {
    perVisitor: 5,
    global: 40,
  });
  assert.deepEqual(readLimits({ AI_DAILY_PER_VISITOR: '0', AI_DAILY_GLOBAL: 'abc' }), {
    perVisitor: 20,
    global: 300,
  });
});
