import { useEffect, useRef, useState } from 'react';
import { useT, type TKey } from '../i18n';
import type { ChangeEvent, FormEvent } from 'react';
import {
  Check,
  ChevronRight,
  Copy,
  ExternalLink,
  FileText,
  Globe,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  BusinessProfile,
  CampaignDraft,
  CampaignMediaRef,
  NavSection,
  ProductRecord,
  TrendObservation,
} from '../types/trendpilot';
import {
  downloadCampaignMedia,
  storeUploadedProductAttachment,
} from '../services/mediaPublishClient';
import { mediaRepo } from '../storage/mediaRepository';
import { buildAffiliateDestinationUrl, sanitizeExternalUrl } from '../utils/claimCheck';
import { MediaPreview, ProductThumbnail } from './MediaPreview';
import { ProductDetailView } from './ProductDetailView';

interface BusinessProductsPageProps {
  business: BusinessProfile;
  products: ProductRecord[];
  trends: TrendObservation[];
  campaigns: CampaignDraft[];
  onSaveBusiness: (profile: BusinessProfile) => void;
  onAddProduct: (
    product: Omit<ProductRecord, 'id' | 'createdAt' | 'updatedAt' | 'sourceType'>
  ) => void;
  onUpdateProduct: (product: ProductRecord) => void;
  onDeleteProduct: (id: number) => void;
  onCreateCampaignForProduct: (productId: number) => void;
  onNavigate: (page: NavSection) => void;
}

const CATEGORIES = [
  'Health & wellness',
  'Beauty & skincare',
  'Home & garden',
  'Clothing & accessories',
  'Electronics',
  'Food & beverage',
  'Digital products',
  'Other',
];

