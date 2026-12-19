import crypto from 'node:crypto';
import net from 'node:net';
import type { Request } from 'express';
import geoip from 'geoip-lite';
import { readBlob, writeBlob } from './durableStore.ts';

export interface TrackedLinkRecord {
  code: string;
  label: string;
  destinationUrl: string;
  campaignId?: number;
  productId?: number;
  platform?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  createdAt: string;
  humanClicks: number;
  botHits: number;
  lastClickedAt?: string;
}

export interface TrafficEventRecord {
  id: string;
  kind: 'link_click' | 'page_view' | 'conversion';
  linkCode?: string;
  siteId?: string;
  path?: string;
  referrerHost?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  platform?: string;
  country: string;
  region: string;
  city: string;
  timezone?: string;
  deviceType: 'Mobile' | 'Tablet' | 'Desktop' | 'Bot';
  browser: string;
  isBot: boolean;
  visitorHash: string;
  timestamp: string;
}

export interface TrafficSummaryResponse {
  totalHumanClicks: number;
  totalPageViews: number;
  totalConversions: number;
  totalBotFiltered: number;
  uniqueVisitors: number;
  links: TrackedLinkRecord[];
  topCountries: Array<{ label: string; count: number }>;
  topRegions: Array<{ label: string; count: number }>;
  topCities: Array<{ label: string; count: number }>;
  topSources: Array<{ label: string; count: number }>;
  topDevices: Array<{ label: string; count: number }>;
  recentEvents: TrafficEventRecord[];
}

interface TrafficStoreData {
  version: number;
  links: TrackedLinkRecord[];
  events: TrafficEventRecord[];
}

const STORE_NAME = 'traffic-analytics.json';
const MAX_LINKS = 500;
const MAX_EVENTS = 2500;
const LINK_CODE_REGEX = /^[a-z0-9_-]{3,48}$/;

// Ephemeral in-memory salt fallback when no env salt is supplied
const VISITOR_HASH_SALT = process.env.TRACKER_SALT?.trim() || crypto.randomBytes(32).toString('hex');

const regionNamesDisplay =
  typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function'
    ? new Intl.DisplayNames(['en'], { type: 'region' })
    : null;

const BOT_UA_PATTERN =
  /\b(bot|crawl|spider|slurp|mediapartners|headlesschrome|puppeteer|playwright|selenium|phantomjs|curl|wget|python-requests|python-urllib|node-fetch|undici|axios|go-http-client|facebookexternalhit|facebot|twitterbot|linkedinbot|slackbot|discordbot|whatsapp|telegrambot|bytespider|gptbot|claudebot|anthropic-ai|applebot|googlebot|bingbot|yandex|duckduckbot|ahrefsbot|semrushbot|mj12bot|lighthouse|pagespeed|pingdom|uptimerobot|dataprovider|prerender)\b/i;

let memoryStore: TrafficStoreData | null = null;
let loadPromise: Promise<TrafficStoreData> | null = null;
let writeQueue: Promise<void> = Promise.resolve();

function sanitizePlainText(input: unknown, maxLen = 160): string {
  return String(input || '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function validatePublicDestinationUrl(rawUrl: string): string | null {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.startsWith('169.254.') ||
    host.startsWith('10.') ||
    host.startsWith('192.168.')
  ) {
    return null;
  }
  return parsed.toString();
}

export function isValidLinkCode(code: string): boolean {
  return LINK_CODE_REGEX.test(code);
}

function generateShortCode(label?: string): string {
  const prefix = sanitizePlainText(label, 40)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 14);
  const rand = crypto.randomBytes(3).toString('hex');
  return prefix ? `${prefix}-${rand}` : `tp-${rand}`;
}

async function ensureStoreLoaded(): Promise<TrafficStoreData> {
  if (memoryStore) return memoryStore;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    try {
      const raw = await readBlob(STORE_NAME);
      if (raw === null) throw new Error('no saved traffic store yet');
      const parsed = JSON.parse(raw) as Partial<TrafficStoreData>;
      memoryStore = {
        version: 1,
        links: Array.isArray(parsed.links) ? parsed.links.slice(0, MAX_LINKS) : [],
        events: Array.isArray(parsed.events) ? parsed.events.slice(0, MAX_EVENTS) : [],
      };
    } catch {
      memoryStore = {
        version: 1,
        links: [],
        events: [],
      };
    }
    return memoryStore;
  })();

  return loadPromise;
}

