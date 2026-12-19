import type { WorkspaceData } from '../types/trendpilot';

const DB_NAME = 'trendpilot_local_v1';
const STORE_NAME = 'workspace';
const RECORD_KEY = 'primary';
const LEGACY_LOCALSTORAGE_KEY = 'trendpilot_mvp_v1';
const MIRROR_LOCALSTORAGE_KEY = 'trendpilot_workspace_mirror_v1';

export function createDefaultWorkspace(): WorkspaceData {
  const now = new Date().toISOString();
  return {
    version: 3,
    business: {
      name: '',
      url: '',
      affiliateUrl: '',
      affiliateParam: '',
      category: '',
      market: '',
      audience: '',
      updatedAt: now,
    },
    products: [],
    importJobs: [],
    trends: [],
    campaigns: [],
    results: [],
  };
}

function normalizeMediaRef(rawMedia: unknown): WorkspaceData['campaigns'][number]['media'] {
  if (!rawMedia || typeof rawMedia !== 'object') return undefined;
  const media = rawMedia as Record<string, unknown>;
  const mediaId = String(media.mediaId || '').trim();
  if (!mediaId) return undefined;
  return {
    mediaId,
    kind: media.kind === 'video' ? 'video' : media.kind === 'file' ? 'file' : 'image',
    fileName: String(media.fileName || 'media'),
    mimeType: String(media.mimeType || 'application/octet-stream'),
    sizeBytes: Number(media.sizeBytes) || 0,
    source: media.source === 'generated' ? 'generated' : 'upload',
    aspectRatio: media.aspectRatio ? String(media.aspectRatio) : undefined,
    nativePath: media.nativePath ? String(media.nativePath) : undefined,
  };
}

