import {
  LANGUAGES,
  translate,
  translateDefault,
  useLang,
  useT,
  type Lang,
  type TKey,
} from '../i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Check,
  ChevronDown,
  Copy,
  FileText,
  Globe,
  Image as ImageIcon,
  Link2,
  Loader2,
  ShieldCheck,
  Sparkles,
  Square,
  TrendingUp,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import { MediaPreview } from './MediaPreview';
import { generateAgentDraft } from '../services/agentClient';
import {
  ALLOWED_ASPECT_RATIOS,
  generateAndStoreCampaignImage,
  storeUploadedMediaFile,
} from '../services/mediaPublishClient';
import { createTrackedLink } from '../services/trafficClient';
import { speakWithDeviceVoice, stopAllVoicePlayback } from '../services/voiceClient';
import { mediaRepo } from '../storage/mediaRepository';
import type {
  BusinessProfile,
  CampaignDraft,
  CampaignMediaRef,
  NavSection,
  ProductRecord,
  ResultEntry,
  TrendObservation,
} from '../types/trendpilot';
import {
  appendUtmParams,
  buildAffiliateDestinationUrl,
  evaluateClaimRestrictions,
  filterSafeHashtags,
  sanitizeExternalUrl,
  stripMentionsAndHashtags,
} from '../utils/claimCheck';
import {
  buildWorkspaceLearningSummary,
  formatLearningContextForAgent,
} from '../utils/learningEngine';

interface CampaignStudioPageProps {
  business: BusinessProfile;
  products: ProductRecord[];
  trends: TrendObservation[];
  results: ResultEntry[];
  initialProductId?: number | null;
  initialTrendId?: number | null;
  initialFormat?: string | null;
  initialGoal?: string | null;
  initialDirection?: string | null;
  onCreateCampaign: (draft: Omit<CampaignDraft, 'id'>) => CampaignDraft;
  onUpdateCampaign: (updated: CampaignDraft) => void;
  onApproveCampaign: (id: number) => void;
  onDeleteCampaign: (id: number) => void;
  onNavigate: (page: NavSection) => void;
}

const GOALS = [
  'Build awareness',
  'Educate the audience',
  'Drive website traffic',
  'Generate sales',
  'Grow followers',
];

const TARGET_PLATFORMS = [
  'Multi-platform / Any',
  'Instagram (Reels / Carousel)',
  'Facebook',
  'YouTube Shorts',
  'Pinterest',
  'LinkedIn',
  'Blog / Article',
  'Email Newsletter',
  'TikTok',
];

const FORMATS = [
  'Myth vs fact',
  '3-second curiosity hook',
  'Problem / solution',
  'Behind the scenes',
  'Product demonstration',
  'FAQ / answer a comment',
  'Trend adaptation',
  'Carousel / multi-slide guide',
  'Blog / educational article',
  'Email newsletter',
  'Pinterest pin / visual guide',
];

