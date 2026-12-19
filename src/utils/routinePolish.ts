import type { CampaignDraft, ProductRecord } from '../types/trendpilot';
import { evaluateClaimRestrictions, filterSafeHashtags } from './claimCheck.ts';

export interface PolishResponse {
  conceptSummary: string;
  hook: string;
  script: string;
  caption: string;
  hashtags: string;
  factsUsed: string[];
  selfCheckNotes: string[];
  model: string;
}

export type PolishGenerator = (payload: {
  business: { name: string; market: string; category: string; audience: string };
  product: {
    name: string;
    type: string;
    price?: string;
    facts: string;
    verifiedPoints?: string[];
    limits?: string;
    requiredDisclaimers?: string;
    audienceNotes?: string;
    approvedForMarketing: boolean;
  };
  goal: string;
  format: string;
  platform?: string;
  cta: string;
  destinationUrl?: string;
  includeDisclosure: boolean;
  approvedOnly?: boolean;
  language?: string;
}) => Promise<PolishResponse>;

export interface PolishBusiness {
  name: string;
  market: string;
  category: string;
  audience: string;
  affiliateUrl?: string;
  affiliateParam?: string;
}

export async function polishDrafts(
  drafts: Array<Omit<CampaignDraft, 'id'>>,
  products: ProductRecord[],
  business: PolishBusiness,
  generate: PolishGenerator,
  language?: string
): Promise<{ drafts: Array<Omit<CampaignDraft, 'id'>>; skippedReason?: string; polished: number }> {
  const out: Array<Omit<CampaignDraft, 'id'>> = [];
  let skippedReason: string | undefined;
  let polished = 0;

  for (const draft of drafts) {
    const product = products.find((p) => p.id === draft.productId);
    if (skippedReason || !product) {
      out.push(draft);
      continue;
    }
    try {
      const result = await generate({
        business: {
          name: business.name,
          market: business.market,
          category: business.category,
          audience: business.audience,
        },
        product: {
          name: product.name,
          type: product.type,
          price: product.price,
          facts: product.facts,
          verifiedPoints: product.verifiedPoints,
          limits: product.limits,
          requiredDisclaimers: product.requiredDisclaimers,
          audienceNotes: product.audienceNotes,
          approvedForMarketing: product.approvedForMarketing,
        },
        goal: draft.goal,
        format: draft.format,
        platform: draft.platform,
        cta: draft.cta,
        destinationUrl: draft.destinationUrl,
        includeDisclosure: Boolean(business.affiliateUrl || business.affiliateParam),
        approvedOnly: false,
        language,
      });

      const hashtags = filterSafeHashtags(result.hashtags.split(/\s+/).filter(Boolean), product.limits).join(' ');
      const text = `${result.conceptSummary}\n${result.hook}\n${result.script}\n${result.caption}`;
      out.push({
        ...draft,
        hook: result.hook || draft.hook,
        script: result.script || draft.script,
        caption: result.caption || draft.caption,
        hashtags: hashtags || draft.hashtags,
        conceptSummary: result.conceptSummary || draft.conceptSummary,
        factsUsed: result.factsUsed.length > 0 ? result.factsUsed : draft.factsUsed,
        claimNotices: evaluateClaimRestrictions(text, product.limits),
        generationMode: 'agent',
        agentNotes: [
          'Created by the weekly routine and polished by the marketing agent. Review before approving.',
          ...result.selfCheckNotes,
        ],
      });
      polished += 1;
    } catch (err) {
      skippedReason = err instanceof Error ? err.message : 'the AI service did not respond';
      out.push(draft);
    }
  }

  return { drafts: out, skippedReason, polished };
}
