import type {
  BusinessProfile,
  ProductRecord,
  ResultEntry,
  TrendObservation,
} from '../types/trendpilot';
import { evaluateClaimRestrictions, sanitizeExternalUrl } from './claimCheck';
import { buildWorkspaceLearningSummary } from './learningEngine';
import type { WorkspaceLearningSummary } from './learningEngine';

export interface OpportunityMatch {
  id: string;
  trend: TrendObservation;
  product: ProductRecord;
  score: number;
  tier: 'Strong fit' | 'Promising' | 'Needs review';
  matchedKeywords: string[];
  claimWarnings: string[];
  signals: string[];
  whyItMatters: string;
  recommendedFormat: string;
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'your',
  'about',
  'into',
  'what',
  'when',
  'where',
  'which',
  'their',
  'there',
  'these',
  'those',
  'have',
  'will',
  'more',
  'only',
  'over',
  'some',
  'such',
  'than',
  'very',
  'just',
  'like',
  'good',
  'best',
  'product',
  'products',
  'format',
  'video',
  'trend',
  'canada',
]);

function tokenize(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((word) => word.length >= 3 && !STOP_WORDS.has(word))
    )
  );
}

function inferFormat(trend: TrendObservation): string {
  if (trend.suggestedFormat) return trend.suggestedFormat;
  const text = `${trend.name} ${trend.fit}`.toLowerCase();
  if (trend.observationType === 'customer_question' || text.includes('faq') || text.includes('question')) {
    return 'FAQ / answer a comment';
  }
  if (text.includes('myth') || text.includes('misconception') || text.includes('fact')) {
    return 'Myth vs fact';
  }
  if (text.includes('demo') || text.includes('how to') || text.includes('routine')) {
    return 'Product demonstration';
  }
  if (text.includes('problem') || text.includes('relief') || text.includes('solution')) {
    return 'Problem / solution';
  }
  return 'Trend adaptation';
}

