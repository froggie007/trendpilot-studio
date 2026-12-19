import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const dir = path.join(os.tmpdir(), `tp-durable-${process.pid}`);
process.env.TRENDPILOT_DATA_DIR = dir;

const store = await import('../server/durableStore.ts');

function fakeUpstash() {
  const kv = new Map<string, string>();
  let calls = 0;
  let failing = false;
  const impl = async (_url: string, init?: RequestInit) => {
    calls += 1;
    if (failing) return new Response('down', { status: 503 });
    const commands = JSON.parse(String(init?.body)) as string[][];
    const out = commands.map(([cmd, key, value]) => {
      if (cmd === 'SET') {
        kv.set(key, value);
        return { result: 'OK' };
      }
      if (cmd === 'GET') return { result: kv.get(key) ?? null };
      if (cmd === 'DEL') return { result: kv.delete(key) ? 1 : 0 };
      return { error: `unsupported ${cmd}` };
    });
    return new Response(JSON.stringify(out), { status: 200 });
  };
  return {
    impl,
    kv,
    calls: () => calls,
    setFailing: (v: boolean) => (failing = v),
  };
}

test('file-only mode round-trips and reports non-durable', async () => {
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;
  await store.writeBlob('a.json', '{"hello":"wörld"}');
  assert.equal(await store.readBlob('a.json'), '{"hello":"wörld"}');
  assert.equal(await store.readBlob('missing.json'), null);
  assert.equal(store.getStorageStatus().durable, false);
});

test('data survives a wiped disk when hosted storage is configured (big + unicode)', async () => {
  process.env.UPSTASH_REDIS_REST_URL = 'https://fake.upstash.io';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'tok';
  const fake = fakeUpstash();
  store.__setFetchForTests(fake.impl);

  const big = JSON.stringify({ leads: Array.from({ length: 20000 }, (_, i) => ({ i, name: `Zoë ${i} 🌿` })) });
  assert.ok(big.length > 300_000, 'test payload should need several chunks');
  await store.writeBlob('leads.json', big, { immediate: true });
  assert.equal(store.getStorageStatus().durable, true);

  await fs.rm(dir, { recursive: true, force: true });
  assert.equal(await store.readBlob('leads.json'), big);
});

test('a newer write replaces the old one and cleans up stale chunks', async () => {
  const fake = fakeUpstash();
  store.__setFetchForTests(fake.impl);
  await store.writeBlob('x.json', 'x'.repeat(600_000), { immediate: true });
  const afterFirst = fake.kv.size;
  await store.writeBlob('x.json', 'small', { immediate: true });
  assert.ok(fake.kv.size < afterFirst, 'old chunks should be deleted');
  await fs.rm(dir, { recursive: true, force: true });
  assert.equal(await store.readBlob('x.json'), 'small');
});

test('remote outage never loses the local copy and is reported', async () => {
  const fake = fakeUpstash();
  store.__setFetchForTests(fake.impl);
  fake.setFailing(true);
  await store.writeBlob('y.json', 'keep me', { immediate: true }); // must not throw
  const status = store.getStorageStatus();
  assert.equal(status.durable, false);
  assert.ok(status.lastRemoteError);
  assert.equal(await store.readBlob('y.json'), 'keep me'); // falls back to the file
});

test('existing local data is copied up on first read after enabling hosted storage', async () => {
  const fake = fakeUpstash();
  store.__setFetchForTests(fake.impl);
  await store.writeBlob('z.json', 'old local data'); // may be debounced; local file is written
  fake.kv.clear();
  assert.equal(await store.readBlob('z.json'), 'old local data');
  await store.flushAllBlobs();
  await new Promise((r) => setTimeout(r, 50));
  assert.ok([...fake.kv.keys()].some((k) => k.includes('z.json')));
});

test.after(async () => {
  store.__setFetchForTests(null);
  await store.flushAllBlobs();
  await fs.rm(dir, { recursive: true, force: true });
});
