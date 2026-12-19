import { apiUrl, ownerFetch } from './apiBase';
import type { ObservationType } from '../types/trendpilot';

export type KeywordDifficulty = 'easy' | 'medium' | 'hard';

export interface ScannedTrendCandidate {
  id: string;
  name: string;
  observationType: ObservationType;
  suggestedFormat: string;
  hashtags: string[];
  fit: string;
  sourceUrl: string;
  sourceTitle: string;
  market: string;
  publishedAt?: string;
  difficulty?: KeywordDifficulty;
  monthlyVolume?: number;
}

export interface WebTrendScanResponse {
  query: string;
  market: string;
  candidates: ScannedTrendCandidate[];
  groundingSources: Array<{ url: string; title: string }>;
  scannedAt: string;
}

export interface FeedTrendScanResponse {
  query: string;
  market: string;
  candidates: ScannedTrendCandidate[];
  diagnostics: Array<{ label: string; status: string; count: number }>;
  scannedAt: string;
}

function normalizeCandidate(
  raw: Record<string, unknown>,
  idx: number,
  prefix: string
): ScannedTrendCandidate {
  const obsType = raw.observationType;
  const validType: ObservationType =
    obsType === 'competitor' ||
    obsType === 'customer_question' ||
    obsType === 'seasonal'
      ? obsType
      : 'trend';
  return {
    id: `${prefix}-${Date.now()}-${idx}`,
    name: String(raw.name || '').trim(),
    observationType: validType,
    suggestedFormat: String(raw.suggestedFormat || 'Trend adaptation'),
    hashtags: Array.isArray(raw.hashtags) ? raw.hashtags.map(String).filter(Boolean) : [],
    fit: String(raw.fit || '').trim(),
    sourceUrl: String(raw.sourceUrl || '').trim(),
    sourceTitle: String(raw.sourceTitle || '').trim(),
    market: String(raw.market || 'Global').trim(),
    publishedAt: raw.publishedAt ? String(raw.publishedAt) : undefined,
  };
}

