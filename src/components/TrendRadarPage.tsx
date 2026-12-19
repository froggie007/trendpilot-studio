import { translateDefault, useLang, useT } from '../i18n';
import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import {
  AlertTriangle,
  Check,
  ClipboardPaste,
  ExternalLink,
  Globe,
  Loader2,
  Plus,
  Rss,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  parseBulkHashtagsAndTopics,
  scanPublicFeeds,
  scanWebTrends,
} from '../services/trendScannerClient';
import type {
  KeywordDifficulty,
  ScannedTrendCandidate,
} from '../services/trendScannerClient';
import type {
  BusinessProfile,
  ObservationType,
  ProductRecord,
  ResultEntry,
  TrendObservation,
} from '../types/trendpilot';
import { sanitizeExternalUrl } from '../utils/claimCheck';
import { buildOpportunityFeed } from '../utils/opportunityEngine';

interface TrendRadarPageProps {
  business: BusinessProfile;
  products: ProductRecord[];
  trends: TrendObservation[];
  results: ResultEntry[];
  onAddTrend: (trend: Omit<TrendObservation, 'id'>) => void;
  onDeleteTrend: (id: number) => void;
  onLaunchOpportunity: (productId: number, trendId: number, suggestedFormat: string) => void;
}

const OBSERVATION_LABELS: Record<ObservationType, string> = {
  trend: 'Trend format',
  competitor: 'Competitor angle',
  customer_question: 'Customer question',
  seasonal: 'Seasonal moment',
};

const FORMAT_OPTIONS = [
  'Myth vs fact',
  '3-second curiosity hook',
  'Problem / solution',
  'Behind the scenes',
  'Product demonstration',
  'FAQ / answer a comment',
  'Trend adaptation',
];

