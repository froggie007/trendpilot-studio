import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { readBlob, writeBlob } from './durableStore.ts';

interface RelayAuthRecord {
  version: number;
  salt: string;
  hash: string;
  claimedAt: string;
}

const AUTH_NAME = 'relay-auth.json';

const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const SIGNING_KEY =
  process.env.RELAY_SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

const authAttempts = new Map<string, number[]>();
let cachedAuthRecord: RelayAuthRecord | null | undefined;
let writeQueue: Promise<void> = Promise.resolve();

function getConfiguredEnvSecret(): string {
  const raw = process.env.RELAY_SYNC_SECRET?.trim() || '';
  if (!raw || raw === 'MY_RELAY_SYNC_SECRET') return '';
  return raw;
}

async function readAuthRecord(): Promise<RelayAuthRecord | null> {
  if (cachedAuthRecord !== undefined) return cachedAuthRecord;
  try {
    const raw = await readBlob(AUTH_NAME);
    if (raw === null) throw new Error('not claimed');
    const parsed = JSON.parse(raw) as Partial<RelayAuthRecord>;
    if (
      typeof parsed.salt === 'string' &&
      typeof parsed.hash === 'string' &&
      parsed.salt.length > 0 &&
      parsed.hash.length > 0
    ) {
      cachedAuthRecord = {
        version: 1,
        salt: parsed.salt,
        hash: parsed.hash,
        claimedAt: String(parsed.claimedAt || ''),
      };
      return cachedAuthRecord;
    }
  } catch {
    // Not yet claimed
  }
  cachedAuthRecord = null;
  return null;
}

async function writeAuthRecord(record: RelayAuthRecord): Promise<void> {
  const payload = JSON.stringify(record, null, 2);
  writeQueue = writeQueue.then(async () => {
    await writeBlob(AUTH_NAME, payload, { immediate: true });
    cachedAuthRecord = record;
  });
  await writeQueue;
}

