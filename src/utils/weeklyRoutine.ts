import type { CampaignDraft, ProductRecord } from '../types/trendpilot';
import { translate } from '../i18n/translate.ts';
import type { Lang, TKey } from '../i18n/strings.ts';
import {
  appendUtmParams,
  buildAffiliateDestinationUrl,
  evaluateClaimRestrictions,
  filterSafeHashtags,
} from './claimCheck.ts';
import { addDaysIso } from './schedule.ts';

export const ROUTINE_FORMATS: Array<{ format: string; hookKey: TKey }> = [
  { format: '3-second curiosity hook', hookKey: 'rt.hook.curiosity' },
  { format: 'Problem / solution', hookKey: 'rt.hook.problem' },
  { format: 'FAQ / answer a comment', hookKey: 'rt.hook.faq' },
  { format: 'Behind the scenes', hookKey: 'rt.hook.behind' },
  { format: 'Product demonstration', hookKey: 'rt.hook.demo' },
  { format: 'Carousel / multi-slide guide', hookKey: 'rt.hook.carousel' },
  { format: 'Myth vs fact', hookKey: 'rt.hook.myth' },
];

const DEFAULT_PLATFORMS = ['Instagram (Reels / Carousel)', 'Facebook', 'TikTok'];
const ANY_PLATFORM = 'Multi-platform / Any';

export interface RoutineSlot {
  productId: number;
  productName: string;
  format: string;
  platform: string;
  scheduledFor: string;
}

export interface RoutineWorkspace {
  products: ProductRecord[];
  campaigns: CampaignDraft[];
}

function preferredPlatforms(campaigns: CampaignDraft[]): string[] {
  const counts = new Map<string, number>();
  for (const c of campaigns) {
    if (c.platform && c.platform !== ANY_PLATFORM) {
      counts.set(c.platform, (counts.get(c.platform) || 0) + 1);
    }
  }
  const used = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  return used.length > 0 ? used.slice(0, 3) : DEFAULT_PLATFORMS;
}

function pickDays(campaigns: CampaignDraft[], todayIso: string, count: number): string[] {
  const window = Array.from({ length: 7 }, (_, i) => addDaysIso(todayIso, i + 1));
  const taken = new Set(campaigns.map((c) => c.scheduledFor).filter(Boolean));
  const free = window.filter((day) => !taken.has(day));
  const pool = free.length > 0 ? free : window;
  if (count >= pool.length) {
    return Array.from({ length: count }, (_, i) => pool[i % pool.length]);
  }
  return Array.from({ length: count }, (_, i) => pool[Math.floor((i * pool.length) / count)]);
}

export function planWeek(
  workspace: RoutineWorkspace,
  count: number,
  todayIso: string,
  seed = 0
): RoutineSlot[] {
  const total = Math.max(0, Math.min(7, Math.floor(count)));
  if (total === 0 || workspace.products.length === 0) return [];

  const approved = workspace.products.filter((p) => p.approvedForMarketing);
  const eligible = approved.length > 0 ? approved : workspace.products;

  const campaignCount = new Map<number, number>();
  const formatUse = new Map<string, number>();
  for (const c of workspace.campaigns) {
    if (c.productId === undefined) continue;
    campaignCount.set(c.productId, (campaignCount.get(c.productId) || 0) + 1);
    const key = `${c.productId}|${c.format}`;
    formatUse.set(key, (formatUse.get(key) || 0) + 1);
  }

  const ordered = [...eligible].sort(
    (a, b) => (campaignCount.get(a.id) || 0) - (campaignCount.get(b.id) || 0) || a.id - b.id
  );
  const platforms = preferredPlatforms(workspace.campaigns);
  const days = pickDays(workspace.campaigns, todayIso, total);

  const slots: RoutineSlot[] = [];
  for (let i = 0; i < total; i++) {
    const product = ordered[(i + seed) % ordered.length];
    const start = (i + seed) % ROUTINE_FORMATS.length;
    let best = ROUTINE_FORMATS[start].format;
    let bestUse = Infinity;
    for (let k = 0; k < ROUTINE_FORMATS.length; k++) {
      const candidate = ROUTINE_FORMATS[(start + k) % ROUTINE_FORMATS.length].format;
      const use = formatUse.get(`${product.id}|${candidate}`) || 0;
      if (use < bestUse) {
        best = candidate;
        bestUse = use;
      }
    }
    formatUse.set(`${product.id}|${best}`, bestUse + 1);
    slots.push({
      productId: product.id,
      productName: product.name,
      format: best,
      platform: platforms[(i + seed) % platforms.length],
      scheduledFor: days[i],
    });
  }
  return slots.sort((a, b) => a.scheduledFor.localeCompare(b.scheduledFor));
}

