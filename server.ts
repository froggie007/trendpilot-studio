import 'dotenv/config';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, Type } from '@google/genai';
import * as cheerio from 'cheerio';
import express from 'express';
import type { Request, Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { flushAllBlobs, getStorageStatus } from './server/durableStore.ts';
import { resolveNewsEdition } from './server/newsEdition.ts';
import { resolveDraftLanguage } from './server/draftLanguage.ts';
import {
  FIRST_PARTY_TRACKER_SCRIPT,
  createOrGetTrackedLink,
  deleteTrackedLink,
  getTrafficSummary,
  recordBeaconEvent,
  recordLinkClickAndResolveTarget,
  syncMergeTrackedLinks,
} from './server/trafficTracker.ts';
import {
  createLeadPage,
  deleteLeadPage,
  deleteLeadSubmission,
  getPublicLeadPageBySlug,
  listLeadPagesAndLeads,
  submitLeadToPageSlug,
  syncMergeLeadPagesAndStatuses,
  updateLeadPage,
  updateLeadStatus,
} from './server/leadPagesStore.ts';
import {
  applySyncCors,
  claimSyncPassphrase,
  issuePreviewToken,
  requireOwner,
  verifyPreviewToken,
  getSyncAuthStatus,
  loginSyncPassphrase,
  verifySyncBearerToken,
} from './server/relayAuth.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 8000;
const USER_AGENT = 'TrendPilotImporter/0.3 (+local-first-product-research)';

const ttsAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

interface ImportedCandidate {
  url: string;
  canonicalUrl: string;
  name: string;
  price: string;
  currency: string;
  sku: string;
  type: string;
  factsDraft: string;
  imageUrl: string;
  extractionMethod: 'json-ld' | 'open-graph' | 'html-meta';
  isLikelyProduct: boolean;
  fingerprint: string;
  availability: string;
}

interface ScanErrorItem {
  url: string;
  reason: string;
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (net.isIPv4(lower)) {
    return isPrivateOrReservedIpv4(lower);
  }
  if (net.isIPv6(lower)) {
    if (lower === '::' || lower === '::1') return true;
    if (lower.startsWith('::ffff:')) {
      const mapped = lower.slice(7);
      if (net.isIPv4(mapped)) return isPrivateOrReservedIpv4(mapped);
    }
    if (lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) {
      return true;
    }
    return false;
  }
  return true;
}

async function assertPublicHttpUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL format.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are supported.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs with embedded credentials are not allowed.');
  }
  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    throw new Error('Only standard HTTP/HTTPS ports are allowed.');
  }
  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Local and internal hostnames are blocked.');
  }
  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('Private or loopback IP addresses are blocked.');
    }
    return parsed;
  }
  const records = await dns.lookup(host, { all: true });
  if (!records.length) {
    throw new Error('Could not resolve hostname.');
  }
  for (const record of records) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new Error('Target resolves to a restricted network address.');
    }
  }
  return parsed;
}

async function safeFetchText(
  targetUrl: string,
  allowedOrigin?: string
): Promise<{ ok: boolean; status: number; finalUrl: string; contentType: string; text: string }> {
  let currentUrl = targetUrl;
  for (let hop = 0; hop <= 3; hop++) {
    const validated = await assertPublicHttpUrl(currentUrl);
    if (allowedOrigin && validated.origin !== allowedOrigin) {
      throw new Error('Cross-origin redirect blocked for safety.');
    }
    const response = await fetch(validated.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml,text/plain;q=0.9,*/*;q=0.8',
      },
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        return { ok: false, status: response.status, finalUrl: validated.toString(), contentType: '', text: '' };
      }
      currentUrl = new URL(location, validated.toString()).toString();
      continue;
    }

    const contentType = response.headers.get('content-type') || '';
    const reader = response.body?.getReader();
    if (!reader) {
      return { ok: response.ok, status: response.status, finalUrl: validated.toString(), contentType, text: '' };
    }
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > MAX_RESPONSE_BYTES) {
          await reader.cancel();
          break;
        }
        chunks.push(value);
      }
    }
    const text = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
    return {
      ok: response.ok,
      status: response.status,
      finalUrl: validated.toString(),
      contentType,
      text,
    };
  }
  throw new Error('Too many redirects.');
}

interface RobotsRule {
  allow: boolean;
  pattern: string;
}

interface RobotsRules {
  status: 'checked' | 'not_found' | 'unreachable';
  rules: RobotsRule[];
  disallowedCount: number;
  sitemaps: string[];
}

function parseRobotsTxt(body: string, origin: string): { rules: RobotsRule[]; disallowedCount: number; sitemaps: string[] } {
  const lines = body.split(/\r?\n/);
  const rules: RobotsRule[] = [];
  const sitemaps: string[] = [];
  let disallowedCount = 0;
  let inWildcardGroup = false;
  let sawRuleInGroup = false;

  for (const rawLine of lines) {
    const line = rawLine.split('#')[0]?.trim() || '';
    if (!line) continue;
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const directive = line.slice(0, colonIdx).trim().toLowerCase();
    const value = line.slice(colonIdx + 1).trim();

    if (directive === 'user-agent') {
      if (sawRuleInGroup) {
        inWildcardGroup = false;
        sawRuleInGroup = false;
      }
      if (value === '*') {
        inWildcardGroup = true;
      }
    } else if ((directive === 'disallow' || directive === 'allow') && inWildcardGroup) {
      sawRuleInGroup = true;
      if (!value) continue;
      rules.push({ allow: directive === 'allow', pattern: value });
      if (directive === 'disallow') disallowedCount++;
    } else if (directive === 'sitemap' && value) {
      try {
        const sitemapUrl = new URL(value, origin);
        if (sitemapUrl.origin === origin) {
          sitemaps.push(sitemapUrl.toString());
        }
      } catch {
        // Ignore malformed sitemap directive
      }
    }
  }
  return { rules, disallowedCount, sitemaps };
}

function robotsPatternToRegex(pattern: string): RegExp {
  const hasEndAnchor = pattern.endsWith('$');
  const core = hasEndAnchor ? pattern.slice(0, -1) : pattern;
  const escaped = core
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  return new RegExp(`^${escaped}${hasEndAnchor ? '$' : ''}`);
}

function isDisallowedByRobots(urlStr: string, rules: RobotsRule[]): boolean {
  if (rules.length === 0) return false;
  try {
    const parsed = new URL(urlStr);
    const fullPath = parsed.pathname + parsed.search;

    let bestMatchLength = -1;
    let bestAllow = true;

    for (const rule of rules) {
      const regex = robotsPatternToRegex(rule.pattern);
      if (regex.test(fullPath)) {
        const specificity = rule.pattern.replace(/\*/g, '').length;
        if (specificity > bestMatchLength || (specificity === bestMatchLength && rule.allow)) {
          bestMatchLength = specificity;
          bestAllow = rule.allow;
        }
      }
    }
    return !bestAllow;
  } catch {
    return true;
  }
}

function extractLocUrlsFromXml(xml: string, origin: string): { urls: string[]; subSitemaps: string[] } {
  const $ = cheerio.load(xml, { xmlMode: true });
  const urls: string[] = [];
  const subSitemaps: string[] = [];

  $('sitemap > loc').each((_, el) => {
    const loc = $(el).text().trim();
    try {
      const parsed = new URL(loc, origin);
      if (parsed.origin === origin) subSitemaps.push(parsed.toString());
    } catch {
      // Ignore invalid URL
    }
  });

  $('url > loc').each((_, el) => {
    const loc = $(el).text().trim();
    try {
      const parsed = new URL(loc, origin);
      if (parsed.origin === origin) urls.push(parsed.toString());
    } catch {
      // Ignore invalid URL
    }
  });

  return { urls, subSitemaps };
}

function cleanText(input: string): string {
  return input.replace(/\s+/g, ' ').trim();
}

function normalizeUrlKey(urlStr: string): string {
  try {
    const u = new URL(urlStr);
    u.hash = '';
    const cleanedPath = u.pathname.replace(/\/+$/, '') || '/';
    return `${u.origin}${cleanedPath}${u.search}`;
  } catch {
    return urlStr;
  }
}

function flattenJsonLdNodes(parsed: unknown): Record<string, unknown>[] {
  const nodes: Record<string, unknown>[] = [];
  const visit = (item: unknown) => {
    if (!item || typeof item !== 'object') return;
    if (Array.isArray(item)) {
      item.forEach(visit);
      return;
    }
    const obj = item as Record<string, unknown>;
    if (Array.isArray(obj['@graph'])) {
      obj['@graph'].forEach(visit);
    }
    nodes.push(obj);
  };
  visit(parsed);
  return nodes;
}

