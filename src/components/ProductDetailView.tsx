import { translateDefault, useLang, useT } from '../i18n';
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  BusinessProfile,
  CampaignDraft,
  CampaignMediaRef,
  ProductRecord,
  TrendObservation,
} from '../types/trendpilot';
import { storeUploadedProductAttachment } from '../services/mediaPublishClient';
import { mediaRepo } from '../storage/mediaRepository';
import {
  buildAffiliateDestinationUrl,
  evaluateClaimRestrictions,
  sanitizeExternalUrl,
} from '../utils/claimCheck';
import { MediaPreview, ProductThumbnail } from './MediaPreview';

interface ProductDetailViewProps {
  product: ProductRecord;
  business: BusinessProfile;
  trends: TrendObservation[];
  campaigns: CampaignDraft[];
  onBack: () => void;
  onSaveProduct: (updated: ProductRecord) => void;
  onDeleteProduct: (id: number) => void;
  onCreateCampaignForProduct: (productId: number) => void;
}

export function ProductDetailView({
  product,
  business,
  trends,
  campaigns,
  onBack,
  onSaveProduct,
  onDeleteProduct,
  onCreateCampaignForProduct,
}: ProductDetailViewProps) {
  const tt = useT();
  const lang = useLang();
  const tx = (value: string) => translateDefault(lang, value);
  const [name, setName] = useState(product.name);
  const [type, setType] = useState(product.type);
  const [price, setPrice] = useState(product.price);
  const [sku, setSku] = useState(product.sku || '');
  const [url, setUrl] = useState(product.url);
  const [imageUrl, setImageUrl] = useState(product.imageUrl || '');
  const [media, setMedia] = useState<CampaignMediaRef | undefined>(product.media);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const unsavedUploadedRef = useRef<CampaignMediaRef | null>(null);
  const [facts, setFacts] = useState(product.facts);
  const [verifiedPoints, setVerifiedPoints] = useState<string[]>(product.verifiedPoints || []);
  const [newPoint, setNewPoint] = useState('');
  const [limits, setLimits] = useState(product.limits);
  const [requiredDisclaimers, setRequiredDisclaimers] = useState(
    product.requiredDisclaimers || ''
  );
  const [audienceNotes, setAudienceNotes] = useState(product.audienceNotes || '');
  const [approvedForMarketing, setApprovedForMarketing] = useState(product.approvedForMarketing);

  const [savedNotice, setSavedNotice] = useState('');
  const [approvalWarning, setApprovalWarning] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    return () => {
      if (unsavedUploadedRef.current?.mediaId) {
        void mediaRepo.deleteMedia(unsavedUploadedRef.current.mediaId);
      }
    };
  }, []);

  const safeProductHref = sanitizeExternalUrl(url);
  const affiliateDestination = buildAffiliateDestinationUrl(
    url,
    business.affiliateUrl,
    business.affiliateParam
  );

  const claimCheckText = [facts, ...verifiedPoints].filter(Boolean).join('\n');
  const claimNotices = evaluateClaimRestrictions(claimCheckText, limits);

  const linkedTrends = trends.filter(
    (t) => t.productId === product.id || t.productName === product.name
  );
  const linkedCampaigns = campaigns.filter(
    (c) => c.productId === product.id || c.product === product.name
  );

  const handleAddPoint = () => {
    const trimmed = newPoint.trim();
    if (!trimmed) return;
    setVerifiedPoints((prev) => [...prev, trimmed]);
    setNewPoint('');
  };

  const handleRemovePoint = (index: number) => {
    setVerifiedPoints((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handlePhotoUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPhotoError('');
    setPhotoBusy(true);
    try {
      const nextMedia = await storeUploadedProductAttachment(file);
      if (unsavedUploadedRef.current?.mediaId) {
        void mediaRepo.deleteMedia(unsavedUploadedRef.current.mediaId);
      }
      unsavedUploadedRef.current = nextMedia;
      setMedia(nextMedia);
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : tt('pd.e.media'));
    } finally {
      setPhotoBusy(false);
    }
  };

  const handleRemoveUploadedPhoto = () => {
    if (unsavedUploadedRef.current?.mediaId) {
      void mediaRepo.deleteMedia(unsavedUploadedRef.current.mediaId);
      unsavedUploadedRef.current = null;
    }
    setMedia(undefined);
    setPhotoError('');
  };

  const handleToggleApproval = () => {
    if (!approvedForMarketing && !facts.trim() && verifiedPoints.length === 0) {
      setApprovalWarning(
        tt('pd.e.needFact')
      );
      return;
    }
    setApprovalWarning('');
    const nextApproved = !approvedForMarketing;
    setApprovedForMarketing(nextApproved);
    unsavedUploadedRef.current = null;
    onSaveProduct({
      ...product,
      name: name.trim() || product.name,
      type: type.trim() || 'Product',
      price: price.trim(),
      sku: sku.trim(),
      url: url.trim(),
      imageUrl: imageUrl.trim() || undefined,
      media,
      facts: facts.trim(),
      verifiedPoints,
      limits: limits.trim(),
      requiredDisclaimers: requiredDisclaimers.trim(),
      audienceNotes: audienceNotes.trim(),
      approvedForMarketing: nextApproved,
      updatedAt: new Date().toISOString(),
    });
    setSavedNotice(
      nextApproved
        ? tt('pd.n.approved')
        : tt('pd.n.review')
    );
    setTimeout(() => setSavedNotice(''), 3000);
  };

  const handleSave = (e: FormEvent) => {
    e.preventDefault();
    setApprovalWarning('');
    unsavedUploadedRef.current = null;
    onSaveProduct({
      ...product,
      name: name.trim() || product.name,
      type: type.trim() || 'Product',
      price: price.trim(),
      sku: sku.trim(),
      url: url.trim(),
      imageUrl: imageUrl.trim() || undefined,
      media,
      facts: facts.trim(),
      verifiedPoints,
      limits: limits.trim(),
      requiredDisclaimers: requiredDisclaimers.trim(),
      audienceNotes: audienceNotes.trim(),
      approvedForMarketing,
      updatedAt: new Date().toISOString(),
    });
    setSavedNotice(tt('pd.n.saved'));
    setTimeout(() => setSavedNotice(''), 3000);
  };

  const handleCopyAffiliate = () => {
    if (!affiliateDestination) return;
    navigator.clipboard.writeText(affiliateDestination).then(() => {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    });
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-xs font-medium text-slate-300 hover:text-white whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="h-4 w-4" />
          {tt('pd.back')}
        </button>

        <div className="flex flex-wrap items-center gap-3">
          {affiliateDestination && (
            <button
              type="button"
              onClick={handleCopyAffiliate}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/60 px-3 py-2 text-xs font-medium text-slate-200 hover:border-slate-600 whitespace-nowrap shrink-0"
            >
              <Copy className="h-3.5 w-3.5" />
              {copiedLink ? tt('biz.copied') : tt('biz.copyAff')}
            </button>
          )}

          <button
            type="button"
            onClick={() => onCreateCampaignForProduct(product.id)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-400 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-teal-300 whitespace-nowrap shrink-0"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {tt('pd.createPost')}
          </button>
        </div>
      </div>

      <section className="rounded-xl border border-slate-800 bg-[#111927] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-5">
          <div className="flex min-w-0 flex-1 items-start gap-4">
            <ProductThumbnail
              media={media}
              imageUrl={imageUrl}
              alt={name || product.name}
              size="md"
            />
            <div className="min-w-0 flex-1">
              <h2 className="text-xl font-bold text-slate-50">{name || product.name}</h2>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400">
                <span>{product.sourceType === 'website_import' ? tt('biz.srcImport') : tt('biz.srcManual')}</span>
                <span aria-hidden="true">·</span>
                <span>Updated {new Date(product.updatedAt).toLocaleDateString()}</span>
                {safeProductHref && (
                  <>
                    <span aria-hidden="true">·</span>
                    <a
                      href={safeProductHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-teal-400 hover:text-teal-300"
                    >
                      {tt('pd.openPage')}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-col items-end gap-2 shrink-0">
            <button
              type="button"
              onClick={handleToggleApproval}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                approvedForMarketing
                  ? 'border-emerald-700/70 bg-emerald-950/40 text-emerald-300 hover:bg-emerald-950/60'
                  : 'border-amber-700/60 bg-amber-950/30 text-amber-200 hover:bg-amber-950/50'
              }`}
            >
              <Check className="h-3.5 w-3.5" />
              {approvedForMarketing ? tt('biz.approvedMkt') : tt('pd.markApproved')}
            </button>
            <span className="text-xs text-slate-400">
              {approvedForMarketing
                ? tt('pd.ready')
                : tt('pd.reviewPending')}
            </span>
          </div>
        </div>

        {approvalWarning && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-amber-800/60 bg-amber-950/30 px-4 py-3 text-xs text-amber-200">
            <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
            <span>{approvalWarning}</span>
          </div>
        )}

        {claimNotices.length > 0 && (
          <div className="mt-4 rounded-lg border border-amber-800/60 bg-amber-950/30 p-4 text-xs text-amber-200">
            <div className="flex items-center gap-2 font-semibold">
              <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
              {tt('pd.claimNotices')}
            </div>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-amber-200/90">
              {claimNotices.map((notice, idx) => (
                <li key={idx}>{notice}</li>
              ))}
            </ul>
          </div>
        )}

        <form onSubmit={handleSave} className="mt-6 space-y-6">
          <div className="grid gap-4 md:grid-cols-2">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-300">{tt('biz.pName')}</span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-300">{tt('pd.type')}</span>
              <input
                type="text"
                value={type}
                onChange={(e) => setType(e.target.value)}
                placeholder={tt('pd.ph.type')}
                className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-300">{tt('biz.price')}</span>
              <input
                type="text"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder={tt('pd.ph.price')}
                className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 font-mono-tabular focus:border-teal-400 focus:outline-none"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-300">{tt('pd.sku')}</span>
              <input
                type="text"
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                placeholder={tt('pd.ph.sku')}
                className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 font-mono-tabular focus:border-teal-400 focus:outline-none"
              />
            </label>

            <label className="block space-y-1.5 md:col-span-2">
              <span className="text-xs font-medium text-slate-300">{tt('pd.storeUrl')}</span>
              <input
                type="text"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 font-mono-tabular focus:border-teal-400 focus:outline-none"
              />
            </label>

            <div className="rounded-lg border border-slate-800 bg-[#0b111b] p-4 md:col-span-2">
              <div className="flex flex-wrap items-start gap-4">
                <ProductThumbnail
                  media={media}
                  imageUrl={imageUrl}
                  alt={name || product.name}
                  size="lg"
                />
                <div className="min-w-0 flex-1 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-medium text-slate-200">
                        {tt('pd.media')}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        {media?.kind === 'file'
                          ? tt('pd.m.file', { name: media.fileName })
                          : media
                            ? tt('pd.m.uploaded', { name: media.fileName })
                            : imageUrl
                              ? tt('pd.m.url')
                              : tt('pd.m.none')}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-[#111927] px-3 py-1.5 text-xs font-medium text-slate-100 hover:border-teal-400/70 hover:text-teal-300 whitespace-nowrap shrink-0">
                        <Upload className="h-3.5 w-3.5 text-teal-400" />
                        {photoBusy
                          ? tt('biz.uploading')
                          : media
                            ? tt('biz.pMediaReplace')
                            : tt('biz.pMediaUpload')}
                        <input
                          type="file"
                          accept="image/*,.pdf,.txt,.md,.csv,.doc,.docx,.rtf,.odt"
                          onChange={handlePhotoUpload}
                          disabled={photoBusy}
                          className="sr-only"
                        />
                      </label>

                      {media && (
                        <button
                          type="button"
                          onClick={handleRemoveUploadedPhoto}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-800 px-2.5 py-1.5 text-xs text-slate-400 hover:text-red-400 whitespace-nowrap shrink-0"
                        >
                          <X className="h-3.5 w-3.5" />
                          {tt('st.removeAttachment')}
                        </button>
                      )}
                    </div>
                  </div>

                  {photoError && <p className="text-xs text-red-400">{photoError}</p>}

                  {media?.kind === 'file' && <MediaPreview media={media} compact />}

                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-slate-400">
                      {tt('pd.imageUrl')}
                    </span>
                    <input
                      type="text"
                      value={imageUrl}
                      onChange={(e) => setImageUrl(e.target.value)}
                      placeholder="https://..."
                      className="w-full rounded-lg border border-slate-700/80 bg-[#111927] px-3 py-2 text-xs text-slate-100 font-mono-tabular placeholder:text-slate-600 focus:border-teal-400 focus:outline-none"
                    />
                  </label>
                </div>
              </div>
            </div>
          </div>

          <div className="border-t border-slate-800 pt-6">
            <h3 className="text-sm font-semibold text-slate-100">
              {tt('pd.factsTitle')}
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              {tt('pd.factsSub')}
            </p>

            <label className="mt-4 block space-y-1.5">
              <span className="text-xs font-medium text-slate-300">{tt('pd.summary')}</span>
              <textarea
                rows={4}
                value={facts}
                onChange={(e) => setFacts(e.target.value)}
                placeholder={tt('pd.ph.facts')}
                className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
              />
            </label>

            <div className="mt-4 space-y-2">
              <span className="block text-xs font-medium text-slate-300">
                {tt('pd.points')}
              </span>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newPoint}
                  onChange={(e) => setNewPoint(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddPoint();
                    }
                  }}
                  placeholder={tt('pd.ph.point')}
                  className="flex-1 rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleAddPoint}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/60 px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-slate-600 whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {tt('pd.addPoint')}
                </button>
              </div>

              {verifiedPoints.length > 0 && (
                <ul className="mt-3 divide-y divide-slate-800/80 rounded-lg bg-[#0b111b] px-4">
                  {verifiedPoints.map((pt, idx) => (
                    <li
                      key={`${pt}-${idx}`}
                      className="flex items-center justify-between gap-3 py-2.5 text-sm text-slate-200"
                    >
                      <span>{pt}</span>
                      <button
                        type="button"
                        onClick={() => handleRemovePoint(idx)}
                        aria-label={tt('pd.removePoint')}
                        className="text-slate-500 hover:text-red-400"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="border-t border-slate-800 pt-6">
            <h3 className="text-sm font-semibold text-slate-100">
              {tt('pd.limitsTitle')}
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              {tt('pd.limitsSub')}
            </p>

            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">
                  {tt('pd.limits')}
                </span>
                <textarea
                  rows={3}
                  value={limits}
                  onChange={(e) => setLimits(e.target.value)}
                  placeholder={tt('pd.ph.limits')}
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">
                  {tt('pd.disclaimer')}
                </span>
                <textarea
                  rows={3}
                  value={requiredDisclaimers}
                  onChange={(e) => setRequiredDisclaimers(e.target.value)}
                  placeholder={tt('pd.ph.disclaimer')}
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
                />
              </label>
            </div>
          </div>

          <div className="border-t border-slate-800 pt-6">
            <h3 className="text-sm font-semibold text-slate-100">{tt('pd.audienceTitle')}</h3>
            <label className="mt-3 block space-y-1.5">
              <span className="text-xs font-medium text-slate-300">
                {tt('pd.audience')}
              </span>
              <textarea
                rows={3}
                value={audienceNotes}
                onChange={(e) => setAudienceNotes(e.target.value)}
                placeholder={tt('pd.ph.audience')}
                className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-800 pt-5">
            <div className="flex items-center gap-4">
              <button
                type="submit"
                className="rounded-lg bg-teal-400 px-4 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-teal-300 whitespace-nowrap shrink-0"
              >
                {tt('pd.saveKnowledge')}
              </button>
              {savedNotice && (
                <span className="text-xs font-medium text-emerald-400">{savedNotice}</span>
              )}
            </div>

            {!confirmDelete ? (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-red-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {tt('pd.delete')}
              </button>
            ) : (
              <div className="flex items-center gap-3 text-xs">
                <span className="text-red-300">{tt('pd.deleteConfirm')}</span>
                <button
                  type="button"
                  onClick={() => {
                    onDeleteProduct(product.id);
                    onBack();
                  }}
                  className="font-semibold text-red-400 hover:text-red-300"
                >
                  {tt('pd.confirmDelete')}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="text-slate-400 hover:text-slate-200"
                >
                  {tt('biz.cancel')}
                </button>
              </div>
            )}
          </div>
        </form>
      </section>

      <section className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-800 bg-[#111927] p-6">
          <h3 className="border-b border-slate-800 pb-3 text-base font-semibold text-slate-100">
            {tt('pd.linkedTrends', { count: linkedTrends.length })}
          </h3>
          {linkedTrends.length === 0 ? (
            <p className="mt-4 text-xs text-slate-400">
              {tt('pd.noTrends')}
            </p>
          ) : (
            <div className="divide-y divide-slate-800/80">
              {linkedTrends.map((t) => (
                <div key={t.id} className="py-3">
                  <p className="text-sm font-medium text-slate-200">{t.name}</p>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {t.market} · {t.sourceDate}
                  </p>
                  {t.fit && <p className="mt-1 text-xs text-slate-300">{t.fit}</p>}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#111927] p-6">
          <h3 className="border-b border-slate-800 pb-3 text-base font-semibold text-slate-100">
            {tt('pd.linkedPosts', { count: linkedCampaigns.length })}
          </h3>
          {linkedCampaigns.length === 0 ? (
            <p className="mt-4 text-xs text-slate-400">
              {tt('pd.noPosts')}
            </p>
          ) : (
            <div className="divide-y divide-slate-800/80">
              {linkedCampaigns.map((c) => (
                <div key={c.id} className="py-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="text-sm font-medium text-slate-200">
                      {tx(c.format)} · {tx(c.goal)}
                    </p>
                    <span
                      className={`text-xs ${
                        c.status === 'Approved for manual publishing'
                          ? 'text-emerald-400'
                          : 'text-amber-400'
                      }`}
                    >
                      {c.status === 'Approved for manual publishing' ? tt('status.approved') : tt('status.pending')}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-400">{c.created}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