function keyPoints(product: ProductRecord): string[] {
  const verified = (product.verifiedPoints || []).map((p) => p.trim()).filter(Boolean);
  if (verified.length > 0) return verified.slice(0, 3);
  const sentences = product.facts
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 12);
  if (sentences.length > 0) return sentences.slice(0, 3);
  return product.facts.trim() ? [product.facts.trim().slice(0, 160)] : [];
}

function camelTag(text: string): string {
  const words = text.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean).slice(0, 3);
  const body = words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');
  return body.length >= 3 ? `#${body}` : '';
}

export interface RoutineBusiness {
  name: string;
  affiliateUrl?: string;
  affiliateParam?: string;
}

export function buildRoutineDraft(
  slot: RoutineSlot,
  product: ProductRecord,
  business: RoutineBusiness,
  lang: Lang,
  now: Date
): Omit<CampaignDraft, 'id'> {
  const formatDef = ROUTINE_FORMATS.find((f) => f.format === slot.format) || ROUTINE_FORMATS[0];
  const hook = translate(lang, formatDef.hookKey, { name: product.name });
  const points = keyPoints(product);
  const cta = translate(lang, 'rt.cta.default');
  const isAffiliate = Boolean(business.affiliateUrl || business.affiliateParam);

  const baseLink = buildAffiliateDestinationUrl(product.url, business.affiliateUrl, business.affiliateParam);
  const destination = baseLink
    ? appendUtmParams(baseLink, {
        source: slot.platform === ANY_PLATFORM ? 'social' : slot.platform,
        medium: slot.format,
        campaign: product.name,
      })
    : '';
  const ctaLine = destination ? `${cta}: ${destination}` : cta;
  const disclaimer = product.requiredDisclaimers?.trim() ? `\n\n${product.requiredDisclaimers.trim()}` : '';
  const disclosure = isAffiliate ? `\n\n${translate(lang, 'rt.disclosure')}` : '';

  const script = [
    translate(lang, 'rt.label.hook'),
    hook,
    '',
    translate(lang, 'rt.label.points'),
    points.map((p) => `• ${p}`).join('\n'),
    '',
    translate(lang, 'rt.label.cta'),
    ctaLine,
  ].join('\n');

  const caption = [hook, points.map((p) => `• ${p}`).join('\n'), `${ctaLine}${disclaimer}${disclosure}`]
    .filter((part) => part.trim())
    .join('\n\n');

  const rawTags = [camelTag(product.name), camelTag(product.type), '#SmallBusiness'].filter(Boolean);
  const hashtags = Array.from(new Set(filterSafeHashtags(rawTags, product.limits))).slice(0, 4).join(' ');

  const claimNotices = evaluateClaimRestrictions(`${hook}\n${script}\n${caption}`, product.limits);

  return {
    brand: business.name || product.name,
    product: product.name,
    productId: product.id,
    goal: destination ? 'Drive website traffic' : 'Build awareness',
    format: slot.format,
    platform: slot.platform,
    scheduledFor: slot.scheduledFor,
    hook,
    script,
    caption,
    hashtags,
    status: 'Pending review',
    created: now.toLocaleString(),
    facts: product.facts,
    insight: '',
    cta,
    destinationUrl: destination || undefined,
    claimNotices,
    generationMode: 'template',
    conceptSummary: `${slot.format} (${slot.platform}) draft for ${product.name} from saved product facts.`,
    factsUsed: points,
    agentNotes: ['Created by the weekly routine from saved product facts. Review before approving.'],
  };
}
