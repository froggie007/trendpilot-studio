import crypto from 'node:crypto';
import type { Request } from 'express';
import {
  recordBeaconEvent,
  resolveVisitorMetadata,
  validatePublicDestinationUrl,
} from './trafficTracker';
import { readBlob, writeBlob } from './durableStore.ts';
import { resolveContactLink } from '../src/utils/contactLinks.ts';

export type LeadSubmissionStatus = 'New' | 'Contacted' | 'Converted' | 'Archived';

export interface LeadPageLink {
  id: string;
  label: string;
  url: string;
  description?: string;
  trackedLinkCode?: string;
  kind?: 'link' | 'whatsapp' | 'call' | 'payment';
  phone?: string;
  message?: string;
}

export interface LeadPageFormConfig {
  enabled: boolean;
  heading: string;
  submitLabel: string;
  successMessage: string;
  collectPhone: boolean;
  collectInterest: boolean;
  interestLabel: string;
  interestOptions: string[];
  collectMessage: boolean;
  consentText: string;
}

export interface LeadPageRecord {
  id: string;
  slug: string;
  title: string;
  subtitle: string;
  brandName: string;
  market?: string;
  featuredProductName?: string;
  featuredProductFacts?: string;
  published: boolean;
  links: LeadPageLink[];
  form: LeadPageFormConfig;
  viewCount: number;
  submissionCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface LeadSubmissionRecord {
  id: string;
  pageId: string;
  pageSlug: string;
  pageTitle: string;
  name: string;
  email: string;
  phone?: string;
  interest?: string;
  message?: string;
  consentGiven: boolean;
  status: LeadSubmissionStatus;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  country: string;
  region: string;
  city: string;
  deviceType: string;
  createdAt: string;
}

interface LeadPagesStoreData {
  version: number;
  pages: LeadPageRecord[];
  leads: LeadSubmissionRecord[];
}

const STORE_NAME = 'lead-pages.json';
const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/;
const SHORT_LINK_PATH_REGEX = /^\/r\/[a-z0-9_-]{3,48}$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAX_PAGES = 100;
const MAX_LEADS = 3000;

let memoryStore: LeadPagesStoreData | null = null;
let loadPromise: Promise<LeadPagesStoreData> | null = null;
let writeQueue: Promise<void> = Promise.resolve();

// In-memory sliding window rate limit keyed by daily rotating visitorHash (never raw IP)
const submitRateWindow = new Map<string, number[]>();

function sanitizeText(input: unknown, maxLen = 200): string {
  return String(input || '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function sanitizeMultiline(input: unknown, maxLen = 1200): string {
  return String(input || '')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function normalizePageSlug(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function validateBioLinkUrl(rawUrl: string): string | null {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return null;
  if (SHORT_LINK_PATH_REGEX.test(trimmed)) {
    return trimmed;
  }
  return validatePublicDestinationUrl(trimmed);
}

async function ensureStoreLoaded(): Promise<LeadPagesStoreData> {
  if (memoryStore) return memoryStore;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    try {
      const raw = await readBlob(STORE_NAME);
      if (raw === null) throw new Error('no saved lead store yet');
      const parsed = JSON.parse(raw) as Partial<LeadPagesStoreData>;
      memoryStore = {
        version: 1,
        pages: Array.isArray(parsed.pages) ? parsed.pages : [],
        leads: Array.isArray(parsed.leads) ? parsed.leads : [],
      };
    } catch {
      memoryStore = { version: 1, pages: [], leads: [] };
    }
    return memoryStore;
  })();

  return loadPromise;
}

function schedulePersist(store: LeadPagesStoreData): Promise<void> {
  const snapshot = JSON.stringify(store, null, 2);
  writeQueue = writeQueue
    .then(() => writeBlob(STORE_NAME, snapshot, { immediate: true }))
    .catch((err) => {
      console.error('Failed to persist lead pages store:', err);
    });
  return writeQueue;
}

function sanitizeLinks(rawLinks: unknown): LeadPageLink[] {
  if (!Array.isArray(rawLinks)) return [];
  const out: LeadPageLink[] = [];
  for (const item of rawLinks.slice(0, 16)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const label = sanitizeText(obj.label, 80);
    const rawKind = String(obj.kind || '');
    const kind = rawKind === 'whatsapp' || rawKind === 'call' || rawKind === 'payment' ? rawKind : undefined;
    let url: string | null;
    let phone: string | undefined;
    let message: string | undefined;
    if (kind === 'whatsapp' || kind === 'call') {
      const contact = resolveContactLink(
        kind,
        String(obj.phone || ''),
        sanitizeText(obj.message, 300)
      );
      if (!contact) continue;
      url = contact.url;
      phone = contact.phone;
      message = contact.message;
    } else {
      url = validateBioLinkUrl(String(obj.url || ''));
    }
    if (!label || !url) continue;
    const description = sanitizeText(obj.description, 140) || undefined;
    const trackedLinkCode =
      typeof obj.trackedLinkCode === 'string' && /^[a-z0-9_-]{3,48}$/i.test(obj.trackedLinkCode)
        ? obj.trackedLinkCode
        : undefined;
    out.push({
      id: sanitizeText(obj.id, 40) || `lnk-${crypto.randomBytes(3).toString('hex')}`,
      label,
      url,
      description,
      trackedLinkCode,
      kind,
      phone,
      message,
    });
  }
  return out;
}

function sanitizeFormConfig(rawForm: unknown): LeadPageFormConfig {
  const obj = rawForm && typeof rawForm === 'object' ? (rawForm as Record<string, unknown>) : {};
  const rawOptions = Array.isArray(obj.interestOptions)
    ? obj.interestOptions
        .map((o) => sanitizeText(o, 80))
        .filter(Boolean)
        .slice(0, 12)
    : [];

  return {
    enabled: obj.enabled !== false,
    heading: sanitizeText(obj.heading, 120) || 'Request info or sample details',
    submitLabel: sanitizeText(obj.submitLabel, 50) || 'Send inquiry',
    successMessage:
      sanitizeText(obj.successMessage, 240) ||
      'Thank you — we received your inquiry and will follow up shortly.',
    collectPhone: Boolean(obj.collectPhone),
    collectInterest: Boolean(obj.collectInterest),
    interestLabel: sanitizeText(obj.interestLabel, 60) || 'What are you interested in?',
    interestOptions: rawOptions,
    collectMessage: obj.collectMessage !== false,
    consentText:
      sanitizeText(obj.consentText, 220) ||
      'I agree to receive a reply regarding this inquiry.',
  };
}

export async function listLeadPagesAndLeads(): Promise<{
  pages: LeadPageRecord[];
  leads: LeadSubmissionRecord[];
}> {
  const store = await ensureStoreLoaded();
  return {
    pages: [...store.pages],
    leads: [...store.leads],
  };
}

export async function createLeadPage(
  input: Record<string, unknown>
): Promise<LeadPageRecord> {
  const store = await ensureStoreLoaded();
  const title = sanitizeText(input.title, 120);
  if (!title) {
    throw new Error('Provide a page title.');
  }

  let slug = normalizePageSlug(String(input.slug || title));
  if (!SLUG_REGEX.test(slug)) {
    throw new Error('Slug must be at least 3 lowercase letters, numbers, or hyphens.');
  }
  if (store.pages.some((p) => p.slug === slug)) {
    throw new Error(`Slug "/l/${slug}" is already in use. Choose another slug.`);
  }

  const now = new Date().toISOString();
  const record: LeadPageRecord = {
    id: `lp-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    slug,
    title,
    subtitle: sanitizeMultiline(input.subtitle, 320),
    brandName: sanitizeText(input.brandName, 100) || 'TrendPilot',
    market: sanitizeText(input.market, 60) || undefined,
    featuredProductName: sanitizeText(input.featuredProductName, 120) || undefined,
    featuredProductFacts: sanitizeMultiline(input.featuredProductFacts, 420) || undefined,
    published: input.published !== false,
    links: sanitizeLinks(input.links),
    form: sanitizeFormConfig(input.form),
    viewCount: 0,
    submissionCount: 0,
    createdAt: now,
    updatedAt: now,
  };

  store.pages.unshift(record);
  if (store.pages.length > MAX_PAGES) {
    store.pages.length = MAX_PAGES;
  }
  await schedulePersist(store);
  return record;
}

export async function updateLeadPage(
  id: string,
  input: Record<string, unknown>
): Promise<LeadPageRecord | null> {
  const store = await ensureStoreLoaded();
  const idx = store.pages.findIndex((p) => p.id === id);
  if (idx === -1) return null;

  const existing = store.pages[idx];
  const title =
    input.title !== undefined ? sanitizeText(input.title, 120) : existing.title;
  if (!title) {
    throw new Error('Page title cannot be empty.');
  }

  let slug = existing.slug;
  if (typeof input.slug === 'string' && input.slug.trim()) {
    const normalized = normalizePageSlug(input.slug);
    if (!SLUG_REGEX.test(normalized)) {
      throw new Error('Slug must be at least 3 lowercase letters, numbers, or hyphens.');
    }
    if (store.pages.some((p) => p.id !== id && p.slug === normalized)) {
      throw new Error(`Slug "/l/${normalized}" is already in use.`);
    }
    slug = normalized;
  }

  const updated: LeadPageRecord = {
    ...existing,
    slug,
    title,
    subtitle:
      input.subtitle !== undefined
        ? sanitizeMultiline(input.subtitle, 320)
        : existing.subtitle,
    brandName:
      input.brandName !== undefined
        ? sanitizeText(input.brandName, 100) || existing.brandName
        : existing.brandName,
    market:
      input.market !== undefined
        ? sanitizeText(input.market, 60) || undefined
        : existing.market,
    featuredProductName:
      input.featuredProductName !== undefined
        ? sanitizeText(input.featuredProductName, 120) || undefined
        : existing.featuredProductName,
    featuredProductFacts:
      input.featuredProductFacts !== undefined
        ? sanitizeMultiline(input.featuredProductFacts, 420) || undefined
        : existing.featuredProductFacts,
    published:
      typeof input.published === 'boolean' ? input.published : existing.published,
    links: input.links !== undefined ? sanitizeLinks(input.links) : existing.links,
    form: input.form !== undefined ? sanitizeFormConfig(input.form) : existing.form,
    updatedAt: new Date().toISOString(),
  };

  store.pages[idx] = updated;
  await schedulePersist(store);
  return updated;
}

export async function deleteLeadPage(id: string): Promise<boolean> {
  const store = await ensureStoreLoaded();
  const before = store.pages.length;
  store.pages = store.pages.filter((p) => p.id !== id);
  if (store.pages.length === before) return false;
  await schedulePersist(store);
  return true;
}

export async function getPublicLeadPageBySlug(
  rawSlug: string,
  req: Request,
  options?: { isPreview?: boolean }
): Promise<LeadPageRecord | null> {
  const slug = normalizePageSlug(rawSlug);
  if (!SLUG_REGEX.test(slug)) return null;

  const store = await ensureStoreLoaded();
  const page = store.pages.find((p) => p.slug === slug);
  if (!page) return null;
  if (!page.published && !options?.isPreview) return null;

  if (!options?.isPreview) {
    const meta = resolveVisitorMetadata(req);
    if (!meta.isBot) {
      page.viewCount += 1;
      void schedulePersist(store);
    }
    void recordBeaconEvent(
      {
        kind: 'page_view',
        siteId: `leadpage-${page.slug}`,
        path: `/l/${page.slug}`,
        utmSource: sanitizeText(req.query.utm_source, 60),
        utmMedium: sanitizeText(req.query.utm_medium, 60),
        utmCampaign: sanitizeText(req.query.utm_campaign, 80),
      },
      req
    );
  }

  return {
    ...page,
    links: page.links.map((l) => ({ ...l })),
    form: { ...page.form, interestOptions: [...page.form.interestOptions] },
  };
}

export async function submitLeadToPageSlug(
  rawSlug: string,
  body: Record<string, unknown>,
  req: Request
): Promise<LeadSubmissionRecord> {
  const slug = normalizePageSlug(rawSlug);
  if (!SLUG_REGEX.test(slug)) {
    throw new Error('Lead page not found.');
  }

  const store = await ensureStoreLoaded();
  const page = store.pages.find((p) => p.slug === slug && p.published);
  if (!page) {
    throw new Error('This lead page is unavailable or not published.');
  }
  if (!page.form.enabled) {
    throw new Error('Form submissions are currently closed on this page.');
  }

  // Silent honeypot spam check
  if (typeof body._hp === 'string' && body._hp.trim().length > 0) {
    throw new Error('Submission could not be verified.');
  }

  const meta = resolveVisitorMetadata(req);
  if (meta.isBot) {
    throw new Error('Automated submissions are not allowed.');
  }

  // Sliding window rate check per daily privacy-safe visitorHash
  const nowMs = Date.now();
  const recentHits = (submitRateWindow.get(meta.visitorHash) || []).filter(
    (ts) => nowMs - ts < 10 * 60 * 1000
  );
  if (recentHits.length >= 15) {
    throw new Error('Too many inquiries submitted recently. Please wait a few minutes.');
  }
  recentHits.push(nowMs);
  submitRateWindow.set(meta.visitorHash, recentHits);

  const name = sanitizeText(body.name, 100);
  const email = sanitizeText(body.email, 160).toLowerCase();
  if (!name) {
    throw new Error('Please enter your name.');
  }
  if (!EMAIL_REGEX.test(email)) {
    throw new Error('Please enter a valid email address.');
  }

  const phone = page.form.collectPhone
    ? sanitizeText(body.phone, 40) || undefined
    : undefined;
  const interest = page.form.collectInterest
    ? sanitizeText(body.interest, 120) || undefined
    : undefined;
  const message = page.form.collectMessage
    ? sanitizeMultiline(body.message, 1000) || undefined
    : undefined;
  const consentGiven = Boolean(body.consentGiven);
  if (!consentGiven) {
    throw new Error('Please confirm the inquiry consent checkbox before submitting.');
  }

  const utmSource = sanitizeText(body.utmSource, 60) || undefined;
  const utmMedium = sanitizeText(body.utmMedium, 60) || undefined;
  const utmCampaign = sanitizeText(body.utmCampaign, 80) || undefined;

  const submission: LeadSubmissionRecord = {
    id: `lead-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    pageId: page.id,
    pageSlug: page.slug,
    pageTitle: page.title,
    name,
    email,
    phone,
    interest,
    message,
    consentGiven,
    status: 'New',
    utmSource,
    utmMedium,
    utmCampaign,
    country: meta.country,
    region: meta.region,
    city: meta.city,
    deviceType: meta.deviceType,
    createdAt: new Date().toISOString(),
  };

  store.leads.unshift(submission);
  if (store.leads.length > MAX_LEADS) {
    store.leads.length = MAX_LEADS;
  }
  page.submissionCount += 1;
  await schedulePersist(store);

  void recordBeaconEvent(
    {
      kind: 'conversion',
      siteId: `leadpage-${page.slug}`,
      path: `/l/${page.slug}`,
      utmSource: utmSource || 'lead_page',
      utmMedium: utmMedium || 'form',
      utmCampaign: utmCampaign || page.slug,
    },
    req
  );

  return submission;
}

export async function updateLeadStatus(
  id: string,
  status: string
): Promise<LeadSubmissionRecord | null> {
  const allowed: LeadSubmissionStatus[] = ['New', 'Contacted', 'Converted', 'Archived'];
  if (!allowed.includes(status as LeadSubmissionStatus)) {
    throw new Error('Invalid lead status.');
  }
  const store = await ensureStoreLoaded();
  const target = store.leads.find((l) => l.id === id);
  if (!target) return null;
  target.status = status as LeadSubmissionStatus;
  await schedulePersist(store);
  return target;
}

export async function deleteLeadSubmission(id: string): Promise<boolean> {
  const store = await ensureStoreLoaded();
  const before = store.leads.length;
  store.leads = store.leads.filter((l) => l.id !== id);
  if (store.leads.length === before) return false;
  await schedulePersist(store);
  return true;
}

export interface SyncLeadPagesResult {
  pagesUpserted: number;
  pagesDeleted: number;
  leadStatusesUpdated: number;
  leadsDeleted: number;
  warnings: string[];
  pages: LeadPageRecord[];
  leads: LeadSubmissionRecord[];
}

export async function syncMergeLeadPagesAndStatuses(input: {
  pagesToUpsert?: unknown[];
  deletedPageIds?: string[];
  leadStatusUpdates?: Array<{ id?: unknown; status?: unknown }>;
  deletedLeadIds?: string[];
}): Promise<SyncLeadPagesResult> {
  const store = await ensureStoreLoaded();
  let pagesUpserted = 0;
  let pagesDeleted = 0;
  let leadStatusesUpdated = 0;
  let leadsDeleted = 0;
  const warnings: string[] = [];
  let changed = false;

  const deletedPageSet = new Set(
    Array.isArray(input.deletedPageIds)
      ? input.deletedPageIds.map((id) => sanitizeText(id, 64)).filter(Boolean)
      : []
  );
  if (deletedPageSet.size > 0) {
    const before = store.pages.length;
    store.pages = store.pages.filter((p) => !deletedPageSet.has(p.id));
    pagesDeleted = before - store.pages.length;
    if (pagesDeleted > 0) changed = true;
  }

  const incomingPages = Array.isArray(input.pagesToUpsert)
    ? input.pagesToUpsert.slice(0, MAX_PAGES)
    : [];
  for (const rawItem of incomingPages) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as Record<string, unknown>;
    const id = sanitizeText(item.id, 64);
    const title = sanitizeText(item.title, 120);
    const slug = normalizePageSlug(String(item.slug || title));
    if (!id || !title || !SLUG_REGEX.test(slug)) {
      warnings.push(`Skipped invalid synced lead page "${title || id || 'unknown'}".`);
      continue;
    }

    const existingByIdIdx = store.pages.findIndex((p) => p.id === id);
    const slugConflict = store.pages.find((p) => p.slug === slug && p.id !== id);
    if (slugConflict) {
      warnings.push(
        `Slug "/l/${slug}" conflicted with an existing relay page and was kept from relay.`
      );
      continue;
    }

    const now = new Date().toISOString();
    const existing = existingByIdIdx >= 0 ? store.pages[existingByIdIdx] : null;
    const incomingUpdated = sanitizeText(item.updatedAt, 40) || now;

    // Keep relay record if relay copy is strictly newer than incoming local copy
    if (existing && existing.updatedAt > incomingUpdated) {
      continue;
    }

    const merged: LeadPageRecord = {
      id,
      slug,
      title,
      subtitle: sanitizeMultiline(item.subtitle, 320),
      brandName: sanitizeText(item.brandName, 100) || existing?.brandName || 'TrendPilot',
      market: sanitizeText(item.market, 60) || undefined,
      featuredProductName: sanitizeText(item.featuredProductName, 120) || undefined,
      featuredProductFacts: sanitizeMultiline(item.featuredProductFacts, 420) || undefined,
      published: item.published !== false,
      links: sanitizeLinks(item.links),
      form: sanitizeFormConfig(item.form),
      viewCount: Math.max(existing?.viewCount || 0, Math.max(0, Number(item.viewCount) || 0)),
      submissionCount: Math.max(
        existing?.submissionCount || 0,
        Math.max(0, Number(item.submissionCount) || 0)
      ),
      createdAt: existing?.createdAt || sanitizeText(item.createdAt, 40) || now,
      updatedAt: incomingUpdated,
    };

    if (existingByIdIdx >= 0) {
      store.pages[existingByIdIdx] = merged;
    } else {
      store.pages.unshift(merged);
    }
    pagesUpserted++;
    changed = true;
  }

  if (store.pages.length > MAX_PAGES) {
    store.pages.length = MAX_PAGES;
  }

  const deletedLeadSet = new Set(
    Array.isArray(input.deletedLeadIds)
      ? input.deletedLeadIds.map((id) => sanitizeText(id, 64)).filter(Boolean)
      : []
  );
  if (deletedLeadSet.size > 0) {
    const before = store.leads.length;
    store.leads = store.leads.filter((l) => !deletedLeadSet.has(l.id));
    leadsDeleted = before - store.leads.length;
    if (leadsDeleted > 0) changed = true;
  }

  const allowedStatuses = new Set<LeadSubmissionStatus>([
    'New',
    'Contacted',
    'Converted',
    'Archived',
  ]);
  const incomingStatusUpdates = Array.isArray(input.leadStatusUpdates)
    ? input.leadStatusUpdates.slice(0, 500)
    : [];
  for (const upd of incomingStatusUpdates) {
    if (!upd || typeof upd !== 'object') continue;
    const id = sanitizeText(upd.id, 64);
    const status = String(upd.status || '').trim() as LeadSubmissionStatus;
    if (!id || !allowedStatuses.has(status)) continue;
    const target = store.leads.find((l) => l.id === id);
    if (target && target.status !== status) {
      target.status = status;
      leadStatusesUpdated++;
      changed = true;
    }
  }

  if (changed) {
    await schedulePersist(store);
  }

  return {
    pagesUpserted,
    pagesDeleted,
    leadStatusesUpdated,
    leadsDeleted,
    warnings,
    pages: [...store.pages],
    leads: [...store.leads],
  };
}

