import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import {
  BarChart3,
  Briefcase,
  CheckSquare,
  Compass,
  Download,
  Globe,
  Home,
  Inbox,
  Mic,
  Sparkles,
  Upload,
} from 'lucide-react';
import { ApprovalQueuePage } from './components/ApprovalQueuePage';
import { BusinessProductsPage } from './components/BusinessProductsPage';
import { CampaignStudioPage } from './components/CampaignStudioPage';
import { LeadPagesPage } from './components/LeadPagesPage';
import { OverviewPage } from './components/OverviewPage';
import { ResultsLogPage } from './components/ResultsLogPage';
import { OwnerUnlockModal } from './components/OwnerUnlockModal';
import { WelcomeModal } from './components/WelcomeModal';
import { useDueReminders } from './utils/useDueReminders';
import { LANGUAGES, setLang, useLang, useT, type Lang, type TKey } from './i18n';
import {
  loadOnboarding,
  saveOnboarding,
  shouldShowWelcome,
  type OnboardingState,
} from './utils/onboarding';
import { OfflineBanner, PWAInstallButton } from './components/PWAInstallButton';
import { TrendRadarPage } from './components/TrendRadarPage';
import { VoiceConsole } from './components/VoiceConsole';
import { WebsiteImporterPage } from './components/WebsiteImporterPage';
import {
  createDefaultWorkspace,
  workspaceRepo,
  type StorageEngine,
} from './storage/workspaceRepository';
import { mediaRepo } from './storage/mediaRepository';
import { relayCacheRepo } from './storage/relayCacheRepository';
import { isRelaySyncUnlocked, syncWithPublicRelay } from './services/relaySyncClient';
import { sanitizeExternalUrl } from './utils/claimCheck';
import type {
  BusinessProfile,
  CampaignDraft,
  ImportJobRecord,
  ImportedCandidate,
  NavSection,
  ProductRecord,
  ResultEntry,
  TrendObservation,
  WorkspaceData,
} from './types/trendpilot';

const NAV_ITEMS: Array<{ id: NavSection; labelKey: TKey; icon: typeof Home }> = [
  { id: 'home', labelKey: 'nav.home', icon: Home },
  { id: 'business', labelKey: 'nav.business', icon: Briefcase },
  { id: 'importer', labelKey: 'nav.importer', icon: Globe },
  { id: 'trends', labelKey: 'nav.trends', icon: Compass },
  { id: 'studio', labelKey: 'nav.studio', icon: Sparkles },
  { id: 'approval', labelKey: 'nav.approval', icon: CheckSquare },
  { id: 'leads', labelKey: 'nav.leads', icon: Inbox },
  { id: 'results', labelKey: 'nav.results', icon: BarChart3 },
];