export function BusinessProductsPage({
  business,
  products,
  trends,
  campaigns,
  onSaveBusiness,
  onAddProduct,
  onUpdateProduct,
  onDeleteProduct,
  onCreateCampaignForProduct,
  onNavigate,
}: BusinessProductsPageProps) {
  const t = useT();
  const [bizForm, setBizForm] = useState<BusinessProfile>(business);
  const [bizSavedMessage, setBizSavedMessage] = useState('');

  const [prodName, setProdName] = useState('');
  const [prodUrl, setProdUrl] = useState('');
  const [prodPrice, setProdPrice] = useState('');
  const [prodType, setProdType] = useState('');
  const [prodFacts, setProdFacts] = useState('');
  const [prodLimits, setProdLimits] = useState('');
  const [prodMedia, setProdMedia] = useState<CampaignMediaRef | null>(null);
  const [prodPhotoBusy, setProdPhotoBusy] = useState(false);
  const [prodPhotoError, setProdPhotoError] = useState('');
  const [prodError, setProdError] = useState('');
  const unsavedProdMediaRef = useRef<CampaignMediaRef | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<
    'all' | 'approved' | 'website_import' | 'manual'
  >('all');
  const [selectedDetailId, setSelectedDetailId] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editFacts, setEditFacts] = useState('');
  const [editLimits, setEditLimits] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [copiedAffId, setCopiedAffId] = useState<number | null>(null);

  useEffect(() => {
    setBizForm(business);
  }, [business]);

  useEffect(() => {
    return () => {
      if (unsavedProdMediaRef.current?.mediaId) {
        void mediaRepo.deleteMedia(unsavedProdMediaRef.current.mediaId);
      }
    };
  }, []);

  const handleSaveBusiness = (e: FormEvent) => {
    e.preventDefault();
    onSaveBusiness({
      ...bizForm,
      updatedAt: new Date().toISOString(),
    });
    setBizSavedMessage(t('biz.savedProfile'));
    setTimeout(() => setBizSavedMessage(''), 3000);
  };

  const handleManualPhotoChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setProdPhotoError('');
    setProdPhotoBusy(true);
    try {
      const nextMedia = await storeUploadedProductAttachment(file);
      if (unsavedProdMediaRef.current?.mediaId) {
        void mediaRepo.deleteMedia(unsavedProdMediaRef.current.mediaId);
      }
      unsavedProdMediaRef.current = nextMedia;
      setProdMedia(nextMedia);
    } catch (err) {
      setProdPhotoError(
        err instanceof Error ? err.message : t('biz.errAttach')
      );
    } finally {
      setProdPhotoBusy(false);
    }
  };

  const handleRemoveManualPhoto = () => {
    if (unsavedProdMediaRef.current?.mediaId) {
      void mediaRepo.deleteMedia(unsavedProdMediaRef.current.mediaId);
      unsavedProdMediaRef.current = null;
    }
    setProdMedia(null);
    setProdPhotoError('');
  };

  const handleAddProduct = (e: FormEvent) => {
    e.preventDefault();
    if (!prodName.trim()) {
      setProdError(t('biz.errNeedName'));
      return;
    }
    setProdError('');
    onAddProduct({
      name: prodName.trim(),
      url: prodUrl.trim(),
      media: prodMedia || undefined,
      price: prodPrice.trim(),
      type: prodType.trim() || 'Product',
      facts: prodFacts.trim(),
      limits: prodLimits.trim(),
      approvedForMarketing: false,
      currency: '',
      sku: '',
      audienceNotes: '',
    });
    unsavedProdMediaRef.current = null;
    setProdMedia(null);
    setProdPhotoError('');
    setProdName('');
    setProdUrl('');
    setProdPrice('');
    setProdType('');
    setProdFacts('');
    setProdLimits('');
  };

  const startEditing = (product: ProductRecord) => {
    setEditingId(product.id);
    setEditFacts(product.facts);
    setEditLimits(product.limits);
    setEditPrice(product.price);
  };

  const saveEdit = (product: ProductRecord) => {
    onUpdateProduct({
      ...product,
      facts: editFacts.trim(),
      limits: editLimits.trim(),
      price: editPrice.trim(),
      updatedAt: new Date().toISOString(),
    });
    setEditingId(null);
  };

  const toggleMarketingApproval = (product: ProductRecord) => {
    onUpdateProduct({
      ...product,
      approvedForMarketing: !product.approvedForMarketing,
      updatedAt: new Date().toISOString(),
    });
  };

  const filteredProducts = products.filter((p) => {
    if (sourceFilter === 'approved' && !p.approvedForMarketing) return false;
    if (
      (sourceFilter === 'website_import' || sourceFilter === 'manual') &&
      p.sourceType !== sourceFilter
    ) {
      return false;
    }
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      p.name.toLowerCase().includes(q) ||
      p.type.toLowerCase().includes(q) ||
      p.facts.toLowerCase().includes(q)
    );
  });

  const detailProduct =
    selectedDetailId !== null ? products.find((p) => p.id === selectedDetailId) : undefined;

  if (detailProduct) {
    return (
      <ProductDetailView
        product={detailProduct}
        business={business}
        trends={trends}
        campaigns={campaigns}
        onBack={() => setSelectedDetailId(null)}
        onSaveProduct={onUpdateProduct}
        onDeleteProduct={onDeleteProduct}
        onCreateCampaignForProduct={onCreateCampaignForProduct}
      />
    );
  }

  return (
    <div className="space-y-8">
      <section className="rounded-xl border border-slate-800 bg-[#111927] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">{t('biz.profile.title')}</h2>
            <p className="mt-1 text-sm text-slate-400">
              {t('biz.profile.sub')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('importer')}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900/70 px-3.5 py-2 text-xs font-medium text-teal-400 hover:border-slate-600 hover:text-teal-300 whitespace-nowrap shrink-0"
          >
            <Globe className="h-3.5 w-3.5" />
            {t('biz.import')}
          </button>
        </div>

        <form onSubmit={handleSaveBusiness} className="mt-5 grid gap-4 md:grid-cols-2">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">{t('biz.name')}</span>
            <input
              type="text"
              value={bizForm.name}
              onChange={(e) => setBizForm({ ...bizForm, name: e.target.value })}
              placeholder="e.g. Maria's Bakery"
              className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">
              {t('biz.url')}
            </span>
            <input
              type="text"
              value={bizForm.url}
              onChange={(e) => setBizForm({ ...bizForm, url: e.target.value })}
              placeholder="https://yourwebsite.com"
              className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">
              {t('biz.affiliate')}
            </span>
            <input
              type="text"
              value={bizForm.affiliateUrl || ''}
              onChange={(e) => setBizForm({ ...bizForm, affiliateUrl: e.target.value })}
              placeholder="https://yourwebsite.com/product"
              className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">
              {t('biz.param')}
            </span>
            <input
              type="text"
              value={bizForm.affiliateParam || ''}
              onChange={(e) => setBizForm({ ...bizForm, affiliateParam: e.target.value })}
              placeholder="e.g. ref=mystore"
              className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">{t('biz.category')}</span>
            <select
              value={bizForm.category}
              onChange={(e) => setBizForm({ ...bizForm, category: e.target.value })}
              className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
            >
              {CATEGORIES.map((cat, catIndex) => (
                <option key={cat} value={cat}>
                  {t(`biz.cat.${catIndex + 1}` as TKey)}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">{t('biz.market')}</span>
            <input
              type="text"
              value={bizForm.market}
              onChange={(e) => setBizForm({ ...bizForm, market: e.target.value })}
              placeholder="e.g. your city or country"
              className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
            />
          </label>

          <label className="block space-y-1.5 md:col-span-2">
            <span className="text-xs font-medium text-slate-300">{t('biz.audience')}</span>
            <textarea
              rows={3}
              value={bizForm.audience}
              onChange={(e) => setBizForm({ ...bizForm, audience: e.target.value })}
              placeholder={t('biz.audiencePh')}
              className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
            />
          </label>

          <div className="flex items-center gap-4 md:col-span-2">
            <button
              type="submit"
              className="rounded-lg bg-teal-400 px-4 py-2 text-sm font-semibold text-slate-950 transition-colors hover:bg-teal-300 whitespace-nowrap shrink-0"
            >
              {t('biz.saveProfile')}
            </button>
            {bizSavedMessage && (
              <span className="text-xs font-medium text-emerald-400">{bizSavedMessage}</span>
            )}
          </div>
        </form>
      </section>

      <section className="rounded-xl border border-slate-800 bg-[#111927] p-6">
        <div className="border-b border-slate-800 pb-4">
          <h2 className="text-lg font-semibold text-slate-100">{t('biz.addProduct')}</h2>
          <p className="mt-1 text-sm text-slate-400">
            {t('biz.addProductSub')}
          </p>
        </div>

        <form onSubmit={handleAddProduct} className="mt-5 grid gap-4 md:grid-cols-2">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">{t('biz.pName')}</span>
            <input
              type="text"
              value={prodName}
              onChange={(e) => setProdName(e.target.value)}
              placeholder={t('biz.pName')}
              className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">{t('biz.pUrl')}</span>
            <input
              type="text"
              value={prodUrl}
              onChange={(e) => setProdUrl(e.target.value)}
              placeholder="https://..."
              className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">{t('biz.pPrice')}</span>
            <input
              type="text"
              value={prodPrice}
              onChange={(e) => setProdPrice(e.target.value)}
              placeholder="29.99"
              className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">{t('biz.pType')}</span>
            <input
              type="text"
              value={prodType}
              onChange={(e) => setProdType(e.target.value)}
              placeholder={t('biz.pTypePh')}
              className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
            />
          </label>

          <label className="block space-y-1.5 md:col-span-2">
            <span className="text-xs font-medium text-slate-300">
              {t('biz.pFacts')}
            </span>
            <textarea
              rows={3}
              value={prodFacts}
              onChange={(e) => setProdFacts(e.target.value)}
              placeholder={t('biz.pFactsPh')}
              className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
            />
          </label>

          <label className="block space-y-1.5 md:col-span-2">
            <span className="text-xs font-medium text-slate-300">
              {t('biz.pLimits')}
            </span>
            <textarea
              rows={2}
              value={prodLimits}
              onChange={(e) => setProdLimits(e.target.value)}
              placeholder={t('biz.pLimitsPh')}
              className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
            />
          </label>

          <div className="space-y-3 rounded-lg border border-slate-800 bg-[#0b111b] p-4 md:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <span className="block text-xs font-medium text-slate-300">
                  {t('biz.pMedia')}
                </span>
                <span className="mt-0.5 block text-[11px] text-slate-400">
                  {t('biz.pMediaHint')}
                </span>
              </div>

              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-700 bg-[#111927] px-3.5 py-2 text-xs font-medium text-slate-100 transition-colors hover:border-teal-400/70 hover:text-teal-300 whitespace-nowrap shrink-0">
                <Upload className="h-3.5 w-3.5 text-teal-400" />
                {prodPhotoBusy
                  ? t('biz.uploading')
                  : prodMedia
                    ? t('biz.pMediaReplace')
                    : t('biz.pMediaUpload')}
                <input
                  type="file"
                  accept="image/*,.pdf,.txt,.md,.csv,.doc,.docx,.rtf,.odt"
                  onChange={handleManualPhotoChange}
                  disabled={prodPhotoBusy}
                  className="sr-only"
                />
              </label>
            </div>

            {prodPhotoError && <p className="text-xs text-red-400">{prodPhotoError}</p>}

            {prodMedia && (
              <div className="space-y-2 border-t border-slate-800/80 pt-3">
                <MediaPreview media={prodMedia} compact />
                <button
                  type="button"
                  onClick={handleRemoveManualPhoto}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-400 hover:text-red-400"
                >
                  <X className="h-3.5 w-3.5" />
                  {t('biz.pMediaRemove')}
                </button>
              </div>
            )}
          </div>

          {prodError && <p className="text-xs font-medium text-red-400 md:col-span-2">{prodError}</p>}

          <div className="md:col-span-2">
            <button
              type="submit"
              className="inline-flex items-center gap-2 rounded-lg bg-teal-400 px-4 py-2 text-sm font-semibold text-slate-950 transition-colors hover:bg-teal-300 whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" />
              {t('biz.save')}
            </button>
          </div>
        </form>
      </section>

      <section className="rounded-xl border border-slate-800 bg-[#111927] p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">{t('biz.catalog')}</h2>
            <p className="mt-0.5 text-xs text-slate-400 tabular-nums">
              {products.length === 1 ? t('biz.countOne') : t('biz.countMany', { count: products.length })}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('biz.filterPh')}
                className="w-48 rounded-lg border border-slate-700/80 bg-[#0b111b] py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-[#0b111b] p-1">
              {(['all', 'approved', 'website_import', 'manual'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setSourceFilter(tab)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    sourceFilter === tab
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab === 'all'
                    ? t('biz.tabAll')
                    : tab === 'approved'
                      ? t('biz.tabApproved')
                      : tab === 'website_import'
                        ? t('biz.tabImported')
                        : t('biz.tabManual')}
                </button>
              ))}
            </div>
          </div>
        </div>

        {filteredProducts.length === 0 ? (
          <div className="mt-6 rounded-lg border border-dashed border-slate-800 p-8 text-center">
            <p className="text-sm text-slate-400">
              {products.length === 0
                ? t('biz.empty')
                : t('biz.noMatch')}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {filteredProducts.map((p) => {
              const safeHref = sanitizeExternalUrl(p.url);
              const isEditing = editingId === p.id;
              return (
                <div key={p.id} className="py-5 first:pt-5 last:pb-0">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="flex min-w-0 flex-1 items-start gap-4">
                      <ProductThumbnail
                        media={p.media}
                        imageUrl={p.imageUrl}
                        alt={p.name}
                        size="md"
                      />
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => setSelectedDetailId(p.id)}
                          className="group inline-flex items-center gap-1.5 text-left text-base font-semibold text-slate-100 hover:text-teal-300"
                        >
                          <span>{p.name}</span>
                          <ChevronRight className="h-4 w-4 text-slate-500 transition-transform group-hover:translate-x-0.5 group-hover:text-teal-300" />
                        </button>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400">
                          <span>{p.type || 'Product'}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {p.sourceType === 'website_import' ? t('biz.srcImport') : t('biz.srcManual')}
                          </span>
                          {p.price && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono-tabular text-slate-200">{p.price}</span>
                            </>
                          )}
                          {p.sku && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono-tabular">SKU {p.sku}</span>
                            </>
                          )}
                          {safeHref && (
                            <>
                              <span aria-hidden="true">·</span>
                              <a
                                href={safeHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-teal-400 hover:text-teal-300"
                              >
                                {t('biz.pageLink')}
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            </>
                          )}
                          {p.media?.kind === 'file' && (
                            <>
                              <span aria-hidden="true">·</span>
                              <button
                                type="button"
                                onClick={() => void downloadCampaignMedia(p.media!)}
                                className="inline-flex items-center gap-1 text-teal-400 hover:text-teal-300"
                              >
                                <FileText className="h-3 w-3" />
                                {p.media.fileName}
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      {(business.affiliateUrl || business.affiliateParam) && (
                        <button
                          type="button"
                          onClick={() => {
                            const dest = buildAffiliateDestinationUrl(
                              p.url,
                              business.affiliateUrl,
                              business.affiliateParam
                            );
                            if (dest) {
                              navigator.clipboard.writeText(dest).then(() => {
                                setCopiedAffId(p.id);
                                setTimeout(() => setCopiedAffId(null), 2000);
                              });
                            }
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/50 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-600 whitespace-nowrap shrink-0"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          {copiedAffId === p.id ? t('biz.copied') : t('biz.copyAff')}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => toggleMarketingApproval(p)}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          p.approvedForMarketing
                            ? 'border-emerald-700/70 bg-emerald-950/40 text-emerald-300'
                            : 'border-slate-700 bg-slate-900/50 text-slate-300 hover:border-slate-600'
                        }`}
                      >
                        <Check className="h-3.5 w-3.5" />
                        {p.approvedForMarketing ? t('biz.approvedMkt') : t('biz.markApproved')}
                      </button>

                      <button
                        type="button"
                        onClick={() => setSelectedDetailId(p.id)}
                        className="text-xs font-medium text-teal-400 hover:text-teal-300 whitespace-nowrap shrink-0"
                      >
                        {t('biz.details')}
                      </button>

                      <button
                        type="button"
                        onClick={() => (isEditing ? setEditingId(null) : startEditing(p))}
                        className="text-xs font-medium text-slate-300 hover:text-white whitespace-nowrap shrink-0"
                      >
                        {isEditing ? t('biz.cancel') : t('biz.quickEdit')}
                      </button>

                      <button
                        type="button"
                        onClick={() => onDeleteProduct(p.id)}
                        aria-label={t('biz.deleteAria', { name: p.name })}
                        className="text-slate-500 hover:text-red-400"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {isEditing ? (
                    <div className="mt-4 space-y-3 rounded-lg bg-[#0b111b] p-4">
                      <label className="block space-y-1">
                        <span className="text-xs text-slate-400">{t('biz.price')}</span>
                        <input
                          type="text"
                          value={editPrice}
                          onChange={(e) => setEditPrice(e.target.value)}
                          className="w-full max-w-xs rounded-lg border border-slate-700 bg-[#111927] px-3 py-1.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-xs text-slate-400">{t('biz.verified')}</span>
                        <textarea
                          rows={3}
                          value={editFacts}
                          onChange={(e) => setEditFacts(e.target.value)}
                          className="w-full rounded-lg border border-slate-700 bg-[#111927] px-3 py-2 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-xs text-slate-400">
                          {t('biz.restrictions')}
                        </span>
                        <textarea
                          rows={2}
                          value={editLimits}
                          onChange={(e) => setEditLimits(e.target.value)}
                          className="w-full rounded-lg border border-slate-700 bg-[#111927] px-3 py-2 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => saveEdit(p)}
                        className="rounded-lg bg-teal-400 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-teal-300"
                      >
                        {t('biz.saveChanges')}
                      </button>
                    </div>
                  ) : (
                    <div className="mt-3 space-y-1.5 text-sm">
                      <p className="text-slate-300">
                        {p.facts || t('biz.noFacts')}
                      </p>
                      {p.limits && (
                        <p className="text-xs text-amber-300/90">
                          Claim restrictions: {p.limits}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