function constantTimeEqualsString(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

function hashPassphrase(passphrase: string, saltHex: string): string {
  return crypto.scryptSync(passphrase, saltHex, 64).toString('hex');
}

function verifyScryptHash(passphrase: string, saltHex: string, expectedHex: string): boolean {
  const derived = crypto.scryptSync(passphrase, saltHex, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function issueSyncToken(): { token: string; expiresAt: string } {
  const expiresMs = Date.now() + SESSION_TTL_MS;
  const payload = Buffer.from(
    JSON.stringify({
      sub: 'relay_owner',
      exp: expiresMs,
      nonce: crypto.randomBytes(8).toString('hex'),
    }),
    'utf8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SIGNING_KEY)
    .update(payload)
    .digest('base64url');
  return {
    token: `${payload}.${sig}`,
    expiresAt: new Date(expiresMs).toISOString(),
  };
}

function recordAuthRateHit(req: Request): void {
  const ipKey = String(req.ip || req.socket.remoteAddress || 'unknown');
  const now = Date.now();
  const recent = (authAttempts.get(ipKey) || []).filter((ts) => now - ts < 10 * 60 * 1000);
  if (recent.length >= 20) {
    throw new Error('Too many authentication attempts. Wait a few minutes and try again.');
  }
  recent.push(now);
  authAttempts.set(ipKey, recent);
}

export async function getSyncAuthStatus(): Promise<{
  configured: boolean;
  envSecretActive: boolean;
  needsClaim: boolean;
  serverTime: string;
}> {
  const envSecretActive = Boolean(getConfiguredEnvSecret());
  const record = envSecretActive ? null : await readAuthRecord();
  const configured = envSecretActive || Boolean(record);
  return {
    configured,
    envSecretActive,
    needsClaim: !configured,
    serverTime: new Date().toISOString(),
  };
}

export async function claimSyncPassphrase(
  passphrase: string,
  req: Request
): Promise<{ token: string; expiresAt: string }> {
  recordAuthRateHit(req);
  if (getConfiguredEnvSecret()) {
    throw new Error('Relay sync key is already managed by server environment configuration.');
  }
  const existing = await readAuthRecord();
  if (existing) {
    throw new Error('Relay sync passphrase has already been claimed. Sign in instead.');
  }
  const trimmed = passphrase.trim();
  if (trimmed.length < 8 || trimmed.length > 200) {
    throw new Error('Choose a relay sync passphrase between 8 and 200 characters.');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = hashPassphrase(trimmed, salt);
  await writeAuthRecord({
    version: 1,
    salt,
    hash,
    claimedAt: new Date().toISOString(),
  });
  return issueSyncToken();
}

export async function loginSyncPassphrase(
  passphrase: string,
  req: Request
): Promise<{ token: string; expiresAt: string }> {
  recordAuthRateHit(req);
  const trimmed = passphrase.trim();
  if (!trimmed) {
    throw new Error('Enter your relay sync passphrase.');
  }

  const envSecret = getConfiguredEnvSecret();
  if (envSecret) {
    if (!constantTimeEqualsString(trimmed, envSecret)) {
      throw new Error('Invalid relay sync passphrase.');
    }
    return issueSyncToken();
  }

  const record = await readAuthRecord();
  if (!record) {
    throw new Error('Relay sync passphrase has not been set up yet.');
  }
  if (!verifyScryptHash(trimmed, record.salt, record.hash)) {
    throw new Error('Invalid relay sync passphrase.');
  }
  return issueSyncToken();
}

export function verifySyncBearerToken(authHeader: string | undefined): boolean {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return false;

  const expectedSig = crypto
    .createHmac('sha256', SIGNING_KEY)
    .update(payloadB64)
    .digest('base64url');
  const actualBuf = Buffer.from(sigB64, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    return false;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as { sub?: unknown; exp?: unknown };
    return parsed.sub === 'relay_owner' && typeof parsed.exp === 'number' && parsed.exp > Date.now();
  } catch {
    return false;
  }
}

export function applySyncCors(req: Request, res: Response): void {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (!origin) return;

  const allowed = new Set<string>([
    'http://localhost',
    'https://localhost',
    'capacitor://localhost',
    'http://localhost:3000',
    'http://127.0.0.1:3000',
  ]);

  const appUrl = process.env.APP_URL?.trim();
  if (appUrl && appUrl !== 'MY_APP_URL') {
    try {
      allowed.add(new URL(appUrl).origin);
    } catch {
      // Ignore malformed APP_URL
    }
  }

  const host = req.get('host');
  if (host) {
    allowed.add(`${req.protocol}://${host}`);
  }

  const extraOrigins = (process.env.ALLOWED_SYNC_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const extra of extraOrigins) {
    try {
      allowed.add(new URL(extra).origin);
    } catch {
      // Ignore invalid origin entry
    }
  }

  if (allowed.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  }
}

export function requireOwner(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'OPTIONS') {
    next();
    return;
  }
  if (verifySyncBearerToken(req.headers.authorization)) {
    next();
    return;
  }
  res.status(401).json({
    error: 'Sign in with your owner passphrase to use this feature.',
    code: 'OWNER_AUTH_REQUIRED',
  });
}

const PREVIEW_TTL_MS = 10 * 60 * 1000;

export function issuePreviewToken(slug: string): string {
  const exp = Date.now() + PREVIEW_TTL_MS;
  const sig = crypto
    .createHmac('sha256', SIGNING_KEY)
    .update(`preview:${slug}:${exp}`)
    .digest('base64url');
  return `${exp}.${sig}`;
}

export function verifyPreviewToken(slug: string, token: unknown): boolean {
  if (typeof token !== 'string') return false;
  const [expRaw, sig] = token.split('.');
  const exp = Number(expRaw);
  if (!sig || !Number.isFinite(exp) || exp < Date.now()) return false;
  const expected = crypto
    .createHmac('sha256', SIGNING_KEY)
    .update(`preview:${slug}:${exp}`)
    .digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
