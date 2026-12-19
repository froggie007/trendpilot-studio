import { Capacitor } from '@capacitor/core';
import type {
  LeadPageRecord,
  LeadSubmissionRecord,
  LeadSubmissionStatus,
  TrackedLinkRecord,
  TrafficSummaryResponse,
} from '../types/trendpilot';
import { SqliteRelayCacheRepository } from './sqliteRelayCacheRepository';
import type { StorageEngine } from './workspaceRepository';

export type SyncRunStatus = 'idle' | 'success' | 'partial' | 'error';

export interface LocalRelaySnapshot {
  pages: LeadPageRecord[];
  leads: LeadSubmissionRecord[];
  trackedLinks: TrackedLinkRecord[];
  trafficSummary: TrafficSummaryResponse | null;
  pendingPageIds: string[];
  pendingLinkCodes: string[];
  pendingLeadStatusIds: string[];
  deletedPageIds: string[];
  deletedLeadIds: string[];
  deletedLinkCodes: string[];
  pendingCount: number;
  lastSyncedAt?: string;
  lastSyncStatus: SyncRunStatus;
  lastSyncMessage: string;
  autoSyncOnOpen: boolean;
  storageEngine: StorageEngine;
}

export interface ApplySyncSnapshotInput {
  pages: LeadPageRecord[];
  leads: LeadSubmissionRecord[];
  trafficSummary: TrafficSummaryResponse;
  syncedAt: string;
  status: SyncRunStatus;
  message: string;
  clearedPageIds?: string[];
  clearedLinkCodes?: string[];
  clearedLeadIds?: string[];
  clearedDeletedPageIds?: string[];
  clearedDeletedLeadIds?: string[];
  clearedDeletedLinkCodes?: string[];
}

export interface RelayCacheRepository {
  loadSnapshot(): Promise<LocalRelaySnapshot>;
  saveLocalLeadPage(page: LeadPageRecord, markPending?: boolean): Promise<void>;
  deleteLocalLeadPage(pageId: string, markDeleted?: boolean): Promise<void>;
  updateLocalLeadStatus(
    leadId: string,
    status: LeadSubmissionStatus,
    markPending?: boolean
  ): Promise<void>;
  deleteLocalLead(leadId: string, markDeleted?: boolean): Promise<void>;
  saveLocalTrackedLink(link: TrackedLinkRecord, markPending?: boolean): Promise<void>;
  deleteLocalTrackedLink(code: string, markDeleted?: boolean): Promise<void>;
  applyServerSyncSnapshot(input: ApplySyncSnapshotInput): Promise<LocalRelaySnapshot>;
  recordSyncOutcome(
    status: SyncRunStatus,
    message: string,
    syncedAt?: string
  ): Promise<void>;
  setAutoSyncOnOpen(enabled: boolean): Promise<void>;
  cacheRemoteLeadData(
    pages: LeadPageRecord[],
    leads: LeadSubmissionRecord[]
  ): Promise<LocalRelaySnapshot>;
  cacheRemoteTrafficSummary(summary: TrafficSummaryResponse): Promise<TrafficSummaryResponse>;
}

const BROWSER_RELAY_CACHE_KEY = 'trendpilot_relay_cache_v1';

interface StoredBrowserRelayCache {
  pages: LeadPageRecord[];
  leads: LeadSubmissionRecord[];
  trackedLinks: TrackedLinkRecord[];
  trafficSummary: TrafficSummaryResponse | null;
  pendingPageIds: string[];
  pendingLinkCodes: string[];
  pendingLeadStatusIds: string[];
  deletedPageIds: string[];
  deletedLeadIds: string[];
  deletedLinkCodes: string[];
  lastSyncedAt?: string;
  lastSyncStatus: SyncRunStatus;
  lastSyncMessage: string;
  autoSyncOnOpen: boolean;
}

function emptyStoredCache(): StoredBrowserRelayCache {
  return {
    pages: [],
    leads: [],
    trackedLinks: [],
    trafficSummary: null,
    pendingPageIds: [],
    pendingLinkCodes: [],
    pendingLeadStatusIds: [],
    deletedPageIds: [],
    deletedLeadIds: [],
    deletedLinkCodes: [],
    lastSyncStatus: 'idle',
    lastSyncMessage: '',
    autoSyncOnOpen: false,
  };
}