function nodeHasProductType(node: Record<string, unknown>): boolean {
  const typeField = node['@type'];
  if (typeof typeField === 'string') {
    return typeField.toLowerCase().includes('product');
  }
  if (Array.isArray(typeField)) {
    return typeField.some((t) => typeof t === 'string' && t.toLowerCase().includes('product'));
  }
  return false;
}

function resolveHttpUrl(rawUrl: string, baseUrl: string): string {
  const trimmed = cleanText(rawUrl);
  if (!trimmed || /^(?:data:|blob:|javascript:|mailto:|tel:)/i.test(trimmed)) {
    return '';
  }
  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      return '';
    }
    return resolved.toString();
  } catch {
    return '';
  }
}

function extractJsonLdImageUrl(imageField: unknown, baseUrl: string): string {
  if (!imageField) return '';
  if (typeof imageField === 'string') {
    return resolveHttpUrl(imageField, baseUrl);
  }
  if (Array.isArray(imageField)) {
    for (const item of imageField) {
      const found = extractJsonLdImageUrl(item, baseUrl);
      if (found) return found;
    }
    return '';
  }
  if (typeof imageField === 'object') {
    const obj = imageField as Record<string, unknown>;
    const rawCandidate =
      (typeof obj.url === 'string' && obj.url) ||
      (typeof obj.contentUrl === 'string' && obj.contentUrl) ||
      (typeof obj.thumbnailUrl === 'string' && obj.thumbnailUrl) ||
      (typeof obj['@id'] === 'string' && /\.(png|jpe?g|webp|gif|avif)/i.test(obj['@id'])
        ? obj['@id']
        : '') ||
      '';
    return rawCandidate ? resolveHttpUrl(rawCandidate, baseUrl) : '';
  }
  return '';
}

function isLikelyNonProductImageUrl(urlStr: string): boolean {
  const lower = urlStr.toLowerCase();
  if (/\.svg(?:$|\?)/i.test(lower)) return true;
  if (
    /(?:^|\/|[-_])(logo|icon|favicon|sprite|badge|seal|visa|mastercard|amex|paypal|stripe|apple-pay|google-pay|spacer|pixel|blank|placeholder|avatar|spinner|loader)(?:[-_./?]|$)/i.test(
      lower
    )
  ) {
    return true;
  }
  return false;
}

function firstSrcFromSrcset(srcset: string | undefined): string {
  if (!srcset) return '';
  const firstEntry = srcset.split(',')[0]?.trim();
  if (!firstEntry) return '';
  return firstEntry.split(/\s+/)[0] || '';
}

function extractDomProductImageUrl($: cheerio.CheerioAPI, pageUrl: string): string {
  const selectorGroups = [
    '.woocommerce-product-gallery__image img, .woocommerce-product-gallery__wrapper img, .wp-post-image',
    '.product__media img, .product-media img, .product-gallery img, .product-single__photo img, .product-featured-img',
    '[class*="product-image"] img, [class*="product_image"] img, [data-product-featured-image]',
    'main img, article img, [role="main"] img, img',
  ];

  for (const selector of selectorGroups) {
    const elements = $(selector).toArray();
    for (const el of elements) {
      const node = $(el);
      const widthAttr = Number(node.attr('width') || 0);
      const heightAttr = Number(node.attr('height') || 0);
      if ((widthAttr > 0 && widthAttr <= 32) || (heightAttr > 0 && heightAttr <= 32)) {
        continue;
      }

      const candidates = [
        node.attr('data-large_image'),
        node.attr('data-zoom-image'),
        node.attr('data-src'),
        node.attr('data-lazy-src'),
        node.attr('data-original'),
        firstSrcFromSrcset(node.attr('data-srcset')),
        firstSrcFromSrcset(node.attr('srcset')),
        node.attr('src'),
      ];

      for (const raw of candidates) {
        if (!raw) continue;
        const resolved = resolveHttpUrl(raw, pageUrl);
        if (!resolved || isLikelyNonProductImageUrl(resolved)) continue;
        return resolved;
      }
    }
  }
  return '';
}

function extractEmbeddedShopifyMeta(html: string): {
  price?: string;
  currency?: string;
  vendor?: string;
  sku?: string;
  title?: string;
  image?: string;
} {
  const priceMatch = html.match(/"price"\s*:\s*\{\s*"amount"\s*:\s*(\d+(?:\.\d+)?)\s*,\s*"currencyCode"\s*:\s*"([A-Z]{3})"/);
  const vendorMatch = html.match(/"product"\s*:\s*\{[^}]*"vendor"\s*:\s*"([^"]+)"/);
  const skuMatch = html.match(/"sku"\s*:\s*"([^"]+)"/);
  const titleMatch = html.match(/"product"\s*:\s*\{\s*"title"\s*:\s*"([^"]+)"/);
  const featuredImageMatch = html.match(/"featured_image"\s*:\s*"([^"]+)"/);

  return {
    price: priceMatch ? Number(priceMatch[1]).toFixed(2) : undefined,
    currency: priceMatch ? priceMatch[2] : undefined,
    vendor: vendorMatch ? cleanText(vendorMatch[1]) : undefined,
    sku: skuMatch ? cleanText(skuMatch[1]) : undefined,
    title: titleMatch ? cleanText(titleMatch[1]) : undefined,
    image: featuredImageMatch ? featuredImageMatch[1].replace(/\\\//g, '/') : undefined,
  };
}

function extractCandidateFromHtml(html: string, pageUrl: string): ImportedCandidate {
  const $ = cheerio.load(html);
  const canonicalRaw = $('link[rel="canonical"]').attr('href') || pageUrl;
  let canonicalUrl = pageUrl;
  try {
    const resolved = new URL(canonicalRaw, pageUrl);
    if (resolved.origin === new URL(pageUrl).origin) {
      canonicalUrl = normalizeUrlKey(resolved.toString());
    }
  } catch {
    canonicalUrl = normalizeUrlKey(pageUrl);
  }

  let jsonLdProduct: Record<string, unknown> | null = null;
  $('script[type="application/ld+json"]').each((_, el) => {
    if (jsonLdProduct) return;
    const raw = $(el).contents().text();
    if (!raw.trim()) return;
    try {
      const parsed = JSON.parse(raw);
      const nodes = flattenJsonLdNodes(parsed);
      const found = nodes.find(nodeHasProductType);
      if (found) jsonLdProduct = found;
    } catch {
      // Ignore malformed JSON-LD block
    }
  });

  const ogTitle = cleanText($('meta[property="og:title"]').attr('content') || '');
  const ogDesc = cleanText($('meta[property="og:description"]').attr('content') || '');
  const ogType = cleanText($('meta[property="og:type"]').attr('content') || '').toLowerCase();
  const rawMetaImage =
    $('meta[property="og:image:secure_url"]').attr('content') ||
    $('meta[property="og:image:url"]').attr('content') ||
    $('meta[property="og:image"]').attr('content') ||
    $('meta[name="twitter:image"]').attr('content') ||
    $('meta[name="twitter:image:src"]').attr('content') ||
    $('link[rel="image_src"]').attr('href') ||
    '';
  const metaImage = resolveHttpUrl(rawMetaImage, pageUrl);
  const ogPrice = cleanText(
    $('meta[property="product:price:amount"]').attr('content') ||
      $('meta[property="og:price:amount"]').attr('content') ||
      ''
  );
  const ogCurrency = cleanText(
    $('meta[property="product:price:currency"]').attr('content') ||
      $('meta[property="og:price:currency"]').attr('content') ||
      ''
  );
  const metaDesc = cleanText($('meta[name="description"]').attr('content') || '');
  const h1Text = cleanText($('h1').first().text() || '');
  const titleText = cleanText($('title').first().text() || '');
  const isProductUrl = /\/(product|products|shop|item|store)\//i.test(pageUrl);
  const shopifyMeta = isProductUrl ? extractEmbeddedShopifyMeta(html) : {};

  let name = '';
  let description = '';
  let price = '';
  let currency = '';
  let sku = '';
  let type = '';
  let imageUrl = metaImage || (shopifyMeta.image ? resolveHttpUrl(shopifyMeta.image, pageUrl) : '');
  let availability = '';
  let extractionMethod: ImportedCandidate['extractionMethod'] = 'html-meta';
  let isLikelyProduct = false;

  if (jsonLdProduct) {
    extractionMethod = 'json-ld';
    isLikelyProduct = true;
    const p = jsonLdProduct as Record<string, unknown>;
    name = cleanText(String(p.name || ogTitle || h1Text || titleText));
    description = cleanText(String(p.description || ogDesc || metaDesc));
    sku = cleanText(String(p.sku || p.productID || ''));
    type = cleanText(String(p.category || ''));

    const jsonLdImage = extractJsonLdImageUrl(p.image, pageUrl);
    if (jsonLdImage) {
      imageUrl = jsonLdImage;
    }

    const offersRaw = Array.isArray(p.offers) ? p.offers[0] : p.offers;
    if (offersRaw && typeof offersRaw === 'object') {
      const offer = offersRaw as Record<string, unknown>;
      if (offer.price !== undefined && offer.price !== null) {
        price = cleanText(String(offer.price));
      } else if (offer.lowPrice !== undefined && offer.lowPrice !== null) {
        price = cleanText(String(offer.lowPrice));
      }
      currency = cleanText(String(offer.priceCurrency || ogCurrency || ''));
      availability = cleanText(String(offer.availability || '')).split('/').pop() || '';
    }
  } else if (ogTitle || ogDesc || ogType.includes('product') || ogPrice) {
    extractionMethod = 'open-graph';
    name = h1Text || ogTitle || shopifyMeta.title || titleText;
    description = ogDesc || metaDesc;
    price = ogPrice || shopifyMeta.price || '';
    currency = ogCurrency || shopifyMeta.currency || '';
    sku = shopifyMeta.sku || '';
    type = shopifyMeta.vendor || '';
    isLikelyProduct =
      ogType.includes('product') || Boolean(ogPrice) || Boolean(shopifyMeta.price) || isProductUrl;
  } else {
    extractionMethod = 'html-meta';
    name = h1Text || shopifyMeta.title || titleText || pageUrl;
    description = metaDesc;
    price = shopifyMeta.price || '';
    currency = shopifyMeta.currency || '';
    sku = shopifyMeta.sku || '';
    type = shopifyMeta.vendor || '';
    isLikelyProduct = isProductUrl;
  }

  if (!imageUrl || isLikelyNonProductImageUrl(imageUrl)) {
    const domImage = extractDomProductImageUrl($, pageUrl);
    if (domImage) {
      imageUrl = domImage;
    }
  }

  if (!price && isLikelyProduct) {
    const priceMatch = $('body')
      .text()
      .match(/(?:CAD|USD|CA\$|US\$|\$)\s?\d{1,4}(?:[.,]\d{2})?/);
    if (priceMatch) {
      price = cleanText(priceMatch[0]);
    }
  }

  if (!type) {
    type = isLikelyProduct ? 'Imported product' : 'Website page';
  }

  const formattedPrice = price
    ? currency && !price.toUpperCase().includes(currency.toUpperCase())
      ? `${currency} ${price}`
      : price
    : '';

  const factsDraft = description
    ? description.slice(0, 600)
    : 'No structured product summary found on this page. Add verified label facts manually before marketing.';

  const fingerprintSource = JSON.stringify({
    name,
    formattedPrice,
    factsDraft,
    sku,
    availability,
  });
  const fingerprint = crypto.createHash('sha256').update(fingerprintSource).digest('hex').slice(0, 16);

  return {
    url: pageUrl,
    canonicalUrl,
    name: name || 'Untitled page',
    price: formattedPrice,
    currency,
    sku,
    type,
    factsDraft,
    imageUrl,
    extractionMethod,
    isLikelyProduct,
    fingerprint,
    availability,
  };
}