function normalizeLegacyWorkspace(raw: Record<string, unknown>): WorkspaceData {
  const base = createDefaultWorkspace();
  const now = new Date().toISOString();

  const biz = (raw.business || {}) as Record<string, unknown>;
  const legacyProducts = Array.isArray(raw.products) ? raw.products : [];
  const legacyTrends = Array.isArray(raw.trends) ? raw.trends : [];
  const legacyCampaigns = Array.isArray(raw.campaigns) ? raw.campaigns : [];
  const legacyResults = Array.isArray(raw.results) ? raw.results : [];
  const legacyJobs = Array.isArray(raw.importJobs) ? raw.importJobs : [];

  return {
    version: 3,
    business: {
      name: String(biz.name || base.business.name),
      url: String(biz.url || base.business.url),
      affiliateUrl: String(biz.affiliateUrl || ''),
      affiliateParam: String(biz.affiliateParam || ''),
      category: String(biz.category || base.business.category),
      market: String(biz.market || base.business.market),
      audience: String(biz.audience || ''),
      updatedAt: String(biz.updatedAt || now),
    },
    products: legacyProducts.map((p: Record<string, unknown>, idx) => ({
      id: Number(p.id) || Date.now() + idx,
      name: String(p.name || 'Untitled product'),
      url: String(p.url || ''),
      imageUrl: p.imageUrl ? String(p.imageUrl) : undefined,
      media: normalizeMediaRef(p.media),
      price: String(p.price || ''),
      currency: String(p.currency || ''),
      sku: String(p.sku || ''),
      type: String(p.type || 'Product'),
      facts: String(p.facts || ''),
      verifiedPoints: Array.isArray(p.verifiedPoints)
        ? p.verifiedPoints.map(String).filter(Boolean)
        : [],
      limits: String(p.limits || ''),
      requiredDisclaimers: String(p.requiredDisclaimers || ''),
      audienceNotes: String(p.audienceNotes || ''),
      sourceType: p.sourceType === 'website_import' ? 'website_import' : 'manual',
      sourceFingerprint: p.sourceFingerprint ? String(p.sourceFingerprint) : undefined,
      sourceOrigin: p.sourceOrigin ? String(p.sourceOrigin) : undefined,
      approvedForMarketing: Boolean(p.approvedForMarketing ?? false),
      createdAt: String(p.createdAt || now),
      updatedAt: String(p.updatedAt || now),
    })),
    importJobs: legacyJobs as WorkspaceData['importJobs'],
    trends: legacyTrends.map((t: Record<string, unknown>, idx) => ({
      id: Number(t.id) || Date.now() + idx,
      name: String(t.name || ''),
      url: String(t.url || ''),
      market: String(t.market || 'Global'),
      fit: String(t.fit || ''),
      observationType:
        t.observationType === 'competitor' ||
        t.observationType === 'customer_question' ||
        t.observationType === 'seasonal'
          ? t.observationType
          : 'trend',
      suggestedFormat: t.suggestedFormat ? String(t.suggestedFormat) : undefined,
      productId: t.productId ? Number(t.productId) : undefined,
      productName: t.productName ? String(t.productName) : undefined,
      sourceDate: String(t.sourceDate || new Date().toISOString().slice(0, 10)),
    })),
    campaigns: legacyCampaigns.map((c: Record<string, unknown>, idx) => ({
      id: Number(c.id) || Date.now() + idx,
      brand: String(c.brand || base.business.name),
      product: String(c.product || ''),
      productId: c.productId ? Number(c.productId) : undefined,
      goal: String(c.goal || 'Build awareness'),
      format: String(c.format || 'Myth vs fact'),
      hook: String(c.hook || ''),
      script: String(c.script || ''),
      caption: String(c.caption || ''),
      hashtags: String(c.hashtags || ''),
      status:
        c.status === 'Approved for manual publishing'
          ? 'Approved for manual publishing'
          : 'Pending review',
      created: String(c.created || new Date().toLocaleString()),
      facts: String(c.facts || ''),
      insight: String(c.insight || ''),
      cta: String(c.cta || 'Learn more at our website'),
      destinationUrl: c.destinationUrl ? String(c.destinationUrl) : undefined,
      platform: c.platform ? String(c.platform) : undefined,
      scheduledFor: c.scheduledFor ? String(c.scheduledFor) : undefined,
      trackedLinkCode: c.trackedLinkCode ? String(c.trackedLinkCode) : undefined,
      trackedShortUrl: c.trackedShortUrl ? String(c.trackedShortUrl) : undefined,
      claimNotices: Array.isArray(c.claimNotices) ? c.claimNotices.map(String) : [],
      generationMode: c.generationMode === 'agent' ? 'agent' : c.generationMode === 'template' ? 'template' : undefined,
      conceptSummary: c.conceptSummary ? String(c.conceptSummary) : undefined,
      factsUsed: Array.isArray(c.factsUsed) ? c.factsUsed.map(String).filter(Boolean) : undefined,
      agentNotes: Array.isArray(c.agentNotes) ? c.agentNotes.map(String).filter(Boolean) : undefined,
      media: normalizeMediaRef(c.media),
    })),
    results: legacyResults.map((r: Record<string, unknown>, idx) => ({
      id: Number(r.id) || Date.now() + idx,
      name: String(r.name || ''),
      url: String(r.url || ''),
      campaignId: r.campaignId ? Number(r.campaignId) : undefined,
      productId: r.productId ? Number(r.productId) : undefined,
      productName: r.productName ? String(r.productName) : undefined,
      format: r.format ? String(r.format) : undefined,
      goal: r.goal ? String(r.goal) : undefined,
      views: Number(r.views) || 0,
      likes: Number(r.likes) || 0,
      comments: Number(r.comments) || 0,
      shares: Number(r.shares) || 0,
      clicks: r.clicks !== undefined ? Math.max(0, Number(r.clicks) || 0) : undefined,
      conversions:
        r.conversions !== undefined ? Math.max(0, Number(r.conversions) || 0) : undefined,
      outcomeRating:
        r.outcomeRating === 'strong' || r.outcomeRating === 'average' || r.outcomeRating === 'weak'
          ? r.outcomeRating
          : undefined,
      keyTakeaway: r.keyTakeaway ? String(r.keyTakeaway) : undefined,
      date: String(r.date || new Date().toLocaleDateString()),
      notes: r.notes ? String(r.notes) : undefined,
    })),
  };
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to open IndexedDB'));
  });
}

