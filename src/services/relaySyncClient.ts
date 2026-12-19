import { clearOwnerSession, getOwnerToken, isOwnerUnlocked, setOwnerSession } from './ownerSession';
import { apiUrl } from './apiBase';
import {
  relayCacheRepo,
  type LocalRelaySnapshot,
  type SyncRunStatus,
} from '../storage/relayCacheRepository';
import type {
  LeadPageRecord,
  LeadSubmissionRecord,
  TrafficSummaryResponse,
} from '../types/trendpilot';

export interface RelayAuthStatus {
  configured: boolean;
  envSecretActive: boolean;
  needsClaim: boolean;
  serverTime: string;
}

export interface SyncPushStats {
  pagesUpserted: number;
  pagesDeleted: number;
  linksUpserted: number;
  linksDeleted: number;
  leadStatusesUpdated: number;
  leadsDeleted: number;
}

export interface RelaySyncResult {
  status: SyncRunStatus;
  message: string;
  warnings: string[];
  pushStats: SyncPushStats;
  snapshot: LocalRelaySnapshot;
}

export class RelayAuthRequiredError extends Error {
  readonly needsClaim: boolean;

  constructor(message: string, needsClaim: boolean) {
    super(message);
    this.name = 'RelayAuthRequiredError';
    this.needsClaim = needsClaim;
  }
}

export function isRelaySyncUnlocked(): boolean {
  return isOwnerUnlocked();
}

export function lockRelaySyncSession(): void {
  clearOwnerSession();
}

function setMemorySession(token: string, expiresAt: string): void {
  setOwnerSession(token, expiresAt);
}

export async function checkRelayStatus(): Promise<RelayAuthStatus> {
  const res = await fetch(apiUrl('/api/sync/status'));
  const data = (await res.json().catch(() => ({}))) as Partial<RelayAuthStatus> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `Relay server unreachable (HTTP ${res.status}).`);
  }
  return {
    configured: Boolean(data.configured),
    envSecretActive: Boolean(data.envSecretActive),
    needsClaim: Boolean(data.needsClaim),
    serverTime: String(data.serverTime || new Date().toISOString()),
  };
}

export async function claimRelayPassphrase(passphrase: string): Promise<void> {
  const res = await fetch(apiUrl('/api/sync/auth/claim'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passphrase }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    token?: string;
    expiresAt?: string;
    error?: string;
  };
  if (!res.ok || !data.token) {
    throw new Error(data.error || 'Could not claim relay sync passphrase.');
  }
  setMemorySession(data.token, data.expiresAt || '');
}

export async function unlockRelayWithPassphrase(passphrase: string): Promise<void> {
  const res = await fetch(apiUrl('/api/sync/auth/login'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passphrase }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    token?: string;
    expiresAt?: string;
    error?: string;
  };
  if (!res.ok || !data.token) {
    throw new Error(data.error || 'Invalid relay sync passphrase.');
  }
  setMemorySession(data.token, data.expiresAt || '');
}