export async function scanWebTrends(params: {
  query: string;
  market: string;
  category?: string;
  productNames?: string[];
}): Promise<WebTrendScanResponse> {
  const response = await ownerFetch(apiUrl('/api/trends/scan-web'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = (await response.json()) as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(String(data.error || `Web trend scan failed (HTTP ${response.status}).`));
  }
  const rawList = Array.isArray(data.candidates) ? data.candidates : [];
  return {
    query: String(data.query || params.query),
    market: String(data.market || params.market),
    candidates: rawList.map((item, idx) =>
      normalizeCandidate(item as Record<string, unknown>, idx, 'web')
    ),
    groundingSources: Array.isArray(data.groundingSources)
      ? (data.groundingSources as Array<{ url: string; title: string }>)
      : [],
    scannedAt: String(data.scannedAt || new Date().toISOString()),
  };
}

export async function scanPublicFeeds(params: {
  query: string;
  market: string;
  customFeedUrl?: string;
  includeNews?: boolean;
  includeReddit?: boolean;
}): Promise<FeedTrendScanResponse> {
  const response = await ownerFetch(apiUrl('/api/trends/scan-feeds'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = (await response.json()) as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(String(data.error || `Feed scan failed (HTTP ${response.status}).`));
  }
  const rawList = Array.isArray(data.candidates) ? data.candidates : [];
  return {
    query: String(data.query || params.query),
    market: String(data.market || params.market),
    candidates: rawList.map((item, idx) =>
      normalizeCandidate(item as Record<string, unknown>, idx, 'feed')
    ),
    diagnostics: Array.isArray(data.diagnostics)
      ? (data.diagnostics as Array<{ label: string; status: string; count: number }>)
      : [],
    scannedAt: String(data.scannedAt || new Date().toISOString()),
  };
}

const KEYWORD_STOP_WORDS = new Set([
  'to',
  'the',
  'and',
  'for',
  'of',
  'in',
  'on',
  'is',
  'are',
  'can',
  'when',
  'why',
  'how',
  'where',
  'should',
  'be',
  'a',
  'an',
]);

function toTitleCase(phrase: string): string {
  const minor = new Set(['to', 'of', 'and', 'for', 'in', 'on', 'vs', 'versus', 'or']);
  return phrase
    .split(/\s+/)
    .filter(Boolean)
    .map((word, idx) => {
      const lower = word.toLowerCase();
      if (lower === 'vs' || lower === 'versus') return idx === 0 ? 'Versus' : 'vs';
      if (idx > 0 && minor.has(lower)) return lower;
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');
}

const CATEGORY_HASHTAG_RULES: Array<{ words: string[]; tag: string }> = [
  { words: ['handmade', 'handcrafted', 'artisan', 'craft'], tag: '#Handmade' },
  { words: ['bake', 'bread', 'recipe', 'food', 'snack', 'coffee', 'tea'], tag: '#FoodieFinds' },
  { words: ['skin', 'lotion', 'cream', 'beauty', 'makeup', 'hair'], tag: '#BeautyRoutine' },
  { words: ['fitness', 'workout', 'gym', 'yoga', 'health', 'wellness'], tag: '#HealthyHabits' },
  { words: ['home', 'decor', 'garden', 'plant'], tag: '#HomeAndGarden' },
  { words: ['gift', 'holiday', 'birthday'], tag: '#GiftIdeas' },
  { words: ['fashion', 'outfit', 'clothing', 'jewelry'], tag: '#StyleInspo' },
  { words: ['pet', 'dog', 'cat'], tag: '#PetLovers' },
  { words: ['local', 'shop'], tag: '#SupportSmallBusiness' },
];

function buildHashtagsFromPhrase(phrase: string): string[] {
  const cleanWords = phrase
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  const significant = cleanWords.filter((w) => !KEYWORD_STOP_WORDS.has(w.toLowerCase()));
  const baseWords = (significant.length >= 2 ? significant : cleanWords).slice(0, 4);
  const fullTag =
    '#' + baseWords.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');

  const tags: string[] = [];
  if (fullTag.length > 3) tags.push(fullTag);

  const lower = phrase.toLowerCase();
  for (const rule of CATEGORY_HASHTAG_RULES) {
    if (rule.words.some((w) => new RegExp(`\\b${w}s?\\b`).test(lower))) tags.push(rule.tag);
  }

  return Array.from(new Set(tags)).slice(0, 4);
}

function buildSeoTitleAndMeta(phrase: string): {
  titleSuggestion: string;
  observationType: ObservationType;
  suggestedFormat: string;
} {
  const lower = phrase.toLowerCase();
  const titlePhrase = toTitleCase(phrase);

  if (/\b(vs|versus)\b/.test(lower)) {
    return {
      titleSuggestion: `${titlePhrase}: Key Differences Explained`,
      observationType: 'competitor',
      suggestedFormat: 'Myth vs fact',
    };
  }
  if (/^(is|can|are|when|why|where)\b|\?/.test(lower)) {
    return {
      titleSuggestion: `${titlePhrase}? What to Check Before You Buy`,
      observationType: 'customer_question',
      suggestedFormat: 'FAQ / answer a comment',
    };
  }
  if (/^(how to|guide to|apply|use|read|choose|build|layer)\b/.test(lower)) {
    return {
      titleSuggestion: `${titlePhrase} (Step-by-Step Label Check)`,
      observationType: 'customer_question',
      suggestedFormat: 'Product demonstration',
    };
  }
  return {
    titleSuggestion: `${titlePhrase}: Honest Breakdown & Facts`,
    observationType: 'trend',
    suggestedFormat: 'Trend adaptation',
  };
}

function parseMonthlyVolume(token: string): number | undefined {
  const m = token.match(/^~?([\d,]+)\s*\/?\s*mo$/i);
  if (!m) return undefined;
  const num = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(num) && num > 0 ? num : undefined;
}

function isKeywordNoiseLine(line: string): boolean {
  const lower = line.toLowerCase();
  return (
    lower === '−' ||
    lower === '-' ||
    lower === 'add to calendar' ||
    lower.includes('volume not available') ||
    /^\d+(\.\d+)?[kmb]?\s*(views|posts|videos|likes)?$/i.test(line) ||
    /^(rank|hashtag|posts|views|trend|actions?)$/i.test(line)
  );
}

export function parseBulkHashtagsAndTopics(
  rawText: string,
  market: string
): ScannedTrendCandidate[] {
  const seen = new Set<string>();
  const parsedKeywordItems: ScannedTrendCandidate[] = [];
  const rawLines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // Detect keyword-tool structured or piped lines (e.g. "keyword | easy | ~800/mo" OR multi-line blocks)
  const hasKeywordToolMetrics = rawLines.some(
    (l) =>
      /^(easy|medium|hard|custom)$/i.test(l) ||
      /^~?[\d,]+\/mo$/i.test(l) ||
      /\|\s*(easy|medium|hard|custom)\s*\|/i.test(l)
  );

  if (hasKeywordToolMetrics) {
    let pendingKeyword = '';
    let pendingDifficulty: KeywordDifficulty | undefined;
    let pendingVolume: number | undefined;

    const flushPending = () => {
      if (!pendingKeyword) return;
      const key = pendingKeyword.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        const { titleSuggestion, observationType, suggestedFormat } =
          buildSeoTitleAndMeta(pendingKeyword);
        const hashtags = buildHashtagsFromPhrase(pendingKeyword);
        const metricParts = [
          pendingDifficulty ? `${pendingDifficulty[0].toUpperCase()}${pendingDifficulty.slice(1)} difficulty` : '',
          pendingVolume ? `~${pendingVolume.toLocaleString()}/mo searches` : '',
        ].filter(Boolean);
        parsedKeywordItems.push({
          id: `kw-${Date.now()}-${parsedKeywordItems.length}`,
          name: pendingKeyword,
          observationType,
          suggestedFormat,
          hashtags,
          fit: `${metricParts.length ? `${metricParts.join(' · ')} · ` : ''}Title idea: "${titleSuggestion}"`,
          sourceUrl: '',
          sourceTitle: 'Long-tail keyword pack',
          market,
          difficulty: pendingDifficulty,
          monthlyVolume: pendingVolume,
        });
      }
      pendingKeyword = '';
      pendingDifficulty = undefined;
      pendingVolume = undefined;
    };

    for (const line of rawLines) {
      if (isKeywordNoiseLine(line)) continue;

      // Support piped format: "guide to reading ingredient lists | easy | ~800/mo"
      if (line.includes('|')) {
        flushPending();
        const parts = line.split('|').map((p) => p.trim());
        const kw = parts[0];
        if (!kw || kw.length < 3) continue;
        const diffPart = parts[1]?.toLowerCase();
        pendingKeyword = kw;
        pendingDifficulty =
          diffPart === 'easy' || diffPart === 'medium' || diffPart === 'hard'
            ? diffPart
            : undefined;
        pendingVolume = parts[2] ? parseMonthlyVolume(parts[2]) : undefined;
        flushPending();
        continue;
      }

      const lower = line.toLowerCase();
      if (lower === 'easy' || lower === 'medium' || lower === 'hard') {
        pendingDifficulty = lower;
        continue;
      }
      if (lower === 'custom') {
        pendingDifficulty = undefined;
        continue;
      }
      const vol = parseMonthlyVolume(line);
      if (vol !== undefined) {
        pendingVolume = vol;
        flushPending();
        continue;
      }

      // New keyword line encountered
      if (pendingKeyword) {
        flushPending();
      }
      pendingKeyword = line.replace(/\s+/g, ' ').slice(0, 140);
    }
    flushPending();

    // Sort: easy wins with highest monthly volume first, then medium, then hard
    const diffRank: Record<string, number> = { easy: 0, medium: 1, hard: 2 };
    parsedKeywordItems.sort((a, b) => {
      const ra = a.difficulty ? diffRank[a.difficulty] : 3;
      const rb = b.difficulty ? diffRank[b.difficulty] : 3;
      if (ra !== rb) return ra - rb;
      return (b.monthlyVolume || 0) - (a.monthlyVolume || 0);
    });

    return parsedKeywordItems.slice(0, 80);
  }

  const results: ScannedTrendCandidate[] = [];

  // 1. Extract explicit #hashtags across the entire pasted text
  const hashtagMatches = rawText.match(/#[a-zA-Z0-9_]{2,}/g) || [];
  for (const tag of hashtagMatches) {
    const clean = tag.trim();
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const readable = clean.slice(1).replace(/([a-z])([A-Z])/g, '$1 $2');
    const isQuestion = /myth|fact|faq|why|how|truth/i.test(readable);
    results.push({
      id: `paste-tag-${Date.now()}-${results.length}`,
      name: clean,
      observationType: isQuestion ? 'customer_question' : 'trend',
      suggestedFormat: /myth|fact/i.test(readable)
        ? 'Myth vs fact'
        : isQuestion
          ? 'FAQ / answer a comment'
          : 'Trend adaptation',
      hashtags: [clean],
      fit: `Extracted hashtag "${clean}" from pasted trend list for ${market} short-form testing.`,
      sourceUrl: '',
      sourceTitle: 'Bulk paste extractor',
      market,
    });
  }

  // 2. Also extract meaningful topic/question lines
  const lines = rawText
    .split(/\r?\n|[,;]/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 4);

  for (const line of lines) {
    if (isKeywordNoiseLine(line)) continue;
    if (/^#\S+$/.test(line)) continue;

    const cleanLine = line.replace(/\s+/g, ' ').slice(0, 140);
    const key = cleanLine.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const { titleSuggestion, observationType, suggestedFormat } = buildSeoTitleAndMeta(cleanLine);
    const inlineTags = (cleanLine.match(/#[a-zA-Z0-9_]{2,}/g) || []).slice(0, 4);
    const hashtags = inlineTags.length > 0 ? inlineTags : buildHashtagsFromPhrase(cleanLine);
    results.push({
      id: `paste-line-${Date.now()}-${results.length}`,
      name: cleanLine,
      observationType,
      suggestedFormat,
      hashtags,
      fit: `Title idea: "${titleSuggestion}"`,
      sourceUrl: '',
      sourceTitle: 'Bulk paste extractor',
      market,
    });
  }

  return results.slice(0, 80);
}