export function TrendRadarPage({
  business,
  products,
  trends,
  results,
  onAddTrend,
  onDeleteTrend,
  onLaunchOpportunity,
}: TrendRadarPageProps) {
  const tr = useT();
  const lang = useLang();
  const tx = (value: string) => translateDefault(lang, value);
  // In-house Trend & Hashtag Scanner state
  const [scannerTab, setScannerTab] = useState<'web' | 'feeds' | 'paste'>('web');
  const [scanQuery, setScanQuery] = useState(() => {
    const firstProd = products[0]?.name;
    const cat = business.category || 'small business';
    return firstProd
      ? [firstProd, business.market, 'trends hashtags and customer questions'].filter(Boolean).join(' ')
      : [business.market, cat, 'TikTok trends and hashtags'].filter(Boolean).join(' ');
  });
  const [feedQuery, setFeedQuery] = useState(
    () => products[0]?.name || business.category || 'small business marketing'
  );
  const [customFeedUrl, setCustomFeedUrl] = useState('');
  const [includeNews, setIncludeNews] = useState(true);
  const [includeReddit, setIncludeReddit] = useState(true);
  const [pasteInput, setPasteInput] = useState('');

  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState('');
  const [scannedCandidates, setScannedCandidates] = useState<ScannedTrendCandidate[]>([]);
  const [groundingSources, setGroundingSources] = useState<
    Array<{ url: string; title: string }>
  >([]);
  const [feedDiagnostics, setFeedDiagnostics] = useState<
    Array<{ label: string; status: string; count: number }>
  >([]);
  const [savedCandidateIds, setSavedCandidateIds] = useState<Record<string, boolean>>({});
  const [scannerProductId, setScannerProductId] = useState<string>('');
  const [candidateDiffFilter, setCandidateDiffFilter] = useState<'all' | KeywordDifficulty>('all');

  // Manual observation form state
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [market, setMarket] = useState(business.market || '');
  const [observationType, setObservationType] = useState<ObservationType>('trend');
  const [suggestedFormat, setSuggestedFormat] = useState('');
  const [fit, setFit] = useState('');
  const [productId, setProductId] = useState<string>('');
  const [error, setError] = useState('');
  const [oppFilter, setOppFilter] = useState<'all' | 'strong' | 'approved' | 'caution'>('all');

  const opportunities = useMemo(
    () => buildOpportunityFeed(trends, products, business, results),
    [trends, products, business, results]
  );

  const filteredOpportunities = opportunities.filter((opp) => {
    if (oppFilter === 'strong') return opp.tier === 'Strong fit';
    if (oppFilter === 'approved') return opp.product.approvedForMarketing;
    if (oppFilter === 'caution') return opp.claimWarnings.length > 0;
    return true;
  });

  const handleRunWebScan = async (e: FormEvent) => {
    e.preventDefault();
    if (!scanQuery.trim() || isScanning) return;
    setIsScanning(true);
    setScanError('');
    setFeedDiagnostics([]);
    setSavedCandidateIds({});
    try {
      const res = await scanWebTrends({
        query: scanQuery.trim(),
        market: market.trim() || business.market || 'Global',
        category: business.category,
        productNames: products.slice(0, 6).map((p) => p.name),
      });
      setScannedCandidates(res.candidates);
      setGroundingSources(res.groundingSources);
      if (res.candidates.length === 0) {
        setScanError(tr('trend.err.none'));
      }
    } catch (err) {
      setScanError(err instanceof Error ? err.message : tr('trend.err.web'));
    } finally {
      setIsScanning(false);
    }
  };

  const handleRunFeedScan = async (e: FormEvent) => {
    e.preventDefault();
    if ((!feedQuery.trim() && !customFeedUrl.trim()) || isScanning) return;
    setIsScanning(true);
    setScanError('');
    setGroundingSources([]);
    setSavedCandidateIds({});
    try {
      const res = await scanPublicFeeds({
        query: feedQuery.trim(),
        market: market.trim() || business.market || 'Global',
        customFeedUrl: customFeedUrl.trim() || undefined,
        includeNews,
        includeReddit,
      });
      setScannedCandidates(res.candidates);
      setFeedDiagnostics(res.diagnostics);
      if (res.candidates.length === 0) {
        setScanError(
          tr('trend.err.noFeed')
        );
      }
    } catch (err) {
      setScanError(err instanceof Error ? err.message : tr('trend.err.feed'));
    } finally {
      setIsScanning(false);
    }
  };

  const handleRunBulkExtract = (e: FormEvent) => {
    e.preventDefault();
    if (!pasteInput.trim()) {
      setScanError(tr('trend.err.pasteEmpty'));
      return;
    }
    setScanError('');
    setGroundingSources([]);
    setFeedDiagnostics([]);
    setSavedCandidateIds({});
    setCandidateDiffFilter('all');
    const parsed = parseBulkHashtagsAndTopics(
      pasteInput,
      market.trim() || business.market || 'Global'
    );
    setScannedCandidates(parsed);
    if (parsed.length === 0) {
      setScanError(tr('trend.err.pasteNone'));
    }
  };

  const saveCandidateToRadar = (cand: ScannedTrendCandidate) => {
    if (savedCandidateIds[cand.id]) return;
    const linked = products.find((p) => String(p.id) === scannerProductId);
    const tagLine =
      cand.hashtags.length > 0 && !cand.name.includes('#')
        ? ` Tags: ${cand.hashtags.join(' ')}`
        : '';
    onAddTrend({
      name: cand.name,
      url: cand.sourceUrl || '',
      market: cand.market || market.trim() || 'Global',
      fit: `${cand.fit}${tagLine}`.trim(),
      observationType: cand.observationType,
      suggestedFormat: FORMAT_OPTIONS.includes(cand.suggestedFormat)
        ? cand.suggestedFormat
        : undefined,
      productId: linked?.id,
      productName: linked?.name,
      sourceDate: new Date().toISOString().slice(0, 10),
    });
    setSavedCandidateIds((prev) => ({ ...prev, [cand.id]: true }));
  };

  const visibleCandidates = scannedCandidates.filter((cand) =>
    candidateDiffFilter === 'all' ? true : cand.difficulty === candidateDiffFilter
  );
  const hasDifficultyMetrics = scannedCandidates.some((c) => Boolean(c.difficulty));
  const easyCandidates = scannedCandidates.filter((c) => c.difficulty === 'easy');

  const saveAllCandidates = () => {
    for (const cand of visibleCandidates) {
      if (!savedCandidateIds[cand.id]) {
        saveCandidateToRadar(cand);
      }
    }
  };

  const saveTopEasyCandidates = () => {
    for (const cand of easyCandidates.slice(0, 15)) {
      if (!savedCandidateIds[cand.id]) {
        saveCandidateToRadar(cand);
      }
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError(tr('trend.err.obsEmpty'));
      return;
    }
    setError('');
    const linked = products.find((p) => String(p.id) === productId);
    onAddTrend({
      name: name.trim(),
      url: url.trim(),
      market: market.trim() || 'Global',
      fit: fit.trim(),
      observationType,
      suggestedFormat: suggestedFormat || undefined,
      productId: linked?.id,
      productName: linked?.name,
      sourceDate: new Date().toISOString().slice(0, 10),
    });
    setName('');
    setUrl('');
    setFit('');
    setSuggestedFormat('');
  };

  return (
    <div className="space-y-8">
      <section className="rounded-xl border border-slate-800 bg-[#111927] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">
              {tr('trend.scannerTitle')}
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              {tr('trend.intro')}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#0b111b] p-1">
            {(
              [
                { id: 'web', label: tr('trend.tab.web'), icon: Globe },
                { id: 'feeds', label: tr('trend.tab.feeds'), icon: Rss },
                { id: 'paste', label: tr('trend.tab.paste'), icon: ClipboardPaste },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setScannerTab(tab.id);
                    setScanError('');
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    scannerTab === tab.id
                      ? 'bg-slate-800 text-teal-400'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {scannerTab === 'web' && (
          <form onSubmit={handleRunWebScan} className="mt-5 space-y-4">
            <div className="grid gap-4 md:grid-cols-3">
              <label className="block space-y-1.5 md:col-span-2">
                <span className="text-xs font-medium text-slate-300">
                  {tr('trend.scanLabel')}
                </span>
                <input
                  type="text"
                  value={scanQuery}
                  onChange={(e) => setScanQuery(e.target.value)}
                  placeholder={tr('trend.ph.scan')}
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">{tr('trend.market')}</span>
                <input
                  type="text"
                  value={market}
                  onChange={(e) => setMarket(e.target.value)}
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={isScanning}
                className="inline-flex items-center gap-2 rounded-lg bg-teal-400 px-4 py-2 text-sm font-semibold text-slate-950 transition-colors hover:bg-teal-300 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {isScanning ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {tr('trend.scanning')}
                  </>
                ) : (
                  <>
                    <Search className="h-4 w-4" />
                    {tr('trend.scanLive')}
                  </>
                )}
              </button>
              <span className="text-xs text-slate-500">
                {tr('trend.webHint')}
              </span>
            </div>
          </form>
        )}

        {scannerTab === 'feeds' && (
          <form onSubmit={handleRunFeedScan} className="mt-5 space-y-4">
            <div className="grid gap-4 md:grid-cols-2">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">
                  {tr('trend.keywordNews')}
                </span>
                <input
                  type="text"
                  value={feedQuery}
                  onChange={(e) => setFeedQuery(e.target.value)}
                  placeholder={tr('trend.ph.feedTopic')}
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">
                  {tr('trend.customFeed')}
                </span>
                <input
                  type="text"
                  value={customFeedUrl}
                  onChange={(e) => setCustomFeedUrl(e.target.value)}
                  placeholder="https://example.com/feed.xml"
                  className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-6 text-xs text-slate-300">
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={includeNews}
                  onChange={(e) => setIncludeNews(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-600 bg-[#0b111b] text-teal-400"
                />
                <span>Google News RSS ({market || 'Global'})</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={includeReddit}
                  onChange={(e) => setIncludeReddit(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-600 bg-[#0b111b] text-teal-400"
                />
                <span>{tr('trend.redditTiktok')}</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={isScanning}
                className="inline-flex items-center gap-2 rounded-lg bg-teal-400 px-4 py-2 text-sm font-semibold text-slate-950 transition-colors hover:bg-teal-300 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {isScanning ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {tr('trend.scanningFeeds')}
                  </>
                ) : (
                  <>
                    <Rss className="h-4 w-4" />
                    {tr('trend.scanFeeds')}
                  </>
                )}
              </button>
              <span className="text-xs text-slate-500">
                {tr('trend.feedHint')}
              </span>
            </div>
          </form>
        )}

        {scannerTab === 'paste' && (
          <form onSubmit={handleRunBulkExtract} className="mt-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
              <span>
                {tr('trend.pasteHint')}
              </span>
              <a
                href="https://ads.tiktok.com/business/creativecenter/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-teal-400 hover:text-teal-300 whitespace-nowrap shrink-0"
              >
                TikTok Creative Center
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>

            <textarea
              rows={4}
              value={pasteInput}
              onChange={(e) => setPasteInput(e.target.value)}
              placeholder={tr('trend.ph.paste')}
              className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
            />

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="submit"
                className="inline-flex items-center gap-2 rounded-lg bg-teal-400 px-4 py-2 text-sm font-semibold text-slate-950 transition-colors hover:bg-teal-300 whitespace-nowrap shrink-0"
              >
                <ClipboardPaste className="h-4 w-4" />
                {tr('trend.extract')}
              </button>
            </div>
          </form>
        )}

        {scanError && <p className="mt-4 text-xs font-medium text-red-400">{scanError}</p>}

        {feedDiagnostics.length > 0 && (
          <p className="mt-4 text-xs text-slate-400">
            {tr('trend.feedStatus')}{' '}
            {feedDiagnostics.map((d) => `${d.label}: ${d.status} (${d.count})`).join(' · ')}
          </p>
        )}

        {scannedCandidates.length > 0 && (
          <div className="mt-6 border-t border-slate-800 pt-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-100">
                  {tr('trend.found', { count: scannedCandidates.length })}
                </h3>
                <p className="mt-0.5 text-xs text-slate-400">
                  {tr('trend.reviewSave')}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {products.length > 0 && (
                  <select
                    value={scannerProductId}
                    onChange={(e) => setScannerProductId(e.target.value)}
                    aria-label={tr('trend.linkAria')}
                    className="rounded-lg border border-slate-700/80 bg-[#0b111b] px-3 py-1.5 text-xs text-slate-200 focus:border-teal-400 focus:outline-none"
                  >
                    <option value="">{tr('trend.autoMatch')}</option>
                    {products.map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        {tr('trend.tie', { name: p.name })}
                      </option>
                    ))}
                  </select>
                )}

                <button
                  type="button"
                  onClick={saveAllCandidates}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-teal-400 hover:border-slate-600 hover:text-teal-300 whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {tr('trend.saveShown', { count: visibleCandidates.length })}
                </button>

                {easyCandidates.length > 0 && (
                  <button
                    type="button"
                    onClick={saveTopEasyCandidates}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-teal-400/15 px-3 py-1.5 text-xs font-medium text-teal-300 hover:bg-teal-400/25 whitespace-nowrap shrink-0"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {tr('trend.saveTop')}
                  </button>
                )}
              </div>
            </div>

            {hasDifficultyMetrics && (
              <div className="mt-3 flex flex-wrap items-center gap-1 rounded-lg bg-[#0b111b] p-1 w-fit">
                {(
                  [
                    { id: 'all', label: tr('trend.f.all', { count: scannedCandidates.length }) },
                    { id: 'easy', label: tr('trend.f.easy', { count: easyCandidates.length }) },
                    {
                      id: 'medium',
                      label: tr('trend.f.medium', { count: scannedCandidates.filter((c) => c.difficulty === 'medium').length }),
                    },
                    {
                      id: 'hard',
                      label: tr('trend.f.hard', { count: scannedCandidates.filter((c) => c.difficulty === 'hard').length }),
                    },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setCandidateDiffFilter(tab.id)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      candidateDiffFilter === tab.id
                        ? 'bg-slate-800 text-teal-400'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            )}

            <div className="mt-4 divide-y divide-slate-800/80 rounded-lg border border-slate-800 bg-[#0b111b] px-4">
              {visibleCandidates.map((cand) => {
                const isSaved = Boolean(savedCandidateIds[cand.id]);
                const safeSource = sanitizeExternalUrl(cand.sourceUrl);
                return (
                  <div
                    key={cand.id}
                    className="flex flex-wrap items-start justify-between gap-4 py-4"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-2.5">
                        <p className="text-sm font-semibold text-slate-100">{cand.name}</p>
                        {cand.difficulty && (
                          <span
                            className={`text-xs font-medium ${
                              cand.difficulty === 'easy'
                                ? 'text-emerald-400'
                                : cand.difficulty === 'medium'
                                  ? 'text-amber-300'
                                  : 'text-slate-400'
                            }`}
                          >
                            {tx(cand.difficulty)}
                          </span>
                        )}
                        {cand.monthlyVolume && (
                          <span className="font-mono-tabular text-xs text-slate-400">
                            ~{cand.monthlyVolume.toLocaleString()}/mo
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-400">
                        <span>{tx(OBSERVATION_LABELS[cand.observationType])}</span>
                        <span aria-hidden="true">·</span>
                        <span>{tx(cand.suggestedFormat)}</span>
                        {cand.hashtags.length > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-tabular text-teal-400">
                              {cand.hashtags.join(' ')}
                            </span>
                          </>
                        )}
                        {safeSource && (
                          <>
                            <span aria-hidden="true">·</span>
                            <a
                              href={safeSource}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-teal-400 hover:text-teal-300"
                            >
                              {cand.sourceTitle || 'Source'}
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          </>
                        )}
                      </div>
                      {cand.fit && (
                        <p className="mt-1.5 text-xs leading-relaxed text-slate-300">{cand.fit}</p>
                      )}
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <button
                        type="button"
                        disabled={isSaved}
                        onClick={() => saveCandidateToRadar(cand)}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                          isSaved
                            ? 'bg-slate-800 text-emerald-400'
                            : 'bg-teal-400 text-slate-950 hover:bg-teal-300 font-semibold'
                        }`}
                      >
                        {isSaved ? (
                          <>
                            <Check className="h-3.5 w-3.5" />
                            {tr('trend.saved')}
                          </>
                        ) : (
                          <>
                            <Plus className="h-3.5 w-3.5" />
                            {tr('trend.save')}
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setScannedCandidates((prev) => prev.filter((c) => c.id !== cand.id))
                        }
                        aria-label={tr('trend.removeCand', { name: cand.name })}
                        className="text-slate-500 hover:text-red-400"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {groundingSources.length > 0 && (
              <div className="mt-3 text-xs text-slate-500">
                {tr('trend.sources')}{' '}
                {groundingSources.slice(0, 5).map((src, i) => {
                  const href = sanitizeExternalUrl(src.url);
                  if (!href) return null;
                  return (
                    <span key={href}>
                      {i > 0 && ' · '}
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-slate-400 underline hover:text-teal-400"
                      >
                        {src.title}
                      </a>
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      <section className="rounded-xl border border-slate-800 bg-[#111927] p-6">
        <div className="border-b border-slate-800 pb-4">
          <h2 className="text-lg font-semibold text-slate-100">{tr('trend.manualTitle')}</h2>
          <p className="mt-1 text-sm text-slate-400">
            {tr('trend.manualSub')}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 grid gap-4 md:grid-cols-2">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">
              {tr('trend.obsLabel')}
            </span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={tr('trend.ph.obs')}
              className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">{tr('trend.obsType')}</span>
            <select
              value={observationType}
              onChange={(e) => setObservationType(e.target.value as ObservationType)}
              className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
            >
              {Object.entries(OBSERVATION_LABELS).map(([val, label]) => (
                <option key={val} value={val}>
                  {tx(label)}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">{tr('trend.sourceUrl')}</span>
            <input
              type="text"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://..."
              className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">{tr('trend.marketRegion')}</span>
            <input
              type="text"
              value={market}
              onChange={(e) => setMarket(e.target.value)}
              className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">
              {tr('trend.tieSpecific')}
            </span>
            <select
              value={productId}
              onChange={(e) => setProductId(e.target.value)}
              className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
            >
              <option value="">{tr('trend.autoMatchAll')}</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">
              {tr('trend.suggestedFormat')}
            </span>
            <select
              value={suggestedFormat}
              onChange={(e) => setSuggestedFormat(e.target.value)}
              className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
            >
              <option value="">{tr('trend.autoDetect')}</option>
              {FORMAT_OPTIONS.map((fmt) => (
                <option key={fmt} value={fmt}>
                  {tx(fmt)}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1.5 md:col-span-2">
            <span className="text-xs font-medium text-slate-300">
              {tr('trend.whyLabel')}
            </span>
            <input
              type="text"
              value={fit}
              onChange={(e) => setFit(e.target.value)}
              placeholder={tr('trend.ph.why')}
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
              {tr('trend.saveScore')}
            </button>
          </div>
        </form>
      </section>

      <section className="rounded-xl border border-slate-800 bg-[#111927] p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <h3 className="text-base font-semibold text-slate-100">{tr('trend.ranked')}</h3>
            <p className="mt-0.5 text-xs text-slate-400">
              {tr('trend.rankedSub')}
            </p>
          </div>

          <div className="flex items-center gap-1 rounded-lg bg-[#0b111b] p-1">
            {(
              [
                { id: 'all', label: tr('trend.f.all', { count: opportunities.length }) },
                { id: 'strong', label: tx('Strong fit') },
                { id: 'approved', label: tr('trend.f.approved') },
                { id: 'caution', label: tr('trend.f.caution') },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setOppFilter(tab.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  oppFilter === tab.id
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {products.length === 0 ? (
          <div className="mt-6 rounded-lg border border-dashed border-slate-800 p-8 text-center">
            <p className="text-sm text-slate-400">
              {tr('trend.needProducts')}
            </p>
          </div>
        ) : filteredOpportunities.length === 0 ? (
          <div className="mt-6 rounded-lg border border-dashed border-slate-800 p-8 text-center">
            <p className="text-sm text-slate-400">
              {opportunities.length === 0
                ? tr('trend.noOpps')
                : tr('trend.noMatch')}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {filteredOpportunities.map((opp) => {
              const safeHref = sanitizeExternalUrl(opp.trend.url);
              const typeLabel =
                tx(OBSERVATION_LABELS[opp.trend.observationType || 'trend'] || 'Trend format');
              return (
                <article key={opp.id} className="py-5 first:pt-5 last:pb-0">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-teal-400">
                        {opp.product.name} · {typeLabel}
                      </p>
                      <h4 className="mt-1 text-base font-semibold text-slate-100">
                        {opp.trend.name}
                      </h4>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-400">
                        <span>{opp.trend.market}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-tabular">{opp.trend.sourceDate}</span>
                        <span aria-hidden="true">·</span>
                        <span>Suggested format: {opp.recommendedFormat}</span>
                        {safeHref && (
                          <>
                            <span aria-hidden="true">·</span>
                            <a
                              href={safeHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-teal-400 hover:text-teal-300"
                            >
                              {tr('trend.source')}
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-4 shrink-0">
                      <div className="text-right">
                        <p className="font-mono-tabular text-lg font-bold text-slate-100">
                          {opp.score}
                          <span className="text-xs font-normal text-slate-500">/100</span>
                        </p>
                        <p
                          className={`text-xs font-medium ${
                            opp.tier === 'Strong fit'
                              ? 'text-emerald-400'
                              : opp.tier === 'Promising'
                                ? 'text-teal-300'
                                : 'text-amber-400'
                          }`}
                        >
                          {tx(opp.tier)}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          onLaunchOpportunity(opp.product.id, opp.trend.id, opp.recommendedFormat)
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg bg-teal-400 px-3.5 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-teal-300 whitespace-nowrap shrink-0"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        {tr('trend.draft')}
                      </button>

                      <button
                        type="button"
                        onClick={() => onDeleteTrend(opp.trend.id)}
                        aria-label={tr('trend.removeOpp', { name: opp.trend.name })}
                        className="text-slate-500 hover:text-red-400"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <div className="mt-3 rounded-lg bg-[#0b111b] p-3.5">
                    <p className="text-xs font-medium text-slate-300">
                      {tr('trend.whyFor', { name: opp.product.name })}
                    </p>
                    <p className="mt-1 text-sm leading-relaxed text-slate-300">
                      {opp.whyItMatters}
                    </p>
                    <p className="mt-2 text-xs text-slate-500">
                      {tr('trend.signals', { list: opp.signals.join(' · ') })}
                    </p>
                  </div>

                  {opp.claimWarnings.length > 0 && (
                    <div className="mt-3 flex items-center gap-2 text-xs text-amber-300">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>Claim caution: {opp.claimWarnings.join('; ')}</span>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="rounded-xl border border-slate-800 bg-[#111927] p-6">
        <h3 className="border-b border-slate-800 pb-4 text-base font-semibold text-slate-100">
          {tr('trend.savedObs', { count: trends.length })}
        </h3>

        {trends.length === 0 ? (
          <div className="mt-6 rounded-lg border border-dashed border-slate-800 p-8 text-center">
            <p className="text-sm text-slate-400">
              {tr('trend.noObs')}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {trends.map((t) => {
              const safeHref = sanitizeExternalUrl(t.url);
              return (
                <div key={t.id} className="flex items-start justify-between gap-4 py-4">
                  <div>
                    <p className="text-sm font-semibold text-slate-100">{t.name}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-400">
                      <span>{tx(OBSERVATION_LABELS[t.observationType || 'trend'])}</span>
                      <span aria-hidden="true">·</span>
                      <span>{t.market}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">{t.sourceDate}</span>
                      {t.productName && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-teal-400">{t.productName}</span>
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
                            {tr('trend.source')}
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        </>
                      )}
                    </div>
                    {t.fit && <p className="mt-2 text-sm text-slate-300">{t.fit}</p>}
                  </div>

                  <button
                    type="button"
                    onClick={() => onDeleteTrend(t.id)}
                    aria-label={tr('trend.deleteObs', { name: t.name })}
                    className="text-slate-500 hover:text-red-400"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