export async function syncWithPublicRelay(options?: {
  passphrase?: string;
  claimIfNeeded?: boolean;
}): Promise<RelaySyncResult> {
  const snapshot = await relayCacheRepo.loadSnapshot();

  try {
    if (!isRelaySyncUnlocked()) {
      const authStatus = await checkRelayStatus();
      const pass = options?.passphrase?.trim() || '';
      if (!pass) {
        throw new RelayAuthRequiredError(
          authStatus.needsClaim
            ? 'Set a relay sync passphrase to protect and enable sync.'
            : 'Enter your relay sync passphrase to unlock sync.',
          authStatus.needsClaim
        );
      }
      if (authStatus.needsClaim) {
        if (!options?.claimIfNeeded) {
          throw new RelayAuthRequiredError(
            'Claim your relay sync passphrase first.',
            true
          );
        }
        await claimRelayPassphrase(pass);
      } else {
        await unlockRelayWithPassphrase(pass);
      }
    }

    const pendingPageSet = new Set(snapshot.pendingPageIds);
    const pendingLinkSet = new Set(snapshot.pendingLinkCodes);
    const pendingLeadSet = new Set(snapshot.pendingLeadStatusIds);

    const pagesToUpsert = snapshot.pages.filter((p) => pendingPageSet.has(p.id));
    const linksToUpsert = snapshot.trackedLinks.filter((l) =>
      pendingLinkSet.has(l.code)
    );
    const leadStatusUpdates = snapshot.leads
      .filter((l) => pendingLeadSet.has(l.id))
      .map((l) => ({ id: l.id, status: l.status }));

    const res = await fetch(apiUrl('/api/sync/exchange'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${getOwnerToken() ?? ''}`,
      },
      body: JSON.stringify({
        lastSyncAt: snapshot.lastSyncedAt,
        pagesToUpsert,
        deletedPageIds: snapshot.deletedPageIds,
        linksToUpsert,
        deletedLinkCodes: snapshot.deletedLinkCodes,
        leadStatusUpdates,
        deletedLeadIds: snapshot.deletedLeadIds,
      }),
    });

    if (res.status === 401) {
      lockRelaySyncSession();
      throw new RelayAuthRequiredError(
        'Relay sync session expired or passphrase required.',
        false
      );
    }

    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      serverTime?: string;
      pushStats?: SyncPushStats;
      warnings?: string[];
      pages?: LeadPageRecord[];
      leads?: LeadSubmissionRecord[];
      trafficSummary?: TrafficSummaryResponse;
      error?: string;
    };

    if (!res.ok || !data.ok || !data.trafficSummary) {
      throw new Error(data.error || `Relay sync failed (HTTP ${res.status}).`);
    }

    const warnings = Array.isArray(data.warnings) ? data.warnings : [];
    const status: SyncRunStatus = warnings.length > 0 ? 'partial' : 'success';
    const pushStats: SyncPushStats = data.pushStats || {
      pagesUpserted: 0,
      pagesDeleted: 0,
      linksUpserted: 0,
      linksDeleted: 0,
      leadStatusesUpdated: 0,
      leadsDeleted: 0,
    };

    const pushedTotal =
      pushStats.pagesUpserted +
      pushStats.pagesDeleted +
      pushStats.linksUpserted +
      pushStats.linksDeleted +
      pushStats.leadStatusesUpdated +
      pushStats.leadsDeleted;

    const syncedAt = data.serverTime || new Date().toISOString();
    const pulledPages = Array.isArray(data.pages) ? data.pages : [];
    const pulledLeads = Array.isArray(data.leads) ? data.leads : [];
    const pulledEvents =
      (data.trafficSummary.totalHumanClicks || 0) +
      (data.trafficSummary.totalPageViews || 0) +
      (data.trafficSummary.totalConversions || 0);

    const summaryText =
      status === 'partial'
        ? `Partial sync (${warnings.length} notice${warnings.length === 1 ? '' : 's'}): pushed ${pushedTotal}, pulled ${pulledPages.length} pages & ${pulledLeads.length} leads.`
        : `Synced with relay: pushed ${pushedTotal} change${pushedTotal === 1 ? '' : 's'}, pulled ${pulledPages.length} pages, ${pulledLeads.length} leads & ${pulledEvents} tracked events.`;

    const nextSnapshot = await relayCacheRepo.applyServerSyncSnapshot({
      pages: pulledPages,
      leads: pulledLeads,
      trafficSummary: data.trafficSummary,
      syncedAt,
      status,
      message: summaryText,
      clearedPageIds: pagesToUpsert.map((p) => p.id),
      clearedLinkCodes: linksToUpsert.map((l) => l.code),
      clearedLeadIds: leadStatusUpdates.map((u) => u.id),
      clearedDeletedPageIds: snapshot.deletedPageIds,
      clearedDeletedLeadIds: snapshot.deletedLeadIds,
      clearedDeletedLinkCodes: snapshot.deletedLinkCodes,
    });

    return {
      status,
      message: summaryText,
      warnings,
      pushStats,
      snapshot: nextSnapshot,
    };
  } catch (err) {
    if (!(err instanceof RelayAuthRequiredError)) {
      const msg =
        err instanceof Error ? err.message : 'Unable to reach the public relay server.';
      await relayCacheRepo.recordSyncOutcome('error', msg);
    }
    throw err;
  }
}
