import fs from 'node:fs/promises';
import path from 'node:path';


const DATA_DIR = path.resolve(
  process.env.TRENDPILOT_DATA_DIR?.trim() || path.resolve(process.cwd(), '.trendpilot-data')
);
const CHUNK_CHARS = 250_000;
const CHUNKS_PER_WRITE_REQUEST = 3;
const CHUNKS_PER_READ_REQUEST = 8;
const REMOTE_DEBOUNCE_MS = 5_000;
const REMOTE_TIMEOUT_MS = 10_000;

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
let fetchImpl: FetchLike = (input, init) => fetch(input, init);

export function __setFetchForTests(impl: FetchLike | null): void {
  fetchImpl = impl ?? ((input, init) => fetch(input, init));
}

interface RemoteConfig {
  url: string;
  token: string;
}

function getRemoteConfig(): RemoteConfig | null {
  const url = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '').trim();
  if (!url || !token || !/^https:\/\//i.test(url)) return null;
  return { url, token };
}

const remoteState = {
  lastOkAt: null as string | null,
  lastError: null as string | null,
  lastErrorAt: null as string | null,
};

function noteRemoteOk(): void {
  remoteState.lastOkAt = new Date().toISOString();
  remoteState.lastError = null;
}

function noteRemoteError(err: unknown): void {
  remoteState.lastError = err instanceof Error ? err.message : String(err);
  remoteState.lastErrorAt = new Date().toISOString();
  console.error('[durableStore] remote storage error:', remoteState.lastError);
}

export function getStorageStatus(): {
  backend: 'file' | 'file+upstash';
  durable: boolean;
  ephemeralHost: boolean;
  dataDir: string;
  lastRemoteOkAt: string | null;
  lastRemoteError: string | null;
  lastRemoteErrorAt: string | null;
} {
  const configured = Boolean(getRemoteConfig());
  return {
    backend: configured ? 'file+upstash' : 'file',
    durable: configured && remoteState.lastError === null,
    ephemeralHost: Boolean(process.env.K_SERVICE),
    dataDir: DATA_DIR,
    lastRemoteOkAt: remoteState.lastOkAt,
    lastRemoteError: remoteState.lastError,
    lastRemoteErrorAt: remoteState.lastErrorAt,
  };
}

async function pipeline(cfg: RemoteConfig, commands: unknown[][]): Promise<unknown[]> {
  const res = await fetchImpl(`${cfg.url}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands),
    signal: AbortSignal.timeout(REMOTE_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Remote storage HTTP ${res.status}`);
  const data = (await res.json()) as Array<{ result?: unknown; error?: string }>;
  if (!Array.isArray(data) || data.length !== commands.length) {
    throw new Error('Remote storage returned an unexpected response.');
  }
  for (const item of data) {
    if (item && item.error) throw new Error(`Remote storage: ${item.error}`);
  }
  return data.map((item) => item?.result);
}

const metaKey = (name: string) => `trendpilot:${name}:meta`;
const chunkKey = (name: string, version: string, i: number) => `trendpilot:${name}:${version}:${i}`;

interface RemoteMeta {
  version: string;
  chunks: number;
}

function parseMeta(raw: unknown): RemoteMeta | null {
  if (typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw) as Partial<RemoteMeta>;
    if (typeof parsed.version === 'string' && Number.isInteger(parsed.chunks) && parsed.chunks! > 0) {
      return { version: parsed.version, chunks: parsed.chunks! };
    }
  } catch {
  }
  return null;
}

async function remoteWrite(cfg: RemoteConfig, name: string, text: string): Promise<void> {
  const b64 = Buffer.from(text, 'utf8').toString('base64');
  const chunks: string[] = [];
  for (let i = 0; i < b64.length; i += CHUNK_CHARS) chunks.push(b64.slice(i, i + CHUNK_CHARS));
  if (chunks.length === 0) chunks.push('');

  const [oldMetaRaw] = await pipeline(cfg, [['GET', metaKey(name)]]);
  const oldMeta = parseMeta(oldMetaRaw);
  const version = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  for (let i = 0; i < chunks.length; i += CHUNKS_PER_WRITE_REQUEST) {
    const batch = chunks
      .slice(i, i + CHUNKS_PER_WRITE_REQUEST)
      .map((c, j) => ['SET', chunkKey(name, version, i + j), c]);
    await pipeline(cfg, batch);
  }
  await pipeline(cfg, [['SET', metaKey(name), JSON.stringify({ version, chunks: chunks.length })]]);

  if (oldMeta && oldMeta.version !== version) {
    const stale = Array.from({ length: oldMeta.chunks }, (_, i) => ['DEL', chunkKey(name, oldMeta.version, i)]);
    await pipeline(cfg, stale).catch(() => undefined); // best-effort cleanup
  }
}