function schedulePersist(snapshot: TrafficStoreData): Promise<void> {
  const payload = JSON.stringify(snapshot, null, 2);
  writeQueue = writeQueue
    .then(() => writeBlob(STORE_NAME, payload))
    .catch((err) => {
      console.error('Failed to persist traffic analytics store:', err);
    });
  return writeQueue;
}

function extractClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  let raw = '';
  if (typeof forwarded === 'string' && forwarded.trim()) {
    raw = forwarded.split(',')[0].trim();
  } else if (Array.isArray(forwarded) && forwarded[0]) {
    raw = forwarded[0].split(',')[0].trim();
  } else if (typeof req.headers['x-real-ip'] === 'string') {
    raw = req.headers['x-real-ip'].trim();
  } else {
    raw = req.ip || req.socket.remoteAddress || '';
  }

  if (raw.startsWith('::ffff:')) {
    raw = raw.slice(7);
  }
  return raw;
}

function isLocalOrPrivateIp(ip: string): boolean {
  if (!ip) return true;
  if (ip === '::1' || ip === '127.0.0.1' || ip === '::') return true;
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    return lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd');
  }
  return true;
}

function formatCountryLabel(code: string): string {
  const upper = code.trim().toUpperCase();
  if (!upper || upper === 'ZZ' || upper === 'XX') return 'Unknown';
  try {
    return regionNamesDisplay?.of(upper) || upper;
  } catch {
    return upper;
  }
}

function detectDeviceAndBot(userAgent: string): {
  isBot: boolean;
  deviceType: TrafficEventRecord['deviceType'];
  browser: string;
} {
  const ua = userAgent || '';
  if (!ua.trim() || BOT_UA_PATTERN.test(ua)) {
    return {
      isBot: true,
      deviceType: 'Bot',
      browser: 'Automated / Bot',
    };
  }

  let deviceType: TrafficEventRecord['deviceType'] = 'Desktop';
  if (/ipad|tablet|playbook|silk|(android(?!.*mobi))/i.test(ua)) {
    deviceType = 'Tablet';
  } else if (/mobi|iphone|ipod|android|blackberry|iemobile|opera mini/i.test(ua)) {
    deviceType = 'Mobile';
  }

  let browser = 'Other';
  if (/instagram|fban|fbav|tiktok|musical_ly|snapchat|pinterest|linkedinapp/i.test(ua)) {
    browser = 'In-App Browser';
  } else if (/edg\//i.test(ua)) {
    browser = 'Edge';
  } else if (/samsungbrowser/i.test(ua)) {
    browser = 'Samsung Internet';
  } else if (/firefox|fxios/i.test(ua)) {
    browser = 'Firefox';
  } else if (/chrome|crios/i.test(ua) && !/edg/i.test(ua)) {
    browser = 'Chrome';
  } else if (/safari/i.test(ua) && !/chrome|crios/i.test(ua)) {
    browser = 'Safari';
  }

  return {
    isBot: false,
    deviceType,
    browser,
  };
}

export function resolveVisitorMetadata(req: Request): {
  country: string;
  region: string;
  city: string;
  timezone?: string;
  deviceType: TrafficEventRecord['deviceType'];
  browser: string;
  isBot: boolean;
  visitorHash: string;
} {
  const clientIp = extractClientIp(req);
  const userAgent = sanitizePlainText(req.headers['user-agent'] || '', 300);
  const { isBot, deviceType, browser } = detectDeviceAndBot(userAgent);

  // Check CDN/proxy headers first when deployed behind Cloudflare or Cloud Run/App Engine
  const cdnCountry = sanitizePlainText(
    req.headers['cf-ipcountry'] || req.headers['x-appengine-country'] || '',
    8
  );
  const cdnRegion = sanitizePlainText(req.headers['x-appengine-region'] || '', 64);
  const cdnCity = sanitizePlainText(req.headers['x-appengine-city'] || '', 80);

  let country = 'Unknown';
  let region = 'Unknown';
  let city = 'Unknown';
  let timezone: string | undefined;

  if (!isLocalOrPrivateIp(clientIp)) {
    const geo = geoip.lookup(clientIp);
    if (geo) {
      country = geo.country ? formatCountryLabel(geo.country) : 'Unknown';
      region = geo.region || 'Unknown';
      city = geo.city || 'Unknown';
      timezone = geo.timezone || undefined;
    }
  } else if (!cdnCountry) {
    country = 'Local / Preview';
    region = 'Direct';
    city = 'Local session';
  }

  if (cdnCountry && cdnCountry.toUpperCase() !== 'ZZ') {
    country = formatCountryLabel(cdnCountry);
  }
  if (cdnRegion) region = cdnRegion;
  if (cdnCity) city = cdnCity;

  // Daily rotating privacy-safe hash (raw IP is never saved)
  const dayKey = new Date().toISOString().slice(0, 10);
  const visitorHash = crypto
    .createHmac('sha256', VISITOR_HASH_SALT)
    .update(`${dayKey}|${clientIp || 'local'}|${userAgent.slice(0, 80)}`)
    .digest('hex')
    .slice(0, 16);

  return {
    country,
    region,
    city,
    timezone,
    deviceType,
    browser,
    isBot,
    visitorHash,
  };
}

