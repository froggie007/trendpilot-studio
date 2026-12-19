import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Inbox,
  LayoutList,
  MessageCircle,
  Pencil,
  QrCode,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { publicShareUrl } from '../services/apiBase';
import { translateDefault, useLang, useT, type TKey } from '../i18n';
import { FollowUpPanel } from './FollowUpPanel';
import { QrCodeModal } from './QrCodeModal';
import { resolveContactLink, type LinkKind } from '../utils/contactLinks';
import {
  createLeadPageRemote,
  deleteLeadPageRemote,
  deleteLeadRemote,
  fetchLeadPagesAndLeads,
  requestPreviewToken,
  updateLeadPageRemote,
  updateLeadStatusRemote,
} from '../services/leadPagesClient';
import { fetchTrafficSummary } from '../services/trafficClient';
import { RelaySyncPanel } from './RelaySyncPanel';
import { StorageStatusBanner } from './StorageStatusBanner';
import type {
  BusinessProfile,
  LeadPageFormConfig,
  LeadPageLink,
  LeadPageRecord,
  LeadSubmissionRecord,
  LeadSubmissionStatus,
  ProductRecord,
  TrackedLinkRecord,
} from '../types/trendpilot';
import { sanitizeExternalUrl } from '../utils/claimCheck';

interface LeadPagesPageProps {
  business: BusinessProfile;
  products: ProductRecord[];
}

const LEAD_STATUSES: LeadSubmissionStatus[] = [
  'New',
  'Contacted',
  'Converted',
  'Archived',
];