async function remoteRead(cfg: RemoteConfig, name: string): Promise<string | null> {
  const [metaRaw] = await pipeline(cfg, [['GET', metaKey(name)]]);
  if (metaRaw == null) return null; // nothing stored yet
  const meta = parseMeta(metaRaw);
  if (!meta) throw new Error(`Remote copy of ${name} has an unreadable index.`);

  const parts: string[] = [];
  for (let i = 0; i < meta.chunks; i += CHUNKS_PER_READ_REQUEST) {
    const count = Math.min(CHUNKS_PER_READ_REQUEST, meta.chunks - i);
    const results = await pipeline(
      cfg,
      Array.from({ length: count }, (_, j) => ['GET', chunkKey(name, meta.version, i + j)])
    );
    for (const part of results) {
      if (typeof part !== 'string') throw new Error(`Remote copy of ${name} is incomplete.`);
      parts.push(part);
    }
  }
  return Buffer.from(parts.join(''), 'base64').toString('utf8');
}

const fileQueues = new Map<string, Promise<void>>();
const remoteChains = new Map<string, Promise<void>>();
const pendingRemote = new Map<string, { text: string; timer: NodeJS.Timeout }>();

async function writeLocalFile(name: string, text: string): Promise<void> {
  const prev = fileQueues.get(name) ?? Promise.resolve();
  const next = prev
    .catch(() => undefined)
    .then(async () => {
      await fs.mkdir(DATA_DIR, { recursive: true });
      const tmp = path.join(DATA_DIR, `${name}.tmp`);
      await fs.writeFile(tmp, text, 'utf8');
      await fs.rename(tmp, path.join(DATA_DIR, name));
    });
  fileQueues.set(name, next);
  await next;
}

function pushRemote(name: string, text: string): Promise<void> {
  const cfg = getRemoteConfig();
  if (!cfg) return Promise.resolve();
  const prev = remoteChains.get(name) ?? Promise.resolve();
  const next = prev
    .catch(() => undefined)
    .then(async () => {
      try {
        await remoteWrite(cfg, name, text);
        noteRemoteOk();
      } catch (err) {
        noteRemoteError(err);
      }
    });
  remoteChains.set(name, next);
  return next;
}

export async function writeBlob(
  name: string,
  text: string,
  options: { immediate?: boolean } = {}
): Promise<void> {
  await writeLocalFile(name, text);
  if (!getRemoteConfig()) return;

  if (options.immediate) {
    const pending = pendingRemote.get(name);
    if (pending) {
      clearTimeout(pending.timer);
      pendingRemote.delete(name);
    }
    await pushRemote(name, text);
    return;
  }

  const existing = pendingRemote.get(name);
  if (existing) clearTimeout(existing.timer);
  const timer = setTimeout(() => {
    pendingRemote.delete(name);
    void pushRemote(name, text);
  }, REMOTE_DEBOUNCE_MS);
  timer.unref?.();
  pendingRemote.set(name, { text, timer });
}

export async function flushAllBlobs(): Promise<void> {
  const entries = [...pendingRemote.entries()];
  pendingRemote.clear();
  for (const [, { timer }] of entries) clearTimeout(timer);
  await Promise.all(entries.map(([name, { text }]) => pushRemote(name, text)));
  await Promise.all([...remoteChains.values()].map((p) => p.catch(() => undefined)));
}

export async function readBlob(name: string): Promise<string | null> {
  const cfg = getRemoteConfig();
  if (cfg) {
    try {
      const remote = await remoteRead(cfg, name);
      noteRemoteOk();
      if (remote !== null) return remote;
    } catch (err) {
      noteRemoteError(err);
    }
  }

  let local: string | null = null;
  try {
    local = await fs.readFile(path.join(DATA_DIR, name), 'utf8');
  } catch {
    local = null;
  }

  if (cfg && local !== null && remoteState.lastError === null) {
    void pushRemote(name, local);
  }
  return local;
}