function prioritizeProductLinks(links: string[]): string[] {
  const scoreLink = (urlStr: string): number => {
    const lower = urlStr.toLowerCase();
    if (/\/(product|products|item)\/[^/?#]+/.test(lower)) return 6;
    if (/\/(shop|store)\/[^/?#]+/.test(lower)) return 4;
    if (/\/(collection|collections)\//.test(lower)) return 2;
    if (/(cart|checkout|account|login|register|privacy|terms|contact|policies|wp-json)/.test(lower)) return -5;
    if (/\.(jpg|jpeg|png|webp|gif|svg|pdf|css|js|xml|zip)$/i.test(lower)) return -10;
    return 1;
  };
  return [...links]
    .filter((u) => scoreLink(u) > 0)
    .sort((a, b) => scoreLink(b) - scoreLink(a));
}

async function runSmartImportScan(rawUrl: string, maxPages: number) {
  const parsedStart = await assertPublicHttpUrl(rawUrl);
  const origin = parsedStart.origin;
  const normalizedStartUrl = normalizeUrlKey(parsedStart.toString());

  // 1. Check robots.txt
  const robots: RobotsRules = {
    status: 'not_found',
    rules: [],
    disallowedCount: 0,
    sitemaps: [],
  };
  try {
    const robotsRes = await safeFetchText(`${origin}/robots.txt`, origin);
    if (robotsRes.ok && robotsRes.text) {
      const parsedRobots = parseRobotsTxt(robotsRes.text, origin);
      robots.status = 'checked';
      robots.rules = parsedRobots.rules;
      robots.disallowedCount = parsedRobots.disallowedCount;
      robots.sitemaps = parsedRobots.sitemaps;
    } else if (robotsRes.status === 404) {
      robots.status = 'not_found';
    } else {
      robots.status = 'unreachable';
    }
  } catch {
    robots.status = 'unreachable';
  }

  // 2. Discover URLs via sitemaps
  const sitemapCandidates = Array.from(
    new Set([
      ...robots.sitemaps,
      `${origin}/sitemap.xml`,
      `${origin}/sitemap_products_1.xml`,
      `${origin}/product-sitemap.xml`,
    ])
  );
  const discoveredFromSitemap: string[] = [];
  const visitedSitemaps = new Set<string>();

  for (const smUrl of sitemapCandidates.slice(0, 6)) {
    if (visitedSitemaps.has(smUrl)) continue;
    visitedSitemaps.add(smUrl);
    try {
      const smRes = await safeFetchText(smUrl, origin);
      if (!smRes.ok || !smRes.text.includes('<')) continue;
      const { urls, subSitemaps } = extractLocUrlsFromXml(smRes.text, origin);
      discoveredFromSitemap.push(...urls);
      for (const childSm of subSitemaps.slice(0, 3)) {
        if (visitedSitemaps.has(childSm)) continue;
        visitedSitemaps.add(childSm);
        try {
          const childRes = await safeFetchText(childSm, origin);
          if (childRes.ok) {
            const childParsed = extractLocUrlsFromXml(childRes.text, origin);
            discoveredFromSitemap.push(...childParsed.urls);
          }
        } catch {
          // Skip failing child sitemap
        }
      }
    } catch {
      // Sitemap optional
    }
  }

  // 3. Always fetch start URL to discover same-origin links
  const errors: ScanErrorItem[] = [];
  const queue: string[] = [normalizedStartUrl];
  const queuedSet = new Set<string>([normalizedStartUrl]);

  for (const u of prioritizeProductLinks(discoveredFromSitemap)) {
    const norm = normalizeUrlKey(u);
    if (!queuedSet.has(norm)) {
      queuedSet.add(norm);
      queue.push(norm);
    }
  }

  const candidates: ImportedCandidate[] = [];
  const seenCanonicals = new Set<string>();
  let pagesScanned = 0;
  let skippedByRobots = 0;

  while (queue.length > 0 && pagesScanned < maxPages) {
    const nextUrl = queue.shift()!;
    if (isDisallowedByRobots(nextUrl, robots.rules)) {
      skippedByRobots++;
      continue;
    }

    try {
      const pageRes = await safeFetchText(nextUrl, origin);
      if (!pageRes.ok) {
        errors.push({ url: nextUrl, reason: `HTTP ${pageRes.status}` });
        continue;
      }
      if (!pageRes.contentType.toLowerCase().includes('html') && !pageRes.text.includes('<html')) {
        continue;
      }
      pagesScanned++;

      const candidate = extractCandidateFromHtml(pageRes.text, pageRes.finalUrl);
      if (!seenCanonicals.has(candidate.canonicalUrl)) {
        seenCanonicals.add(candidate.canonicalUrl);
        candidates.push(candidate);
      }

      // Extract additional same-origin links from the first few scanned pages
      if (pagesScanned <= 4) {
        const $ = cheerio.load(pageRes.text);
        const foundLinks: string[] = [];
        $('a[href]').each((_, el) => {
          const href = $(el).attr('href');
          if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return;
          try {
            const resolved = new URL(href, pageRes.finalUrl);
            if (resolved.origin === origin) {
              foundLinks.push(normalizeUrlKey(resolved.toString()));
            }
          } catch {
            // Ignore malformed href
          }
        });
        for (const link of prioritizeProductLinks(foundLinks)) {
          if (!queuedSet.has(link) && queuedSet.size < maxPages * 4) {
            queuedSet.add(link);
            queue.push(link);
          }
        }
      }
    } catch (err) {
      errors.push({
        url: nextUrl,
        reason: err instanceof Error ? err.message : 'Fetch failed',
      });
    }
  }

  // Sort likely products first
  candidates.sort((a, b) => Number(b.isLikelyProduct) - Number(a.isLikelyProduct));

  return {
    origin,
    normalizedStartUrl,
    robotsStatus: robots.status,
    robotsDisallowedCount: robots.disallowedCount,
    sitemapUrlsFound: discoveredFromSitemap.length,
    pagesScanned,
    skippedByRobots,
    candidates,
    errors: errors.slice(0, 10),
    scannedAt: new Date().toISOString(),
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '6mb' }));
  app.use('/api', (req: Request, res: Response, next) => {
    if (req.path === '/track') {
      next();
      return;
    }
    applySyncCors(req, res);
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use((_req: Request, res: Response, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(
    [
      '/api/importer',
      '/api/agent',
      '/api/voice',
      '/api/trends',
      '/api/media',
      '/api/tracker',
      '/api/lead-pages',
      '/api/leads',
      '/api/storage',
    ],
    requireOwner
  );

  app.get('/api/storage/status', (_req: Request, res: Response) => {
    res.json(getStorageStatus());
  });

  app.post('/api/lead-pages/preview-token', (req: Request, res: Response) => {
    const slug = String((req.body as Record<string, unknown>)?.slug || '')
      .trim()
      .toLowerCase();
    if (!/^[a-z0-9-]{1,80}$/.test(slug)) {
      res.status(400).json({ error: 'Invalid page slug.' });
      return;
    }
    res.json({ token: issuePreviewToken(slug) });
  });

  app.post('/api/importer/scan', async (req: Request, res: Response) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const requestedMax = Number(req.body?.maxPages);
    const maxPages = Number.isFinite(requestedMax)
      ? Math.min(25, Math.max(1, Math.floor(requestedMax)))
      : 15;

    if (!rawUrl) {
      res.status(400).json({ error: 'Please provide a website URL to scan.' });
      return;
    }

    const normalizedInput = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
    try {
      const result = await runSmartImportScan(normalizedInput, maxPages);
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to scan target website.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/agent/draft', async (req: Request, res: Response) => {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      res.status(500).json({
        error:
          'GEMINI_API_KEY is not configured on the server. Add your key in Settings > Secrets, or switch to Offline template mode.',
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const business = (body.business || {}) as Record<string, unknown>;
    const product = (body.product || {}) as Record<string, unknown>;
    const trend =
      body.trend && typeof body.trend === 'object'
        ? (body.trend as Record<string, unknown>)
        : null;

    const businessName = cleanText(String(business.name || 'Your brand')).slice(0, 120);
    const businessMarket = cleanText(String(business.market || '')).slice(0, 80);
    const businessCategory = cleanText(String(business.category || '')).slice(0, 80);
    const businessAudience = cleanText(String(business.audience || '')).slice(0, 300);

    const productName = cleanText(String(product.name || '')).slice(0, 160);
    const productType = cleanText(String(product.type || 'Product')).slice(0, 100);
    const productPrice = cleanText(String(product.price || '')).slice(0, 40);
    const productFacts = cleanText(String(product.facts || '')).slice(0, 2000);
    const verifiedPoints = Array.isArray(product.verifiedPoints)
      ? product.verifiedPoints.map((pt) => cleanText(String(pt))).filter(Boolean).slice(0, 15)
      : [];
    const productLimits = cleanText(String(product.limits || '')).slice(0, 800);
    const requiredDisclaimers = cleanText(String(product.requiredDisclaimers || '')).slice(0, 500);
    const audienceNotes = cleanText(String(product.audienceNotes || '')).slice(0, 600);
    const approvedForMarketing = Boolean(product.approvedForMarketing);
    const approvedOnly = Boolean(body.approvedOnly);
    const draftLanguage = resolveDraftLanguage(body.language);

    if (!productName) {
      res.status(400).json({ error: 'Select a product before asking the Marketing Agent.' });
      return;
    }

    if (approvedOnly && !approvedForMarketing) {
      res.status(400).json({
        error:
          'Approved-products-only guardrail is enabled, and this product is not yet marked Approved for marketing in Business & products.',
      });
      return;
    }

    if (!productFacts && verifiedPoints.length === 0) {
      res.status(400).json({
        error:
          'Add at least one verified product fact before generating with the Marketing Agent.',
      });
      return;
    }

    const goal = cleanText(String(body.goal || 'Build awareness')).slice(0, 80);
    const format = cleanText(String(body.format || 'Myth vs fact')).slice(0, 80);
    const platform = cleanText(String(body.platform || 'Multi-platform / Any')).slice(0, 80);
    const cta = cleanText(String(body.cta || 'Learn more at our website')).slice(0, 140);
    const destinationUrl = cleanText(String(body.destinationUrl || '')).slice(0, 300);
    const includeDisclosure = Boolean(body.includeDisclosure);
    const customInstructions = cleanText(String(body.customInstructions || '')).slice(0, 400);
    const learningInsights = Array.isArray(body.learningInsights)
      ? body.learningInsights.map((item) => cleanText(String(item))).filter(Boolean).slice(0, 6)
      : [];

    const workspaceContext = [
      '=== VERIFIED WORKSPACE CONTEXT (GROUNDING DATA ONLY) ===',
      `Brand: ${businessName}`,
      businessCategory ? `Category: ${businessCategory}` : '',
      businessMarket ? `Market: ${businessMarket}` : '',
      businessAudience ? `Target audience: ${businessAudience}` : '',
      '',
      '=== VERIFIED PRODUCT RECORD ===',
      `Product name: ${productName}`,
      `Type: ${productType}`,
      productPrice ? `Price: ${productPrice}` : '',
      `Approved for marketing status: ${approvedForMarketing ? 'Approved' : 'Draft / unapproved'}`,
      `Verified summary facts: ${productFacts || '(See verified points below)'}`,
      verifiedPoints.length > 0
        ? `Verified talking points:\n${verifiedPoints.map((pt, i) => `${i + 1}. ${pt}`).join('\n')}`
        : '',
      audienceNotes ? `Product audience notes: ${audienceNotes}` : '',
      productLimits
        ? `STRICT CLAIM RESTRICTIONS (DO NOT VIOLATE): ${productLimits}`
        : 'STRICT CLAIM RESTRICTIONS: No medical, disease-cure, treatment, prevention, or diagnostic claims.',
      requiredDisclaimers
        ? `REQUIRED PRODUCT DISCLAIMER (MUST APPEAR IN CAPTION): ${requiredDisclaimers}`
        : '',
      '',
      trend
        ? [
            '=== LINKED OBSERVATION / OPPORTUNITY ===',
            `Observation: ${cleanText(String(trend.name || ''))}`,
            trend.observationType ? `Type: ${cleanText(String(trend.observationType))}` : '',
            trend.market ? `Market: ${cleanText(String(trend.market))}` : '',
            trend.fit ? `Why it matters: ${cleanText(String(trend.fit))}` : '',
          ]
            .filter(Boolean)
            .join('\n')
        : '=== LINKED OBSERVATION ===\nNone selected — focus on honest product education.',
      '',
      learningInsights.length > 0
        ? [
            '=== PAST CAMPAIGN LEARNING LOOP (USE TO IMPROVE HOOK & PACING) ===',
            ...learningInsights.map((line) => `- ${line}`),
          ].join('\n')
        : '',
      '',
      '=== CAMPAIGN BRIEF ===',
      `Target platform / channel: ${platform}`,
      `Campaign objective: ${goal}`,
      `Content format: ${format}`,
      `Call to action: ${cta}`,
      destinationUrl ? `Destination URL: ${destinationUrl}` : 'Destination URL: (none provided)',
      `Include affiliate commission disclosure: ${includeDisclosure ? 'YES — must include clear affiliate disclosure in caption and #Affiliate in hashtags' : 'NO'}`,
      customInstructions ? `Owner creative direction: ${customInstructions}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const systemInstruction = [
      'You are TrendPilot Marketing Agent, a careful, truthful marketing copywriter for small product businesses.',
      'NON-NEGOTIABLE RULES:',
      '1. PRODUCT-TRUTH FIRST: Ground every factual statement, ingredient, and benefit strictly in the VERIFIED WORKSPACE CONTEXT and VERIFIED PRODUCT RECORD provided by the user. Never invent ingredients, lab results, certifications, clinical studies, guarantees, customer testimonials, or pricing not explicitly given—and never copy ingredients, claims, or brand names mentioned only in a scraped social post or competitor observation unless they are explicitly in VERIFIED PRODUCT RECORD.',
      '2. NO UNSUPPORTED HEALTH OR MEDICAL CLAIMS: Never claim or imply that a product cures, treats, prevents, reverses, mitigates, or diagnoses any disease or condition (such as cavities or illness). Never use prohibited words like "cure", "treat", "prevent", "reverse cavities", "diagnose", "miracle", "guarantee", or "100% effective/safe", even if they appear in a hashtag or observation.',
      '3. OBEY PRODUCT RESTRICTIONS: Strictly respect every phrase or boundary listed under STRICT CLAIM RESTRICTIONS.',
      '4. REQUIRED DISCLOSURES & LINKS: If REQUIRED PRODUCT DISCLAIMER is present, include it verbatim or clearly intact in the caption. If affiliate disclosure is YES, include a clear affiliate commission disclosure in the caption and #Affiliate in hashtags. If Destination URL is provided, include it in the script CALL TO ACTION and caption.',
      '5. ORIGINAL & PRACTICAL FORMAT: Treat LINKED OBSERVATION / OPPORTUNITY strictly as topic/angle inspiration—never copy third-party post quotes verbatim, never include competitor brand names or @handles/@mentions (such as @OtherBrand), and write fresh copy in the owner’s voice. In script, structure sections clearly as OPENING HOOK, MAIN POINTS, CONTEXT, and CALL TO ACTION. If LINKED OBSERVATION / OPPORTUNITY contains a clean target search keyword, title idea, or compliant #hashtags, weave the topic naturally and keep only safe, relevant #hashtags.',
      '6. TRANSPARENCY: In factsUsed, list only the exact provided facts or talking points you used. In selfCheckNotes, give 1–3 brief, practical compliance reminders for the owner reviewing this draft.',
      ...(draftLanguage ? [draftLanguage.rule] : []),
    ].join('\n');

    const modelName = 'gemini-4-hydrogen';

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const response = await ai.models.generateContent({
        model: modelName,
        contents: workspaceContext,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              conceptSummary: {
                type: Type.STRING,
                description:
                  '1 to 2 sentence summary explaining the grounded campaign angle tying verified product facts to the audience or observation.',
              },
              hook: {
                type: Type.STRING,
                description: 'Opening 3-second hook matching the requested video format.',
              },
              script: {
                type: Type.STRING,
                description:
                  'Complete video script with clear sections: OPENING HOOK, MAIN POINTS, CONTEXT, CALL TO ACTION.',
              },
              caption: {
                type: Type.STRING,
                description:
                  'Social caption with CTA, destination URL if provided, required product disclaimer if provided, and affiliate disclosure if requested.',
              },
              hashtags: {
                type: Type.STRING,
                description: 'Space-separated relevant hashtags, including #Affiliate if requested.',
              },
              factsUsed: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'List of verified facts or talking points referenced in the draft.',
              },
              selfCheckNotes: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description:
                  'Short owner review reminders checking claim safety, disclosures, and factual accuracy.',
              },
            },
            required: [
              'conceptSummary',
              'hook',
              'script',
              'caption',
              'hashtags',
              'factsUsed',
              'selfCheckNotes',
            ],
          },
        },
      });

      const rawText = response.text;
      if (!rawText) {
        res.status(502).json({ error: 'The Marketing Agent returned an empty response. Please try again.' });
        return;
      }

      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      res.json({
        conceptSummary: String(parsed.conceptSummary || '').trim(),
        hook: String(parsed.hook || '').trim(),
        script: String(parsed.script || '').trim(),
        caption: String(parsed.caption || '').trim(),
        hashtags: String(parsed.hashtags || '').trim(),
        factsUsed: Array.isArray(parsed.factsUsed)
          ? parsed.factsUsed.map((x) => String(x).trim()).filter(Boolean)
          : [],
        selfCheckNotes: Array.isArray(parsed.selfCheckNotes)
          ? parsed.selfCheckNotes.map((x) => String(x).trim()).filter(Boolean)
          : [],
        model: modelName,
      });
    } catch (err) {
      const status =
        typeof (err as { status?: unknown })?.status === 'number'
          ? (err as { status: number }).status
          : 500;
      const rawMessage = err instanceof Error ? err.message : 'Marketing Agent generation failed.';

      if (status === 401 || status === 403) {
        res.status(403).json({
          error:
            'Gemini API rejected the configured GEMINI_API_KEY. Verify your key in Settings > Secrets.',
        });
        return;
      }
      if (status === 429) {
        res.status(429).json({
          error:
            'Gemini API rate limit reached. Wait a moment and try again, or switch to Offline template mode.',
        });
        return;
      }
      res.status(500).json({ error: rawMessage });
    }
  });

  app.post('/api/voice/transcribe', async (req: Request, res: Response) => {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      res.status(500).json({
        error:
          'GEMINI_API_KEY is not configured for audio transcription. Switch speech input to Browser mic or configure GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim() : 'audio/webm';

    if (!audioBase64) {
      res.status(400).json({ error: 'No audio recording was received.' });
      return;
    }

    const allowedAudioMimes = new Set([
      'audio/webm',
      'audio/mp4',
      'audio/mpeg',
      'audio/mp3',
      'audio/wav',
      'audio/ogg',
      'audio/aac',
    ]);
    const baseMime = mimeType.split(';')[0].trim().toLowerCase();
    const safeMime = allowedAudioMimes.has(baseMime) ? baseMime : 'audio/webm';

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const response = await ai.models.generateContent({
        model: 'gemini-3.5-transcribe',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: safeMime,
                data: audioBase64,
              },
            },
            {
              text: 'Transcribe the user voice command accurately in plain text. Return only the spoken words.',
            },
          ],
        },
      });

      const transcript = (response.text || '').trim();
      if (!transcript) {
        res.status(422).json({ error: 'Could not hear clear speech in the recording. Try again.' });
        return;
      }

      res.json({ transcript });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Audio transcription failed.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/voice/command', async (req: Request, res: Response) => {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      res.status(500).json({
        error:
          'GEMINI_API_KEY is not configured on the server. Add your key in Settings > Secrets to use AI voice commands.',
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const transcript = cleanText(String(body.transcript || '')).slice(0, 800);
    const workspace = (body.workspace || {}) as Record<string, unknown>;

    if (!transcript) {
      res.status(400).json({ error: 'Please provide a voice transcript or command.' });
      return;
    }

    const products = Array.isArray(workspace.products) ? workspace.products.slice(0, 25) : [];
    const trends = Array.isArray(workspace.trends) ? workspace.trends.slice(0, 15) : [];
    const learningRecommendations = Array.isArray(workspace.learningRecommendations)
      ? workspace.learningRecommendations.slice(0, 5)
      : [];

    const contextText = [
      '=== OWNER WORKSPACE SNAPSHOT ===',
      `Business: ${cleanText(String(workspace.businessName || 'Your business'))}`,
      `Market: ${cleanText(String(workspace.market || 'Local'))}`,
      `Pending approval drafts: ${Number(workspace.pendingApprovals) || 0}`,
      `Approved drafts: ${Number(workspace.approvedDrafts) || 0}`,
      `Logged outcomes: ${Number(workspace.loggedResults) || 0}`,
      '',
      'Products in catalogue:',
      products.length > 0
        ? products
            .map(
              (p: unknown) => {
                const item = p as Record<string, unknown>;
                return `- ID ${item.id}: ${cleanText(String(item.name || ''))} | Approved: ${Boolean(item.approvedForMarketing)} | Facts: ${cleanText(String(item.facts || '')).slice(0, 180)} | Limits: ${cleanText(String(item.limits || '')).slice(0, 120)}`;
              }
            )
            .join('\n')
        : '(No products saved yet)',
      '',
      trends.length > 0
        ? `Recent observations:\n${trends
            .map((t: unknown) => {
              const item = t as Record<string, unknown>;
              return `- ID ${item.id}: ${cleanText(String(item.name || ''))} (${cleanText(String(item.observationType || 'trend'))})`;
            })
            .join('\n')}`
        : 'Recent observations: (none yet)',
      '',
      learningRecommendations.length > 0
        ? `Learning loop insights:\n${learningRecommendations.map((r) => `- ${cleanText(String(r))}`).join('\n')}`
        : '',
      '',
      `=== USER SPOKEN REQUEST ===\n"${transcript}"`,
    ]
      .filter(Boolean)
      .join('\n');

    const systemInstruction = [
      'You are the TrendPilot Voice Operator assisting a small product business owner.',
      'Be concise, spoken-friendly (1 to 3 short clear sentences for spokenResponse, no markdown bullets or symbols), and strictly grounded in the provided OWNER WORKSPACE SNAPSHOT.',
      'Never invent product facts, health claims, or metrics not in the snapshot.',
      'Choose the best actionType:',
      '- "answer": user is asking a question about products, approvals, opportunities, or performance results.',
      '- "navigate": user wants to open a page (targetSection: home, business, importer, trends, studio, approval, or results).',
      '- "stage_campaign": user wants to create or draft a campaign/video/script/caption for a product (set suggestedProductId if matched from catalogue, suggestedFormat from ["Myth vs fact","3-second curiosity hook","Problem / solution","Behind the scenes","Product demonstration","FAQ / answer a comment","Trend adaptation"], suggestedGoal, and suggestedDirection).',
      '- "stage_trend": user is capturing a new trend, competitor angle, or customer question (set trendTitle, trendType from ["trend","competitor","customer_question","seasonal"], trendFit, and suggestedProductId if matched).',
      'Always respect product-truth first and never make medical claims in spokenResponse.',
    ].join('\n');

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: contextText,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              spokenResponse: {
                type: Type.STRING,
                description: 'Natural 1 to 3 sentence spoken answer ready for text-to-speech.',
              },
              actionType: {
                type: Type.STRING,
                description: 'One of: answer, navigate, stage_campaign, stage_trend',
              },
              targetSection: {
                type: Type.STRING,
                description:
                  'Target page when navigating or staging: home, business, importer, trends, studio, approval, results',
              },
              suggestedProductId: {
                type: Type.NUMBER,
                description: 'Matched product ID from catalogue if relevant, or 0.',
              },
              suggestedFormat: {
                type: Type.STRING,
                description: 'Suggested campaign format if staging a campaign.',
              },
              suggestedGoal: {
                type: Type.STRING,
                description: 'Suggested campaign goal if staging a campaign.',
              },
              suggestedDirection: {
                type: Type.STRING,
                description: 'Creative direction summary extracted from the voice prompt.',
              },
              trendTitle: {
                type: Type.STRING,
                description: 'Observation title if staging a trend/customer question.',
              },
              trendType: {
                type: Type.STRING,
                description: 'Observation type: trend, competitor, customer_question, or seasonal.',
              },
              trendFit: {
                type: Type.STRING,
                description: 'Short explanation of why this observation matters.',
              },
            },
            required: ['spokenResponse', 'actionType'],
          },
        },
      });

      const rawText = response.text;
      if (!rawText) {
        res.status(502).json({ error: 'Voice operator returned an empty response.' });
        return;
      }

      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      res.json({
        spokenResponse: String(parsed.spokenResponse || '').trim(),
        actionType: String(parsed.actionType || 'answer'),
        targetSection: parsed.targetSection ? String(parsed.targetSection) : undefined,
        suggestedProductId:
          typeof parsed.suggestedProductId === 'number' && parsed.suggestedProductId > 0
            ? parsed.suggestedProductId
            : undefined,
        suggestedFormat: parsed.suggestedFormat ? String(parsed.suggestedFormat) : undefined,
        suggestedGoal: parsed.suggestedGoal ? String(parsed.suggestedGoal) : undefined,
        suggestedDirection: parsed.suggestedDirection
          ? String(parsed.suggestedDirection)
          : undefined,
        trendTitle: parsed.trendTitle ? String(parsed.trendTitle) : undefined,
        trendType: parsed.trendType ? String(parsed.trendType) : undefined,
        trendFit: parsed.trendFit ? String(parsed.trendFit) : undefined,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Voice command processing failed.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/voice/speak', async (req: Request, res: Response) => {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      res.status(500).json({
        error:
          'GEMINI_API_KEY is not configured for Gemini speech synthesis. Switch to Device voice or configure GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const text = cleanText(String(body.text || '')).slice(0, 1800);
    const requestedVoice = cleanText(String(body.voiceName || 'Kore'));
    const allowedVoices = new Set(['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr']);
    const voiceName = allowedVoices.has(requestedVoice) ? requestedVoice : 'Kore';

    if (!text) {
      res.status(400).json({ error: 'Provide text to speak.' });
      return;
    }

    try {
      const response = await ttsAi.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text,
                speechMetadata: {
                  style: 'Clear, helpful, conversational assistant',
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName },
            },
          },
        },
      });

      const base64Audio =
        response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) {
        res.status(502).json({ error: 'Speech synthesis returned no audio data.' });
        return;
      }

      res.json({
        audioBase64: base64Audio,
        mimeType: 'audio/wav',
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Speech synthesis failed.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/trends/scan-web', async (req: Request, res: Response) => {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      res.status(500).json({
        error:
          'GEMINI_API_KEY is not configured on the server. Add your key in Settings > Secrets, or use the Public Feeds / Bulk Paste tabs.',
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const query = cleanText(String(body.query || '')).slice(0, 200);
    const market = cleanText(String(body.market || 'Global')).slice(0, 80);
    const businessCategory = cleanText(String(body.category || '')).slice(0, 100);
    const productNames = Array.isArray(body.productNames)
      ? body.productNames.map((p) => cleanText(String(p))).filter(Boolean).slice(0, 8)
      : [];

    if (!query) {
      res.status(400).json({ error: 'Enter a niche, hashtag topic, or question to scan.' });
      return;
    }

    const prompt = [
      `Research live public trends, rising hashtags, short-form video formats, and common shopper questions for this query:`,
      `Query: "${query}"`,
      `Target market: ${market}`,
      businessCategory ? `Category: ${businessCategory}` : '',
      productNames.length > 0 ? `Relevant store products: ${productNames.join(', ')}` : '',
      '',
      'Return ONLY a JSON array (no markdown outside the JSON) of 5 to 8 concrete, current observations grounded in your web search results. Each item must have:',
      '- "name": concise trend, hashtag, or customer question title (e.g. "#HandmadeGifts — Holiday gift ideas" or "How to care for a leather wallet")',
      '- "observationType": one of "trend", "competitor", "customer_question", "seasonal"',
      '- "suggestedFormat": one of "Myth vs fact", "3-second curiosity hook", "Problem / solution", "Behind the scenes", "Product demonstration", "FAQ / answer a comment", "Trend adaptation"',
      '- "hashtags": array of 2 to 5 relevant hashtags found or associated with this topic (with #)',
      '- "fit": 1 to 2 sentence explanation of why this matters for a product business, without making medical or disease-cure claims',
      '- "sourceUrl": direct public web URL from your search results if available, else empty string',
      '- "sourceTitle": short source name',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }],
        },
      });

      const rawText = (response.text || '').trim();
      const rawChunks =
        response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
      const groundingSources = rawChunks
        .map((chunk) => {
          const web = (chunk as { web?: { uri?: string; title?: string } })?.web;
          if (!web?.uri) return null;
          return {
            url: web.uri,
            title: cleanText(web.title || web.uri),
          };
        })
        .filter((s): s is { url: string; title: string } => Boolean(s));

      let parsedItems: Array<Record<string, unknown>> = [];
      const jsonMatch = rawText.match(/\[[\s\S]*\]/);
      if (jsonMatch) {
        try {
          const parsed = JSON.parse(jsonMatch[0]);
          if (Array.isArray(parsed)) {
            parsedItems = parsed.filter((x) => x && typeof x === 'object');
          }
        } catch {
          // Fall back below if JSON block was malformed
        }
      }

      if (parsedItems.length === 0 && rawText) {
        const lines = rawText
          .split(/\r?\n/)
          .map((l) => l.replace(/^[-*\d.)\s]+/, '').trim())
          .filter((l) => l.length > 12)
          .slice(0, 6);
        parsedItems = lines.map((line) => ({
          name: line.slice(0, 120),
          observationType: 'trend',
          suggestedFormat: 'Trend adaptation',
          hashtags: [],
          fit: line,
          sourceUrl: '',
          sourceTitle: 'Google Search',
        }));
      }

      const validTypes = new Set(['trend', 'competitor', 'customer_question', 'seasonal']);
      const candidates = parsedItems.map((item, idx) => {
        const fallbackSource = groundingSources[idx % Math.max(1, groundingSources.length)];
        const rawType = String(item.observationType || 'trend');
        const hashtags = Array.isArray(item.hashtags)
          ? item.hashtags
              .map((h) => cleanText(String(h)))
              .filter(Boolean)
              .map((h) => (h.startsWith('#') ? h : `#${h}`))
              .slice(0, 6)
          : [];
        const rawSourceUrl = cleanText(String(item.sourceUrl || ''));
        const safeUrl = /^https?:\/\//i.test(rawSourceUrl)
          ? rawSourceUrl
          : fallbackSource?.url || '';
        return {
          name: cleanText(String(item.name || '')).slice(0, 160),
          observationType: validTypes.has(rawType) ? rawType : 'trend',
          suggestedFormat: cleanText(String(item.suggestedFormat || 'Trend adaptation')),
          hashtags,
          fit: cleanText(String(item.fit || '')).slice(0, 320),
          sourceUrl: safeUrl,
          sourceTitle:
            cleanText(String(item.sourceTitle || '')) || fallbackSource?.title || 'Web search',
          market,
        };
      }).filter((c) => Boolean(c.name));

      res.json({
        query,
        market,
        candidates,
        groundingSources: groundingSources.slice(0, 10),
        scannedAt: new Date().toISOString(),
      });
    } catch (err) {
      const status =
        typeof (err as { status?: unknown })?.status === 'number'
          ? (err as { status: number }).status
          : 500;
      const rawMessage = err instanceof Error ? err.message : 'Live web trend scan failed.';
      if (status === 429 || rawMessage.includes('RESOURCE_EXHAUSTED') || rawMessage.includes('429')) {
        res.status(429).json({
          error:
            'Google Search grounding quota reached right now. Wait a moment and retry, or use the Public Feeds or Bulk Paste tabs.',
        });
        return;
      }
      if (status === 401 || status === 403) {
        res.status(403).json({
          error: 'Gemini API rejected the configured GEMINI_API_KEY. Verify your key in Settings > Secrets.',
        });
        return;
      }
      res.status(500).json({ error: rawMessage });
    }
  });

  app.post('/api/trends/scan-feeds', async (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const query = cleanText(String(body.query || '')).slice(0, 160);
    const market = cleanText(String(body.market || 'Global')).slice(0, 80);
    const customFeedUrl = cleanText(String(body.customFeedUrl || '')).slice(0, 300);
    const includeNews = body.includeNews !== false;
    const includeReddit = body.includeReddit !== false;

    if (!query && !customFeedUrl) {
      res.status(400).json({ error: 'Enter a search keyword or a public RSS feed URL.' });
      return;
    }

    const feedTargets: Array<{ label: string; url: string; defaultType: string }> = [];
    const edition = resolveNewsEdition(market);

    if (query && includeNews) {
      const qEncoded = encodeURIComponent(query);
      feedTargets.push({
        label: `News & Articles (${edition.gl})`,
        url: `https://news.google.com/rss/search?q=${qEncoded}&hl=${edition.hl}&gl=${edition.gl}&ceid=${edition.ceid}`,
        defaultType: 'trend',
      });
    }

    if (query && includeReddit) {
      const redditQuery = encodeURIComponent(`site:reddit.com ${query}`);
      feedTargets.push({
        label: 'Reddit public discussions',
        url: `https://news.google.com/rss/search?q=${redditQuery}&hl=${edition.hl}&gl=${edition.gl}&ceid=${edition.ceid}`,
        defaultType: 'customer_question',
      });
      const tiktokQuery = encodeURIComponent(`site:tiktok.com ${query}`);
      feedTargets.push({
        label: 'TikTok indexed topics',
        url: `https://news.google.com/rss/search?q=${tiktokQuery}&hl=${edition.hl}&gl=${edition.gl}&ceid=${edition.ceid}`,
        defaultType: 'trend',
      });
    }

    if (customFeedUrl) {
      const normalizedFeed = /^https?:\/\//i.test(customFeedUrl)
        ? customFeedUrl
        : `https://${customFeedUrl}`;
      feedTargets.push({
        label: 'Custom RSS feed',
        url: normalizedFeed,
        defaultType: 'competitor',
      });
    }

    const candidates: Array<{
      name: string;
      observationType: string;
      suggestedFormat: string;
      hashtags: string[];
      fit: string;
      sourceUrl: string;
      sourceTitle: string;
      market: string;
      publishedAt?: string;
    }> = [];
    const feedDiagnostics: Array<{ label: string; status: string; count: number }> = [];

    for (const target of feedTargets) {
      try {
        const resFeed = await safeFetchText(target.url);
        if (!resFeed.ok || !resFeed.text) {
          feedDiagnostics.push({
            label: target.label,
            status: `HTTP ${resFeed.status || 'unavailable'}`,
            count: 0,
          });
          continue;
        }

        const $ = cheerio.load(resFeed.text, { xmlMode: true });
        let addedForTarget = 0;

        const items = $('item').length > 0 ? $('item') : $('entry');
        items.each((_, el) => {
          if (addedForTarget >= 8) return;
          const title = cleanText($(el).find('title').first().text() || '');
          const rawLink =
            $(el).find('link').first().attr('href') ||
            cleanText($(el).find('link').first().text() || '');
          const rawDesc =
            $(el).find('description').first().text() ||
            $(el).find('summary').first().text() ||
            $(el).find('content').first().text() ||
            '';
          const descText = cleanText(cheerio.load(rawDesc).text()).slice(0, 240);
          const pubDate = cleanText(
            $(el).find('pubDate').first().text() ||
              $(el).find('updated').first().text() ||
              ''
          );

          if (!title) return;
          const isQuestion = /\?|how|why|what|does|worth|safe|review/i.test(title);
          const obsType = isQuestion ? 'customer_question' : target.defaultType;
          const suggestedFormat = isQuestion ? 'FAQ / answer a comment' : 'Trend adaptation';

          const extractedTags = Array.from(
            new Set(
              (title.match(/#[a-z0-9_]{2,}/gi) || []).map((t) => t.toLowerCase())
            )
          ).slice(0, 5);

          candidates.push({
            name: title.slice(0, 160),
            observationType: obsType,
            suggestedFormat,
            hashtags: extractedTags,
            fit:
              descText && descText.toLowerCase() !== title.toLowerCase()
                ? descText
                : `Captured from ${target.label}. Review angle and adapt for your audience without unsupported claims.`,
            sourceUrl: /^https?:\/\//i.test(rawLink) ? rawLink : '',
            sourceTitle: target.label,
            market,
            publishedAt: pubDate || undefined,
          });
          addedForTarget++;
        });

        feedDiagnostics.push({
          label: target.label,
          status: 'ok',
          count: addedForTarget,
        });
      } catch (err) {
        feedDiagnostics.push({
          label: target.label,
          status: err instanceof Error ? err.message : 'Fetch error',
          count: 0,
        });
      }
    }

    res.json({
      query: query || customFeedUrl,
      market,
      candidates: candidates.slice(0, 18),
      diagnostics: feedDiagnostics,
      scannedAt: new Date().toISOString(),
    });
  });

  app.post('/api/media/generate-image', async (req: Request, res: Response) => {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      res.status(500).json({
        error:
          'GEMINI_API_KEY is not configured on the server. Add your key in Settings > Secrets, or upload your own image/video file instead.',
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const prompt = cleanText(String(body.prompt || '')).slice(0, 800);
    const productName = cleanText(String(body.productName || '')).slice(0, 140);
    const productFacts = cleanText(String(body.productFacts || '')).slice(0, 400);
    const requestedRatio = cleanText(String(body.aspectRatio || '9:16'));
    const allowedRatios = new Set(['1:1', '9:16', '4:5', '16:9', '3:4']);
    const aspectRatio = allowedRatios.has(requestedRatio) ? requestedRatio : '9:16';

    if (!prompt && !productName) {
      res.status(400).json({ error: 'Enter a visual description or select a product first.' });
      return;
    }

    const fullPrompt = [
      'Create a clean, realistic, editorial product marketing photograph or video cover backdrop.',
      productName ? `Subject context: ${productName}.` : '',
      productFacts ? `Factual appearance details: ${productFacts}.` : '',
      prompt ? `Creative visual direction: ${prompt}.` : '',
      'Do not add fake medical seals, exaggerated claim badges, before-and-after health claims, or cluttered illegible text.',
    ]
      .filter(Boolean)
      .join(' ');

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const response = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite-image',
        contents: {
          parts: [{ text: fullPrompt }],
        },
        config: {
          imageConfig: {
            aspectRatio,
          },
        },
      });

      let imageBase64 = '';
      let mimeType = 'image/png';
      for (const part of response.candidates?.[0]?.content?.parts ?? []) {
        if (part.thought) continue;
        if (part.inlineData?.data) {
          imageBase64 = part.inlineData.data;
          mimeType = part.inlineData.mimeType || 'image/png';
          break;
        }
      }

      if (!imageBase64) {
        res.status(502).json({
          error: 'Image generator did not return an image. Try adjusting your prompt.',
        });
        return;
      }

      res.json({
        imageBase64,
        mimeType,
        aspectRatio,
      });
    } catch (err) {
      const status =
        typeof (err as { status?: unknown })?.status === 'number'
          ? (err as { status: number }).status
          : 500;
      const rawMessage = err instanceof Error ? err.message : 'Image generation failed.';
      if (status === 429 || rawMessage.includes('RESOURCE_EXHAUSTED')) {
        res.status(429).json({
          error:
            'Image generation rate limit reached right now. Wait a moment and retry, or upload a photo/video from your device.',
        });
        return;
      }
      if (status === 401 || status === 403) {
        res.status(403).json({
          error: 'Gemini API rejected the configured GEMINI_API_KEY. Verify your key in Settings > Secrets.',
        });
        return;
      }
      res.status(500).json({ error: rawMessage });
    }
  });

  // === In-House Traffic Tracker, Short Link Redirector & First-Party Script ===
  app.get('/t.js', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(FIRST_PARTY_TRACKER_SCRIPT);
  });

  app.options('/api/track', (_req: Request, res: Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.status(204).end();
  });

  app.post(
    '/api/track',
    express.text({ type: '*/*', limit: '16kb' }),
    async (req: Request, res: Response) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

      let parsed: Record<string, unknown> = {};
      if (req.body && typeof req.body === 'object') {
        parsed = req.body as Record<string, unknown>;
      } else if (typeof req.body === 'string' && req.body.trim()) {
        try {
          const obj = JSON.parse(req.body);
          if (obj && typeof obj === 'object') {
            parsed = obj as Record<string, unknown>;
          }
        } catch {
          res.status(400).json({ error: 'Invalid tracking payload.' });
          return;
        }
      }

      try {
        await recordBeaconEvent(parsed, req);
        res.status(204).end();
      } catch {
        res.status(500).json({ error: 'Unable to record tracking event.' });
      }
    }
  );

  app.get('/r/:code', async (req: Request, res: Response) => {
    const code = String(req.params.code || '').trim();
    const targetUrl = await recordLinkClickAndResolveTarget(code, req);
    if (!targetUrl) {
      res.status(404).type('text/plain').send('Tracked link not found.');
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(302, targetUrl);
  });

  app.get('/api/tracker/summary', async (_req: Request, res: Response) => {
    try {
      const summary = await getTrafficSummary();
      res.json(summary);
    } catch {
      res.status(500).json({ error: 'Could not read traffic analytics summary.' });
    }
  });

  app.post('/api/tracker/links', async (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const destinationUrl = typeof body.destinationUrl === 'string' ? body.destinationUrl.trim() : '';
    if (!destinationUrl) {
      res.status(400).json({ error: 'Provide a valid destination URL first.' });
      return;
    }
    try {
      const link = await createOrGetTrackedLink({
        destinationUrl,
        label: typeof body.label === 'string' ? body.label : undefined,
        campaignId: typeof body.campaignId === 'number' ? body.campaignId : undefined,
        productId: typeof body.productId === 'number' ? body.productId : undefined,
        platform: typeof body.platform === 'string' ? body.platform : undefined,
        utmSource: typeof body.utmSource === 'string' ? body.utmSource : undefined,
        utmMedium: typeof body.utmMedium === 'string' ? body.utmMedium : undefined,
        utmCampaign: typeof body.utmCampaign === 'string' ? body.utmCampaign : undefined,
      });
      res.json({ link });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to create tracked link.',
      });
    }
  });

  app.delete('/api/tracker/links/:code', async (req: Request, res: Response) => {
    const code = String(req.params.code || '').trim();
    const ok = await deleteTrackedLink(code);
    if (!ok) {
      res.status(404).json({ error: 'Tracked link not found.' });
      return;
    }
    res.json({ ok: true });
  });

  // === Hosted Lead Capture Forms & Link-in-Bio Pages ===
  app.get('/api/public/pages/:slug', async (req: Request, res: Response) => {
    const slug = String(req.params.slug || '').trim();
    const isPreview = verifyPreviewToken(slug.toLowerCase(), req.query.preview);
    try {
      const page = await getPublicLeadPageBySlug(slug, req, { isPreview });
      if (!page) {
        res.status(404).json({ error: 'Lead page not found or not published.' });
        return;
      }
      res.json({ page });
    } catch {
      res.status(500).json({ error: 'Unable to load lead page.' });
    }
  });

  app.post('/api/public/pages/:slug/submit', async (req: Request, res: Response) => {
    const slug = String(req.params.slug || '').trim();
    const body = (req.body || {}) as Record<string, unknown>;
    try {
      const submission = await submitLeadToPageSlug(slug, body, req);
      res.status(201).json({
        ok: true,
        id: submission.id,
        createdAt: submission.createdAt,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Could not submit inquiry.',
      });
    }
  });

  app.get('/api/lead-pages', async (_req: Request, res: Response) => {
    try {
      const data = await listLeadPagesAndLeads();
      res.json(data);
    } catch {
      res.status(500).json({ error: 'Unable to load lead pages and captured leads.' });
    }
  });

  app.post('/api/lead-pages', async (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    try {
      const page = await createLeadPage(body);
      res.status(201).json({ page });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to create lead page.',
      });
    }
  });

  app.put('/api/lead-pages/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    const body = (req.body || {}) as Record<string, unknown>;
    try {
      const page = await updateLeadPage(id, body);
      if (!page) {
        res.status(404).json({ error: 'Lead page not found.' });
        return;
      }
      res.json({ page });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to update lead page.',
      });
    }
  });

  app.delete('/api/lead-pages/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    const ok = await deleteLeadPage(id);
    if (!ok) {
      res.status(404).json({ error: 'Lead page not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.patch('/api/leads/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    const status = String((req.body as Record<string, unknown>)?.status || '').trim();
    try {
      const lead = await updateLeadStatus(id, status);
      if (!lead) {
        res.status(404).json({ error: 'Lead submission not found.' });
        return;
      }
      res.json({ lead });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to update lead status.',
      });
    }
  });

  app.delete('/api/leads/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    const ok = await deleteLeadSubmission(id);
    if (!ok) {
      res.status(404).json({ error: 'Lead submission not found.' });
      return;
    }
    res.json({ ok: true });
  });

  // === Protected Relay Sync Endpoints ===
  app.options('/api/sync/*', (req: Request, res: Response) => {
    applySyncCors(req, res);
    res.status(204).end();
  });

  app.get('/api/sync/status', async (req: Request, res: Response) => {
    applySyncCors(req, res);
    try {
      const status = await getSyncAuthStatus();
      res.json(status);
    } catch {
      res.status(500).json({ error: 'Unable to check relay sync status.' });
    }
  });

  app.post('/api/sync/auth/claim', async (req: Request, res: Response) => {
    applySyncCors(req, res);
    const passphrase = String((req.body as Record<string, unknown>)?.passphrase || '');
    try {
      const session = await claimSyncPassphrase(passphrase, req);
      res.status(201).json(session);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to set up relay sync passphrase.',
      });
    }
  });

  app.post('/api/sync/auth/login', async (req: Request, res: Response) => {
    applySyncCors(req, res);
    const passphrase = String((req.body as Record<string, unknown>)?.passphrase || '');
    try {
      const session = await loginSyncPassphrase(passphrase, req);
      res.json(session);
    } catch (err) {
      res.status(401).json({
        error: err instanceof Error ? err.message : 'Invalid relay sync passphrase.',
      });
    }
  });

  app.post('/api/sync/exchange', async (req: Request, res: Response) => {
    applySyncCors(req, res);
    if (!verifySyncBearerToken(req.headers.authorization)) {
      res.status(401).json({
        error: 'Relay sync authentication required. Unlock with your relay passphrase.',
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    try {
      const [leadMerge, linkMerge] = await Promise.all([
        syncMergeLeadPagesAndStatuses({
          pagesToUpsert: Array.isArray(body.pagesToUpsert) ? body.pagesToUpsert : [],
          deletedPageIds: Array.isArray(body.deletedPageIds)
            ? body.deletedPageIds.map(String)
            : [],
          leadStatusUpdates: Array.isArray(body.leadStatusUpdates)
            ? (body.leadStatusUpdates as Array<{ id?: unknown; status?: unknown }>)
            : [],
          deletedLeadIds: Array.isArray(body.deletedLeadIds)
            ? body.deletedLeadIds.map(String)
            : [],
        }),
        syncMergeTrackedLinks({
          linksToUpsert: Array.isArray(body.linksToUpsert) ? body.linksToUpsert : [],
          deletedLinkCodes: Array.isArray(body.deletedLinkCodes)
            ? body.deletedLinkCodes.map(String)
            : [],
        }),
      ]);

      const trafficSummary = await getTrafficSummary();
      const warnings = [...leadMerge.warnings, ...linkMerge.warnings];

      res.json({
        ok: true,
        serverTime: new Date().toISOString(),
        pushStats: {
          pagesUpserted: leadMerge.pagesUpserted,
          pagesDeleted: leadMerge.pagesDeleted,
          linksUpserted: linkMerge.linksUpserted,
          linksDeleted: linkMerge.linksDeleted,
          leadStatusesUpdated: leadMerge.leadStatusesUpdated,
          leadsDeleted: leadMerge.leadsDeleted,
        },
        warnings,
        pages: leadMerge.pages,
        leads: leadMerge.leads,
        trafficSummary,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Relay sync exchange failed.',
      });
    }
  });

  const httpServer = http.createServer(app);

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`${signal} received: saving data before exit...`);
    flushAllBlobs()
      .catch((err) => console.error('Flush on shutdown failed:', err))
      .finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 8000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: {
          server: httpServer,
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`TrendPilot server running on http://0.0.0.0:${port}`);
  });
}

startServer();