export async function loadWorkspace(): Promise<{
  data: WorkspaceData;
  storageEngine: 'indexeddb' | 'localstorage';
  migratedFromLegacy: boolean;
}> {
  // Check IndexedDB first
  try {
    const db = await openDatabase();
    const stored = await new Promise<WorkspaceData | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(RECORD_KEY);
      req.onsuccess = () => resolve(req.result as WorkspaceData | undefined);
      req.onerror = () => reject(req.error);
    });
    if (stored) {
      return {
        data: normalizeLegacyWorkspace(stored as unknown as Record<string, unknown>),
        storageEngine: 'indexeddb',
        migratedFromLegacy: false,
      };
    }
  } catch {
    // Fallback to localStorage below
  }

  // Check mirror or legacy MVP localStorage
  const mirrorRaw = localStorage.getItem(MIRROR_LOCALSTORAGE_KEY);
  if (mirrorRaw) {
    try {
      const parsed = JSON.parse(mirrorRaw) as Record<string, unknown>;
      return {
        data: normalizeLegacyWorkspace(parsed),
        storageEngine: 'localstorage',
        migratedFromLegacy: false,
      };
    } catch {
      // Ignore corrupt mirror
    }
  }

  const legacyRaw = localStorage.getItem(LEGACY_LOCALSTORAGE_KEY);
  if (legacyRaw) {
    try {
      const parsed = JSON.parse(legacyRaw) as Record<string, unknown>;
      const migrated = normalizeLegacyWorkspace(parsed);
      await saveWorkspace(migrated);
      return {
        data: migrated,
        storageEngine: typeof indexedDB !== 'undefined' ? 'indexeddb' : 'localstorage',
        migratedFromLegacy: true,
      };
    } catch {
      // Ignore corrupt legacy payload
    }
  }

  const fresh = createDefaultWorkspace();
  await saveWorkspace(fresh);
  return {
    data: fresh,
    storageEngine: typeof indexedDB !== 'undefined' ? 'indexeddb' : 'localstorage',
    migratedFromLegacy: false,
  };
}

export async function saveWorkspace(data: WorkspaceData): Promise<'indexeddb' | 'localstorage'> {
  try {
    localStorage.setItem(MIRROR_LOCALSTORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota warning on mirror
  }

  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(data, RECORD_KEY);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
    return 'indexeddb';
  } catch {
    return 'localstorage';
  }
}

export async function readExistingBrowserWorkspace(): Promise<{
  data: WorkspaceData;
  source: 'indexeddb' | 'localstorage_mirror' | 'localstorage_legacy';
} | null> {
  try {
    let shouldProbeIdb = typeof indexedDB !== 'undefined';
    if (shouldProbeIdb && typeof indexedDB.databases === 'function') {
      try {
        const dbs = await indexedDB.databases();
        shouldProbeIdb = dbs.some((info) => info.name === DB_NAME);
      } catch {
        // Proceed to open probe if databases() is restricted
      }
    }

    if (shouldProbeIdb) {
      const db = await openDatabase();
      const stored = await new Promise<WorkspaceData | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(RECORD_KEY);
        req.onsuccess = () => resolve(req.result as WorkspaceData | undefined);
        req.onerror = () => reject(req.error);
      });
      if (stored && typeof stored === 'object') {
        return {
          data: normalizeLegacyWorkspace(stored as unknown as Record<string, unknown>),
          source: 'indexeddb',
        };
      }
    }
  } catch {
    // Fallback to localStorage below
  }

  if (typeof localStorage !== 'undefined') {
    try {
      const mirrorRaw = localStorage.getItem(MIRROR_LOCALSTORAGE_KEY);
      if (mirrorRaw) {
        const parsed = JSON.parse(mirrorRaw) as unknown;
        if (parsed && typeof parsed === 'object') {
          return {
            data: normalizeLegacyWorkspace(parsed as Record<string, unknown>),
            source: 'localstorage_mirror',
          };
        }
      }
    } catch {
      // Ignore corrupt mirror
    }

    try {
      const legacyRaw = localStorage.getItem(LEGACY_LOCALSTORAGE_KEY);
      if (legacyRaw) {
        const parsed = JSON.parse(legacyRaw) as unknown;
        if (parsed && typeof parsed === 'object') {
          return {
            data: normalizeLegacyWorkspace(parsed as Record<string, unknown>),
            source: 'localstorage_legacy',
          };
        }
      }
    } catch {
      // Ignore corrupt legacy payload
    }
  }

  return null;
}

export function validateImportedWorkspaceJson(raw: unknown): WorkspaceData | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!obj.business || !Array.isArray(obj.products)) return null;
  return normalizeLegacyWorkspace(obj);
}