function slugifyClient(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function escapeCsvCell(raw: string | undefined): string {
  const str = String(raw || '');
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

const DEFAULT_FORM_CONFIG: LeadPageFormConfig = {
  enabled: true,
  heading: 'Ask a question or request product details',
  submitLabel: 'Send inquiry',
  successMessage:
    'Thank you — we received your inquiry and will follow up shortly.',
  collectPhone: false,
  collectInterest: true,
  interestLabel: 'Topic or product',
  interestOptions: ['Product questions', 'Wholesale / retail', 'Order help'],
  collectMessage: true,
  consentText: 'I agree to receive a reply regarding this inquiry.',
};

export function LeadPagesPage({ business, products }: LeadPagesPageProps) {
  const t = useT();
  const lang = useLang();
  const tx = (value: string) => translateDefault(lang, value);
  const [activeTab, setActiveTab] = useState<'pages' | 'inbox'>('pages');
  const [qrPage, setQrPage] = useState<LeadPageRecord | null>(null);
  const [followUpLeadId, setFollowUpLeadId] = useState<string | null>(null);
  const [pages, setPages] = useState<LeadPageRecord[]>([]);
  const [leads, setLeads] = useState<LeadSubmissionRecord[]>([]);
  const [trackedLinks, setTrackedLinks] = useState<TrackedLinkRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Builder state
  const [editingPageId, setEditingPageId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [brandName, setBrandName] = useState(business.name || '');
  const [subtitle, setSubtitle] = useState('');
  const [selectedProductId, setSelectedProductId] = useState('');
  const [featuredProductName, setFeaturedProductName] = useState('');
  const [featuredProductFacts, setFeaturedProductFacts] = useState('');
  const [published, setPublished] = useState(true);
  const [links, setLinks] = useState<LeadPageLink[]>([]);
  const [formConfig, setFormConfig] = useState<LeadPageFormConfig>(DEFAULT_FORM_CONFIG);
  const [interestOptionsText, setInterestOptionsText] = useState(
    DEFAULT_FORM_CONFIG.interestOptions.join(', ')
  );
  const [newLinkLabel, setNewLinkLabel] = useState('');
  const [newLinkUrl, setNewLinkUrl] = useState('');
  const [newLinkDesc, setNewLinkDesc] = useState('');
  const [newLinkKind, setNewLinkKind] = useState<LinkKind>('link');
  const [isSaving, setIsSaving] = useState(false);

  // Inbox filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | LeadSubmissionStatus>('All');

  const loadAll = useCallback(async () => {
    setIsLoading(true);
    setError('');
    try {
      const [leadData, trafficData] = await Promise.all([
        fetchLeadPagesAndLeads(),
        fetchTrafficSummary().catch(() => null),
      ]);
      setPages(leadData.pages);
      setLeads(leadData.leads);
      if (leadData.fromCache) {
        setNotice(
          leadData.cachedAt
            ? t('lp.n.cached', { date: new Date(leadData.cachedAt).toLocaleString() })
            : t('lp.n.offline')
        );
      }
      if (trafficData?.links) {
        setTrackedLinks(trafficData.links);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('lp.e.load'));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const copyShareUrl = (key: string, pageSlug: string) => {
    const shareUrl = publicShareUrl(`/l/${pageSlug}`);
    navigator.clipboard?.writeText(shareUrl).then(() => {
      setCopiedKey(key);
      setNotice(t('lp.n.copiedUrl', { url: shareUrl }));
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    });
  };

  const resetBuilder = () => {
    setEditingPageId(null);
    setTitle('');
    setSlug('');
    setSlugTouched(false);
    setBrandName(business.name || '');
    setSubtitle('');
    setSelectedProductId('');
    setFeaturedProductName('');
    setFeaturedProductFacts('');
    setPublished(true);
    setLinks([]);
    setFormConfig(DEFAULT_FORM_CONFIG);
    setInterestOptionsText(DEFAULT_FORM_CONFIG.interestOptions.join(', '));
    setNewLinkLabel('');
    setNewLinkUrl('');
    setNewLinkDesc('');
  };

  const applyPreset = (preset: 'bio' | 'inquiry' | 'newsletter') => {
    resetBuilder();
    const firstProd = products.find((p) => p.approvedForMarketing) || products[0];
    const safeStoreUrl = sanitizeExternalUrl(business.url || '');
    if (preset === 'bio') {
      setTitle(`${business.name || 'Brand'} Links & Inquiries`);
      setSlug(slugifyClient(`${business.name || 'brand'}-links`));
      setSubtitle('Explore our products and guides, or reach our team directly.');
      if (safeStoreUrl) {
        setLinks([
          {
            id: `lnk-${Date.now()}`,
            label: 'Visit our store',
            url: safeStoreUrl,
            description: 'Browse all products',
          },
        ]);
      }
      setFormConfig({
        ...DEFAULT_FORM_CONFIG,
        heading: 'Questions? Send us a quick message',
        submitLabel: 'Send message',
      });
    } else if (preset === 'inquiry') {
      setTitle(
        firstProd ? `${firstProd.name} — Info & Inquiry` : 'Product Information & Inquiry'
      );
      setSlug(slugifyClient(firstProd ? `${firstProd.name}-info` : 'product-inquiry'));
      setSubtitle('Review the product details and send an inquiry below.');
      if (firstProd) {
        setSelectedProductId(String(firstProd.id));
        setFeaturedProductName(firstProd.name);
        setFeaturedProductFacts(firstProd.facts.slice(0, 360));
        const prodUrl = sanitizeExternalUrl(firstProd.url);
        if (prodUrl) {
          setLinks([
            {
              id: `lnk-${Date.now()}`,
              label: 'View product',
              url: prodUrl,
              description: firstProd.price || 'Product page',
            },
          ]);
        }
      }
      setFormConfig({
        ...DEFAULT_FORM_CONFIG,
        heading: 'Request a product sheet or wholesale info',
        collectPhone: true,
        collectInterest: true,
        interestOptions: ['Product details', 'Retail purchase', 'Bulk / wholesale'],
      });
      setInterestOptionsText('Product details, Retail purchase, Bulk / wholesale');
    } else {
      setTitle(`${business.name || 'Brand'} Updates & Offers`);
      setSlug(slugifyClient(`${business.name || 'brand'}-updates`));
      setSubtitle('Get new product announcements, helpful guides, and seasonal updates.');
      setFormConfig({
        ...DEFAULT_FORM_CONFIG,
        heading: 'Join our update list',
        submitLabel: 'Subscribe',
        successMessage: 'You are on the list — thank you for subscribing.',
        collectPhone: false,
        collectInterest: false,
        collectMessage: false,
        consentText: 'I agree to receive occasional product updates and offers.',
      });
    }
  };

  const handleSelectFeaturedProduct = (idStr: string) => {
    setSelectedProductId(idStr);
    if (!idStr) {
      setFeaturedProductName('');
      setFeaturedProductFacts('');
      return;
    }
    const found = products.find((p) => String(p.id) === idStr);
    if (found) {
      setFeaturedProductName(found.name);
      setFeaturedProductFacts(found.facts.slice(0, 400));
    }
  };

  const handleAddCustomLink = () => {
    const cleanLabel = newLinkLabel.trim();
    const rawUrl = newLinkUrl.trim();

    if (newLinkKind === 'whatsapp' || newLinkKind === 'call') {
      if (!cleanLabel) {
        setError(t('lp.e.btnLabel'));
        return;
      }
      const contact = resolveContactLink(newLinkKind, rawUrl, newLinkDesc);
      if (!contact) {
        setError(t('link.badPhone'));
        return;
      }
      setError('');
      setLinks((prev) => [
        ...prev,
        {
          id: `lnk-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
          label: cleanLabel,
          url: contact.url,
          kind: contact.kind,
          phone: contact.phone,
          message: contact.message,
        },
      ]);
      setNewLinkLabel('');
      setNewLinkUrl('');
      setNewLinkDesc('');
      return;
    }

    const isShortPath = /^\/r\/[a-z0-9_-]{3,48}$/i.test(rawUrl);
    const validUrl = isShortPath ? rawUrl : sanitizeExternalUrl(rawUrl);

    if (!cleanLabel) {
      setError(t('lp.e.btnLabel'));
      return;
    }
    if (!validUrl) {
      setError(t('lp.e.badLink'));
      return;
    }
    setError('');
    setLinks((prev) => [
      ...prev,
      {
        id: `lnk-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
        label: cleanLabel,
        url: validUrl,
        description: newLinkDesc.trim() || undefined,
        kind: newLinkKind === 'payment' ? 'payment' : undefined,
      },
    ]);
    setNewLinkLabel('');
    setNewLinkUrl('');
    setNewLinkDesc('');
  };

  const handleAddTrackedLinkOption = (code: string) => {
    const found = trackedLinks.find((l) => l.code === code);
    if (!found) return;
    setLinks((prev) => [
      ...prev,
      {
        id: `lnk-${Date.now()}-${found.code}`,
        label: found.label,
        url: `/r/${found.code}`,
        description: found.platform ? t('lp.tracked', { platform: found.platform }) : t('lp.trackedShort'),
        trackedLinkCode: found.code,
      },
    ]);
  };

  const handleEditPage = (p: LeadPageRecord) => {
    setEditingPageId(p.id);
    setTitle(p.title);
    setSlug(p.slug);
    setSlugTouched(true);
    setBrandName(p.brandName);
    setSubtitle(p.subtitle);
    setFeaturedProductName(p.featuredProductName || '');
    setFeaturedProductFacts(p.featuredProductFacts || '');
    const matchedProd = products.find((prod) => prod.name === p.featuredProductName);
    setSelectedProductId(matchedProd ? String(matchedProd.id) : '');
    setPublished(p.published);
    setLinks(p.links);
    setFormConfig(p.form);
    setInterestOptionsText(p.form.interestOptions.join(', '));
    setActiveTab('pages');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSavePage = async (e: FormEvent) => {
    e.preventDefault();
    if (isSaving) return;

    const cleanTitle = title.trim();
    const cleanSlug = slugifyClient(slug || cleanTitle);
    if (!cleanTitle) {
      setError(t('lp.e.title'));
      return;
    }
    if (cleanSlug.length < 3) {
      setError(t('lp.e.slug'));
      return;
    }

    setError('');
    setNotice('');
    setIsSaving(true);
    const parsedOptions = interestOptionsText
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 12);

    const payload = {
      slug: cleanSlug,
      title: cleanTitle,
      subtitle: subtitle.trim(),
      brandName: brandName.trim() || business.name || 'TrendPilot',
      market: business.market || undefined,
      featuredProductName: featuredProductName.trim() || undefined,
      featuredProductFacts: featuredProductFacts.trim() || undefined,
      published,
      links,
      form: {
        ...formConfig,
        interestOptions: parsedOptions,
      },
    };

    try {
      if (editingPageId) {
        const updated = await updateLeadPageRemote(editingPageId, payload);
        setNotice(
          updated.pendingSync
            ? t('lp.n.updatedLocal', { slug: cleanSlug })
            : t('lp.n.updated', { slug: cleanSlug })
        );
      } else {
        const created = await createLeadPageRemote(payload);
        setNotice(
          created.pendingSync
            ? t('lp.n.savedLocal', { slug: cleanSlug })
            : t('lp.n.published', { slug: cleanSlug })
        );
      }
      resetBuilder();
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('lp.e.save'));
    } finally {
      setIsSaving(false);
    }
  };

  const openDraftPreview = async (pageSlug: string) => {
    const win = window.open('', '_blank');
    try {
      const token = await requestPreviewToken(pageSlug);
      const target = publicShareUrl(`/l/${pageSlug}?preview=${encodeURIComponent(token)}`);
      if (win) win.location.href = target;
      else window.location.href = target;
    } catch (err) {
      win?.close();
      setError(err instanceof Error ? err.message : t('lp.e.preview'));
    }
  };

  const handleTogglePublished = async (p: LeadPageRecord) => {
    setError('');
    try {
      const updated = await updateLeadPageRemote(p.id, { published: !p.published });
      const pendingTag = updated.pendingSync ? t('lp.pendingTag') : '';
      setNotice(
        !p.published
          ? t('lp.n.live', { slug: p.slug, tag: pendingTag })
          : t('lp.n.draft', { slug: p.slug, tag: pendingTag })
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('lp.e.visibility'));
    }
  };

  const handleDeletePage = async (p: LeadPageRecord) => {
    setError('');
    try {
      const res = await deleteLeadPageRemote(p.id);
      if (editingPageId === p.id) resetBuilder();
      setNotice(
        res.pendingSync
          ? t('lp.n.removedLocal', { slug: p.slug })
          : t('lp.n.deleted', { slug: p.slug })
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('lp.e.delete'));
    }
  };

  const handleUpdateLeadStatus = async (id: string, status: LeadSubmissionStatus) => {
    setError('');
    try {
      const updated = await updateLeadStatusRemote(id, status);
      setLeads((prev) => prev.map((l) => (l.id === id ? updated : l)));
      if (updated.pendingSync) {
        setNotice(t('lp.n.statusLocal'));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('lp.e.status'));
    }
  };

  const handleDeleteLead = async (id: string) => {
    setError('');
    try {
      const res = await deleteLeadRemote(id);
      setLeads((prev) => prev.filter((l) => l.id !== id));
      if (res.pendingSync) {
        setNotice(t('lp.n.leadLocal'));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('lp.e.lead'));
    }
  };

  const filteredLeads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return leads.filter((l) => {
      if (statusFilter !== 'All' && l.status !== statusFilter) return false;
      if (!q) return true;
      return (
        l.name.toLowerCase().includes(q) ||
        l.email.toLowerCase().includes(q) ||
        l.pageTitle.toLowerCase().includes(q) ||
        (l.interest || '').toLowerCase().includes(q) ||
        (l.message || '').toLowerCase().includes(q)
      );
    });
  }, [leads, searchQuery, statusFilter]);

  const handleExportCsv = () => {
    const headers = [
      'Date',
      'Status',
      'Page',
      'Name',
      'Email',
      'Phone',
      'Interest',
      'Message',
      'UTM Source',
      'Location',
      'Device',
    ];
    const rows = filteredLeads.map((l) => [
      escapeCsvCell(new Date(l.createdAt).toLocaleString()),
      escapeCsvCell(l.status),
      escapeCsvCell(`/l/${l.pageSlug}`),
      escapeCsvCell(l.name),
      escapeCsvCell(l.email),
      escapeCsvCell(l.phone),
      escapeCsvCell(l.interest),
      escapeCsvCell(l.message),
      escapeCsvCell(l.utmSource || 'Direct'),
      escapeCsvCell([l.city, l.region, l.country].filter(Boolean).join(', ')),
      escapeCsvCell(l.deviceType),
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `trendpilot-leads-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setNotice(t('lp.n.exported', { count: filteredLeads.length }));
  };

  const totalViews = pages.reduce((acc, p) => acc + (p.viewCount || 0), 0);
  const totalSubmissions = leads.length;
  const publishedCount = pages.filter((p) => p.published).length;
  const newLeadsCount = leads.filter((l) => l.status === 'New').length;
  const conversionRate =
    totalViews > 0 ? Math.min(100, Math.round((totalSubmissions / totalViews) * 1000) / 10) : 0;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-[#111927] px-6 py-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">
            {activeTab === 'pages'
              ? t('lp.h.pages')
              : t('lp.h.inbox')}
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            {t('lp.intro')}{' '}
            <span className="font-mono-tabular text-teal-400">/l/your-slug</span>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg bg-[#0b111b] p-1">
            <button
              type="button"
              onClick={() => setActiveTab('pages')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'pages'
                  ? 'bg-slate-800 text-teal-400'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <LayoutList className="h-3.5 w-3.5" />
              {t('lp.tab.pages')} ({pages.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('inbox')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'inbox'
                  ? 'bg-slate-800 text-teal-400'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Inbox className="h-3.5 w-3.5" />
              {t('lp.leadsCount', { count: leads.length })}
            </button>
          </div>
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0b111b] px-3 py-2 text-xs font-medium text-slate-200 hover:border-slate-600 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-teal-400 ${isLoading ? 'animate-spin' : ''}`}
            />
            {t('lp.refresh')}
          </button>
        </div>
      </div>

      <StorageStatusBanner />

      <RelaySyncPanel
        onSyncComplete={(result) => {
          setPages(result.snapshot.pages);
          setLeads(result.snapshot.leads);
          if (result.snapshot.trackedLinks.length > 0) {
            setTrackedLinks(result.snapshot.trackedLinks);
          }
          setError('');
        }}
      />

      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-800 bg-[#111927] p-5">
          <p className="text-xs text-slate-400">{t('lp.stat.pages')}</p>
          <p className="mt-1 font-mono-tabular text-2xl font-bold text-slate-100">
            {pages.length}
          </p>
          <p className="mt-1 text-xs text-slate-500">{publishedCount} published live</p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#111927] p-5">
          <p className="text-xs text-slate-400">{t('lp.stat.views')}</p>
          <p className="mt-1 font-mono-tabular text-2xl font-bold text-slate-100">
            {totalViews.toLocaleString()}
          </p>
          <p className="mt-1 text-xs text-slate-500">{t('lp.stat.viewsNote')}</p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#111927] p-5">
          <p className="text-xs text-slate-400">{t('lp.stat.leads')}</p>
          <p className="mt-1 font-mono-tabular text-2xl font-bold text-teal-400">
            {totalSubmissions.toLocaleString()}
          </p>
          <p className="mt-1 text-xs text-slate-500">{newLeadsCount} awaiting follow-up</p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#111927] p-5">
          <p className="text-xs text-slate-400">{t('lp.stat.rate')}</p>
          <p className="mt-1 font-mono-tabular text-2xl font-bold text-emerald-400">
            {conversionRate}%
          </p>
          <p className="mt-1 text-xs text-slate-500">{t('lp.stat.rateNote')}</p>
        </div>
      </section>

      {error && (
        <div className="rounded-lg border border-red-900/70 bg-red-950/30 px-4 py-3 text-xs text-red-200">
          {error}
        </div>
      )}

      {notice && (
        <div className="rounded-lg border border-teal-800/60 bg-teal-950/30 px-4 py-2.5 text-xs text-teal-200">
          {notice}
        </div>
      )}

      {activeTab === 'pages' ? (
        <div className="space-y-8">
          <section className="rounded-xl border border-slate-800 bg-[#111927] p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
              <div>
                <h3 className="text-base font-semibold text-slate-100">
                  {editingPageId ? t('lp.h.edit') : t('lp.h.create')}
                </h3>
                <p className="mt-0.5 text-xs text-slate-400">
                  {t('lp.builderSub')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!editingPageId && (
                  <>
                    <button
                      type="button"
                      onClick={() => applyPreset('bio')}
                      className="rounded-lg border border-slate-700 bg-[#0b111b] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-600"
                    >
                      {t('lp.preset.bio')}
                    </button>
                    <button
                      type="button"
                      onClick={() => applyPreset('inquiry')}
                      className="rounded-lg border border-slate-700 bg-[#0b111b] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-600"
                    >
                      {t('lp.preset.inquiry')}
                    </button>
                    <button
                      type="button"
                      onClick={() => applyPreset('newsletter')}
                      className="rounded-lg border border-slate-700 bg-[#0b111b] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-600"
                    >
                      {t('lp.preset.news')}
                    </button>
                  </>
                )}
                {editingPageId && (
                  <button
                    type="button"
                    onClick={resetBuilder}
                    className="text-xs font-medium text-slate-400 hover:text-slate-200"
                  >
                    {t('lp.cancelEdit')}
                  </button>
                )}
              </div>
            </div>

            <form onSubmit={handleSavePage} className="mt-5 grid gap-4 md:grid-cols-2">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">{t('lp.headline')}</span>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => {
                    const v = e.target.value;
                    setTitle(v);
                    if (!slugTouched) setSlug(slugifyClient(v));
                  }}
                  placeholder={t('lp.ph.title')}
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">
                  {t('lp.slugLabel', { slug: slugifyClient(slug || title) || 'your-slug' })}
                </span>
                <input
                  type="text"
                  value={slug}
                  onChange={(e) => {
                    setSlugTouched(true);
                    setSlug(e.target.value);
                  }}
                  placeholder={t('lp.ph.slug')}
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 font-mono-tabular text-sm text-teal-300 focus:border-teal-400 focus:outline-none"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">{t('lp.brand')}</span>
                <input
                  type="text"
                  value={brandName}
                  onChange={(e) => setBrandName(e.target.value)}
                  placeholder={t('lp.ph.brand')}
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">
                  {t('lp.featured')}
                </span>
                <select
                  value={selectedProductId}
                  onChange={(e) => handleSelectFeaturedProduct(e.target.value)}
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                >
                  <option value="">{t('lp.noneHub')}</option>
                  {products.map((p) => (
                    <option key={p.id} value={String(p.id)}>
                      {p.name}
                      {p.approvedForMarketing ? ' (Approved)' : ''}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1.5 md:col-span-2">
                <span className="text-xs font-medium text-slate-300">{t('lp.subtitle')}</span>
                <textarea
                  rows={2}
                  value={subtitle}
                  onChange={(e) => setSubtitle(e.target.value)}
                  placeholder={t('lp.ph.sub')}
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                />
              </label>

              {featuredProductName && (
                <label className="block space-y-1.5 md:col-span-2">
                  <span className="text-xs font-medium text-slate-300">
                    {t('lp.highlighted', { name: featuredProductName })}
                  </span>
                  <textarea
                    rows={2}
                    value={featuredProductFacts}
                    onChange={(e) => setFeaturedProductFacts(e.target.value)}
                    className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2 text-xs text-slate-200 focus:border-teal-400 focus:outline-none"
                  />
                </label>
              )}

              <div className="space-y-3 border-t border-slate-800 pt-4 md:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-200">
                    {t('lp.curated', { count: links.length })}
                  </span>
                  {trackedLinks.length > 0 && (
                    <select
                      value=""
                      onChange={(e) => {
                        if (e.target.value) handleAddTrackedLinkOption(e.target.value);
                      }}
                      className="rounded-lg border border-slate-700 bg-[#0b111b] px-3 py-1.5 text-xs text-teal-300 focus:border-teal-400 focus:outline-none"
                    >
                      <option value="">{t('lp.insertTracked')}</option>
                      {trackedLinks.map((tl) => (
                        <option key={tl.code} value={tl.code}>
                          {tl.label} (/r/{tl.code})
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {links.length > 0 && (
                  <div className="divide-y divide-slate-800 rounded-lg border border-slate-800 bg-[#0b111b]">
                    {links.map((item) => (
                      <div
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-slate-100">{item.label}</p>
                          <p className="truncate font-mono-tabular text-teal-400">
                            {item.kind && item.kind !== 'link' && (
                              <span className="mr-2 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase text-slate-300">
                                {t(`link.kind.${item.kind}` as TKey)}
                              </span>
                            )}
                            {item.url}
                          </p>
                          {item.description && (
                            <p className="text-slate-400">{item.description}</p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setLinks((prev) => prev.filter((l) => l.id !== item.id))
                          }
                          className="text-slate-400 hover:text-red-400"
                          aria-label={t('lp.remove', { name: item.label })}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="grid gap-2.5 sm:grid-cols-5">
                  <select
                    value={newLinkKind}
                    onChange={(e) => setNewLinkKind(e.target.value as LinkKind)}
                    aria-label={t('link.kind')}
                    className="rounded-lg border border-slate-700/80 bg-[#0b111b] px-3 py-2 text-xs text-slate-100 focus:border-teal-400 focus:outline-none"
                  >
                    <option value="link">{t('link.kind.link')}</option>
                    <option value="whatsapp">{t('link.kind.whatsapp')}</option>
                    <option value="call">{t('link.kind.call')}</option>
                    <option value="payment">{t('link.kind.payment')}</option>
                  </select>
                  <input
                    type="text"
                    value={newLinkLabel}
                    onChange={(e) => setNewLinkLabel(e.target.value)}
                    placeholder={t('lp.ph.button')}
                    className="rounded-lg border border-slate-700/80 bg-[#0b111b] px-3 py-2 text-xs text-slate-100 focus:border-teal-400 focus:outline-none"
                  />
                  <input
                    type="text"
                    value={newLinkUrl}
                    onChange={(e) => setNewLinkUrl(e.target.value)}
                    placeholder={
                      newLinkKind === 'whatsapp' || newLinkKind === 'call'
                        ? t('link.phonePh')
                        : newLinkKind === 'payment'
                          ? t('link.paymentPh')
                          : 'https://... or /r/code'
                    }
                    className="rounded-lg border border-slate-700/80 bg-[#0b111b] px-3 py-2 text-xs text-slate-100 focus:border-teal-400 focus:outline-none"
                  />
                  <input
                    type="text"
                    value={newLinkDesc}
                    onChange={(e) => setNewLinkDesc(e.target.value)}
                    placeholder={
                      newLinkKind === 'whatsapp' ? t('link.waMessagePh') : t('lp.shortSub')
                    }
                    className="rounded-lg border border-slate-700/80 bg-[#0b111b] px-3 py-2 text-xs text-slate-100 focus:border-teal-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleAddCustomLink}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-[#0b111b] px-3 py-2 text-xs font-medium text-slate-200 hover:border-teal-400 hover:text-teal-300"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {t('lp.addLink')}
                  </button>
                </div>
              </div>

              <div className="space-y-4 border-t border-slate-800 pt-4 md:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-200">
                    {t('lp.formSettings')}
                  </span>
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                    <input
                      type="checkbox"
                      checked={formConfig.enabled}
                      onChange={(e) =>
                        setFormConfig((prev) => ({ ...prev, enabled: e.target.checked }))
                      }
                      className="h-4 w-4 rounded border-slate-600 bg-[#0b111b] text-teal-400"
                    />
                    <span>{t('lp.showForm')}</span>
                  </label>
                </div>

                {formConfig.enabled && (
                  <div className="grid gap-4 md:grid-cols-2">
                    <label className="block space-y-1.5">
                      <span className="text-xs font-medium text-slate-300">{t('lp.formHeading')}</span>
                      <input
                        type="text"
                        value={formConfig.heading}
                        onChange={(e) =>
                          setFormConfig((prev) => ({ ...prev, heading: e.target.value }))
                        }
                        className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3 py-2 text-xs text-slate-100 focus:border-teal-400 focus:outline-none"
                      />
                    </label>
                    <label className="block space-y-1.5">
                      <span className="text-xs font-medium text-slate-300">
                        {t('lp.submitLabel')}
                      </span>
                      <input
                        type="text"
                        value={formConfig.submitLabel}
                        onChange={(e) =>
                          setFormConfig((prev) => ({ ...prev, submitLabel: e.target.value }))
                        }
                        className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3 py-2 text-xs text-slate-100 focus:border-teal-400 focus:outline-none"
                      />
                    </label>
                    <label className="block space-y-1.5 md:col-span-2">
                      <span className="text-xs font-medium text-slate-300">
                        {t('lp.confirmMsg')}
                      </span>
                      <input
                        type="text"
                        value={formConfig.successMessage}
                        onChange={(e) =>
                          setFormConfig((prev) => ({
                            ...prev,
                            successMessage: e.target.value,
                          }))
                        }
                        className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3 py-2 text-xs text-slate-100 focus:border-teal-400 focus:outline-none"
                      />
                    </label>

                    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-300 md:col-span-2">
                      <label className="flex cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={formConfig.collectPhone}
                          onChange={(e) =>
                            setFormConfig((prev) => ({
                              ...prev,
                              collectPhone: e.target.checked,
                            }))
                          }
                          className="h-4 w-4 rounded border-slate-600 bg-[#0b111b] text-teal-400"
                        />
                        <span>{t('lp.collectPhone')}</span>
                      </label>
                      <label className="flex cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={formConfig.collectInterest}
                          onChange={(e) =>
                            setFormConfig((prev) => ({
                              ...prev,
                              collectInterest: e.target.checked,
                            }))
                          }
                          className="h-4 w-4 rounded border-slate-600 bg-[#0b111b] text-teal-400"
                        />
                        <span>{t('lp.collectInterest')}</span>
                      </label>
                      <label className="flex cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={formConfig.collectMessage}
                          onChange={(e) =>
                            setFormConfig((prev) => ({
                              ...prev,
                              collectMessage: e.target.checked,
                            }))
                          }
                          className="h-4 w-4 rounded border-slate-600 bg-[#0b111b] text-teal-400"
                        />
                        <span>{t('lp.collectMessage')}</span>
                      </label>
                    </div>

                    {formConfig.collectInterest && (
                      <label className="block space-y-1.5 md:col-span-2">
                        <span className="text-xs font-medium text-slate-300">
                          {t('lp.interestChoices')}
                        </span>
                        <input
                          type="text"
                          value={interestOptionsText}
                          onChange={(e) => setInterestOptionsText(e.target.value)}
                          className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3 py-2 text-xs text-slate-100 focus:border-teal-400 focus:outline-none"
                        />
                      </label>
                    )}

                    <label className="block space-y-1.5 md:col-span-2">
                      <span className="text-xs font-medium text-slate-300">
                        {t('lp.consent')}
                      </span>
                      <input
                        type="text"
                        value={formConfig.consentText}
                        onChange={(e) =>
                          setFormConfig((prev) => ({ ...prev, consentText: e.target.value }))
                        }
                        className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3 py-2 text-xs text-slate-100 focus:border-teal-400 focus:outline-none"
                      />
                    </label>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-800 pt-4 md:col-span-2">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={published}
                    onChange={(e) => setPublished(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-600 bg-[#0b111b] text-teal-400"
                  />
                  <span>{t('lp.publishNow')}</span>
                </label>

                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex items-center gap-2 rounded-lg bg-teal-400 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-teal-300 disabled:opacity-50"
                >
                  <Plus className="h-4 w-4" />
                  {isSaving
                    ? t('aq.saving')
                    : editingPageId
                      ? t('lp.savePage')
                      : t('lp.createPage')}
                </button>
              </div>
            </form>
          </section>

          <section className="rounded-xl border border-slate-800 bg-[#111927] p-6">
            <h3 className="border-b border-slate-800 pb-4 text-base font-semibold text-slate-100">
              {t('lp.yourPages', { count: pages.length })}
            </h3>

            {isLoading && pages.length === 0 ? (
              <div className="mt-4 space-y-3">
                <div className="h-20 animate-pulse rounded-lg bg-[#0b111b]" />
                <div className="h-20 animate-pulse rounded-lg bg-[#0b111b]" />
              </div>
            ) : pages.length === 0 ? (
              <div className="mt-6 rounded-lg border border-dashed border-slate-800 p-8 text-center">
                <p className="text-sm text-slate-400">
                  {t('lp.emptyPages')}
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-800/80">
                {pages.map((p) => (
                  <article key={p.id} className="py-5 first:pt-4 last:pb-0">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="text-base font-semibold text-slate-100">{p.title}</h4>
                          <span
                            className={`text-xs font-medium ${
                              p.published ? 'text-emerald-400' : 'text-amber-400'
                            }`}
                          >
                            {p.published ? t('lp.published.yes') : t('lp.published.no')}
                          </span>
                        </div>
                        <p className="mt-1 font-mono-tabular text-xs text-teal-400">
                          {publicShareUrl(`/l/${p.slug}`)}
                        </p>
                        <p className="mt-1 font-mono-tabular text-xs text-slate-400">
                          {p.viewCount.toLocaleString()} views ·{' '}
                          {p.submissionCount.toLocaleString()} leads · {p.links.length}{' '}
                          {p.links.length === 1 ? 'link' : 'links'}
                          {p.featuredProductName ? ` · Featured: ${p.featuredProductName}` : ''}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => copyShareUrl(`page-${p.id}`, p.slug)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0b111b] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-600"
                        >
                          {copiedKey === `page-${p.id}` ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                              {t('lp.copiedLink')}
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" />
                              {t('lp.copyLink')}
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => setQrPage(p)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0b111b] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-600"
                        >
                          <QrCode className="h-3.5 w-3.5" />
                          {t('qr.open')}
                        </button>

                        <a
                          href={publicShareUrl(`/l/${p.slug}`)}
                          onClick={(e) => {
                            if (p.published) return;
                            e.preventDefault();
                            void openDraftPreview(p.slug);
                          }}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-lg border border-teal-500/40 bg-teal-950/30 px-3 py-1.5 text-xs font-medium text-teal-300 hover:border-teal-400"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          {p.published ? t('lp.openLive') : t('lp.previewDraft')}
                          <ExternalLink className="h-3 w-3" />
                        </a>

                        <button
                          type="button"
                          onClick={() => void handleTogglePublished(p)}
                          className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 hover:border-slate-600"
                        >
                          {p.published ? t('lp.pause') : t('lp.publish')}
                        </button>

                        <button
                          type="button"
                          onClick={() => handleEditPage(p)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-600"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          {t('lp.edit')}
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleDeletePage(p)}
                          aria-label={t('trend.deleteObs', { name: p.title })}
                          className="text-slate-400 hover:text-red-400"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      ) : (
        <section className="rounded-xl border border-slate-800 bg-[#111927] p-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t('lp.ph.search')}
                  className="rounded-lg border border-slate-700/80 bg-[#0b111b] py-2 pl-8 pr-3 text-xs text-slate-100 focus:border-teal-400 focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#0b111b] p-1">
                {(['All', ...LEAD_STATUSES] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      statusFilter === st
                        ? 'bg-slate-800 text-slate-100'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {st === 'All' ? t('lp.all') : tx(st)}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filteredLeads.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0b111b] px-3 py-2 text-xs font-medium text-slate-200 hover:border-slate-600 disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5 text-teal-400" />
              {t('lp.exportCsv', { count: filteredLeads.length })}
            </button>
          </div>

          {filteredLeads.length === 0 ? (
            <div className="mt-6 rounded-lg border border-dashed border-slate-800 p-8 text-center">
              <p className="text-sm text-slate-400">
                {leads.length === 0
                  ? 'No inquiries captured yet. Share one of your /l/ lead pages to start collecting leads.'
                  : 'No leads match the current search or status filter.'}
              </p>
            </div>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="pb-3 font-medium">{t('lp.col.contact')}</th>
                    <th className="pb-3 font-medium">{t('lp.col.source')}</th>
                    <th className="pb-3 font-medium">{t('lp.col.loc')}</th>
                    <th className="pb-3 font-medium">{t('lp.col.submitted')}</th>
                    <th className="pb-3 font-medium">{t('res.col.status')}</th>
                    <th className="pb-3 text-right font-medium">{t('res.col.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {filteredLeads.map((lead) => {
                    const loc = [lead.city, lead.region, lead.country]
                      .filter((v) => v && v !== 'Unknown')
                      .join(', ');
                    return (
                      <Fragment key={lead.id}>
                      <tr className="align-top hover:bg-slate-900/40">
                        <td className="py-3.5 pr-4">
                          <div className="font-medium text-slate-100">{lead.name}</div>
                          <div className="mt-0.5 text-teal-400">{lead.email}</div>
                          {lead.phone && (
                            <div className="mt-0.5 font-mono-tabular text-slate-400">
                              {lead.phone}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 pr-4">
                          <div className="font-medium text-slate-200">{lead.pageTitle}</div>
                          <div className="mt-0.5 font-mono-tabular text-slate-500">
                            /l/{lead.pageSlug}
                            {lead.interest ? ` · ${lead.interest}` : ''}
                          </div>
                          {lead.message && (
                            <p className="mt-1 max-w-md whitespace-pre-wrap text-slate-300">
                              {lead.message}
                            </p>
                          )}
                        </td>
                        <td className="py-3.5 pr-4 text-slate-300">
                          <div>{loc || 'Direct'}</div>
                          <div className="mt-0.5 text-slate-500">
                            {lead.utmSource || 'Direct'} · {lead.deviceType}
                          </div>
                        </td>
                        <td className="py-3.5 pr-4 font-mono-tabular text-slate-400 whitespace-nowrap">
                          {new Date(lead.createdAt).toLocaleString()}
                        </td>
                        <td className="py-3.5 pr-4">
                          <select
                            value={lead.status}
                            onChange={(e) =>
                              void handleUpdateLeadStatus(
                                lead.id,
                                e.target.value as LeadSubmissionStatus
                              )
                            }
                            aria-label={t('lp.statusFor', { name: lead.name })}
                            className={`rounded-lg border border-slate-700 bg-[#0b111b] px-2.5 py-1 text-xs font-medium focus:border-teal-400 focus:outline-none ${
                              lead.status === 'Converted'
                                ? 'text-emerald-400'
                                : lead.status === 'New'
                                  ? 'text-teal-300'
                                  : lead.status === 'Contacted'
                                    ? 'text-amber-300'
                                    : 'text-slate-400'
                            }`}
                          >
                            {LEAD_STATUSES.map((st) => (
                              <option key={st} value={st}>
                                {tx(st)}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-3.5 pl-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              setFollowUpLeadId((cur) => (cur === lead.id ? null : lead.id))
                            }
                            aria-expanded={followUpLeadId === lead.id}
                            className="mr-3 inline-flex items-center gap-1 text-teal-300 hover:text-teal-200"
                          >
                            <MessageCircle className="h-3.5 w-3.5" />
                            {t('followup.title')}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteLead(lead.id)}
                            aria-label={t('lp.deleteLead', { name: lead.name })}
                            className="text-slate-500 hover:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                      {followUpLeadId === lead.id && (
                        <tr>
                          <td colSpan={6} className="pb-4">
                            <FollowUpPanel
                              name={lead.name}
                              email={lead.email}
                              phone={lead.phone}
                              interest={lead.interest}
                              business={
                                pages.find((pg) => pg.id === lead.pageId)?.brandName ||
                                business.name ||
                                lead.pageTitle
                              }
                              onContacted={() => {
                                if (lead.status === 'New') {
                                  void handleUpdateLeadStatus(lead.id, 'Contacted');
                                }
                              }}
                            />
                          </td>
                        </tr>
                      )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      {qrPage && (
        <QrCodeModal
          url={publicShareUrl(`/l/${qrPage.slug}`)}
          title={qrPage.title}
          slug={qrPage.slug}
          onClose={() => setQrPage(null)}
        />
      )}
    </div>
  );
}