function scoreProductAgainstTrend(
  trend: TrendObservation,
  product: ProductRecord,
  business: BusinessProfile,
  learning?: WorkspaceLearningSummary
): OpportunityMatch {
  const trendText = `${trend.name} ${trend.fit}`.trim();
  const productText = [
    product.name,
    product.type,
    product.facts,
    ...(product.verifiedPoints || []),
    product.audienceNotes || '',
  ].join(' ');

  const trendTokens = tokenize(trendText);
  const productTokens = new Set(tokenize(productText));
  const matchedKeywords = trendTokens.filter((t) => productTokens.has(t));

  let score = 0;
  const signals: string[] = [];

  // 1. Product relevance (up to 35 points)
  const isDirectTie = trend.productId === product.id;
  if (isDirectTie) {
    score += 35;
    signals.push('Directly linked to product');
  } else if (matchedKeywords.length > 0) {
    const overlapPts = Math.min(30, matchedKeywords.length * 10);
    score += overlapPts;
    signals.push(`Topic match: ${matchedKeywords.slice(0, 3).join(', ')}`);
  } else {
    score += 5;
  }

  // 2. Knowledge & marketing readiness (up to 30 points)
  if (product.approvedForMarketing) {
    score += 20;
    signals.push('Approved for marketing');
  }
  if (product.facts.trim().length > 20 || (product.verifiedPoints?.length || 0) > 0) {
    score += 10;
    signals.push('Verified facts ready');
  }

  // 3. Market & source grounding (up to 20 points)
  const bizMarket = (business.market || '').trim().toLowerCase();
  const trendMarket = (trend.market || '').trim().toLowerCase();
  if (
    !bizMarket ||
    !trendMarket ||
    trendMarket.includes(bizMarket) ||
    bizMarket.includes(trendMarket) ||
    trendMarket === 'global'
  ) {
    score += 10;
    signals.push(`Market aligned (${trend.market || business.market})`);
  }
  if (sanitizeExternalUrl(trend.url) && trend.fit.trim().length >= 8) {
    score += 10;
    signals.push('Source & fit documented');
  } else if (sanitizeExternalUrl(trend.url) || trend.fit.trim().length >= 8) {
    score += 5;
  }

  // 4. Claim safety check (up to 15 points)
  const claimWarnings = evaluateClaimRestrictions(trendText, product.limits);
  if (claimWarnings.length === 0) {
    score += 15;
    signals.push('No claim conflicts');
  } else {
    signals.push('Claim caution needed');
  }

  const recommendedFormat = inferFormat(trend);

  // 5. Learning loop feedback (up to +8 / -4 adjustment from real outcomes)
  let learningNote = '';
  if (learning && learning.totalLogged > 0) {
    const matchedFmt = learning.formatStats.find((f) => f.format === recommendedFormat);
    const matchedProd = learning.productStats.find(
      (p) => p.productId === product.id || p.productName.toLowerCase() === product.name.toLowerCase()
    );
    if (matchedFmt?.verdict === 'Winning') {
      score += 6;
      signals.push(`Winning format (${matchedFmt.avgEngagementRate}% eng)`);
      learningNote = `Past results show "${recommendedFormat}" performs strongly here (${matchedFmt.avgEngagementRate}% engagement).`;
    } else if (matchedFmt?.verdict === 'Underperforming') {
      score -= 4;
      signals.push('Format needs fresh hook');
    }
    if (matchedProd && matchedProd.avgScore >= 60) {
      score += 4;
      if (!signals.some((s) => s.includes('Past product'))) {
        signals.push(`Proven product (${matchedProd.totalClicks} clicks)`);
      }
      if (!learningNote && matchedProd.totalClicks > 0) {
        learningNote = `${product.name} previously drove ${matchedProd.totalClicks} destination clicks.`;
      }
    }
  }

  const finalScore = Math.min(100, Math.max(0, score));
  const tier: OpportunityMatch['tier'] =
    finalScore >= 75 && claimWarnings.length === 0
      ? 'Strong fit'
      : finalScore >= 50
        ? 'Promising'
        : 'Needs review';

  const explanationParts: string[] = [];

  if (trend.fit.trim()) {
    explanationParts.push(trend.fit.trim().replace(/\.$/, '') + '.');
  } else if (matchedKeywords.length > 0) {
    explanationParts.push(
      `This observation connects to ${product.name} through shared topics (${matchedKeywords
        .slice(0, 4)
        .join(', ')}) in your product knowledge.`
    );
  } else {
    explanationParts.push(
      `Can be adapted as an educational ${recommendedFormat.toLowerCase()} angle for ${product.name}.`
    );
  }

  if (product.audienceNotes?.trim()) {
    explanationParts.push(`Audience context: ${product.audienceNotes.trim().replace(/\.$/, '')}.`);
  }

  if (learningNote) {
    explanationParts.push(learningNote);
  }

  if (!product.approvedForMarketing) {
    explanationParts.push(
      'Review and mark this product Approved for marketing before publishing campaigns.'
    );
  }

  if (claimWarnings.length > 0) {
    explanationParts.push(
      `Adapt wording carefully—avoid restricted phrasing (${claimWarnings[0]}).`
    );
  }

  return {
    id: `${trend.id}-${product.id}`,
    trend,
    product,
    score: finalScore,
    tier,
    matchedKeywords,
    claimWarnings,
    signals,
    whyItMatters: explanationParts.join(' '),
    recommendedFormat,
  };
}

export function buildOpportunityFeed(
  trends: TrendObservation[],
  products: ProductRecord[],
  business: BusinessProfile,
  results: ResultEntry[] = []
): OpportunityMatch[] {
  if (trends.length === 0 || products.length === 0) return [];

  const learning = results.length > 0 ? buildWorkspaceLearningSummary(results) : undefined;
  const matches: OpportunityMatch[] = [];

  for (const trend of trends) {
    if (trend.productId) {
      const linked = products.find((p) => p.id === trend.productId);
      if (linked) {
        matches.push(scoreProductAgainstTrend(trend, linked, business, learning));
        continue;
      }
    }

    // For general brand observations, evaluate against products and keep the strongest matches
    const scored = products
      .map((product) => scoreProductAgainstTrend(trend, product, business, learning))
      .sort((a, b) => b.score - a.score);

    if (scored.length > 0) {
      matches.push(scored[0]);
      if (scored[1] && scored[1].matchedKeywords.length > 0 && scored[1].score >= 55) {
        matches.push(scored[1]);
      }
    }
  }

  return matches.sort((a, b) => b.score - a.score);
}
