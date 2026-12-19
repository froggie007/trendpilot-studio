const RESTRICTED_CLAIM_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\bcures?\b/i, label: 'Uses disease-cure language ("cure")' },
  { pattern: /\btreats?\b/i, label: 'Uses medical treatment language ("treat")' },
  { pattern: /\bprevents?\b/i, label: 'Uses disease-prevention language ("prevent")' },
  { pattern: /\brevers(e|es|ing)\s+(cavit|disease|decay|illness)/i, label: 'Uses disease/cavity reversal claim' },
  { pattern: /\bdiagnos(e|es|is)\b/i, label: 'Uses diagnostic claim language' },
  { pattern: /\bguarantee[sd]?\b/i, label: 'Uses absolute guarantee claim' },
  { pattern: /\bmiracle\b/i, label: 'Uses exaggerated "miracle" claim' },
  { pattern: /\b100%\s*(effective|safe)\b/i, label: 'Uses absolute safety/efficacy percentage' },
];

export function evaluateClaimRestrictions(text: string, productLimits?: string): string[] {
  const notices: string[] = [];

  for (const rule of RESTRICTED_CLAIM_PATTERNS) {
    if (rule.pattern.test(text)) {
      notices.push(rule.label);
    }
  }

  if (productLimits && productLimits.trim()) {
    const restrictedTerms = productLimits
      .split(/[,;\n]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 4);

    for (const term of restrictedTerms) {
      if (text.toLowerCase().includes(term.toLowerCase())) {
        notices.push(`Matches restricted product phrase: "${term}"`);
      }
    }
  }

  return notices;
}

export function stripMentionsAndHashtags(text: string): string {
  return text
    .replace(/@[a-zA-Z0-9_.-]+/g, '')
    .replace(/#[a-zA-Z0-9_]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function filterSafeHashtags(rawTags: string[], productLimits?: string): string[] {
  return rawTags.filter((tag) => {
    const body = tag
      .replace(/^#/, '')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/_/g, ' ');
    if (/(reversecavit|cures?|treats?|prevents?|diagnos|miracle|heals?)/i.test(tag)) {
      return false;
    }
    return evaluateClaimRestrictions(body, productLimits).length === 0;
  });
}

export function sanitizeExternalUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed);
  const withScheme = hasScheme ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function buildAffiliateDestinationUrl(
  productUrl?: string,
  affiliateUrl?: string,
  affiliateParam?: string
): string {
  const cleanParam = (affiliateParam || '').trim().replace(/^[?&]+/, '');
  const safeProd = productUrl ? sanitizeExternalUrl(productUrl) : null;

  if (safeProd && cleanParam) {
    const eqIdx = cleanParam.indexOf('=');
    const parsed = new URL(safeProd);
    if (eqIdx > 0) {
      const key = cleanParam.slice(0, eqIdx);
      const val = cleanParam.slice(eqIdx + 1);
      parsed.searchParams.set(key, val);
      return parsed.toString();
    }
  }

  if (affiliateUrl) {
    const safeAff = sanitizeExternalUrl(affiliateUrl);
    if (safeAff) return safeAff;
  }

  return safeProd || '';
}

export function appendUtmParams(
  rawUrl: string,
  utm: { source?: string; medium?: string; campaign?: string }
): string {
  const safe = sanitizeExternalUrl(rawUrl);
  if (!safe) return '';
  try {
    const parsed = new URL(safe);
    const cleanSlug = (val: string) =>
      val
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '')
        .slice(0, 48);

    if (utm.source && !parsed.searchParams.has('utm_source')) {
      const s = cleanSlug(utm.source);
      if (s) parsed.searchParams.set('utm_source', s);
    }
    if (utm.medium && !parsed.searchParams.has('utm_medium')) {
      const m = cleanSlug(utm.medium);
      if (m) parsed.searchParams.set('utm_medium', m);
    }
    if (utm.campaign && !parsed.searchParams.has('utm_campaign')) {
      const c = cleanSlug(utm.campaign);
      if (c) parsed.searchParams.set('utm_campaign', c);
    }
    return parsed.toString();
  } catch {
    return safe;
  }
}