function toSnapshot(raw: StoredBrowserRelayCache): LocalRelaySnapshot {
  const pendingCount =
    raw.pendingPageIds.length +
    raw.pendingLinkCodes.length +
    raw.pendingLeadStatusIds.length +
    raw.deletedPageIds.length +
    raw.deletedLeadIds.length +
    raw.deletedLinkCodes.length;

  return {
    ...raw,
    trafficSummary: raw.trafficSummary
      ? {
          ...raw.trafficSummary,
          links:
            raw.trackedLinks.length > 0 ? raw.trackedLinks : raw.trafficSummary.links,
        }
      : null,
    pendingCount,
    storageEngine: 'localstorage',
  };
}

export class BrowserRelayCacheRepository implements RelayCacheRepository {
  private readRaw(): StoredBrowserRelayCache {
    if (typeof localStorage === 'undefined') return emptyStoredCache();
    try {
      const text = localStorage.getItem(BROWSER_RELAY_CACHE_KEY);
      if (!text) return emptyStoredCache();
      const parsed = JSON.parse(text) as Partial<StoredBrowserRelayCache>;
      return {
        ...emptyStoredCache(),
        ...parsed,
        pages: Array.isArray(parsed.pages) ? parsed.pages : [],
        leads: Array.isArray(parsed.leads) ? parsed.leads : [],
        trackedLinks: Array.isArray(parsed.trackedLinks) ? parsed.trackedLinks : [],
        pendingPageIds: Array.isArray(parsed.pendingPageIds) ? parsed.pendingPageIds : [],
        pendingLinkCodes: Array.isArray(parsed.pendingLinkCodes) ? parsed.pendingLinkCodes : [],
        pendingLeadStatusIds: Array.isArray(parsed.pendingLeadStatusIds)
          ? parsed.pendingLeadStatusIds
          : [],
        deletedPageIds: Array.isArray(parsed.deletedPageIds) ? parsed.deletedPageIds : [],
        deletedLeadIds: Array.isArray(parsed.deletedLeadIds) ? parsed.deletedLeadIds : [],
        deletedLinkCodes: Array.isArray(parsed.deletedLinkCodes) ? parsed.deletedLinkCodes : [],
      };
    } catch {
      return emptyStoredCache();
    }
  }