export default function App() {
  const [workspace, setWorkspace] = useState<WorkspaceData>(createDefaultWorkspace);
  const [activePage, setActivePage] = useState<NavSection>('home');
  const [studioProductId, setStudioProductId] = useState<number | null>(null);
  const [studioTrendId, setStudioTrendId] = useState<number | null>(null);
  const [studioFormat, setStudioFormat] = useState<string | null>(null);
  const [studioGoal, setStudioGoal] = useState<string | null>(null);
  const [studioDirection, setStudioDirection] = useState<string | null>(null);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [storageEngine, setStorageEngine] = useState<StorageEngine>('indexeddb');
  const [isLoaded, setIsLoaded] = useState(false);
  const [backupNotice, setBackupNotice] = useState('');
  const t = useT();
  const lang = useLang();
  const [onboarding, setOnboarding] = useState<OnboardingState>(loadOnboarding);
  const reminderBody = useCallback((count: number) => t('plan.notifyBody', { count }), [t]);
  useDueReminders(workspace.campaigns, t('plan.notifyTitle'), reminderBody);
  const updateOnboarding = (patch: Partial<OnboardingState>) => {
    setOnboarding((prev) => {
      const next = { ...prev, ...patch };
      saveOnboarding(next);
      return next;
    });
  };
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastIdRef = useRef(0);

  const nextEntityId = (existingIds: number[] = []) => {
    const now = Date.now();
    const maxExisting = existingIds.length > 0 ? Math.max(...existingIds) : 0;
    const next = Math.max(now, lastIdRef.current + 1, maxExisting + 1);
    lastIdRef.current = next;
    return next;
  };

  useEffect(() => {
    let active = true;
    workspaceRepo
      .loadWorkspace()
      .then(({ data, storageEngine: engine, migratedFromLegacy }) => {
        if (!active) return;
        setWorkspace(data);
        setStorageEngine(engine);
        setIsLoaded(true);
        if (migratedFromLegacy) {
          setBackupNotice(
            engine === 'sqlite'
              ? 'Migrated existing browser workspace data into SQLite.'
              : 'Imported existing local prototype data into local storage.'
          );
        }
      })
      .catch((err) => {
        if (!active) return;
        setIsLoaded(true);
        setBackupNotice(
          err instanceof Error
            ? `Workspace load error: ${err.message}`
            : 'Could not initialize local workspace storage.'
        );
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!isLoaded) return;
    let active = true;
    relayCacheRepo
      .loadSnapshot()
      .then((snap) => {
        if (!active || !snap.autoSyncOnOpen || !isRelaySyncUnlocked()) return;
        return syncWithPublicRelay().catch(() => undefined);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [isLoaded]);

  const handleSaveBusiness = (profile: BusinessProfile) => {
    setWorkspace((prev) => ({ ...prev, business: profile }));
    void workspaceRepo.saveBusiness(profile).then(setStorageEngine);
  };

  const isMediaReferencedInWorkspace = (
    data: WorkspaceData,
    mediaId: string,
    ignore?: { productId?: number; campaignId?: number }
  ) => {
    const usedInProduct = data.products.some(
      (p) => p.id !== ignore?.productId && p.media?.mediaId === mediaId
    );
    if (usedInProduct) return true;
    return data.campaigns.some(
      (c) => c.id !== ignore?.campaignId && c.media?.mediaId === mediaId
    );
  };

  const handleAddProduct = (
    product: Omit<ProductRecord, 'id' | 'createdAt' | 'updatedAt' | 'sourceType'>
  ) => {
    const now = new Date().toISOString();
    const record: ProductRecord = {
      ...product,
      id: nextEntityId(workspace.products.map((p) => p.id)),
      sourceType: 'manual',
      createdAt: now,
      updatedAt: now,
    };
    setWorkspace((prev) => ({
      ...prev,
      products: [record, ...prev.products],
    }));
    void workspaceRepo.upsertProduct(record).then(setStorageEngine);
  };

  const handleUpdateProduct = (updated: ProductRecord) => {
    const existing = workspace.products.find((p) => p.id === updated.id);
    const oldMediaId = existing?.media?.mediaId;
    if (
      oldMediaId &&
      oldMediaId !== updated.media?.mediaId &&
      !isMediaReferencedInWorkspace(workspace, oldMediaId, { productId: updated.id })
    ) {
      void mediaRepo.deleteMedia(oldMediaId);
    }
    setWorkspace((prev) => ({
      ...prev,
      products: prev.products.map((p) => (p.id === updated.id ? updated : p)),
    }));
    void workspaceRepo.upsertProduct(updated).then(setStorageEngine);
  };

  const handleDeleteProduct = (id: number) => {
    const target = workspace.products.find((p) => p.id === id);
    if (
      target?.media?.mediaId &&
      !isMediaReferencedInWorkspace(workspace, target.media.mediaId, { productId: id })
    ) {
      void mediaRepo.deleteMedia(target.media.mediaId);
    }
    setWorkspace((prev) => ({
      ...prev,
      products: prev.products.filter((p) => p.id !== id),
    }));
    void workspaceRepo.deleteProduct(id).then(setStorageEngine);
  };

  const handleInsertCandidates = (
    items: Array<{ candidate: ImportedCandidate; factsOverride: string; limits: string }>,
    origin: string,
    job: Omit<ImportJobRecord, 'id'>
  ) => {
    const now = new Date().toISOString();
    const newRecords: ProductRecord[] = items.map((entry) => ({
      id: nextEntityId(workspace.products.map((p) => p.id)),
      name: entry.candidate.name,
      url: entry.candidate.canonicalUrl || entry.candidate.url,
      imageUrl: sanitizeExternalUrl(entry.candidate.imageUrl) || undefined,
      price: entry.candidate.price,
      currency: entry.candidate.currency,
      sku: entry.candidate.sku,
      type: entry.candidate.type || 'Imported product',
      facts: entry.factsOverride.trim(),
      limits: entry.limits.trim(),
      audienceNotes: '',
      sourceType: 'website_import',
      sourceFingerprint: entry.candidate.fingerprint,
      sourceOrigin: origin,
      approvedForMarketing: false,
      createdAt: now,
      updatedAt: now,
    }));

    const jobRecord: ImportJobRecord = {
      ...job,
      id: nextEntityId(workspace.importJobs.map((j) => j.id)),
    };

    setWorkspace((prev) => ({
      ...prev,
      products: [...newRecords, ...prev.products],
      importJobs: [jobRecord, ...prev.importJobs].slice(0, 20),
    }));
    void workspaceRepo.insertImportedProducts(newRecords, jobRecord).then(setStorageEngine);
  };

  const handleApplyUpdates = (
    updates: Array<{ existing: ProductRecord; candidate: ImportedCandidate }>,
    origin: string
  ) => {
    const now = new Date().toISOString();
    const updateMap = new Map(updates.map((u) => [u.existing.id, u.candidate]));
    const updatedProducts: ProductRecord[] = [];
    const updatedById = new Map<number, ProductRecord>();

    for (const prod of workspace.products) {
      const cand = updateMap.get(prod.id);
      if (!cand) continue;
      const nextImageUrl = cand.imageUrl
        ? sanitizeExternalUrl(cand.imageUrl) || prod.imageUrl
        : prod.imageUrl;
      const nextProd: ProductRecord = {
        ...prod,
        name: cand.name || prod.name,
        imageUrl: nextImageUrl,
        price: cand.price || prod.price,
        currency: cand.currency || prod.currency,
        facts: cand.factsDraft || prod.facts,
        type: cand.type || prod.type,
        sourceFingerprint: cand.fingerprint,
        sourceOrigin: origin,
        updatedAt: now,
      };
      updatedProducts.push(nextProd);
      updatedById.set(nextProd.id, nextProd);
    }

    setWorkspace((prev) => ({
      ...prev,
      products: prev.products.map((prod) => updatedById.get(prod.id) ?? prod),
    }));
    if (updatedProducts.length > 0) {
      void workspaceRepo.bulkUpdateProducts(updatedProducts).then(setStorageEngine);
    }
  };

  const handleAddTrend = (trend: Omit<TrendObservation, 'id'>) => {
    const record: TrendObservation = {
      ...trend,
      id: nextEntityId(workspace.trends.map((t) => t.id)),
    };
    setWorkspace((prev) => ({
      ...prev,
      trends: [record, ...prev.trends],
    }));
    void workspaceRepo.addTrend(record).then(setStorageEngine);
  };

  const handleDeleteTrend = (id: number) => {
    setWorkspace((prev) => ({
      ...prev,
      trends: prev.trends.filter((t) => t.id !== id),
    }));
    void workspaceRepo.deleteTrend(id).then(setStorageEngine);
  };

  const handleCreateCampaign = (draft: Omit<CampaignDraft, 'id'>): CampaignDraft => {
    const created: CampaignDraft = {
      ...draft,
      id: nextEntityId(workspace.campaigns.map((c) => c.id)),
    };
    setWorkspace((prev) => ({
      ...prev,
      campaigns: [created, ...prev.campaigns],
    }));
    void workspaceRepo.upsertCampaign(created).then(setStorageEngine);
    return created;
  };

  const handleApproveCampaign = (id: number) => {
    const target = workspace.campaigns.find((c) => c.id === id);
    if (!target) return;
    const updated: CampaignDraft = {
      ...target,
      status: 'Approved for manual publishing',
    };
    setWorkspace((prev) => ({
      ...prev,
      campaigns: prev.campaigns.map((c) => (c.id === id ? updated : c)),
    }));
    void workspaceRepo.upsertCampaign(updated).then(setStorageEngine);
  };

  const handleUpdateCampaign = (updated: CampaignDraft) => {
    setWorkspace((prev) => ({
      ...prev,
      campaigns: prev.campaigns.map((c) => (c.id === updated.id ? updated : c)),
    }));
    void workspaceRepo.upsertCampaign(updated).then(setStorageEngine);
  };

  const handleDeleteCampaign = (id: number) => {
    const target = workspace.campaigns.find((c) => c.id === id);
    if (
      target?.media?.mediaId &&
      !isMediaReferencedInWorkspace(workspace, target.media.mediaId, { campaignId: id })
    ) {
      void mediaRepo.deleteMedia(target.media.mediaId);
    }
    setWorkspace((prev) => ({
      ...prev,
      campaigns: prev.campaigns.filter((c) => c.id !== id),
    }));
    void workspaceRepo.deleteCampaign(id).then(setStorageEngine);
  };

  const handleSaveResult = (entry: Omit<ResultEntry, 'id'>) => {
    const created: ResultEntry = {
      ...entry,
      id: nextEntityId(workspace.results.map((r) => r.id)),
    };
    setWorkspace((prev) => ({
      ...prev,
      results: [created, ...prev.results],
    }));
    void workspaceRepo.addResult(created).then(setStorageEngine);
  };

  const handleDeleteResult = (id: number) => {
    setWorkspace((prev) => ({
      ...prev,
      results: prev.results.filter((r) => r.id !== id),
    }));
    void workspaceRepo.deleteResult(id).then(setStorageEngine);
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(workspace, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `trendpilot-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupNotice('Exported local workspace backup JSON.');
  };

  const handleImportJson = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        const { data, migration } = await workspaceRepo.restoreWorkspaceJson(parsed);
        setWorkspace(data);
        setStorageEngine(migration.storageEngine);
        const referencedMedia = [
          ...data.products.map((p) => p.media).filter((m): m is NonNullable<typeof m> => Boolean(m?.mediaId)),
          ...data.campaigns.map((c) => c.media).filter((m): m is NonNullable<typeof m> => Boolean(m?.mediaId)),
        ];
        const uniqueMedia = Array.from(
          new Map(referencedMedia.map((m) => [m.mediaId, m])).values()
        );
        let missingMediaCount = 0;
        if (uniqueMedia.length > 0) {
          const checks = await Promise.all(
            uniqueMedia.map((m) => mediaRepo.hasMedia(m.mediaId, m.nativePath))
          );
          missingMediaCount = checks.filter((exists) => !exists).length;
        }
        const { products, trends, campaigns, results } = migration.counts;
        const baseNotice =
          migration.storageEngine === 'sqlite'
            ? `Migrated backup into SQLite (${products} products, ${trends} trends, ${campaigns} campaigns, ${results} results).`
            : 'Restored workspace from local backup file.';
        const mediaNote =
          missingMediaCount > 0
            ? ` ${missingMediaCount} attached media file(s) from the original browser did not transfer in JSON—re-attach important files on this device.`
            : '';
        setBackupNotice(`${baseNotice}${mediaNote}`);
      } catch (err) {
        if (err instanceof SyntaxError) {
          setBackupNotice('Could not parse selected backup JSON.');
        } else {
          setBackupNotice(
            err instanceof Error
              ? err.message
              : 'Selected file is not a valid TrendPilot workspace backup.'
          );
        }
      }
    };
    reader.onerror = () => {
      setBackupNotice('Could not read the selected backup file.');
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const pendingCount = workspace.campaigns.filter((c) => c.status === 'Pending review').length;
  const activeNavItem = NAV_ITEMS.find((n) => n.id === activePage) || NAV_ITEMS[0];

  return (
    <div className="min-h-screen bg-[#0b111b] text-slate-100">
      <div className="mx-auto flex max-w-[1400px] flex-col lg:flex-row">
        <aside className="hidden w-60 shrink-0 flex-col border-r border-slate-800/90 bg-[#0d1420] px-4 py-6 lg:flex lg:min-h-screen">
          <div className="px-2">
            <span className="font-display text-lg font-bold tracking-tight text-slate-50 whitespace-nowrap">
              TrendPilot
            </span>
          </div>

          <nav className="mt-8 flex-1 space-y-1" aria-label="Workspace sections">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activePage === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActivePage(item.id)}
                  className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-slate-800/80 text-teal-400'
                      : 'text-slate-400 hover:bg-slate-800/40 hover:text-slate-200'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{t(item.labelKey)}</span>
                  </span>
                  {item.id === 'approval' && pendingCount > 0 && (
                    <span className="font-mono-tabular text-xs text-amber-400">
                      {pendingCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="mt-6 space-y-3 border-t border-slate-800 pt-5 text-xs text-slate-400">
            <p className="leading-relaxed">
              Local-first storage (
              {storageEngine === 'sqlite'
                ? 'SQLite'
                : storageEngine === 'indexeddb'
                  ? 'IndexedDB'
                  : 'LocalStorage'}
              ). Drafts remain private until you approve.
            </p>
            <label className="flex items-center gap-2">
              <span>{t('lang.label')}</span>
              <select
                value={lang}
                onChange={(e) => setLang(e.target.value as Lang)}
                className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200"
              >
                {LANGUAGES.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleExportJson}
                className="inline-flex items-center gap-1 text-slate-300 hover:text-white"
              >
                <Download className="h-3.5 w-3.5" />
                Export
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 text-slate-300 hover:text-white"
              >
                <Upload className="h-3.5 w-3.5" />
                Restore
              </button>
            </div>
          </div>
        </aside>

        <div className="min-w-0 flex-1">
          <header className="flex items-center justify-between gap-8 border-b border-slate-800/90 px-4 py-4 lg:px-8">
            <div className="flex items-center gap-3 min-w-0">
              <span className="font-display text-base font-bold text-slate-50 whitespace-nowrap shrink-0 lg:hidden">
                TrendPilot
              </span>
              <h1 className="hidden text-sm font-medium text-slate-300 whitespace-nowrap shrink-0 lg:block">
                {workspace.business.name || 'Owner workspace'} / {t(activeNavItem.labelKey)}
              </h1>
            </div>

            <nav className="hidden xl:flex items-center gap-6 text-xs font-medium text-slate-400">
              <button
                type="button"
                onClick={() => setActivePage('business')}
                className="hover:text-slate-100 whitespace-nowrap shrink-0"
              >
                Catalogue ({workspace.products.length})
              </button>
              <button
                type="button"
                onClick={() => setActivePage('importer')}
                className="hover:text-slate-100 whitespace-nowrap shrink-0"
              >
                Importer
              </button>
              <button
                type="button"
                onClick={() => setActivePage('approval')}
                className="hover:text-slate-100 whitespace-nowrap shrink-0"
              >
                Approval ({pendingCount})
              </button>
              <button
                type="button"
                onClick={() => setActivePage('results')}
                className="hover:text-slate-100 whitespace-nowrap shrink-0"
              >
                Results
              </button>
            </nav>

            <div className="flex items-center gap-2 shrink-0">
              <PWAInstallButton />
              <button
                type="button"
                onClick={() => setVoiceOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-2 text-xs font-medium text-teal-400 transition-colors hover:border-slate-600 hover:text-teal-300 whitespace-nowrap shrink-0"
              >
                <Mic className="h-3.5 w-3.5" />
                Voice
              </button>
              <button
                type="button"
                onClick={() => setActivePage('studio')}
                className="rounded-lg bg-teal-400 px-3.5 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-teal-300 whitespace-nowrap shrink-0"
              >
                {t('header.newPost')}
              </button>
            </div>
          </header>

          <nav
            className="flex gap-1 overflow-x-auto border-b border-slate-800/90 px-4 py-2 lg:hidden"
            aria-label="Mobile workspace sections"
          >
            {NAV_ITEMS.map((item) => {
              const isActive = activePage === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActivePage(item.id)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                    isActive ? 'bg-slate-800 text-teal-400' : 'text-slate-400'
                  }`}
                >
                  {t(item.labelKey)}
                </button>
              );
            })}
          </nav>

          <main className="px-4 py-6 lg:px-8 lg:py-8">
            {backupNotice && (
              <div className="mb-6 flex items-center justify-between gap-4 rounded-lg border border-slate-800 bg-[#111927] px-4 py-2.5 text-xs text-slate-300">
                <span>{backupNotice}</span>
                <button
                  type="button"
                  onClick={() => setBackupNotice('')}
                  className="text-slate-500 hover:text-slate-300"
                >
                  Dismiss
                </button>
              </div>
            )}

            {!isLoaded ? (
              <div className="space-y-4">
                <div className="h-44 animate-pulse rounded-xl bg-slate-900/70" />
                <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                  <div className="h-24 animate-pulse rounded-xl bg-slate-900/70" />
                  <div className="h-24 animate-pulse rounded-xl bg-slate-900/70" />
                  <div className="h-24 animate-pulse rounded-xl bg-slate-900/70" />
                  <div className="h-24 animate-pulse rounded-xl bg-slate-900/70" />
                </div>
              </div>
            ) : (
              <>
                {activePage === 'home' && (
                  <OverviewPage
                    workspace={workspace}
                    onNavigate={setActivePage}
                    onCreateCampaign={handleCreateCampaign}
                    onboarding={onboarding}
                    onUpdateOnboarding={updateOnboarding}
                  />
                )}
                {activePage === 'business' && (
                  <BusinessProductsPage
                    business={workspace.business}
                    products={workspace.products}
                    trends={workspace.trends}
                    campaigns={workspace.campaigns}
                    onSaveBusiness={handleSaveBusiness}
                    onAddProduct={handleAddProduct}
                    onUpdateProduct={handleUpdateProduct}
                    onDeleteProduct={handleDeleteProduct}
                    onCreateCampaignForProduct={(productId) => {
                      setStudioProductId(productId);
                      setActivePage('studio');
                    }}
                    onNavigate={setActivePage}
                  />
                )}
                {activePage === 'importer' && (
                  <WebsiteImporterPage
                    defaultUrl={workspace.business.url}
                    existingProducts={workspace.products}
                    importJobs={workspace.importJobs}
                    onInsertCandidates={handleInsertCandidates}
                    onApplyUpdates={handleApplyUpdates}
                  />
                )}
                {activePage === 'trends' && (
                  <TrendRadarPage
                    business={workspace.business}
                    products={workspace.products}
                    trends={workspace.trends}
                    results={workspace.results}
                    onAddTrend={handleAddTrend}
                    onDeleteTrend={handleDeleteTrend}
                    onLaunchOpportunity={(productId, trendId, suggestedFormat) => {
                      setStudioProductId(productId);
                      setStudioTrendId(trendId);
                      setStudioFormat(suggestedFormat);
                      setActivePage('studio');
                    }}
                  />
                )}
                {activePage === 'studio' && (
                  <CampaignStudioPage
                    business={workspace.business}
                    products={workspace.products}
                    trends={workspace.trends}
                    results={workspace.results}
                    initialProductId={studioProductId}
                    initialTrendId={studioTrendId}
                    initialFormat={studioFormat}
                    initialGoal={studioGoal}
                    initialDirection={studioDirection}
                    onCreateCampaign={handleCreateCampaign}
                    onUpdateCampaign={handleUpdateCampaign}
                    onApproveCampaign={handleApproveCampaign}
                    onDeleteCampaign={handleDeleteCampaign}
                    onNavigate={setActivePage}
                  />
                )}
                {activePage === 'approval' && (
                  <ApprovalQueuePage
                    campaigns={workspace.campaigns}
                    products={workspace.products}
                    businessName={workspace.business.name}
                    onApproveCampaign={handleApproveCampaign}
                    onUpdateCampaign={handleUpdateCampaign}
                    onDeleteCampaign={handleDeleteCampaign}
                  />
                )}
                {activePage === 'leads' && (
                  <LeadPagesPage
                    business={workspace.business}
                    products={workspace.products}
                  />
                )}
                {activePage === 'results' && (
                  <ResultsLogPage
                    results={workspace.results}
                    campaigns={workspace.campaigns}
                    products={workspace.products}
                    defaultSiteUrl={workspace.business.url || workspace.business.name}
                    onSaveResult={handleSaveResult}
                    onDeleteResult={handleDeleteResult}
                  />
                )}
              </>
            )}

            <footer className="mt-12 flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/80 pt-6 text-xs text-slate-500">
              <span>
                TrendPilot Studio · Local-first marketing workspace · Data stored on this device
                only
              </span>
              <div className="flex items-center gap-4 lg:hidden">
                <button
                  type="button"
                  onClick={handleExportJson}
                  className="inline-flex items-center gap-1 text-slate-300 hover:text-white"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 text-slate-300 hover:text-white"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Restore
                </button>
              </div>
            </footer>
          </main>
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="application/json"
        onChange={handleImportJson}
        className="sr-only"
      />

      {isLoaded && shouldShowWelcome(workspace, onboarding) && (
        <WelcomeModal
          current={workspace.business}
          onSave={handleSaveBusiness}
          onClose={() => updateOnboarding({ welcomed: true })}
        />
      )}
      <OwnerUnlockModal />
      <OfflineBanner />

      <VoiceConsole
        workspace={workspace}
        isOpen={voiceOpen}
        onToggleOpen={() => setVoiceOpen((v) => !v)}
        onNavigate={(page) => setActivePage(page)}
        onStageCampaign={(opts) => {
          if (opts.productId) setStudioProductId(opts.productId);
          if (opts.format) setStudioFormat(opts.format);
          if (opts.goal) setStudioGoal(opts.goal);
          if (opts.direction) setStudioDirection(opts.direction);
          setActivePage('studio');
        }}
        onConfirmTrend={(opts) => {
          const linked = opts.productId
            ? workspace.products.find((p) => p.id === opts.productId)
            : undefined;
          handleAddTrend({
            name: opts.name,
            url: '',
            market: workspace.business.market || 'Global',
            fit: opts.fit,
            observationType: opts.observationType,
            productId: linked?.id,
            productName: linked?.name,
            sourceDate: new Date().toISOString().slice(0, 10),
          });
        }}
      />
    </div>
  );
}
