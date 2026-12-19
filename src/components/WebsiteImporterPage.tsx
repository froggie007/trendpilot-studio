import { useT } from '../i18n';
import { useState } from 'react';
import type { FormEvent } from 'react';
import {
  AlertTriangle,
  Check,
  ExternalLink,
  Globe,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { detectCatalogChanges, scanWebsiteForProducts } from '../services/importerClient';
import type {
  ChangeDetectionSummary,
  ChangedCandidate,
  ImportJobRecord,
  ImportScanResponse,
  ImportedCandidate,
  ProductRecord,
} from '../types/trendpilot';
import { sanitizeExternalUrl } from '../utils/claimCheck';
import { ProductThumbnail } from './MediaPreview';

interface WebsiteImporterPageProps {
  defaultUrl: string;
  existingProducts: ProductRecord[];
  importJobs: ImportJobRecord[];
  onInsertCandidates: (
    candidates: Array<{ candidate: ImportedCandidate; factsOverride: string; limits: string }>,
    origin: string,
    job: Omit<ImportJobRecord, 'id'>
  ) => void;
  onApplyUpdates: (
    updates: Array<{ existing: ProductRecord; candidate: ImportedCandidate }>,
    origin: string
  ) => void;
}

type ReviewTab = 'new' | 'changed' | 'missing' | 'unchanged';

export function WebsiteImporterPage({
  defaultUrl,
  existingProducts,
  importJobs,
  onInsertCandidates,
  onApplyUpdates,
}: WebsiteImporterPageProps) {
  const t = useT();
  const [targetUrl, setTargetUrl] = useState(defaultUrl || '');
  const [maxPages, setMaxPages] = useState(15);
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState('');

  const [scanResult, setScanResult] = useState<ImportScanResponse | null>(null);
  const [changes, setChanges] = useState<ChangeDetectionSummary | null>(null);
  const [activeTab, setActiveTab] = useState<ReviewTab>('new');

  const [selectedNewUrls, setSelectedNewUrls] = useState<Record<string, boolean>>({});
  const [factsDraftOverrides, setFactsDraftOverrides] = useState<Record<string, string>>({});
  const [limitsOverrides, setLimitsOverrides] = useState<Record<string, string>>({});
  const [selectedChangedIds, setSelectedChangedIds] = useState<Record<number, boolean>>({});
  const [statusMessage, setStatusMessage] = useState('');

  const handleScan = async (e: FormEvent) => {
    e.preventDefault();
    if (!targetUrl.trim()) {
      setScanError(t('imp.err.url'));
      return;
    }

    setIsScanning(true);
    setScanError('');
    setStatusMessage('');

    try {
      const response = await scanWebsiteForProducts(targetUrl.trim(), maxPages);
      const summary = detectCatalogChanges(response, existingProducts);

      setScanResult(response);
      setChanges(summary);

      const initialSelection: Record<string, boolean> = {};
      const initialFacts: Record<string, string> = {};
      for (const item of summary.newItems) {
        initialSelection[item.canonicalUrl] = item.isLikelyProduct;
        initialFacts[item.canonicalUrl] = item.factsDraft;
      }
      setSelectedNewUrls(initialSelection);
      setFactsDraftOverrides(initialFacts);
      setLimitsOverrides({});

      const initialChanged: Record<number, boolean> = {};
      for (const ch of summary.changedItems) {
        initialChanged[ch.existingProduct.id] = false;
      }
      setSelectedChangedIds(initialChanged);

      if (summary.newItems.length > 0) setActiveTab('new');
      else if (summary.changedItems.length > 0) setActiveTab('changed');
      else if (summary.missingProducts.length > 0) setActiveTab('missing');
      else setActiveTab('unchanged');
    } catch (err) {
      setScanError(err instanceof Error ? err.message : t('imp.err.scan'));
    } finally {
      setIsScanning(false);
    }
  };

  const toggleNewItem = (canonicalUrl: string) => {
    setSelectedNewUrls((prev) => ({
      ...prev,
      [canonicalUrl]: !prev[canonicalUrl],
    }));
  };

  const handleApproveInsert = () => {
    if (!scanResult || !changes) return;
    const chosen = changes.newItems.filter((item) => selectedNewUrls[item.canonicalUrl]);
    if (chosen.length === 0) {
      setStatusMessage(t('imp.err.selectNew'));
      return;
    }

    onInsertCandidates(
      chosen.map((candidate) => ({
        candidate,
        factsOverride: factsDraftOverrides[candidate.canonicalUrl] ?? candidate.factsDraft,
        limits: limitsOverrides[candidate.canonicalUrl] ?? '',
      })),
      scanResult.origin,
      {
        origin: scanResult.origin,
        startUrl: scanResult.normalizedStartUrl,
        scannedAt: scanResult.scannedAt,
        robotsStatus: scanResult.robotsStatus,
        sitemapUrlsFound: scanResult.sitemapUrlsFound,
        pagesScanned: scanResult.pagesScanned,
        candidatesFound: scanResult.candidates.length,
        newCount: changes.newItems.length,
        changedCount: changes.changedItems.length,
        missingCount: changes.missingProducts.length,
        importedCount: chosen.length,
      }
    );

    const remainingNew = changes.newItems.filter((item) => !selectedNewUrls[item.canonicalUrl]);
    setChanges({
      ...changes,
      newItems: remainingNew,
    });
    setStatusMessage(
      t('imp.inserted', { count: chosen.length })
    );
  };

  const handleApplyChangedUpdates = () => {
    if (!scanResult || !changes) return;
    const chosen = changes.changedItems.filter((item) => selectedChangedIds[item.existingProduct.id]);
    if (chosen.length === 0) {
      setStatusMessage(t('imp.err.selectChanged'));
      return;
    }

    onApplyUpdates(
      chosen.map((item) => ({
        existing: item.existingProduct,
        candidate: item.candidate,
      })),
      scanResult.origin
    );

    setChanges({
      ...changes,
      changedItems: changes.changedItems.filter(
        (item) => !selectedChangedIds[item.existingProduct.id]
      ),
    });
    setStatusMessage(t('imp.updated', { count: chosen.length }));
  };

  const selectedNewCount = changes
    ? changes.newItems.filter((c) => selectedNewUrls[c.canonicalUrl]).length
    : 0;

  return (
    <div className="space-y-8">
      <section className="rounded-xl border border-slate-800 bg-[#111927] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">{t('imp.title')}</h2>
            <p className="mt-1 text-sm text-slate-400">
              {t('imp.intro')}
            </p>
          </div>
          <div className="flex items-center gap-1.5 text-xs text-slate-400">
            <ShieldCheck className="h-4 w-4 text-teal-400 shrink-0" />
            <span>{t('imp.badge')}</span>
          </div>
        </div>

        <form onSubmit={handleScan} className="mt-5 grid gap-4 md:grid-cols-12">
          <label className="block space-y-1.5 md:col-span-8">
            <span className="text-xs font-medium text-slate-300">{t('imp.url')}</span>
            <input
              type="text"
              value={targetUrl}
              onChange={(e) => setTargetUrl(e.target.value)}
              placeholder="https://yourwebsite.com"
              className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
            />
          </label>

          <label className="block space-y-1.5 md:col-span-2">
            <span className="text-xs font-medium text-slate-300">{t('imp.maxPages')}</span>
            <select
              value={maxPages}
              onChange={(e) => setMaxPages(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3 py-2.5 text-sm text-slate-100 tabular-nums focus:border-teal-400 focus:outline-none"
            >
              <option value={8}>{t('imp.pages', { count: 8 })}</option>
              <option value={15}>{t('imp.pages', { count: 15 })}</option>
              <option value={25}>{t('imp.pages', { count: 25 })}</option>
            </select>
          </label>

          <div className="flex items-end md:col-span-2">
            <button
              type="submit"
              disabled={isScanning}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-teal-400 px-4 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-teal-300 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {isScanning ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {t('imp.scanning')}
                </>
              ) : (
                <>
                  <Globe className="h-4 w-4" />
                  {t('imp.run')}
                </>
              )}
            </button>
          </div>
        </form>

        {scanError && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-red-900/60 bg-red-950/30 px-4 py-3 text-xs text-red-300">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{scanError}</span>
          </div>
        )}

        {statusMessage && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-emerald-900/60 bg-emerald-950/30 px-4 py-3 text-xs text-emerald-300">
            <Check className="h-4 w-4 shrink-0" />
            <span>{statusMessage}</span>
          </div>
        )}
      </section>

      {scanResult && changes && (
        <section className="space-y-6">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-800 bg-[#111927] p-4">
              <p className="text-xs text-slate-400">{t('imp.stat.pages')}</p>
              <p className="mt-1 text-xl font-bold text-slate-100 tabular-nums">
                {scanResult.pagesScanned}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {t('imp.stat.robots', { status: scanResult.robotsStatus.replace('_', ' ') })}
              </p>
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#111927] p-4">
              <p className="text-xs text-slate-400">{t('imp.stat.sitemap')}</p>
              <p className="mt-1 text-xl font-bold text-slate-100 tabular-nums">
                {scanResult.sitemapUrlsFound}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {t('imp.stat.skipped', { count: scanResult.skippedByRobots })}
              </p>
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#111927] p-4">
              <p className="text-xs text-slate-400">{t('imp.stat.new')}</p>
              <p className="mt-1 text-xl font-bold text-teal-400 tabular-nums">
                {changes.newItems.length}
              </p>
              <p className="mt-1 text-xs text-slate-500">{t('imp.stat.newNote')}</p>
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#111927] p-4">
              <p className="text-xs text-slate-400">{t('imp.changes')}</p>
              <p className="mt-1 text-xl font-bold text-amber-300 tabular-nums">
                {t('imp.tab.changed', { count: changes.changedItems.length })} · {t('imp.tab.missing', { count: changes.missingProducts.length })}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {t('imp.tab.unchanged', { count: changes.unchangedItems.length })}
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-[#111927] p-6">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
              <div className="flex items-center gap-1 rounded-lg bg-[#0b111b] p-1">
                {(
                  [
                    { id: 'new', label: t('imp.tab.new', { count: changes.newItems.length }) },
                    { id: 'changed', label: t('imp.tab.changed', { count: changes.changedItems.length }) },
                    { id: 'missing', label: t('imp.tab.missing', { count: changes.missingProducts.length }) },
                    { id: 'unchanged', label: t('imp.tab.unchanged', { count: changes.unchangedItems.length }) },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      activeTab === tab.id
                        ? 'bg-slate-800 text-slate-100'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {activeTab === 'new' && changes.newItems.length > 0 && (
                <button
                  type="button"
                  onClick={handleApproveInsert}
                  className="inline-flex items-center gap-2 rounded-lg bg-teal-400 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-teal-300 whitespace-nowrap shrink-0"
                >
                  <Check className="h-3.5 w-3.5" />
                  Approve &amp; insert selected ({selectedNewCount})
                </button>
              )}

              {activeTab === 'changed' && changes.changedItems.length > 0 && (
                <button
                  type="button"
                  onClick={handleApplyChangedUpdates}
                  className="inline-flex items-center gap-2 rounded-lg bg-amber-400 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-300 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  {t('imp.apply')}
                </button>
              )}
            </div>

            {activeTab === 'new' && (
              <div className="mt-4 divide-y divide-slate-800/80">
                {changes.newItems.length === 0 ? (
                  <p className="py-6 text-center text-sm text-slate-400">
                    {t('imp.noNew')}
                  </p>
                ) : (
                  changes.newItems.map((item) => {
                    const checked = Boolean(selectedNewUrls[item.canonicalUrl]);
                    const safeHref = sanitizeExternalUrl(item.canonicalUrl);
                    return (
                      <div key={item.canonicalUrl} className="py-5 first:pt-4 last:pb-0">
                        <div className="flex flex-wrap items-start justify-between gap-4">
                          <label className="flex cursor-pointer items-start gap-3">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleNewItem(item.canonicalUrl)}
                              className="mt-1 h-4 w-4 rounded border-slate-600 bg-[#0b111b] text-teal-400"
                            />
                            <ProductThumbnail
                              imageUrl={item.imageUrl}
                              alt={item.name}
                              size="md"
                            />
                            <div>
                              <span className="block text-base font-semibold text-slate-100">
                                {item.name}
                              </span>
                              <span className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-400">
                                <span>
                                  {item.isLikelyProduct ? t('imp.looksProduct') : t('imp.generalPage')}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>{t('imp.foundUsing', { method: item.extractionMethod })}</span>
                                <span aria-hidden="true">·</span>
                                <span>
                                  {item.imageUrl ? t('imp.pic') : t('imp.noPic')}
                                </span>
                                {item.price && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-mono-tabular text-slate-200">
                                      {item.price}
                                    </span>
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
                                      {t('trend.source')}
                                      <ExternalLink className="h-3 w-3" />
                                    </a>
                                  </>
                                )}
                              </span>
                            </div>
                          </label>
                        </div>

                        {checked && (
                          <div className="mt-3 grid gap-3 pl-7 md:grid-cols-2">
                            <label className="block space-y-1">
                              <span className="text-xs text-slate-400">
                                {t('imp.verify')}
                              </span>
                              <textarea
                                rows={2}
                                value={factsDraftOverrides[item.canonicalUrl] ?? item.factsDraft}
                                onChange={(e) =>
                                  setFactsDraftOverrides((prev) => ({
                                    ...prev,
                                    [item.canonicalUrl]: e.target.value,
                                  }))
                                }
                                className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3 py-2 text-xs text-slate-100 focus:border-teal-400 focus:outline-none"
                              />
                            </label>

                            <label className="block space-y-1">
                              <span className="text-xs text-slate-400">
                                {t('imp.limits')}
                              </span>
                              <textarea
                                rows={2}
                                value={limitsOverrides[item.canonicalUrl] ?? ''}
                                onChange={(e) =>
                                  setLimitsOverrides((prev) => ({
                                    ...prev,
                                    [item.canonicalUrl]: e.target.value,
                                  }))
                                }
                                placeholder={t('biz.pLimitsPh')}
                                className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
                              />
                            </label>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {activeTab === 'changed' && (
              <div className="mt-4 divide-y divide-slate-800/80">
                {changes.changedItems.length === 0 ? (
                  <p className="py-6 text-center text-sm text-slate-400">
                    {t('imp.noDiff')}
                  </p>
                ) : (
                  changes.changedItems.map((ch: ChangedCandidate) => {
                    const checked = Boolean(selectedChangedIds[ch.existingProduct.id]);
                    return (
                      <div key={ch.existingProduct.id} className="py-5 first:pt-4 last:pb-0">
                        <label className="flex cursor-pointer items-start gap-3">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedChangedIds((prev) => ({
                                ...prev,
                                [ch.existingProduct.id]: !prev[ch.existingProduct.id],
                              }))
                            }
                            className="mt-1 h-4 w-4 rounded border-slate-600 bg-[#0b111b] text-amber-400"
                          />
                          <div className="flex flex-1 items-start gap-4">
                            <ProductThumbnail
                              media={ch.existingProduct.media}
                              imageUrl={ch.candidate.imageUrl || ch.existingProduct.imageUrl}
                              alt={ch.existingProduct.name}
                              size="sm"
                            />
                            <div className="flex-1">
                              <p className="text-base font-semibold text-slate-100">
                                {ch.existingProduct.name}
                              </p>
                              <p className="mt-1 text-xs text-amber-300">
                                {t('imp.changedFields', { list: ch.changedFields.join(', ') })}
                              </p>
                            <div className="mt-3 grid gap-3 text-xs md:grid-cols-2">
                              <div className="rounded-lg bg-[#0b111b] p-3">
                                <p className="font-medium text-slate-400">{t('imp.savedLocal')}</p>
                                <p className="mt-1 text-slate-200">
                                  {t('imp.price', { value: ch.existingProduct.price || '—' })}
                                </p>
                                <p className="mt-1 text-slate-400">{ch.existingProduct.facts}</p>
                              </div>
                              <div className="rounded-lg bg-[#0b111b] p-3">
                                <p className="font-medium text-teal-400">{t('imp.foundLive')}</p>
                                <p className="mt-1 text-slate-200">
                                  {t('imp.price', { value: ch.candidate.price || '—' })}
                                </p>
                                <p className="mt-1 text-slate-300">{ch.candidate.factsDraft}</p>
                              </div>
                            </div>
                          </div>
                          </div>
                        </label>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {activeTab === 'missing' && (
              <div className="mt-4 divide-y divide-slate-800/80">
                {changes.missingProducts.length === 0 ? (
                  <p className="py-6 text-center text-sm text-slate-400">
                    {t('imp.allPresent', { origin: scanResult.origin })}
                  </p>
                ) : (
                  changes.missingProducts.map((prod) => (
                    <div key={prod.id} className="py-4">
                      <p className="text-sm font-semibold text-slate-100">{prod.name}</p>
                      <p className="mt-1 text-xs text-slate-400">
                        {t('imp.missingNote', { url: prod.url })}
                      </p>
                    </div>
                  ))
                )}
              </div>
            )}

            {activeTab === 'unchanged' && (
              <div className="mt-4 divide-y divide-slate-800/80">
                {changes.unchangedItems.length === 0 ? (
                  <p className="py-6 text-center text-sm text-slate-400">
                    {t('imp.noUnchanged')}
                  </p>
                ) : (
                  changes.unchangedItems.map((item) => (
                    <div key={item.canonicalUrl} className="py-3">
                      <p className="text-sm font-medium text-slate-200">{item.name}</p>
                      <p className="text-xs text-slate-500">
                        {item.price || t('imp.noPrice')} · Matches local library
                      </p>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {importJobs.length > 0 && (
        <section className="rounded-xl border border-slate-800 bg-[#111927] p-6">
          <h3 className="text-base font-semibold text-slate-100">{t('imp.recent')}</h3>
          <div className="mt-4 divide-y divide-slate-800/80 text-xs">
            {importJobs.slice(0, 6).map((job) => (
              <div key={job.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div>
                  <span className="font-medium text-slate-200">{job.origin}</span>
                  <span className="ml-2 text-slate-500">
                    {new Date(job.scannedAt).toLocaleString()}
                  </span>
                </div>
                <div className="font-mono-tabular text-slate-400">
                  {t('imp.job', {
                    pages: job.pagesScanned,
                    inserted: job.importedCount,
                    changed: job.changedCount,
                    missing: job.missingCount,
                  })}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