export function CampaignStudioPage({
  business,
  products,
  trends,
  results,
  initialProductId,
  initialTrendId,
  initialFormat,
  initialGoal,
  initialDirection,
  onCreateCampaign,
  onUpdateCampaign,
  onApproveCampaign,
  onDeleteCampaign,
  onNavigate,
}: CampaignStudioPageProps) {
  const tt = useT();
  const lang = useLang();
  const tx = (value: string) => translateDefault(lang, value);
  const [postLang, setPostLang] = useState<Lang>(lang);
  const pt = (key: TKey, vars?: Record<string, string | number>) => translate(postLang, key, vars);
  const initialProd =
    (initialProductId ? products.find((p) => p.id === initialProductId) : undefined) ||
    products.find((p) => p.approvedForMarketing) ||
    products[0];
  const initialTrend = initialTrendId
    ? trends.find((t) => t.id === initialTrendId)
    : undefined;

  const [generationMode, setGenerationMode] = useState<'agent' | 'template'>('agent');
  const [approvedOnly, setApprovedOnly] = useState(false);

  const [selectedProductId, setSelectedProductId] = useState<string>(() =>
    initialProd ? String(initialProd.id) : 'custom'
  );
  const [brand, setBrand] = useState(business.name || '');
  const [productName, setProductName] = useState(initialProd?.name || '');
  const [goal, setGoal] = useState(GOALS[0]);
  const [platform, setPlatform] = useState(TARGET_PLATFORMS[0]);
  const [format, setFormat] = useState(
    initialFormat && FORMATS.includes(initialFormat) ? initialFormat : FORMATS[0]
  );
  const [scheduledFor, setScheduledFor] = useState('');
  const [facts, setFacts] = useState(initialProd?.facts || '');
  const [limits, setLimits] = useState(initialProd?.limits || '');
  const [selectedTrendId, setSelectedTrendId] = useState<string>(() =>
    initialTrend ? String(initialTrend.id) : ''
  );
  const [insight, setInsight] = useState(() =>
    initialTrend
      ? `${initialTrend.name}${initialTrend.fit ? ` — ${initialTrend.fit}` : ''}`
      : ''
  );
  const [customInstructions, setCustomInstructions] = useState('');
  const [cta, setCta] = useState('Learn more at our website');
  const [destinationUrl, setDestinationUrl] = useState(() =>
    buildAffiliateDestinationUrl(
      initialProd?.url,
      business.affiliateUrl,
      business.affiliateParam
    )
  );
  const [autoUtm, setAutoUtm] = useState(true);
  const [createShortLinkOnDraft, setCreateShortLinkOnDraft] = useState(false);
  const [includeDisclosure, setIncludeDisclosure] = useState(() =>
    Boolean(business.affiliateUrl || business.affiliateParam)
  );
  const [showOverrides, setShowOverrides] = useState(false);

  const [isGenerating, setIsGenerating] = useState(false);
  const [isCreatingLink, setIsCreatingLink] = useState(false);
  const [linkNotice, setLinkNotice] = useState('');
  const [error, setError] = useState('');
  const [latestDraft, setLatestDraft] = useState<CampaignDraft | null>(null);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [isReadingAloud, setIsReadingAloud] = useState(false);

  const [attachedMedia, setAttachedMedia] = useState<CampaignMediaRef | null>(null);
  const [imagePrompt, setImagePrompt] = useState('');
  const [aspectRatio, setAspectRatio] = useState('9:16');
  const [isMediaBusy, setIsMediaBusy] = useState(false);
  const [mediaError, setMediaError] = useState('');
  const savedMediaIdsRef = useRef<Set<string>>(new Set());

  const approvedProducts = products.filter((p) => p.approvedForMarketing);
  const selectableProducts = approvedOnly ? approvedProducts : products;
  const learningSummary = useMemo(() => buildWorkspaceLearningSummary(results), [results]);

  const applyProductToForm = (prod: ProductRecord) => {
    setBrand(business.name || '');
    setProductName(prod.name);
    setFacts(prod.facts);
    setLimits(prod.limits);
    setDestinationUrl(
      buildAffiliateDestinationUrl(prod.url, business.affiliateUrl, business.affiliateParam)
    );
  };

  useEffect(() => {
    if (initialProductId) {
      const target = products.find((p) => p.id === initialProductId);
      if (target) {
        if (approvedOnly && !target.approvedForMarketing) {
          setApprovedOnly(false);
        }
        setSelectedProductId(String(target.id));
        applyProductToForm(target);
        return;
      }
    }
    if (selectableProducts.length > 0 && selectedProductId === 'custom' && !productName) {
      const first = selectableProducts.find((p) => p.approvedForMarketing) || selectableProducts[0];
      setSelectedProductId(String(first.id));
      applyProductToForm(first);
    } else if (selectedProductId !== 'custom') {
      const current = selectableProducts.find((p) => String(p.id) === selectedProductId);
      if (current) {
        applyProductToForm(current);
      } else if (selectableProducts.length > 0) {
        const first = selectableProducts[0];
        setSelectedProductId(String(first.id));
        applyProductToForm(first);
      } else if (approvedOnly) {
        setSelectedProductId('');
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialProductId, products, approvedOnly, business.name, business.affiliateUrl, business.affiliateParam]);

  useEffect(() => {
    if (initialTrendId) {
      const targetTrend = trends.find((t) => t.id === initialTrendId);
      if (targetTrend) {
        setSelectedTrendId(String(targetTrend.id));
        setInsight(`${targetTrend.name}${targetTrend.fit ? ` — ${targetTrend.fit}` : ''}`);
      }
    }
    if (initialFormat && FORMATS.includes(initialFormat)) {
      setFormat(initialFormat);
    }
    if (initialGoal && GOALS.includes(initialGoal)) {
      setGoal(initialGoal);
    }
    if (initialDirection) {
      setCustomInstructions(initialDirection);
    }
  }, [initialTrendId, initialFormat, initialGoal, initialDirection, trends]);

  useEffect(() => {
    setIncludeDisclosure(Boolean(business.affiliateUrl || business.affiliateParam));
  }, [business.affiliateUrl, business.affiliateParam]);

  const handleSelectSavedProduct = (idStr: string) => {
    setSelectedProductId(idStr);
    setError('');
    if (idStr === 'custom') {
      setProductName('');
      setFacts('');
      setLimits('');
      setDestinationUrl(
        buildAffiliateDestinationUrl(undefined, business.affiliateUrl, business.affiliateParam)
      );
      setShowOverrides(true);
      return;
    }
    const found = products.find((p) => String(p.id) === idStr);
    if (found) {
      applyProductToForm(found);
    }
  };

  const handleSelectTrend = (trendIdStr: string) => {
    setSelectedTrendId(trendIdStr);
    const found = trends.find((t) => String(t.id) === trendIdStr);
    if (found) {
      setInsight(`${found.name}${found.fit ? ` — ${found.fit}` : ''}`);
    } else {
      setInsight('');
    }
  };

  const selectedProduct =
    selectedProductId && selectedProductId !== 'custom'
      ? products.find((p) => String(p.id) === selectedProductId)
      : undefined;

  const selectedTrend = selectedTrendId
    ? trends.find((t) => String(t.id) === selectedTrendId)
    : undefined;

  const isCustomMode =
    !approvedOnly && (selectedProductId === 'custom' || products.length === 0);

  const resolveCampaignLinks = async (
    rawSafeLink: string | null,
    resolvedProduct: string
  ): Promise<{
    finalDest: string | null;
    trackedCode?: string;
    trackedShortUrl?: string;
  }> => {
    if (!rawSafeLink) {
      return { finalDest: null };
    }
    const utmSource = platform === 'Multi-platform / Any' ? 'social' : platform;
    const finalDest = autoUtm
      ? appendUtmParams(rawSafeLink, {
          source: utmSource,
          medium: format,
          campaign: resolvedProduct,
        })
      : rawSafeLink;

    if (!createShortLinkOnDraft) {
      return { finalDest };
    }

    try {
      const { link, shortUrl } = await createTrackedLink({
        destinationUrl: finalDest,
        label: `${resolvedProduct} — ${platform}`,
        productId: selectedProduct?.id,
        platform,
        utmSource,
        utmMedium: format,
        utmCampaign: resolvedProduct,
      });
      return {
        finalDest,
        trackedCode: link.code,
        trackedShortUrl: shortUrl,
      };
    } catch {
      return { finalDest };
    }
  };

  const buildTemplateDraft = (
    resolvedBrand: string,
    resolvedProduct: string,
    finalDest: string | null,
    trackedCode?: string,
    trackedShortUrl?: string
  ) => {
    const hookKeys: Record<string, TKey> = {
      'Myth vs fact': 'tpl.hook.myth',
      '3-second curiosity hook': 'tpl.hook.curiosity',
      'Problem / solution': 'tpl.hook.problem',
      'FAQ / answer a comment': 'tpl.hook.faq',
      'Behind the scenes': 'tpl.hook.behind',
      'Product demonstration': 'tpl.hook.demo',
      'Trend adaptation': 'tpl.hook.trend',
      'Carousel / multi-slide guide': 'tpl.hook.carousel',
      'Blog / educational article': 'tpl.hook.blog',
      'Email newsletter': 'tpl.hook.email',
      'Pinterest pin / visual guide': 'tpl.hook.pin',
    };
    const formatName = translateDefault(postLang, format);
    const platformName = translateDefault(postLang, platform);

    const publishLink = trackedShortUrl || finalDest;
    const ctaLine = publishLink
      ? `${cta.trim() || pt('rt.cta.default')}: ${publishLink}`
      : cta.trim() || pt('rt.cta.default');
    const disclosureLine = includeDisclosure
      ? `\n\n${pt('rt.disclosure')}`
      : '';

    const hook = pt(hookKeys[format] || 'tpl.hook.trend', { product: resolvedProduct });
    const pointsBlock =
      selectedProduct?.verifiedPoints && selectedProduct.verifiedPoints.length > 0
        ? `${facts.trim()}\n\n${pt('tpl.l.proof')}\n${selectedProduct.verifiedPoints.map((pt) => `• ${pt}`).join('\n')}`
        : facts.trim();
    const cleanedInsight = stripMentionsAndHashtags(insight);
    const contextBlock = cleanedInsight
      ? pt('tpl.ctx.insight', { insight: cleanedInsight.slice(0, 180), product: resolvedProduct })
      : selectedProduct?.audienceNotes?.trim() ||
        pt('tpl.ctx.default');
    const productDisclaimer = selectedProduct?.requiredDisclaimers?.trim()
      ? `\n\n${selectedProduct.requiredDisclaimers.trim()}`
      : '';

    const isBlog = format === 'Blog / educational article';
    const isEmail = format === 'Email newsletter';
    const isCarousel = format === 'Carousel / multi-slide guide';
    const isPin = format === 'Pinterest pin / visual guide';

    const script = [
      isBlog
        ? pt('tpl.l.article')
        : isEmail
          ? pt('tpl.l.subject')
          : isCarousel
            ? pt('tpl.l.cover')
            : isPin
              ? pt('tpl.l.pinTitle')
              : pt('rt.label.hook'),
      hook,
      '',
      isBlog
        ? pt('tpl.l.sections')
        : isEmail
          ? pt('tpl.l.emailBody')
          : isCarousel
            ? pt('tpl.l.slides')
            : isPin
              ? pt('tpl.l.pinHigh')
              : pt('tpl.l.main'),
      pointsBlock,
      '',
      isBlog ? pt('tpl.l.takeaway') : pt('tpl.l.context'),
      contextBlock,
      '',
      pt('rt.label.cta'),
      ctaLine,
    ].join('\n');

    const caption = `${resolvedBrand} | ${resolvedProduct}\n\n${pt('tpl.caption')}\n\n${ctaLine}${productDisclaimer}${disclosureLine}`;
    const rawLinkedTags = Array.from(
      new Set(
        (`${insight} ${selectedTrend?.fit || ''}`.match(/#[a-zA-Z0-9_]{2,}/g) || []).slice(0, 6)
      )
    );
    const linkedTags = filterSafeHashtags(rawLinkedTags, limits).slice(0, 4);
    const baseTags = includeDisclosure
      ? [pt('tpl.tag1'), pt('tpl.tag2'), pt('tpl.tag3'), pt('tpl.tag4')]
      : [pt('tpl.tag1'), pt('tpl.tag2'), pt('tpl.tag3')];
    const hashtags = Array.from(new Set([...linkedTags, ...baseTags])).join(' ');

    const conceptSummary = cleanedInsight
      ? pt('tpl.concept.insight', {
          format: formatName,
          platform: platformName,
          product: resolvedProduct,
          insight: cleanedInsight.slice(0, 120),
        })
      : pt('tpl.concept.default', {
          format: formatName,
          platform: platformName,
          product: resolvedProduct,
        });

    const factsUsed = [
      facts.trim().slice(0, 220),
      ...(selectedProduct?.verifiedPoints || []),
    ].filter(Boolean);

    const claimNotices = evaluateClaimRestrictions(
      `${conceptSummary}\n${hook}\n${script}\n${caption}\n${insight}`,
      limits
    );

    const created = onCreateCampaign({
      brand: resolvedBrand,
      product: resolvedProduct,
      productId: selectedProduct?.id,
      goal,
      format,
      platform,
      scheduledFor: scheduledFor || undefined,
      hook,
      script,
      caption,
      hashtags,
      status: 'Pending review',
      created: new Date().toLocaleString(),
      facts: facts.trim(),
      insight: insight.trim(),
      cta: cta.trim() || pt('rt.cta.default'),
      destinationUrl: finalDest || undefined,
      trackedLinkCode: trackedCode,
      trackedShortUrl,
      claimNotices,
      generationMode: 'template',
      conceptSummary,
      factsUsed,
      agentNotes: [
        tt('tpl.note.local', { platform: tx(platform) }),
        selectedProduct?.approvedForMarketing
          ? tt('tpl.note.approved')
          : tt('tpl.note.notApproved'),
      ],
      media: attachedMedia || undefined,
    });
    if (attachedMedia) {
      savedMediaIdsRef.current.add(attachedMedia.mediaId);
    }
    setLatestDraft(created);
    setLinkNotice('');
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isGenerating) return;

    if (approvedOnly && approvedProducts.length === 0) {
      setError(
        tt('st.e.noApprovedGuard')
      );
      return;
    }

    const resolvedBrand = brand.trim() || business.name || tt('st.e.yourBrand');
    const resolvedProduct = productName.trim() || selectedProduct?.name || '';

    if (!resolvedProduct) {
      setError(tt('st.e.pickProduct'));
      return;
    }
    if (approvedOnly && selectedProduct && !selectedProduct.approvedForMarketing) {
      setError(tt('st.e.onlyApproved'));
      return;
    }
    if (!facts.trim() && !(selectedProduct?.verifiedPoints?.length)) {
      setError(
        tt('st.e.noFacts')
      );
      return;
    }

    setError('');
    setLinkNotice('');
    const rawSafeLink = destinationUrl.trim() ? sanitizeExternalUrl(destinationUrl.trim()) : null;

    if (generationMode === 'template') {
      const { finalDest, trackedCode, trackedShortUrl } = await resolveCampaignLinks(
        rawSafeLink,
        resolvedProduct
      );
      buildTemplateDraft(resolvedBrand, resolvedProduct, finalDest, trackedCode, trackedShortUrl);
      return;
    }

    setIsGenerating(true);
    try {
      const { finalDest, trackedCode, trackedShortUrl } = await resolveCampaignLinks(
        rawSafeLink,
        resolvedProduct
      );
      const publishLink = trackedShortUrl || finalDest;

      const agentResult = await generateAgentDraft({
        business: {
          name: resolvedBrand,
          market: business.market || '',
          category: business.category || '',
          audience: business.audience || '',
        },
        product: {
          name: resolvedProduct,
          type: selectedProduct?.type || 'Product',
          price: selectedProduct?.price || '',
          facts: facts.trim(),
          verifiedPoints: selectedProduct?.verifiedPoints || [],
          limits: limits.trim(),
          requiredDisclaimers: selectedProduct?.requiredDisclaimers || '',
          audienceNotes: selectedProduct?.audienceNotes || '',
          approvedForMarketing: Boolean(selectedProduct?.approvedForMarketing),
        },
        trend: selectedTrend
          ? {
              name: selectedTrend.name,
              observationType: selectedTrend.observationType,
              market: selectedTrend.market,
              fit: selectedTrend.fit,
            }
          : insight.trim()
            ? {
                name: insight.trim(),
                market: business.market || '',
              }
            : undefined,
        goal,
        format,
        platform,
        cta: cta.trim() || 'Learn more at our website',
        destinationUrl: publishLink || undefined,
        includeDisclosure,
        customInstructions: customInstructions.trim() || undefined,
        approvedOnly,
        language: postLang,
        learningInsights: formatLearningContextForAgent(
          learningSummary,
          selectedProduct?.id,
          format
        ),
      });

      let finalCaption = agentResult.caption;
      const requiredDisclaimer = selectedProduct?.requiredDisclaimers?.trim();
      if (
        requiredDisclaimer &&
        !finalCaption.toLowerCase().includes(requiredDisclaimer.toLowerCase())
      ) {
        finalCaption = `${finalCaption}\n\n${requiredDisclaimer}`;
      }
      if (includeDisclosure && !/affiliate/i.test(finalCaption)) {
        finalCaption = `${finalCaption}\n\nDisclosure: Affiliate link — I may earn a commission on qualifying purchases.`;
      }
      if (publishLink && !finalCaption.includes(publishLink)) {
        finalCaption = `${finalCaption}\n\n${publishLink}`;
      }

      let finalHashtags = agentResult.hashtags;
      if (includeDisclosure && !/#affiliate\b/i.test(finalHashtags)) {
        finalHashtags = `${finalHashtags} #Affiliate`.trim();
      }

      const claimNotices = evaluateClaimRestrictions(
        `${agentResult.conceptSummary}\n${agentResult.hook}\n${agentResult.script}\n${finalCaption}\n${finalHashtags}`,
        limits
      );

      const created = onCreateCampaign({
        brand: resolvedBrand,
        product: resolvedProduct,
        productId: selectedProduct?.id,
        goal,
        format,
        platform,
        scheduledFor: scheduledFor || undefined,
        hook: agentResult.hook,
        script: agentResult.script,
        caption: finalCaption,
        hashtags: finalHashtags,
        status: 'Pending review',
        created: new Date().toLocaleString(),
        facts: facts.trim(),
        insight: insight.trim(),
        cta: cta.trim() || pt('rt.cta.default'),
        destinationUrl: finalDest || undefined,
        trackedLinkCode: trackedCode,
        trackedShortUrl,
        claimNotices,
        generationMode: 'agent',
        conceptSummary: agentResult.conceptSummary,
        factsUsed: agentResult.factsUsed,
        agentNotes: agentResult.selfCheckNotes,
        media: attachedMedia || undefined,
      });
      if (attachedMedia) {
        savedMediaIdsRef.current.add(attachedMedia.mediaId);
      }
      setLatestDraft(created);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : tt('st.e.agent')
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const handleCreateTrackedLinkForLatest = async () => {
    if (!latestDraft || isCreatingLink) return;
    const rawDest =
      latestDraft.destinationUrl ||
      sanitizeExternalUrl(destinationUrl.trim()) ||
      sanitizeExternalUrl(business.url || '');
    if (!rawDest) {
      setLinkNotice(tt('st.e.needUrl'));
      return;
    }

    setIsCreatingLink(true);
    setLinkNotice('');
    try {
      const plat = latestDraft.platform || platform;
      const utmSource = plat === 'Multi-platform / Any' ? 'social' : plat;
      const { link, shortUrl } = await createTrackedLink({
        destinationUrl: rawDest,
        label: `${latestDraft.product} — ${plat}`,
        campaignId: latestDraft.id,
        productId: latestDraft.productId,
        platform: plat,
        utmSource,
        utmMedium: latestDraft.format,
        utmCampaign: latestDraft.product,
      });
      const updated: CampaignDraft = {
        ...latestDraft,
        destinationUrl: rawDest,
        trackedLinkCode: link.code,
        trackedShortUrl: shortUrl,
      };
      onUpdateCampaign(updated);
      setLatestDraft(updated);
      navigator.clipboard?.writeText(shortUrl).catch(() => {});
      setLinkNotice(tt('st.n.linkCreated', { url: shortUrl }));
    } catch (err) {
      setLinkNotice(err instanceof Error ? err.message : tt('st.e.linkFail'));
    } finally {
      setIsCreatingLink(false);
    }
  };

  const cleanupUnsavedMedia = (media: CampaignMediaRef | null) => {
    if (
      media &&
      !savedMediaIdsRef.current.has(media.mediaId) &&
      !products.some((p) => p.media?.mediaId === media.mediaId)
    ) {
      void mediaRepo.deleteMedia(media.mediaId);
    }
  };

  const handleMediaFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setMediaError('');
    setIsMediaBusy(true);
    try {
      const nextMedia = await storeUploadedMediaFile(file);
      cleanupUnsavedMedia(attachedMedia);
      setAttachedMedia(nextMedia);
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : tt('st.e.mediaFail'));
    } finally {
      setIsMediaBusy(false);
    }
  };

  const handleGenerateMediaImage = async () => {
    if (isMediaBusy) return;
    const resolvedProduct = productName.trim() || selectedProduct?.name || 'featured product';
    const promptToUse =
      imagePrompt.trim() ||
      `Clean editorial lifestyle visual showcasing ${resolvedProduct}${insight.trim() ? `, theme: ${insight.trim().slice(0, 120)}` : ''}`;

    setMediaError('');
    setIsMediaBusy(true);
    try {
      const nextMedia = await generateAndStoreCampaignImage({
        prompt: promptToUse,
        aspectRatio,
        productName: resolvedProduct,
        productFacts: facts.trim().slice(0, 320),
      });
      cleanupUnsavedMedia(attachedMedia);
      setAttachedMedia(nextMedia);
    } catch (err) {
      setMediaError(
        err instanceof Error ? err.message : tt('st.e.imageFail')
      );
    } finally {
      setIsMediaBusy(false);
    }
  };

  const handleRemoveAttachedMedia = () => {
    cleanupUnsavedMedia(attachedMedia);
    setAttachedMedia(null);
    setMediaError('');
  };

  const handleCopy = (draft: CampaignDraft) => {
    const text = [draft.hook, draft.script, draft.caption, draft.hashtags].join('\n\n');
    navigator.clipboard.writeText(text).then(() => {
      setCopiedId(draft.id);
      setTimeout(() => setCopiedId(null), 2000);
    });
  };

  return (
    <div className="space-y-8">
      <section className="rounded-xl border border-slate-800 bg-[#111927] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">
              {tt('st.title')}
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              {tt('st.intro')}
            </p>
          </div>

          <div className="flex items-center gap-1 rounded-lg bg-[#0b111b] p-1">
            <button
              type="button"
              onClick={() => {
                setGenerationMode('agent');
                setError('');
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                generationMode === 'agent'
                  ? 'bg-slate-800 text-teal-400'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Bot className="h-3.5 w-3.5" />
              {tt('aq.mode.agent')}
            </button>
            <button
              type="button"
              onClick={() => {
                setGenerationMode('template');
                setError('');
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                generationMode === 'template'
                  ? 'bg-slate-800 text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              {tt('aq.mode.template')}
            </button>
          </div>
        </div>

        {products.length === 0 && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#0b111b] px-4 py-3 text-xs text-slate-300">
            <span>
              {tt('st.noProducts')}
            </span>
            <button
              type="button"
              onClick={() => onNavigate('importer')}
              className="inline-flex items-center gap-1.5 font-medium text-teal-400 hover:text-teal-300 whitespace-nowrap shrink-0"
            >
              <Globe className="h-3.5 w-3.5" />
              {tt('st.importFirst')}
            </button>
          </div>
        )}

        {learningSummary.totalLogged > 0 && learningSummary.recommendations[0] && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#0b111b] px-4 py-3 text-xs text-slate-300">
            <span className="flex items-center gap-2">
              <TrendingUp className="h-3.5 w-3.5 text-teal-400 shrink-0" />
              <span>
                <strong className="font-medium text-slate-100">{tt('st.learning')}</strong>{' '}
                {learningSummary.recommendations[0]}
              </span>
            </span>
            <button
              type="button"
              onClick={() => onNavigate('results')}
              className="font-medium text-teal-400 hover:text-teal-300 whitespace-nowrap shrink-0"
            >
              {tt('st.viewResults')}
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 grid gap-4 md:grid-cols-2">
          <div className="space-y-2 md:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-300">
                {tt('st.productFrom', {
                  count: selectableProducts.length,
                  suffix: approvedOnly ? tt('st.approvedSuffix') : '',
                })}
              </span>
              {products.length > 0 && (
                <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-400 hover:text-slate-200">
                  <input
                    type="checkbox"
                    checked={approvedOnly}
                    onChange={(e) => setApprovedOnly(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-600 bg-[#0b111b] text-teal-400"
                  />
                  <span>{tt('st.approvedOnly', { count: approvedProducts.length })}</span>
                </label>
              )}
            </div>

            {approvedOnly && approvedProducts.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-800/60 bg-amber-950/25 px-4 py-3 text-xs text-amber-200">
                <span>
                  {tt('st.noApproved')}
                </span>
                <button
                  type="button"
                  onClick={() => onNavigate('business')}
                  className="font-medium text-teal-400 hover:text-teal-300 whitespace-nowrap shrink-0"
                >
                  {tt('nav.business')}
                </button>
              </div>
            ) : (
              <select
                value={selectedProductId}
                onChange={(e) => handleSelectSavedProduct(e.target.value)}
                className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
              >
                {selectableProducts.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.name}
                    {p.price ? ` · ${p.price}` : ''}
                    {p.approvedForMarketing ? ' (Approved)' : ''}
                  </option>
                ))}
                {!approvedOnly && <option value="custom">{tt('st.custom')}</option>}
              </select>
            )}
          </div>

          {selectedProduct && !isCustomMode && (
            <div className="rounded-lg bg-[#0b111b] p-4 text-xs md:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-slate-200">
                  {tt('st.loadedFrom', {
                    business: business.name || tt('st.workspace'),
                    product: selectedProduct.name,
                  })}
                </span>
                <button
                  type="button"
                  onClick={() => setShowOverrides((v) => !v)}
                  className="inline-flex items-center gap-1 text-teal-400 hover:text-teal-300"
                >
                  {showOverrides ? tt('st.hideDetails') : tt('st.customize')}
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform ${showOverrides ? 'rotate-180' : ''}`}
                  />
                </button>
              </div>
              <p className="mt-2 leading-relaxed text-slate-400">{facts}</p>
              {selectedProduct.verifiedPoints && selectedProduct.verifiedPoints.length > 0 && (
                <p className="mt-1.5 text-slate-400">
                  {selectedProduct.verifiedPoints.length} verified talking{' '}
                  {selectedProduct.verifiedPoints.length === 1 ? 'point' : 'points'} included
                </p>
              )}
              {destinationUrl && (
                <p className="mt-2 break-all font-mono-tabular text-teal-400">
                  {tt('st.linkLabel', { url: destinationUrl })}
                </p>
              )}
              {limits && <p className="mt-1.5 text-amber-300/90">Restrictions: {limits}</p>}
              {selectedProduct.requiredDisclaimers && (
                <p className="mt-1.5 text-slate-400">
                  {tt('st.disclaimerLabel', { text: selectedProduct.requiredDisclaimers || '' })}
                </p>
              )}
              {!selectedProduct.approvedForMarketing && (
                <p className="mt-2 text-amber-300/90">
                  {tt('st.notApprovedNote')}
                </p>
              )}
            </div>
          )}

          <label className="block space-y-1.5 md:col-span-2">
            <span className="text-xs font-medium text-slate-300">{tt('st.postLang')}</span>
            <select
              value={postLang}
              onChange={(e) => setPostLang(e.target.value as Lang)}
              className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none md:w-64"
            >
              {LANGUAGES.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>

          <div className="grid gap-4 md:col-span-2 md:grid-cols-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-300">{tt('st.platform')}</span>
              <select
                value={platform}
                onChange={(e) => setPlatform(e.target.value)}
                className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
              >
                {TARGET_PLATFORMS.map((p) => (
                  <option key={p} value={p}>
                    {tx(p)}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-300">{tt('st.format')}</span>
              <select
                value={format}
                onChange={(e) => setFormat(e.target.value)}
                className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
              >
                {FORMATS.map((f) => (
                  <option key={f} value={f}>
                    {tx(f)}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-300">{tt('st.goal')}</span>
              <select
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
              >
                {GOALS.map((g) => (
                  <option key={g} value={g}>
                    {tx(g)}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-300">
                {tt('st.date')}
              </span>
              <input
                type="date"
                value={scheduledFor}
                onChange={(e) => setScheduledFor(e.target.value)}
                className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
              />
            </label>
          </div>

          {trends.length > 0 && (
            <label className="block space-y-1.5 md:col-span-2">
              <span className="text-xs font-medium text-slate-300">
                {tt('st.linked')}
              </span>
              <select
                value={selectedTrendId}
                onChange={(e) => handleSelectTrend(e.target.value)}
                className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
              >
                <option value="">{tt('st.noneAngle')}</option>
                {trends.map((t) => (
                  <option key={t.id} value={String(t.id)}>
                    {t.name} ({t.market})
                  </option>
                ))}
              </select>
            </label>
          )}

          {generationMode === 'agent' && (
            <label className="block space-y-1.5 md:col-span-2">
              <span className="text-xs font-medium text-slate-300">
                {tt('st.direction')}
              </span>
              <input
                type="text"
                value={customInstructions}
                onChange={(e) => setCustomInstructions(e.target.value)}
                placeholder={tt('st.ph.direction')}
                className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
              />
            </label>
          )}

          {(isCustomMode || showOverrides) && (
            <>
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">{tt('st.business')}</span>
                <input
                  type="text"
                  value={brand}
                  onChange={(e) => setBrand(e.target.value)}
                  placeholder={tt('st.ph.brand')}
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">{tt('st.productOrService')}</span>
                <input
                  type="text"
                  value={productName}
                  onChange={(e) => setProductName(e.target.value)}
                  placeholder={tt('biz.pName')}
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                />
              </label>

              <label className="block space-y-1.5 md:col-span-2">
                <span className="text-xs font-medium text-slate-300">{tt('st.facts')}</span>
                <textarea
                  rows={3}
                  value={facts}
                  onChange={(e) => setFacts(e.target.value)}
                  placeholder={tt('st.ph.facts')}
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
                />
              </label>

              <label className="block space-y-1.5 md:col-span-2">
                <span className="text-xs font-medium text-slate-300">
                  {tt('st.insight')}
                </span>
                <textarea
                  rows={2}
                  value={insight}
                  onChange={(e) => setInsight(e.target.value)}
                  placeholder={tt('st.ph.insight')}
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">{tt('st.cta')}</span>
                <input
                  type="text"
                  value={cta}
                  onChange={(e) => setCta(e.target.value)}
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">
                  {tt('st.link')}
                </span>
                <input
                  type="text"
                  value={destinationUrl}
                  onChange={(e) => setDestinationUrl(e.target.value)}
                  placeholder="https://yourwebsite.com/product"
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
                />
              </label>
            </>
          )}

          <div className="space-y-3 rounded-lg border border-slate-800 bg-[#0b111b] p-4 md:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-medium text-slate-200">
                  {tt('st.media')}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  {tt('st.mediaHint')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {selectedProduct?.media?.kind === 'image' &&
                  attachedMedia?.mediaId !== selectedProduct.media.mediaId && (
                    <button
                      type="button"
                      onClick={() => {
                        cleanupUnsavedMedia(attachedMedia);
                        setAttachedMedia(selectedProduct.media || null);
                        setMediaError('');
                      }}
                      disabled={isMediaBusy}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-teal-500/40 bg-teal-950/30 px-3 py-1.5 text-xs font-medium text-teal-300 hover:border-teal-400 whitespace-nowrap shrink-0"
                    >
                      <ImageIcon className="h-3.5 w-3.5" />
                      {tt('st.useProductPhoto')}
                    </button>
                  )}
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-[#111927] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-600 whitespace-nowrap shrink-0">
                  <Upload className="h-3.5 w-3.5 text-teal-400" />
                  {tt('st.uploadMedia')}
                  <input
                    type="file"
                    accept="image/*,video/*"
                    onChange={handleMediaFileChange}
                    disabled={isMediaBusy}
                    className="sr-only"
                  />
                </label>
              </div>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-[220px_1fr_auto]">
              <select
                value={aspectRatio}
                onChange={(e) => setAspectRatio(e.target.value)}
                disabled={isMediaBusy}
                className="rounded-lg border border-slate-700/80 bg-[#111927] px-3 py-2 text-xs text-slate-100 focus:border-teal-400 focus:outline-none"
              >
                {ALLOWED_ASPECT_RATIOS.map((ar) => (
                  <option key={ar.id} value={ar.id}>
                    {ar.label}
                  </option>
                ))}
              </select>

              <input
                type="text"
                value={imagePrompt}
                onChange={(e) => setImagePrompt(e.target.value)}
                disabled={isMediaBusy}
                placeholder={tt('st.ph.image')}
                className="rounded-lg border border-slate-700/80 bg-[#111927] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
              />

              <button
                type="button"
                onClick={handleGenerateMediaImage}
                disabled={isMediaBusy}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-teal-500/40 bg-teal-950/30 px-3.5 py-2 text-xs font-medium text-teal-300 hover:border-teal-400 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {isMediaBusy ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {tt('st.working')}
                  </>
                ) : (
                  <>
                    <ImageIcon className="h-3.5 w-3.5" />
                    {tt('st.createImage')}
                  </>
                )}
              </button>
            </div>

            {mediaError && (
              <p className="text-xs text-red-300">{mediaError}</p>
            )}

            {attachedMedia && (
              <div className="space-y-2 border-t border-slate-800/80 pt-3">
                <MediaPreview media={attachedMedia} compact />
                <button
                  type="button"
                  onClick={handleRemoveAttachedMedia}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-400 hover:text-red-400"
                >
                  <X className="h-3.5 w-3.5" />
                  {tt('st.removeAttachment')}
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-2.5 text-xs text-slate-300 md:col-span-2">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={autoUtm}
                onChange={(e) => setAutoUtm(e.target.checked)}
                className="h-4 w-4 rounded border-slate-600 bg-[#0b111b] text-teal-400"
              />
              <span>{tt('st.utm')}</span>
            </label>

            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={createShortLinkOnDraft}
                onChange={(e) => setCreateShortLinkOnDraft(e.target.checked)}
                className="h-4 w-4 rounded border-slate-600 bg-[#0b111b] text-teal-400"
              />
              <span>{tt('st.trackedLink')}</span>
            </label>

            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={includeDisclosure}
                onChange={(e) => setIncludeDisclosure(e.target.checked)}
                className="h-4 w-4 rounded border-slate-600 bg-[#0b111b] text-teal-400"
              />
              <span>{tt('st.disclosure')}</span>
            </label>
          </div>

          {error && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-900/70 bg-red-950/30 px-4 py-3 text-xs text-red-200 md:col-span-2">
              <span>{error}</span>
              {generationMode === 'agent' && (
                <button
                  type="button"
                  onClick={() => {
                    setGenerationMode('template');
                    setError('');
                  }}
                  className="font-medium text-teal-400 hover:text-teal-300 whitespace-nowrap shrink-0"
                >
                  {tt('st.switchOffline')}
                </button>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-4 md:col-span-2">
            <button
              type="submit"
              disabled={isGenerating || (approvedOnly && approvedProducts.length === 0)}
              className="inline-flex items-center gap-2 rounded-lg bg-teal-400 px-4 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-teal-300 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {tt('st.draftingAgent')}
                </>
              ) : generationMode === 'agent' ? (
                <>
                  <Sparkles className="h-4 w-4" />
                  {tt('st.draftAgent')}
                </>
              ) : (
                <>
                  <FileText className="h-4 w-4" />
                  {tt('st.draftOffline')}
                </>
              )}
            </button>
            <span className="text-xs text-slate-500">
              {generationMode === 'agent'
                ? tt('st.footAgent')
                : tt('st.footOffline')}
            </span>
          </div>
        </form>
      </section>

      {isGenerating && (
        <section className="space-y-3 rounded-xl border border-slate-800 bg-[#111927] p-6">
          <div className="h-5 w-1/3 animate-pulse rounded bg-slate-800" />
          <div className="h-4 w-2/3 animate-pulse rounded bg-slate-800/80" />
          <div className="h-28 w-full animate-pulse rounded bg-slate-900" />
        </section>
      )}

      {latestDraft && !isGenerating && (
        <section className="rounded-xl border border-slate-800 bg-[#111927] p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
            <div>
              <h3 className="text-base font-semibold text-slate-100">
                {latestDraft.brand} · {latestDraft.product}
              </h3>
              <p className="mt-0.5 text-xs text-slate-400">
                {latestDraft.generationMode === 'agent'
                  ? tt('aq.mode.agent')
                  : tt('aq.mode.template')}{' '}
                {latestDraft.platform ? `· ${tx(latestDraft.platform)} ` : ''}
                · {tx(latestDraft.format)} · {tx(latestDraft.goal)}
                {latestDraft.scheduledFor ? ` · Scheduled ${latestDraft.scheduledFor}` : ''} ·{' '}
                {latestDraft.created}
              </p>
            </div>
            <span
              className={`text-xs font-medium ${
                latestDraft.status === 'Approved for manual publishing'
                  ? 'text-emerald-400'
                  : 'text-amber-400'
              }`}
            >
              {latestDraft.status === 'Approved for manual publishing' ? tt('status.approved') : tt('status.pending')}
            </span>
          </div>

          {latestDraft.claimNotices.length > 0 ? (
            <div className="mt-4 rounded-lg border border-amber-800/60 bg-amber-950/30 p-4 text-xs text-amber-200">
              <div className="flex items-center gap-2 font-semibold">
                <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
                {tt('st.claimNotices')}
              </div>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-amber-200/90">
                {latestDraft.claimNotices.map((n, idx) => (
                  <li key={idx}>{n}</li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="mt-4 flex items-center gap-2 text-xs text-emerald-400">
              <ShieldCheck className="h-4 w-4 shrink-0" />
              {tt('st.claimPassed')}
            </div>
          )}

          <div className="mt-5 space-y-4 text-sm">
            {latestDraft.media && (
              <div>
                <p className="mb-1.5 text-xs font-medium text-slate-400">{tt('st.attachedMedia')}</p>
                <MediaPreview media={latestDraft.media} />
              </div>
            )}

            {latestDraft.conceptSummary && (
              <div className="rounded-lg bg-[#0b111b] p-4">
                <p className="text-xs font-medium text-teal-400">{tt('aq.concept')}</p>
                <p className="mt-1 text-slate-200">{latestDraft.conceptSummary}</p>
              </div>
            )}

            <div>
              <p className="text-xs font-medium text-slate-400">{tt('aq.hookHeadline')}</p>
              <p className="mt-1 text-slate-100">{latestDraft.hook}</p>
            </div>

            <div>
              <p className="text-xs font-medium text-slate-400">{tt('aq.script')}</p>
              <pre className="mt-1 whitespace-pre-wrap font-sans text-sm text-slate-200">
                {latestDraft.script}
              </pre>
            </div>

            <div>
              <p className="text-xs font-medium text-slate-400">{tt('aq.caption')}</p>
              <p className="mt-1 whitespace-pre-wrap text-slate-300">{latestDraft.caption}</p>
            </div>

            {(latestDraft.trackedShortUrl || latestDraft.destinationUrl) && (
              <div className="rounded-lg bg-[#0b111b] p-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-medium text-slate-400">
                      {latestDraft.trackedShortUrl
                        ? tt('st.trackedLive')
                        : tt('aq.destination')}
                    </p>
                    <p className="mt-1 break-all font-mono-tabular text-teal-400">
                      {latestDraft.trackedShortUrl || latestDraft.destinationUrl}
                    </p>
                  </div>
                  {latestDraft.trackedShortUrl ? (
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard
                          ?.writeText(latestDraft.trackedShortUrl || '')
                          .then(() => setLinkNotice(tt('st.n.copiedShort')));
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#111927] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-600 whitespace-nowrap shrink-0"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      {tt('aq.copyTracked')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleCreateTrackedLinkForLatest}
                      disabled={isCreatingLink}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-teal-500/40 bg-teal-950/30 px-3 py-1.5 text-xs font-medium text-teal-300 hover:border-teal-400 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <Link2 className="h-3.5 w-3.5" />
                      {isCreatingLink ? tt('st.creating') : tt('aq.createLink')}
                    </button>
                  )}
                </div>
                {linkNotice && <p className="mt-2 text-teal-300">{linkNotice}</p>}
              </div>
            )}

            <div>
              <p className="text-xs font-medium text-slate-400">{tt('aq.hashtagIdeas')}</p>
              <p className="mt-1 text-slate-300">{latestDraft.hashtags}</p>
            </div>

            {(latestDraft.factsUsed?.length || latestDraft.agentNotes?.length) && (
              <div className="grid gap-4 border-t border-slate-800/80 pt-4 text-xs md:grid-cols-2">
                {latestDraft.factsUsed && latestDraft.factsUsed.length > 0 && (
                  <div>
                    <p className="font-medium text-slate-400">{tt('aq.factsReferenced')}</p>
                    <ul className="mt-1.5 list-disc space-y-1 pl-4 text-slate-300">
                      {latestDraft.factsUsed.map((fact, idx) => (
                        <li key={idx}>{fact}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {latestDraft.agentNotes && latestDraft.agentNotes.length > 0 && (
                  <div>
                    <p className="font-medium text-slate-400">{tt('st.complianceNotes')}</p>
                    <ul className="mt-1.5 list-disc space-y-1 pl-4 text-slate-300">
                      {latestDraft.agentNotes.map((note, idx) => (
                        <li key={idx}>{note}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-slate-800 pt-4">
            {latestDraft.status === 'Pending review' && (
              <button
                type="button"
                onClick={() => {
                  onApproveCampaign(latestDraft.id);
                  setLatestDraft({ ...latestDraft, status: 'Approved for manual publishing' });
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-400 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-teal-300 whitespace-nowrap shrink-0"
              >
                <Check className="h-3.5 w-3.5" />
                {tt('biz.markApproved')}
              </button>
            )}
            <button
              type="button"
              onClick={() => handleCopy(latestDraft)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-slate-600 whitespace-nowrap shrink-0"
            >
              <Copy className="h-3.5 w-3.5" />
              {copiedId === latestDraft.id ? tt('plan.copied') : tt('aq.copy')}
            </button>
            <button
              type="button"
              onClick={() => {
                if (isReadingAloud) {
                  stopAllVoicePlayback();
                  setIsReadingAloud(false);
                } else {
                  setIsReadingAloud(true);
                  const started = speakWithDeviceVoice(
                    `${latestDraft.hook}. ${latestDraft.script}`,
                    () => setIsReadingAloud(false),
                    () => setIsReadingAloud(false)
                  );
                  if (!started) setIsReadingAloud(false);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-slate-600 whitespace-nowrap shrink-0"
            >
              {isReadingAloud ? (
                <>
                  <Square className="h-3.5 w-3.5 text-teal-400" />
                  {tt('aq.stopAudio')}
                </>
              ) : (
                <>
                  <Volume2 className="h-3.5 w-3.5 text-teal-400" />
                  {tt('st.readScript')}
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                onDeleteCampaign(latestDraft.id);
                setLatestDraft(null);
              }}
              className="text-xs font-medium text-slate-400 hover:text-red-400 whitespace-nowrap shrink-0"
            >
              {tt('aq.delete')}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('approval')}
              className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-teal-400 hover:text-teal-300 whitespace-nowrap shrink-0"
            >
              {tt('st.goApproval')}
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