  private writeRaw(next: StoredBrowserRelayCache): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(BROWSER_RELAY_CACHE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota warnings
    }
  }

  async loadSnapshot(): Promise<LocalRelaySnapshot> {
    return toSnapshot(this.readRaw());
  }

  async saveLocalLeadPage(page: LeadPageRecord, markPending = true): Promise<void> {
    const cur = this.readRaw();
    const exists = cur.pages.some((p) => p.id === page.id);
    const pages = exists
      ? cur.pages.map((p) => (p.id === page.id ? page : p))
      : [page, ...cur.pages];
    const pendingPageIds = markPending
      ? Array.from(new Set([...cur.pendingPageIds, page.id]))
      : cur.pendingPageIds.filter((id) => id !== page.id);
    const deletedPageIds = cur.deletedPageIds.filter((id) => id !== page.id);
    this.writeRaw({ ...cur, pages, pendingPageIds, deletedPageIds });
  }

  async deleteLocalLeadPage(pageId: string, markDeleted = true): Promise<void> {
    const cur = this.readRaw();
    const pages = cur.pages.filter((p) => p.id !== pageId);
    const pendingPageIds = cur.pendingPageIds.filter((id) => id !== pageId);
    const deletedPageIds = markDeleted
      ? Array.from(new Set([...cur.deletedPageIds, pageId]))
      : cur.deletedPageIds.filter((id) => id !== pageId);
    this.writeRaw({ ...cur, pages, pendingPageIds, deletedPageIds });
  }

  async updateLocalLeadStatus(
    leadId: string,
    status: LeadSubmissionStatus,
    markPending = true
  ): Promise<void> {
    const cur = this.readRaw();
    const leads = cur.leads.map((l) => (l.id === leadId ? { ...l, status } : l));
    const pendingLeadStatusIds = markPending
      ? Array.from(new Set([...cur.pendingLeadStatusIds, leadId]))
      : cur.pendingLeadStatusIds.filter((id) => id !== leadId);
    this.writeRaw({ ...cur, leads, pendingLeadStatusIds });
  }

  async deleteLocalLead(leadId: string, markDeleted = true): Promise<void> {
    const cur = this.readRaw();
    const leads = cur.leads.filter((l) => l.id !== leadId);
    const pendingLeadStatusIds = cur.pendingLeadStatusIds.filter((id) => id !== leadId);
    const deletedLeadIds = markDeleted
      ? Array.from(new Set([...cur.deletedLeadIds, leadId]))
      : cur.deletedLeadIds.filter((id) => id !== leadId);
    this.writeRaw({ ...cur, leads, pendingLeadStatusIds, deletedLeadIds });
  }

  async saveLocalTrackedLink(
    link: TrackedLinkRecord,
    markPending = true
  ): Promise<void> {
    const cur = this.readRaw();
    const exists = cur.trackedLinks.some((l) => l.code === link.code);
    const trackedLinks = exists
      ? cur.trackedLinks.map((l) => (l.code === link.code ? link : l))
      : [link, ...cur.trackedLinks];
    const pendingLinkCodes = markPending
      ? Array.from(new Set([...cur.pendingLinkCodes, link.code]))
      : cur.pendingLinkCodes.filter((c) => c !== link.code);
    const deletedLinkCodes = cur.deletedLinkCodes.filter((c) => c !== link.code);
    this.writeRaw({ ...cur, trackedLinks, pendingLinkCodes, deletedLinkCodes });
  }

  async deleteLocalTrackedLink(code: string, markDeleted = true): Promise<void> {
    const cur = this.readRaw();
    const trackedLinks = cur.trackedLinks.filter((l) => l.code !== code);
    const pendingLinkCodes = cur.pendingLinkCodes.filter((c) => c !== code);
    const deletedLinkCodes = markDeleted
      ? Array.from(new Set([...cur.deletedLinkCodes, code]))
      : cur.deletedLinkCodes.filter((c) => c !== code);
    this.writeRaw({ ...cur, trackedLinks, pendingLinkCodes, deletedLinkCodes });
  }

  async applyServerSyncSnapshot(
    input: ApplySyncSnapshotInput
  ): Promise<LocalRelaySnapshot> {
    const cur = this.readRaw();
    const clearedPages = new Set(input.clearedPageIds || []);
    const clearedLinks = new Set(input.clearedLinkCodes || []);
    const clearedLeads = new Set(input.clearedLeadIds || []);
    const clearedDelPages = new Set(input.clearedDeletedPageIds || []);
    const clearedDelLeads = new Set(input.clearedDeletedLeadIds || []);
    const clearedDelLinks = new Set(input.clearedDeletedLinkCodes || []);

    const deletedPageIds = cur.deletedPageIds.filter((id) => !clearedDelPages.has(id));
    const deletedLeadIds = cur.deletedLeadIds.filter((id) => !clearedDelLeads.has(id));
    const deletedLinkCodes = cur.deletedLinkCodes.filter((c) => !clearedDelLinks.has(c));

    const remainingPendingPageIds = cur.pendingPageIds.filter(
      (id) => !clearedPages.has(id) && !deletedPageIds.includes(id)
    );
    const remainingPendingPageSet = new Set(remainingPendingPageIds);
    const preservedPendingPages = cur.pages.filter((p) =>
      remainingPendingPageSet.has(p.id)
    );

    const pages = [
      ...preservedPendingPages,
      ...input.pages.filter(
        (p) => !remainingPendingPageSet.has(p.id) && !deletedPageIds.includes(p.id)
      ),
    ];

    const remainingPendingLeadIds = cur.pendingLeadStatusIds.filter(
      (id) => !clearedLeads.has(id)
    );
    const pendingLeadMap = new Map(
      cur.leads
        .filter((l) => remainingPendingLeadIds.includes(l.id))
        .map((l) => [l.id, l.status])
    );
    const leads = input.leads
      .filter((l) => !deletedLeadIds.includes(l.id))
      .map((l) =>
        pendingLeadMap.has(l.id) ? { ...l, status: pendingLeadMap.get(l.id)! } : l
      );

    const remainingPendingLinkCodes = cur.pendingLinkCodes.filter(
      (c) => !clearedLinks.has(c) && !deletedLinkCodes.includes(c)
    );
    const remainingPendingLinkSet = new Set(remainingPendingLinkCodes);
    const preservedPendingLinks = cur.trackedLinks.filter((l) =>
      remainingPendingLinkSet.has(l.code)
    );
    const trackedLinks = [
      ...preservedPendingLinks,
      ...(input.trafficSummary.links || []).filter(
        (l) => !remainingPendingLinkSet.has(l.code) && !deletedLinkCodes.includes(l.code)
      ),
    ];

    const next: StoredBrowserRelayCache = {
      ...cur,
      pages,
      leads,
      trackedLinks,
      trafficSummary: input.trafficSummary,
      pendingPageIds: remainingPendingPageIds,
      pendingLinkCodes: remainingPendingLinkCodes,
      pendingLeadStatusIds: remainingPendingLeadIds,
      deletedPageIds,
      deletedLeadIds,
      deletedLinkCodes,
      lastSyncedAt: input.syncedAt,
      lastSyncStatus: input.status,
      lastSyncMessage: input.message,
    };
    this.writeRaw(next);
    return toSnapshot(next);
  }

  async recordSyncOutcome(
    status: SyncRunStatus,
    message: string,
    syncedAt?: string
  ): Promise<void> {
    const cur = this.readRaw();
    this.writeRaw({
      ...cur,
      lastSyncStatus: status,
      lastSyncMessage: message,
      ...(syncedAt ? { lastSyncedAt: syncedAt } : {}),
    });
  }

  async setAutoSyncOnOpen(enabled: boolean): Promise<void> {
    const cur = this.readRaw();
    this.writeRaw({ ...cur, autoSyncOnOpen: enabled });
  }

  async cacheRemoteLeadData(
    remotePages: LeadPageRecord[],
    remoteLeads: LeadSubmissionRecord[]
  ): Promise<LocalRelaySnapshot> {
    const cur = this.readRaw();
    const pendingPageSet = new Set(cur.pendingPageIds);
    const preservedPendingPages = cur.pages.filter(
      (p) => pendingPageSet.has(p.id) && !cur.deletedPageIds.includes(p.id)
    );
    const pages = [
      ...preservedPendingPages,
      ...remotePages.filter(
        (p) => !pendingPageSet.has(p.id) && !cur.deletedPageIds.includes(p.id)
      ),
    ];

    const pendingLeadMap = new Map(
      cur.leads
        .filter((l) => cur.pendingLeadStatusIds.includes(l.id))
        .map((l) => [l.id, l.status])
    );
    const leads = remoteLeads
      .filter((l) => !cur.deletedLeadIds.includes(l.id))
      .map((l) =>
        pendingLeadMap.has(l.id) ? { ...l, status: pendingLeadMap.get(l.id)! } : l
      );

    const next: StoredBrowserRelayCache = {
      ...cur,
      pages,
      leads,
    };
    this.writeRaw(next);
    return toSnapshot(next);
  }

  async cacheRemoteTrafficSummary(
    summary: TrafficSummaryResponse
  ): Promise<TrafficSummaryResponse> {
    const cur = this.readRaw();
    const pendingLinkSet = new Set(cur.pendingLinkCodes);
    const preservedPendingLinks = cur.trackedLinks.filter(
      (l) => pendingLinkSet.has(l.code) && !cur.deletedLinkCodes.includes(l.code)
    );
    const trackedLinks = [
      ...preservedPendingLinks,
      ...(summary.links || []).filter(
        (l) => !pendingLinkSet.has(l.code) && !cur.deletedLinkCodes.includes(l.code)
      ),
    ];
    const nextSummary: TrafficSummaryResponse = {
      ...summary,
      links: trackedLinks,
    };
    this.writeRaw({
      ...cur,
      trackedLinks,
      trafficSummary: nextSummary,
    });
    return nextSummary;
  }
}

export function createRelayCacheRepository(): RelayCacheRepository {
  if (Capacitor.isNativePlatform()) {
    return new SqliteRelayCacheRepository();
  }
  return new BrowserRelayCacheRepository();
}

export const relayCacheRepo: RelayCacheRepository = createRelayCacheRepository();