function extractReferrerHost(rawReferrer: unknown): string {
  const trimmed = sanitizePlainText(rawReferrer, 400);
  if (!trimmed) return 'Direct';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.hostname.replace(/^www\./i, '');
    }
    return 'Direct';
  } catch {
    return 'Direct';
  }
}

export async function createOrGetTrackedLink(input: {
  destinationUrl: string;
  label?: string;
  campaignId?: number;
  productId?: number;
  platform?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
}): Promise<TrackedLinkRecord> {
  const safeDest = validatePublicDestinationUrl(input.destinationUrl);
  if (!safeDest) {
    throw new Error('Enter a valid public https:// or http:// destination URL.');
  }

  const store = await ensureStoreLoaded();
  const label = sanitizePlainText(input.label || 'Tracked campaign link', 140);
  const platform = sanitizePlainText(input.platform || '', 60) || undefined;
  const utmSource = sanitizePlainText(input.utmSource || '', 60) || undefined;
  const utmMedium = sanitizePlainText(input.utmMedium || '', 60) || undefined;
  const utmCampaign = sanitizePlainText(input.utmCampaign || '', 80) || undefined;

  const existing = store.links.find(
    (item) =>
      item.destinationUrl === safeDest &&
      item.campaignId === input.campaignId &&
      item.platform === platform
  );
  if (existing) {
    return existing;
  }

  let code = generateShortCode(utmCampaign || label);
  while (store.links.some((l) => l.code === code)) {
    code = generateShortCode(utmCampaign || label);
  }

  const record: TrackedLinkRecord = {
    code,
    label,
    destinationUrl: safeDest,
    campaignId: typeof input.campaignId === 'number' ? input.campaignId : undefined,
    productId: typeof input.productId === 'number' ? input.productId : undefined,
    platform,
    utmSource,
    utmMedium,
    utmCampaign,
    createdAt: new Date().toISOString(),
    humanClicks: 0,
    botHits: 0,
  };

  store.links.unshift(record);
  if (store.links.length > MAX_LINKS) {
    store.links.length = MAX_LINKS;
  }

  await schedulePersist(store);
  return record;
}

export async function deleteTrackedLink(code: string): Promise<boolean> {
  if (!isValidLinkCode(code)) return false;
  const store = await ensureStoreLoaded();
  const before = store.links.length;
  store.links = store.links.filter((l) => l.code !== code);
  if (store.links.length === before) return false;
  await schedulePersist(store);
  return true;
}

