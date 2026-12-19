import { translateDefault, useLang, useT } from '../i18n';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import {
  Activity,
  Check,
  Code2,
  Copy,
  ExternalLink,
  Globe,
  Link2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { publicShareUrl } from '../services/apiBase';
import {
  createTrackedLink,
  deleteTrackedLinkRemote,
  fetchTrafficSummary,
} from '../services/trafficClient';
import { RelaySyncPanel } from './RelaySyncPanel';
import type {
  CampaignDraft,
  ProductRecord,
  ResultEntry,
  TrackedLinkRecord,
  TrafficSummaryResponse,
} from '../types/trendpilot';
import { sanitizeExternalUrl } from '../utils/claimCheck';
import {
  buildWorkspaceLearningSummary,
  computeEngagementRate,
  scoreResultEntry,
} from '../utils/learningEngine';

interface ResultsLogPageProps {
  results: ResultEntry[];
  campaigns: CampaignDraft[];
  products: ProductRecord[];
  defaultSiteUrl?: string;
  onSaveResult: (entry: Omit<ResultEntry, 'id'>) => void;
  onDeleteResult: (id: number) => void;
}

const FORMAT_OPTIONS = [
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

const LINK_PLATFORM_OPTIONS = [
  'Multi-platform',
  'Instagram',
  'Facebook',
  'YouTube',
  'Pinterest',
  'LinkedIn',
  'Blog / Article',
  'Email Newsletter',
  'TikTok',
];

function deriveSiteSlug(raw?: string): string {
  if (!raw) return 'my-store';
  const cleaned = raw
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .split('/')[0]
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  return cleaned || 'my-store';
}

export function ResultsLogPage({
  results,
  campaigns,
  products,
  defaultSiteUrl,
  onSaveResult,
  onDeleteResult,
}: ResultsLogPageProps) {
  const tt = useT();
  const lang = useLang();
  const tx = (value: string) => translateDefault(lang, value);
  const [activeTab, setActiveTab] = useState<'performance' | 'traffic'>('performance');

  const approvedCampaigns = useMemo(
    () => campaigns.filter((c) => c.status === 'Approved for manual publishing'),
    [campaigns]
  );

  const [selectedCampaignId, setSelectedCampaignId] = useState<string>(() =>
    approvedCampaigns[0] ? String(approvedCampaigns[0].id) : 'custom'
  );
  const [name, setName] = useState(() =>
    approvedCampaigns[0]
      ? `${approvedCampaigns[0].product} — ${approvedCampaigns[0].format}`
      : ''
  );
  const [selectedProductId, setSelectedProductId] = useState<string>(() =>
    approvedCampaigns[0]?.productId ? String(approvedCampaigns[0].productId) : ''
  );
  const [format, setFormat] = useState(() => approvedCampaigns[0]?.format || '');
  const [url, setUrl] = useState('');
  const [views, setViews] = useState('');
  const [likes, setLikes] = useState('');
  const [comments, setComments] = useState('');
  const [shares, setShares] = useState('');
  const [clicks, setClicks] = useState('');
  const [conversions, setConversions] = useState('');
  const [outcomeRating, setOutcomeRating] = useState<'strong' | 'average' | 'weak'>('average');
  const [keyTakeaway, setKeyTakeaway] = useState('');
  const [error, setError] = useState('');

  // In-house traffic tracker state
  const [trafficSummary, setTrafficSummary] = useState<TrafficSummaryResponse | null>(null);
  const [isTrafficLoading, setIsTrafficLoading] = useState(false);
  const [trafficError, setTrafficError] = useState('');
  const [linkDestination, setLinkDestination] = useState(() => defaultSiteUrl || '');
  const [linkLabel, setLinkLabel] = useState('');
  const [linkPlatform, setLinkPlatform] = useState(LINK_PLATFORM_OPTIONS[0]);
  const [linkUtmSource, setLinkUtmSource] = useState('');
  const [linkUtmCampaign, setLinkUtmCampaign] = useState('');
  const [isCreatingLink, setIsCreatingLink] = useState(false);
  const [trafficNotice, setTrafficNotice] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const learningSummary = useMemo(() => buildWorkspaceLearningSummary(results), [results]);

  const loadTraffic = useCallback(async () => {
    setIsTrafficLoading(true);
    setTrafficError('');
    try {
      const data = await fetchTrafficSummary();
      setTrafficSummary(data);
      if (data.fromCache) {
        setTrafficNotice(
          data.cachedAt
            ? tt('res.n.cachedStats', { date: new Date(data.cachedAt).toLocaleString() })
            : tt('res.n.cachedLinks')
        );
      }
    } catch (err) {
      setTrafficError(
        err instanceof Error ? err.message : tt('res.e.load')
      );
    } finally {
      setIsTrafficLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'traffic' && !trafficSummary && !isTrafficLoading) {
      void loadTraffic();
    }
  }, [activeTab, trafficSummary, isTrafficLoading, loadTraffic]);

  const siteSlug = useMemo(() => deriveSiteSlug(defaultSiteUrl), [defaultSiteUrl]);
  const trackerSnippet = `<script defer src="${publicShareUrl('/t.js')}" data-site="${siteSlug}"></script>`;
  const conversionSnippet = `window.trendpilotTrack?.('conversion', '/thank-you');`;

  const copyWithFeedback = (key: string, value: string, notice?: string) => {
    navigator.clipboard?.writeText(value).then(() => {
      setCopiedKey(key);
      if (notice) setTrafficNotice(notice);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    });
  };

  const handleSelectCampaign = (val: string) => {
    setSelectedCampaignId(val);
    setError('');
    if (val === 'custom') {
      setName('');
      setSelectedProductId('');
      setFormat('');
      return;
    }
    const found = campaigns.find((c) => String(c.id) === val);
    if (found) {
      setName(`${found.product} — ${found.format}`);
      setSelectedProductId(found.productId ? String(found.productId) : '');
      setFormat(found.format);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError(tt('res.e.needPost'));
      return;
    }
    setError('');

    const linkedCampaign =
      selectedCampaignId !== 'custom'
        ? campaigns.find((c) => String(c.id) === selectedCampaignId)
        : undefined;
    const linkedProduct = selectedProductId
      ? products.find((p) => String(p.id) === selectedProductId)
      : linkedCampaign?.productId
        ? products.find((p) => p.id === linkedCampaign.productId)
        : undefined;

    onSaveResult({
      name: name.trim(),
      url: url.trim(),
      campaignId: linkedCampaign?.id,
      productId: linkedProduct?.id ?? linkedCampaign?.productId,
      productName: linkedProduct?.name ?? linkedCampaign?.product,
      format: format.trim() || linkedCampaign?.format || undefined,
      goal: linkedCampaign?.goal,
      views: Math.max(0, Number(views) || 0),
      likes: Math.max(0, Number(likes) || 0),
      comments: Math.max(0, Number(comments) || 0),
      shares: Math.max(0, Number(shares) || 0),
      clicks: Math.max(0, Number(clicks) || 0),
      conversions: Math.max(0, Number(conversions) || 0),
      outcomeRating,
      keyTakeaway: keyTakeaway.trim() || undefined,
      date: new Date().toLocaleDateString(),
      notes: keyTakeaway.trim() || undefined,
    });

    setUrl('');
    setViews('');
    setLikes('');
    setComments('');
    setShares('');
    setClicks('');
    setConversions('');
    setOutcomeRating('average');
    setKeyTakeaway('');
  };

  const handleCreateLinkSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isCreatingLink) return;
    const dest = sanitizeExternalUrl(linkDestination.trim());
    if (!dest) {
      setTrafficError(tt('res.e.badUrl'));
      return;
    }

    setTrafficError('');
    setTrafficNotice('');
    setIsCreatingLink(true);
    try {
      const { shortUrl, pendingSync } = await createTrackedLink({
        destinationUrl: dest,
        label: linkLabel.trim() || tt('res.autoLinkLabel', { platform: linkPlatform }),
        platform: linkPlatform,
        utmSource: linkUtmSource.trim() || linkPlatform,
        utmMedium: 'social',
        utmCampaign: linkUtmCampaign.trim() || undefined,
      });
      setLinkLabel('');
      setLinkUtmSource('');
      setLinkUtmCampaign('');
      copyWithFeedback(
        `new-${shortUrl}`,
        shortUrl,
        pendingSync
          ? tt('res.n.savedLocal', { url: shortUrl })
          : tt('res.n.created', { url: shortUrl })
      );
      await loadTraffic();
    } catch (err) {
      setTrafficError(err instanceof Error ? err.message : tt('st.e.linkFail'));
    } finally {
      setIsCreatingLink(false);
    }
  };

  const handleDeleteTrackedLink = async (code: string) => {
    setTrafficError('');
    try {
      await deleteTrackedLinkRemote(code);
      setTrafficNotice(tt('res.n.deleted', { code }));
      await loadTraffic();
    } catch (err) {
      setTrafficError(err instanceof Error ? err.message : tt('res.e.delete'));
    }
  };

  const handleSyncLinkToResults = (link: TrackedLinkRecord) => {
    if (link.campaignId && campaigns.some((c) => c.id === link.campaignId)) {
      const matched = campaigns.find((c) => c.id === link.campaignId)!;
      setSelectedCampaignId(String(matched.id));
      setName(link.label || `${matched.product} — ${matched.format}`);
      setSelectedProductId(matched.productId ? String(matched.productId) : '');
      setFormat(matched.format);
    } else {
      setSelectedCampaignId('custom');
      setName(link.label || tt('res.autoLabel', { code: link.code }));
      if (link.productId) setSelectedProductId(String(link.productId));
    }
    setUrl(link.destinationUrl);
    setClicks(String(link.humanClicks));
    setKeyTakeaway(
      tt('res.n.synced', { clicks: link.humanClicks, bots: link.botHits, code: link.code })
    );
    setActiveTab('performance');
  };

  const maxCountryCount = Math.max(
    1,
    ...(trafficSummary?.topCountries.map((c) => c.count) || [1])
  );

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-[#111927] px-6 py-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">
            {activeTab === 'performance'
              ? tt('res.h.log')
              : tt('res.h.traffic')}
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            {activeTab === 'performance'
              ? tt('res.sub.log')
              : tt('res.sub.traffic')}
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-lg bg-[#0b111b] p-1">
          <button
            type="button"
            onClick={() => setActiveTab('performance')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'performance'
                ? 'bg-slate-800 text-teal-400'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <TrendingUp className="h-3.5 w-3.5" />
            {tt('res.tab.log')}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('traffic')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'traffic'
                ? 'bg-slate-800 text-teal-400'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            {tt('res.tab.traffic')}
          </button>
        </div>
      </div>

      {activeTab === 'traffic' ? (
        <div className="space-y-8">
          <RelaySyncPanel
            onSyncComplete={(result) => {
              if (result.snapshot.trafficSummary) {
                setTrafficSummary(result.snapshot.trafficSummary);
              }
              setTrafficError('');
            }}
          />

          <section className="rounded-xl border border-slate-800 bg-[#111927] p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 text-teal-400" />
                <h3 className="text-base font-semibold text-slate-100">
                  {tt('res.overview')}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => void loadTraffic()}
                disabled={isTrafficLoading}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0b111b] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-600 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 text-teal-400 ${isTrafficLoading ? 'animate-spin' : ''}`}
                />
                {isTrafficLoading ? tt('res.refreshing') : tt('res.refresh')}
              </button>
            </div>

            {trafficError && (
              <div className="mt-4 rounded-lg border border-red-900/70 bg-red-950/30 px-4 py-3 text-xs text-red-200">
                {trafficError}
              </div>
            )}

            {trafficNotice && (
              <div className="mt-4 rounded-lg border border-teal-800/60 bg-teal-950/30 px-4 py-2.5 text-xs text-teal-200">
                {trafficNotice}
              </div>
            )}

            {isTrafficLoading && !trafficSummary ? (
              <div className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
                <div className="h-24 animate-pulse rounded-lg bg-[#0b111b]" />
                <div className="h-24 animate-pulse rounded-lg bg-[#0b111b]" />
                <div className="h-24 animate-pulse rounded-lg bg-[#0b111b]" />
                <div className="h-24 animate-pulse rounded-lg bg-[#0b111b]" />
              </div>
            ) : (
              <div className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
                <div className="rounded-lg bg-[#0b111b] p-4">
                  <p className="text-xs text-slate-400">{tt('res.humanClicks')}</p>
                  <p className="mt-1 font-mono-tabular text-2xl font-bold text-slate-100">
                    {(trafficSummary?.totalHumanClicks ?? 0).toLocaleString()}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    {tt('res.viaLinks')}
                  </p>
                </div>
                <div className="rounded-lg bg-[#0b111b] p-4">
                  <p className="text-xs text-slate-400">{tt('res.pageViews')}</p>
                  <p className="mt-1 font-mono-tabular text-2xl font-bold text-teal-400">
                    {(trafficSummary?.totalPageViews ?? 0).toLocaleString()}
                  </p>
                  <p className="mt-1 font-mono-tabular text-[11px] text-slate-500">
                    {(trafficSummary?.uniqueVisitors ?? 0).toLocaleString()} unique visitors
                  </p>
                </div>
                <div className="rounded-lg bg-[#0b111b] p-4">
                  <p className="text-xs text-slate-400">{tt('res.conversions')}</p>
                  <p className="mt-1 font-mono-tabular text-2xl font-bold text-emerald-400">
                    {(trafficSummary?.totalConversions ?? 0).toLocaleString()}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    {tt('res.convNote')}
                  </p>
                </div>
                <div className="rounded-lg bg-[#0b111b] p-4">
                  <p className="text-xs text-slate-400">{tt('res.bots')}</p>
                  <p className="mt-1 font-mono-tabular text-2xl font-bold text-amber-400">
                    {(trafficSummary?.totalBotFiltered ?? 0).toLocaleString()}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    {tt('res.botsNote')}
                  </p>
                </div>
              </div>
            )}
          </section>

          <section className="rounded-xl border border-slate-800 bg-[#111927] p-6">
            <div className="border-b border-slate-800 pb-4">
              <div className="flex items-center gap-2">
                <Link2 className="h-4 w-4 text-teal-400" />
                <h3 className="text-base font-semibold text-slate-100">
                  {tt('res.builder')}
                </h3>
              </div>
              <p className="mt-1 text-xs text-slate-400">
                {tt('res.builderSub')}
              </p>
            </div>

            <form onSubmit={handleCreateLinkSubmit} className="mt-4 grid gap-4 md:grid-cols-6">
              <label className="block space-y-1.5 md:col-span-3">
                <span className="text-xs font-medium text-slate-300">{tt('res.destUrl')}</span>
                <input
                  type="text"
                  value={linkDestination}
                  onChange={(e) => setLinkDestination(e.target.value)}
                  placeholder="https://yourwebsite.com/product"
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                />
              </label>

              <label className="block space-y-1.5 md:col-span-2">
                <span className="text-xs font-medium text-slate-300">{tt('res.linkLabel')}</span>
                <input
                  type="text"
                  value={linkLabel}
                  onChange={(e) => setLinkLabel(e.target.value)}
                  placeholder={tt('res.ph.postName')}
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">{tt('res.platform')}</span>
                <select
                  value={linkPlatform}
                  onChange={(e) => setLinkPlatform(e.target.value)}
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3 py-2 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                >
                  {LINK_PLATFORM_OPTIONS.map((p) => (
                    <option key={p} value={p}>
                      {tx(p)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1.5 md:col-span-2">
                <span className="text-xs font-medium text-slate-300">
                  {tt('res.utmSource')}
                </span>
                <input
                  type="text"
                  value={linkUtmSource}
                  onChange={(e) => setLinkUtmSource(e.target.value)}
                  placeholder={tt('res.ph.platform')}
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                />
              </label>

              <label className="block space-y-1.5 md:col-span-2">
                <span className="text-xs font-medium text-slate-300">
                  {tt('res.utmCampaign')}
                </span>
                <input
                  type="text"
                  value={linkUtmCampaign}
                  onChange={(e) => setLinkUtmCampaign(e.target.value)}
                  placeholder={tt('res.ph.campaign')}
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                />
              </label>

              <div className="flex items-end md:col-span-2">
                <button
                  type="submit"
                  disabled={isCreatingLink}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-teal-400 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-teal-300 disabled:opacity-50"
                >
                  <Plus className="h-4 w-4" />
                  {isCreatingLink ? tt('st.creating') : tt('aq.createLink')}
                </button>
              </div>
            </form>

            {trafficSummary && trafficSummary.links.length > 0 ? (
              <div className="mt-6 overflow-x-auto border-t border-slate-800 pt-4">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-800 text-xs text-slate-400">
                      <th className="pb-3 font-medium">{tt('res.col.label')}</th>
                      <th className="pb-3 font-medium">{tt('res.col.short')}</th>
                      <th className="pb-3 text-right font-medium">{tt('res.col.clicks')}</th>
                      <th className="pb-3 text-right font-medium">{tt('res.bots')}</th>
                      <th className="pb-3 text-right font-medium">{tt('res.col.actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {trafficSummary.links.map((link) => {
                      const shortUrl = publicShareUrl(`/r/${link.code}`);
                      return (
                        <tr key={link.code} className="hover:bg-slate-900/40">
                          <td className="py-3.5 pr-4">
                            <div className="font-medium text-slate-100">{link.label}</div>
                            <div className="mt-0.5 text-xs text-slate-400">
                              {link.platform || tt('res.direct')}
                              {link.utmSource ? ` · utm_source=${link.utmSource}` : ''}
                              {link.utmCampaign ? ` · ${link.utmCampaign}` : ''}
                            </div>
                            <div className="mt-0.5 max-w-md truncate font-mono-tabular text-[11px] text-slate-500">
                              {link.destinationUrl}
                            </div>
                          </td>
                          <td className="py-3.5 pr-4">
                            <div className="flex items-center gap-2">
                              <span className="font-mono-tabular text-xs text-teal-400">
                                /r/{link.code}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  copyWithFeedback(
                                    `copy-${link.code}`,
                                    shortUrl,
                                    tt('res.n.copiedUrl', { url: shortUrl })
                                  )
                                }
                                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-[#0b111b] px-2 py-1 text-[11px] text-slate-200 hover:border-slate-600"
                              >
                                {copiedKey === `copy-${link.code}` ? (
                                  <>
                                    <Check className="h-3 w-3 text-emerald-400" />
                                    {tt('plan.copied')}
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-3 w-3" />
                                    {tt('res.copy')}
                                  </>
                                )}
                              </button>
                            </div>
                          </td>
                          <td className="py-3.5 px-2 text-right font-mono-tabular font-semibold text-slate-100">
                            {link.humanClicks.toLocaleString()}
                          </td>
                          <td className="py-3.5 px-2 text-right font-mono-tabular text-amber-400">
                            {link.botHits.toLocaleString()}
                          </td>
                          <td className="py-3.5 pl-4 text-right">
                            <div className="inline-flex items-center gap-3">
                              <button
                                type="button"
                                onClick={() => handleSyncLinkToResults(link)}
                                className="text-xs font-medium text-teal-400 hover:text-teal-300 whitespace-nowrap"
                              >
                                {tt('res.addResult')}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteTrackedLink(link.code)}
                                aria-label={tt('res.deleteLink', { code: link.code })}
                                className="text-slate-500 hover:text-red-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="mt-6 rounded-lg border border-dashed border-slate-800 p-6 text-center text-xs text-slate-400">
                {tt('res.noLinks')}
              </div>
            )}
          </section>

          <div className="grid gap-6 lg:grid-cols-3">
            <section className="rounded-xl border border-slate-800 bg-[#111927] p-6">
              <h3 className="border-b border-slate-800 pb-3 text-sm font-semibold text-slate-100">
                {tt('res.topLoc')}
              </h3>
              {!trafficSummary ||
              (trafficSummary.topCountries.length === 0 &&
                trafficSummary.topRegions.length === 0 &&
                trafficSummary.topCities.length === 0) ? (
                <p className="mt-4 text-xs text-slate-400">
                  {tt('res.locHint')}
                </p>
              ) : (
                <div className="mt-4 space-y-5 text-xs">
                  <div>
                    <p className="mb-2 font-medium text-slate-400">{tt('res.countries')}</p>
                    <div className="space-y-2">
                      {trafficSummary.topCountries.map((row) => (
                        <div key={row.label} className="space-y-1">
                          <div className="flex justify-between text-slate-200">
                            <span>{row.label}</span>
                            <span className="font-mono-tabular text-teal-400">{row.count}</span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded bg-[#0b111b]">
                            <div
                              className="h-full rounded bg-teal-400"
                              style={{
                                width: `${Math.max(8, Math.round((row.count / maxCountryCount) * 100))}%`,
                              }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {trafficSummary.topRegions.length > 0 && (
                    <div>
                      <p className="mb-2 font-medium text-slate-400">{tt('res.regions')}</p>
                      <div className="space-y-1.5">
                        {trafficSummary.topRegions.slice(0, 6).map((row) => (
                          <div key={row.label} className="flex justify-between text-slate-300">
                            <span className="truncate pr-2">{row.label}</span>
                            <span className="font-mono-tabular text-slate-400">{row.count}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {trafficSummary.topCities.length > 0 && (
                    <div>
                      <p className="mb-2 font-medium text-slate-400">{tt('res.cities')}</p>
                      <div className="space-y-1.5">
                        {trafficSummary.topCities.slice(0, 6).map((row) => (
                          <div key={row.label} className="flex justify-between text-slate-300">
                            <span className="truncate pr-2">{row.label}</span>
                            <span className="font-mono-tabular text-slate-400">{row.count}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>

            <section className="rounded-xl border border-slate-800 bg-[#111927] p-6">
              <h3 className="border-b border-slate-800 pb-3 text-sm font-semibold text-slate-100">
                {tt('res.sources')}
              </h3>
              {!trafficSummary || trafficSummary.topSources.length === 0 ? (
                <p className="mt-4 text-xs text-slate-400">
                  {tt('res.noSources')}
                </p>
              ) : (
                <div className="mt-4 space-y-2.5 text-xs">
                  {trafficSummary.topSources.map((row) => (
                    <div
                      key={row.label}
                      className="flex items-center justify-between border-b border-slate-800/60 pb-2 last:border-0"
                    >
                      <span className="text-slate-200">{row.label}</span>
                      <span className="font-mono-tabular text-teal-400">{row.count}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="rounded-xl border border-slate-800 bg-[#111927] p-6">
              <h3 className="border-b border-slate-800 pb-3 text-sm font-semibold text-slate-100">
                {tt('res.devices')}
              </h3>
              {!trafficSummary || trafficSummary.topDevices.length === 0 ? (
                <p className="mt-4 text-xs text-slate-400">
                  {tt('res.devHint')}
                </p>
              ) : (
                <div className="mt-4 space-y-2.5 text-xs">
                  {trafficSummary.topDevices.map((row) => (
                    <div
                      key={row.label}
                      className="flex items-center justify-between border-b border-slate-800/60 pb-2 last:border-0"
                    >
                      <span className="text-slate-200">{row.label}</span>
                      <span className="font-mono-tabular text-teal-400">{row.count}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          <section className="rounded-xl border border-slate-800 bg-[#111927] p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
              <div className="flex items-center gap-2">
                <Code2 className="h-4 w-4 text-teal-400" />
                <h3 className="text-base font-semibold text-slate-100">
                  {tt('res.script')}
                </h3>
              </div>
              <span className="text-xs text-slate-400">
                {tt('res.scriptNote')}
              </span>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-slate-400">
              {tt('res.scriptHead')}{' '}
              <code className="text-slate-200">&lt;head&gt;</code> {tt('res.scriptTail')}
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#0b111b] px-4 py-3">
              <code className="break-all font-mono-tabular text-xs text-teal-300">
                {trackerSnippet}
              </code>
              <button
                type="button"
                onClick={() =>
                  copyWithFeedback('snippet', trackerSnippet, tt('res.n.copiedScript'))
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#111927] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-600 whitespace-nowrap shrink-0"
              >
                {copiedKey === 'snippet' ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                    {tt('plan.copied')}
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    {tt('res.copyScript')}
                  </>
                )}
              </button>
            </div>
            <p className="mt-3 text-xs text-slate-400">
              {tt('res.convHint')}
            </p>
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#0b111b] px-4 py-2.5">
              <code className="break-all font-mono-tabular text-xs text-slate-300">
                {conversionSnippet}
              </code>
              <button
                type="button"
                onClick={() =>
                  copyWithFeedback(
                    'conv-snippet',
                    conversionSnippet,
                    tt('res.n.copiedSnippet')
                  )
                }
                className="text-xs font-medium text-teal-400 hover:text-teal-300 whitespace-nowrap shrink-0"
              >
                {copiedKey === 'conv-snippet' ? tt('plan.copied') : tt('res.copySnippet')}
              </button>
            </div>
          </section>

          <section className="rounded-xl border border-slate-800 bg-[#111927] p-6">
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <h3 className="text-base font-semibold text-slate-100">
                {tt('res.recent', { count: trafficSummary?.recentEvents.length ?? 0 })}
              </h3>
              <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
                <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
                {tt('res.noIp')}
              </span>
            </div>

            {!trafficSummary || trafficSummary.recentEvents.length === 0 ? (
              <p className="mt-4 text-xs text-slate-400">
                {tt('res.noEvents')}
              </p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400">
                      <th className="pb-2.5 font-medium">{tt('res.col.time')}</th>
                      <th className="pb-2.5 font-medium">{tt('res.col.event')}</th>
                      <th className="pb-2.5 font-medium">{tt('res.col.target')}</th>
                      <th className="pb-2.5 font-medium">{tt('res.col.location')}</th>
                      <th className="pb-2.5 font-medium">{tt('res.col.source')}</th>
                      <th className="pb-2.5 font-medium">{tt('res.col.client')}</th>
                      <th className="pb-2.5 text-right font-medium">{tt('res.col.status')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {trafficSummary.recentEvents.map((ev) => {
                      const loc = [ev.city, ev.region, ev.country]
                        .filter((part) => part && part !== 'Unknown')
                        .join(', ');
                      return (
                        <tr key={ev.id} className="hover:bg-slate-900/40">
                          <td className="py-2.5 pr-3 font-mono-tabular text-slate-400 whitespace-nowrap">
                            {new Date(ev.timestamp).toLocaleString()}
                          </td>
                          <td className="py-2.5 pr-3 text-slate-200 whitespace-nowrap">
                            {ev.kind === 'link_click'
                              ? tt('res.ev.click')
                              : ev.kind === 'conversion'
                                ? tt('res.ev.conv')
                                : tt('res.ev.view')}
                          </td>
                          <td className="py-2.5 pr-3 font-mono-tabular text-teal-400">
                            {ev.linkCode ? `/r/${ev.linkCode}` : ev.path || '/'}
                          </td>
                          <td className="py-2.5 pr-3 text-slate-300">
                            {loc || tt('res.private')}
                          </td>
                          <td className="py-2.5 pr-3 text-slate-400">
                            {ev.utmSource || ev.platform || ev.referrerHost || tt('res.direct')}
                          </td>
                          <td className="py-2.5 pr-3 text-slate-300">
                            {ev.deviceType} · {ev.browser}
                          </td>
                          <td
                            className={`py-2.5 text-right font-medium whitespace-nowrap ${
                              ev.isBot ? 'text-amber-400' : 'text-emerald-400'
                            }`}
                          >
                            {ev.isBot ? tt('res.botFiltered') : tt('res.human')}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      ) : (
        <>
          <section className="rounded-xl border border-slate-800 bg-[#111927] p-6">
            <form onSubmit={handleSubmit} className="grid gap-4 md:grid-cols-2">
              <label className="block space-y-1.5 md:col-span-2">
                <span className="text-xs font-medium text-slate-300">
                  {tt('res.approvedPost', { count: approvedCampaigns.length })}
                </span>
                <select
                  value={selectedCampaignId}
                  onChange={(e) => handleSelectCampaign(e.target.value)}
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                >
                  {approvedCampaigns.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.product} · {tx(c.format)} ({c.created})
                    </option>
                  ))}
                  {campaigns
                    .filter((c) => c.status !== 'Approved for manual publishing')
                    .map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        [{tt('res.pendingTag')}] {c.product} · {tx(c.format)}
                      </option>
                    ))}
                  <option value="custom">{tt('res.customPost')}</option>
                </select>
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">{tt('res.postName')}</span>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={tt('res.ph.postName')}
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">
                  {tt('res.postUrl')}
                </span>
                <input
                  type="text"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">{tt('res.linkedProduct')}</span>
                <select
                  value={selectedProductId}
                  onChange={(e) => setSelectedProductId(e.target.value)}
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                >
                  <option value="">{tt('res.general')}</option>
                  {products.map((p) => (
                    <option key={p.id} value={String(p.id)}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">{tt('res.style')}</span>
                <select
                  value={format}
                  onChange={(e) => setFormat(e.target.value)}
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                >
                  <option value="">{tt('res.unspecified')}</option>
                  {FORMAT_OPTIONS.map((fmt) => (
                    <option key={fmt} value={fmt}>
                      {tx(fmt)}
                    </option>
                  ))}
                </select>
              </label>

              <div className="grid grid-cols-2 gap-4 md:col-span-2 md:grid-cols-6">
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-300">{tt('res.views')}</span>
                  <input
                    type="number"
                    min={0}
                    value={views}
                    onChange={(e) => setViews(e.target.value)}
                    placeholder="0"
                    className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3 py-2 text-sm text-slate-100 tabular-nums focus:border-teal-400 focus:outline-none"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-300">{tt('res.likes')}</span>
                  <input
                    type="number"
                    min={0}
                    value={likes}
                    onChange={(e) => setLikes(e.target.value)}
                    placeholder="0"
                    className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3 py-2 text-sm text-slate-100 tabular-nums focus:border-teal-400 focus:outline-none"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-300">{tt('res.comments')}</span>
                  <input
                    type="number"
                    min={0}
                    value={comments}
                    onChange={(e) => setComments(e.target.value)}
                    placeholder="0"
                    className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3 py-2 text-sm text-slate-100 tabular-nums focus:border-teal-400 focus:outline-none"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-300">{tt('res.shares')}</span>
                  <input
                    type="number"
                    min={0}
                    value={shares}
                    onChange={(e) => setShares(e.target.value)}
                    placeholder="0"
                    className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3 py-2 text-sm text-slate-100 tabular-nums focus:border-teal-400 focus:outline-none"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-300">{tt('res.linkClicks')}</span>
                  <input
                    type="number"
                    min={0}
                    value={clicks}
                    onChange={(e) => setClicks(e.target.value)}
                    placeholder="0"
                    className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3 py-2 text-sm text-slate-100 tabular-nums focus:border-teal-400 focus:outline-none"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-300">{tt('res.sales')}</span>
                  <input
                    type="number"
                    min={0}
                    value={conversions}
                    onChange={(e) => setConversions(e.target.value)}
                    placeholder="0"
                    className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3 py-2 text-sm text-slate-100 tabular-nums focus:border-teal-400 focus:outline-none"
                  />
                </label>
              </div>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">{tt('res.verdict')}</span>
                <select
                  value={outcomeRating}
                  onChange={(e) =>
                    setOutcomeRating(e.target.value as 'strong' | 'average' | 'weak')
                  }
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                >
                  <option value="strong">{tt('res.verdict1')}</option>
                  <option value="average">{tt('res.verdict2')}</option>
                  <option value="weak">{tt('res.verdict3')}</option>
                </select>
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">
                  {tt('res.takeaway')}
                </span>
                <input
                  type="text"
                  value={keyTakeaway}
                  onChange={(e) => setKeyTakeaway(e.target.value)}
                  placeholder={tt('res.ph.takeaway')}
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
                />
              </label>

              {error && <p className="text-xs font-medium text-red-400 md:col-span-2">{error}</p>}

              <div className="md:col-span-2">
                <button
                  type="submit"
                  className="inline-flex items-center gap-2 rounded-lg bg-teal-400 px-4 py-2 text-sm font-semibold text-slate-950 transition-colors hover:bg-teal-300 whitespace-nowrap shrink-0"
                >
                  <Plus className="h-4 w-4" />
                  {tt('res.save')}
                </button>
              </div>
            </form>
          </section>

          {learningSummary.totalLogged > 0 && (
            <section className="rounded-xl border border-slate-800 bg-[#111927] p-6">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
                <div className="flex items-center gap-2">
                  <TrendingUp className="h-4 w-4 text-teal-400" />
                  <h3 className="text-base font-semibold text-slate-100">
                    {tt('res.learned')}
                  </h3>
                </div>
                <span className="text-xs text-slate-400">
                  {tt('res.learnedUsed')}
                </span>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
                <div className="rounded-lg bg-[#0b111b] p-4">
                  <p className="text-xs text-slate-400">{tt('res.l.logged')}</p>
                  <p className="mt-1 font-mono-tabular text-xl font-bold text-slate-100">
                    {learningSummary.totalLogged}
                  </p>
                </div>
                <div className="rounded-lg bg-[#0b111b] p-4">
                  <p className="text-xs text-slate-400">{tt('res.l.views')}</p>
                  <p className="mt-1 font-mono-tabular text-xl font-bold text-slate-100">
                    {learningSummary.totalViews.toLocaleString()}
                  </p>
                </div>
                <div className="rounded-lg bg-[#0b111b] p-4">
                  <p className="text-xs text-slate-400">{tt('res.l.eng')}</p>
                  <p className="mt-1 font-mono-tabular text-xl font-bold text-teal-400">
                    {learningSummary.avgEngagementRate}%
                  </p>
                </div>
                <div className="rounded-lg bg-[#0b111b] p-4">
                  <p className="text-xs text-slate-400">{tt('res.l.clicks')}</p>
                  <p className="mt-1 font-mono-tabular text-xl font-bold text-slate-100">
                    {learningSummary.totalClicks} / {learningSummary.totalConversions}
                  </p>
                </div>
              </div>

              {learningSummary.recommendations.length > 0 && (
                <div className="mt-4 rounded-lg bg-[#0b111b] p-4">
                  <p className="text-xs font-medium text-teal-400">
                    {tt('res.l.applied')}
                  </p>
                  <ul className="mt-2 list-disc space-y-1 pl-4 text-sm text-slate-300">
                    {learningSummary.recommendations.map((rec, idx) => (
                      <li key={idx}>{rec}</li>
                    ))}
                  </ul>
                </div>
              )}

              {learningSummary.formatStats.length > 0 && (
                <div className="mt-4 grid gap-3 md:grid-cols-3">
                  {learningSummary.formatStats.map((fs) => (
                    <div
                      key={fs.format}
                      className="rounded-lg border border-slate-800 bg-[#0b111b] p-3.5"
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="text-sm font-medium text-slate-100">{fs.format}</p>
                        <span
                          className={`text-xs font-medium ${
                            fs.verdict === 'Winning'
                              ? 'text-emerald-400'
                              : fs.verdict === 'Underperforming'
                                ? 'text-amber-400'
                                : 'text-slate-400'
                          }`}
                        >
                          {tx(fs.verdict)}
                        </span>
                      </div>
                      <p className="mt-1 font-mono-tabular text-xs text-slate-400">
                        {tt('res.fsLine', {
                          score: fs.avgScore,
                          eng: fs.avgEngagementRate,
                          posts: fs.count === 1 ? tt('res.post1') : tt('res.postN', { count: fs.count }),
                        })}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          <section className="rounded-xl border border-slate-800 bg-[#111927] p-6">
            <h3 className="border-b border-slate-800 pb-4 text-base font-semibold text-slate-100">
              {tt('res.logged', { count: results.length })}
            </h3>

            {results.length === 0 ? (
              <div className="mt-6 rounded-lg border border-dashed border-slate-800 p-8 text-center">
                <p className="text-sm text-slate-400">
                  {tt('res.noResults')}
                </p>
              </div>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-800 text-xs text-slate-400">
                      <th className="pb-3 font-medium">{tt('res.col.post')}</th>
                      <th className="pb-3 font-medium">{tt('res.col.style')}</th>
                      <th className="pb-3 text-right font-medium">{tt('res.views')}</th>
                      <th className="pb-3 text-right font-medium">{tt('res.col.eng')}</th>
                      <th className="pb-3 text-right font-medium">{tt('res.col.clicksSales')}</th>
                      <th className="pb-3 text-right font-medium">{tt('res.col.score')}</th>
                      <th className="pb-3 text-right font-medium">{tt('res.col.actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {results.map((r) => {
                      const safeHref = sanitizeExternalUrl(r.url);
                      const engRate = computeEngagementRate(r);
                      const entryScore = scoreResultEntry(r);
                      return (
                        <tr key={r.id} className="hover:bg-slate-900/40">
                          <td className="py-3.5 pr-4">
                            <div className="font-medium text-slate-100">{r.name}</div>
                            <div className="mt-0.5 text-xs text-slate-500">
                              {r.date}
                              {r.productName ? ` · ${r.productName}` : ''}
                            </div>
                            {(r.keyTakeaway || r.notes) && (
                              <div className="mt-1 text-xs text-slate-400">
                                {r.keyTakeaway || r.notes}
                              </div>
                            )}
                          </td>
                          <td className="py-3.5 pr-4 text-xs text-slate-300">
                            {r.format || '—'}
                          </td>
                          <td className="py-3.5 px-2 text-right font-mono-tabular text-slate-200">
                            {r.views.toLocaleString()}
                          </td>
                          <td className="py-3.5 px-2 text-right font-mono-tabular text-teal-400">
                            {engRate}%
                          </td>
                          <td className="py-3.5 px-2 text-right font-mono-tabular text-slate-200">
                            {r.clicks ?? 0} / {r.conversions ?? 0}
                          </td>
                          <td className="py-3.5 px-2 text-right font-mono-tabular text-slate-100">
                            {entryScore}/100
                          </td>
                          <td className="py-3.5 pl-4 text-right">
                            <div className="inline-flex items-center gap-3">
                              {safeHref && (
                                <a
                                  href={safeHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  aria-label={tt('aq.open', { name: r.name })}
                                  className="text-teal-400 hover:text-teal-300"
                                >
                                  <ExternalLink className="h-3.5 w-3.5" />
                                </a>
                              )}
                              <button
                                type="button"
                                onClick={() => onDeleteResult(r.id)}
                                aria-label={tt('trend.deleteObs', { name: r.name })}
                                className="text-slate-500 hover:text-red-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
