import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveWsUrl } from './liveBridge.ts';

test('resolveWsUrl upgrades empty and legacy 8765 URLs to same-origin /ws', () => {
  assert.equal(resolveWsUrl('https:', 'demo.run.app', ''), 'wss://demo.run.app/ws');
  assert.equal(resolveWsUrl('http:', 'localhost:3000', 'ws://127.0.0.1:8765/ws'), 'ws://localhost:3000/ws');
  assert.equal(resolveWsUrl('https:', 'demo.run.app', 'ws://localhost:8765/ws'), 'wss://demo.run.app/ws');
});

test('resolveWsUrl preserves custom user WebSocket URLs', () => {
  assert.equal(
    resolveWsUrl('https:', 'demo.run.app', 'wss://custom.example.com/stream'),
    'wss://custom.example.com/stream'
  );
});