export async function recordLinkClickAndResolveTarget(
  code: string,
  req: Request
): Promise<string | null> {
  if (!isValidLinkCode(code)) return null;
  const store = await ensureStoreLoaded();
  const link = store.links.find((l) => l.code === code);
  if (!link) return null;

  const safeDest = validatePublicDestinationUrl(link.destinationUrl);
  if (!safeDest) return null;

  const meta = resolveVisitorMetadata(req);
  const now = new Date().toISOString();

  if (meta.isBot) {
    link.botHits += 1;
  } else {
    link.humanClicks += 1;
    link.lastClickedAt = now;
  }

  const event: TrafficEventRecord = {
    id: `evt-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    kind: 'link_click',
    linkCode: link.code,
    path: `/r/${link.code}`,
    referrerHost: extractReferrerHost(req.headers.referer || req.headers.referrer),
    utmSource: link.utmSource,
    utmMedium: link.utmMedium,
    utmCampaign: link.utmCampaign || link.label,
    platform: link.platform,
    country: meta.country,
    region: meta.region,
    city: meta.city,
    timezone: meta.timezone,
    deviceType: meta.deviceType,
    browser: meta.browser,
    isBot: meta.isBot,
    visitorHash: meta.visitorHash,
    timestamp: now,
  };

  store.events.unshift(event);
  if (store.events.length > MAX_EVENTS) {
    store.events.length = MAX_EVENTS;
  }

  void schedulePersist(store);
  return safeDest;
}

export async function recordBeaconEvent(
  body: Record<string, unknown>,
  req: Request
): Promise<TrafficEventRecord> {
  const store = await ensureStoreLoaded();
  const meta = resolveVisitorMetadata(req);
  const rawKind = sanitizePlainText(body.kind, 30);
  const kind: TrafficEventRecord['kind'] =
    rawKind === 'conversion' ? 'conversion' : 'page_view';

  const event: TrafficEventRecord = {
    id: `evt-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    kind,
    siteId: sanitizePlainText(body.siteId || 'default', 60) || 'default',
    path: sanitizePlainText(body.path || '/', 180) || '/',
    referrerHost: extractReferrerHost(body.referrer || req.headers.referer),
    utmSource: sanitizePlainText(body.utmSource, 60) || undefined,
    utmMedium: sanitizePlainText(body.utmMedium, 60) || undefined,
    utmCampaign: sanitizePlainText(body.utmCampaign, 80) || undefined,
    country: meta.country,
    region: meta.region,
    city: meta.city,
    timezone: meta.timezone,
    deviceType: meta.deviceType,
    browser: meta.browser,
    isBot: meta.isBot,
    visitorHash: meta.visitorHash,
    timestamp: new Date().toISOString(),
  };

  store.events.unshift(event);
  if (store.events.length > MAX_EVENTS) {
    store.events.length = MAX_EVENTS;
  }

  await schedulePersist(store);
  return event;
}

function rankBuckets(
  items: string[],
  limit = 6
): Array<{ label: string; count: number }> {
  const counts = new Map<string, number>();
  for (const raw of items) {
    const label = raw.trim();
    if (!label) continue;
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([label, count]) => ({ label, count }));
}

export async function getTrafficSummary(): Promise<TrafficSummaryResponse> {
  const store = await ensureStoreLoaded();
  const humanEvents = store.events.filter((e) => !e.isBot);
  const botEvents = store.events.filter((e) => e.isBot);

  const uniqueVisitors = new Set(humanEvents.map((e) => e.visitorHash)).size;

  const totalHumanClicks = humanEvents.filter((e) => e.kind === 'link_click').length;
  const totalPageViews = humanEvents.filter((e) => e.kind === 'page_view').length;
  const totalConversions = humanEvents.filter((e) => e.kind === 'conversion').length;

  return {
    totalHumanClicks,
    totalPageViews,
    totalConversions,
    totalBotFiltered: botEvents.length,
    uniqueVisitors,
    links: [...store.links],
    topCountries: rankBuckets(humanEvents.map((e) => e.country)),
    topRegions: rankBuckets(
      humanEvents
        .filter((e) => e.region && e.region !== 'Unknown' && e.region !== 'Direct')
        .map((e) => `${e.region}, ${e.country}`)
    ),
    topCities: rankBuckets(
      humanEvents
        .filter((e) => e.city && e.city !== 'Unknown' && e.city !== 'Local session')
        .map((e) => `${e.city} (${e.country})`)
    ),
    topSources: rankBuckets(
      humanEvents.map((e) => e.utmSource || e.platform || e.referrerHost || 'Direct')
    ),
    topDevices: rankBuckets(humanEvents.map((e) => `${e.deviceType} · ${e.browser}`)),
    recentEvents: store.events.slice(0, 40),
  };
}

export const FIRST_PARTY_TRACKER_SCRIPT = `(function () {
  try {
    var scriptEl = document.currentScript;
    var siteId = (scriptEl && scriptEl.getAttribute('data-site')) || window.location.hostname || 'default';
    var endpointOrigin = scriptEl && scriptEl.src ? new URL(scriptEl.src).origin : window.location.origin;
    var endpoint = endpointOrigin + '/api/track';
    var params = new URLSearchParams(window.location.search || '');
    var utmSource = params.get('utm_source') || '';
    var utmMedium = params.get('utm_medium') || '';
    var utmCampaign = params.get('utm_campaign') || '';

    function sendEvent(kind, extraPath) {
      var payload = JSON.stringify({
        kind: kind,
        siteId: siteId,
        path: extraPath || (window.location.pathname + window.location.search),
        referrer: document.referrer || '',
        utmSource: utmSource,
        utmMedium: utmMedium,
        utmCampaign: utmCampaign
      });
      if (navigator.sendBeacon) {
        var blob = new Blob([payload], { type: 'application/json' });
        if (navigator.sendBeacon(endpoint, blob)) return;
      }
      if (typeof fetch === 'function') {
        fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
          keepalive: true
        }).catch(function () {});
      }
    }

    sendEvent('page_view');

    var p = (window.location.pathname || '').toLowerCase();
    var autoConv = !(scriptEl && scriptEl.getAttribute('data-auto-conversion') === 'false');
    if (autoConv && /(thank[-_]?you|order[-_]?confirm|checkout\\/success)/.test(p)) {
      var key = 'tp_conv_' + p;
      if (!window.sessionStorage || !window.sessionStorage.getItem(key)) {
        if (window.sessionStorage) window.sessionStorage.setItem(key, '1');
        sendEvent('conversion', p);
      }
    }

    window.trendpilotTrack = function (kind, label) {
      sendEvent(kind === 'conversion' ? 'conversion' : 'page_view', label || window.location.pathname);
    };
  } catch (e) {}
})();
`;

export async function syncMergeTrackedLinks(input: {
  linksToUpsert?: unknown[];
  deletedLinkCodes?: string[];
}): Promise<{
  linksUpserted: number;
  linksDeleted: number;
  warnings: string[];
}> {
  const store = await ensureStoreLoaded();
  let linksUpserted = 0;
  let linksDeleted = 0;
  const warnings: string[] = [];
  let changed = false;

  const deletedCodes = new Set(
    Array.isArray(input.deletedLinkCodes)
      ? input.deletedLinkCodes
          .map((c) => sanitizePlainText(c, 48))
          .filter((c) => isValidLinkCode(c))
      : []
  );
  if (deletedCodes.size > 0) {
    const before = store.links.length;
    store.links = store.links.filter((l) => !deletedCodes.has(l.code));
    linksDeleted = before - store.links.length;
    if (linksDeleted > 0) changed = true;
  }

  const incomingLinks = Array.isArray(input.linksToUpsert)
    ? input.linksToUpsert.slice(0, MAX_LINKS)
    : [];
  for (const rawItem of incomingLinks) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as Record<string, unknown>;
    const code = sanitizePlainText(item.code, 48);
    const safeDest = validatePublicDestinationUrl(String(item.destinationUrl || ''));
    if (!isValidLinkCode(code) || !safeDest) {
      warnings.push(`Skipped invalid tracked link "${code || 'unknown'}".`);
      continue;
    }

    const idx = store.links.findIndex((l) => l.code === code);
    const existing = idx >= 0 ? store.links[idx] : null;
    const merged: TrackedLinkRecord = {
      code,
      label: sanitizePlainText(item.label || existing?.label || 'Tracked link', 140),
      destinationUrl: safeDest,
      campaignId:
        typeof item.campaignId === 'number'
          ? item.campaignId
          : existing?.campaignId,
      productId:
        typeof item.productId === 'number' ? item.productId : existing?.productId,
      platform: sanitizePlainText(item.platform, 60) || existing?.platform,
      utmSource: sanitizePlainText(item.utmSource, 60) || existing?.utmSource,
      utmMedium: sanitizePlainText(item.utmMedium, 60) || existing?.utmMedium,
      utmCampaign: sanitizePlainText(item.utmCampaign, 80) || existing?.utmCampaign,
      createdAt: existing?.createdAt || sanitizePlainText(item.createdAt, 40) || new Date().toISOString(),
      humanClicks: Math.max(
        existing?.humanClicks || 0,
        Math.max(0, Number(item.humanClicks) || 0)
      ),
      botHits: Math.max(existing?.botHits || 0, Math.max(0, Number(item.botHits) || 0)),
      lastClickedAt: existing?.lastClickedAt || sanitizePlainText(item.lastClickedAt, 40) || undefined,
    };

    if (idx >= 0) {
      store.links[idx] = merged;
    } else {
      store.links.unshift(merged);
    }
    linksUpserted++;
    changed = true;
  }

  if (store.links.length > MAX_LINKS) {
    store.links.length = MAX_LINKS;
  }

  if (changed) {
    await schedulePersist(store);
  }

  return {
    linksUpserted,
    linksDeleted,
    warnings,
  };
}

