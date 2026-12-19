import { apiUrl, ownerFetch } from './apiBase';
export { fetchPublicLeadPage, submitPublicLead } from './publicLeadClient';
import { relayCacheRepo } from '../storage/relayCacheRepository';
import type {
  LeadPageFormConfig,
  LeadPageLink,
  LeadPageRecord,
  LeadSubmissionRecord,
  LeadSubmissionStatus,
} from '../types/trendpilot';

export interface LeadPageDraftInput {
  slug: string;
  title: string;
  subtitle: string;
  brandName: string;
  market?: string;
  featuredProductName?: string;
  featuredProductFacts?: string;
  published: boolean;
  links: LeadPageLink[];
  form: LeadPageFormConfig;
}

function emitRelayCacheChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('trendpilot:relay-cache-changed'));
  }
}

class HttpClientError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'HttpClientError';
    this.status = status;
  }
}

function slugifyOffline(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export async function fetchLeadPagesAndLeads(): Promise<{
  pages: LeadPageRecord[];
  leads: LeadSubmissionRecord[];
  fromCache?: boolean;
  cachedAt?: string;
}> {
  try {
    const res = await ownerFetch(apiUrl('/api/lead-pages'));
    const data = await res.json();
    if (!res.ok) {
      throw new HttpClientError(
        data?.error || `Failed to load lead pages (${res.status}).`,
        res.status
      );
    }
    const remotePages = Array.isArray(data.pages) ? (data.pages as LeadPageRecord[]) : [];
    const remoteLeads = Array.isArray(data.leads)
      ? (data.leads as LeadSubmissionRecord[])
      : [];
    const mergedSnapshot = await relayCacheRepo.cacheRemoteLeadData(
      remotePages,
      remoteLeads
    );
    return {
      pages: mergedSnapshot.pages,
      leads: mergedSnapshot.leads,
      fromCache: false,
      cachedAt: mergedSnapshot.lastSyncedAt,
    };
  } catch (err) {
    const snapshot = await relayCacheRepo.loadSnapshot();
    if (
      snapshot.pages.length > 0 ||
      snapshot.leads.length > 0 ||
      Boolean(snapshot.lastSyncedAt)
    ) {
      return {
        pages: snapshot.pages,
        leads: snapshot.leads,
        fromCache: true,
        cachedAt: snapshot.lastSyncedAt,
      };
    }
    if (err instanceof HttpClientError) throw err;
    return {
      pages: [],
      leads: [],
      fromCache: true,
    };
  }
}

export async function createLeadPageRemote(
  input: LeadPageDraftInput
): Promise<LeadPageRecord & { pendingSync?: boolean }> {
  try {
    const res = await ownerFetch(apiUrl('/api/lead-pages'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.page) {
      throw new HttpClientError(
        data?.error || `Unable to create lead page (${res.status}).`,
        res.status
      );
    }
    const page = data.page as LeadPageRecord;
    await relayCacheRepo.saveLocalLeadPage(page, false);
    emitRelayCacheChanged();
    return { ...page, pendingSync: false };
  } catch (err) {
    if (err instanceof HttpClientError && err.status >= 400 && err.status < 500) {
      throw err;
    }
    const snapshot = await relayCacheRepo.loadSnapshot();
    const slug = slugifyOffline(input.slug || input.title);
    if (slug.length < 3) {
      throw new Error('Slug must be at least 3 characters (letters, numbers, hyphens).');
    }
    if (snapshot.pages.some((p) => p.slug === slug)) {
      throw new Error(`Slug "/l/${slug}" is already in use locally.`);
    }
    const now = new Date().toISOString();
    const offlinePage: LeadPageRecord = {
      id: `lp-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      slug,
      title: input.title.trim(),
      subtitle: input.subtitle.trim(),
      brandName: input.brandName.trim() || 'TrendPilot',
      market: input.market,
      featuredProductName: input.featuredProductName,
      featuredProductFacts: input.featuredProductFacts,
      published: input.published,
      links: input.links,
      form: input.form,
      viewCount: 0,
      submissionCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    await relayCacheRepo.saveLocalLeadPage(offlinePage, true);
    emitRelayCacheChanged();
    return { ...offlinePage, pendingSync: true };
  }
}

export async function updateLeadPageRemote(
  id: string,
  input: Partial<LeadPageDraftInput>
): Promise<LeadPageRecord & { pendingSync?: boolean }> {
  try {
    const res = await ownerFetch(apiUrl(`/api/lead-pages/${encodeURIComponent(id)}`), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.page) {
      throw new HttpClientError(
        data?.error || `Unable to update lead page (${res.status}).`,
        res.status
      );
    }
    const page = data.page as LeadPageRecord;
    await relayCacheRepo.saveLocalLeadPage(page, false);
    emitRelayCacheChanged();
    return { ...page, pendingSync: false };
  } catch (err) {
    const snapshot = await relayCacheRepo.loadSnapshot();
    const existing = snapshot.pages.find((p) => p.id === id);
    if (err instanceof HttpClientError) {
      // Allow editing locally queued pages even if server returns 404 before first sync
      const isPendingOnly = err.status === 404 && snapshot.pendingPageIds.includes(id);
      if (!isPendingOnly && err.status >= 400 && err.status < 500) {
        throw err;
      }
    }
    if (!existing) {
      throw err instanceof Error ? err : new Error('Lead page not found locally.');
    }
    const nextSlug = input.slug ? slugifyOffline(input.slug) : existing.slug;
    if (snapshot.pages.some((p) => p.id !== id && p.slug === nextSlug)) {
      throw new Error(`Slug "/l/${nextSlug}" is already in use locally.`);
    }
    const updatedLocal: LeadPageRecord = {
      ...existing,
      slug: nextSlug,
      title: input.title !== undefined ? input.title.trim() : existing.title,
      subtitle: input.subtitle !== undefined ? input.subtitle.trim() : existing.subtitle,
      brandName: input.brandName !== undefined ? input.brandName.trim() : existing.brandName,
      market: input.market !== undefined ? input.market : existing.market,
      featuredProductName:
        input.featuredProductName !== undefined
          ? input.featuredProductName
          : existing.featuredProductName,
      featuredProductFacts:
        input.featuredProductFacts !== undefined
          ? input.featuredProductFacts
          : existing.featuredProductFacts,
      published: input.published !== undefined ? input.published : existing.published,
      links: input.links !== undefined ? input.links : existing.links,
      form: input.form !== undefined ? input.form : existing.form,
      updatedAt: new Date().toISOString(),
    };
    await relayCacheRepo.saveLocalLeadPage(updatedLocal, true);
    emitRelayCacheChanged();
    return { ...updatedLocal, pendingSync: true };
  }
}

export async function deleteLeadPageRemote(id: string): Promise<{ pendingSync?: boolean }> {
  try {
    const res = await ownerFetch(apiUrl(`/api/lead-pages/${encodeURIComponent(id)}`), {
      method: 'DELETE',
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new HttpClientError(
        data?.error || `Could not delete lead page (${res.status}).`,
        res.status
      );
    }
    await relayCacheRepo.deleteLocalLeadPage(id, false);
    emitRelayCacheChanged();
    return { pendingSync: false };
  } catch (err) {
    const snapshot = await relayCacheRepo.loadSnapshot();
    const isOfflineDraft = snapshot.pendingPageIds.includes(id);
    if (err instanceof HttpClientError && err.status === 404 && isOfflineDraft) {
      await relayCacheRepo.deleteLocalLeadPage(id, false);
      emitRelayCacheChanged();
      return { pendingSync: false };
    }
    await relayCacheRepo.deleteLocalLeadPage(id, !isOfflineDraft);
    emitRelayCacheChanged();
    return { pendingSync: !isOfflineDraft };
  }
}

export async function updateLeadStatusRemote(
  id: string,
  status: LeadSubmissionStatus
): Promise<LeadSubmissionRecord & { pendingSync?: boolean }> {
  try {
    const res = await ownerFetch(apiUrl(`/api/leads/${encodeURIComponent(id)}`), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.lead) {
      throw new HttpClientError(
        data?.error || `Could not update lead status (${res.status}).`,
        res.status
      );
    }
    const lead = data.lead as LeadSubmissionRecord;
    await relayCacheRepo.updateLocalLeadStatus(id, lead.status, false);
    emitRelayCacheChanged();
    return { ...lead, pendingSync: false };
  } catch (err) {
    if (err instanceof HttpClientError && err.status >= 400 && err.status < 500) {
      throw err;
    }
    await relayCacheRepo.updateLocalLeadStatus(id, status, true);
    emitRelayCacheChanged();
    const snapshot = await relayCacheRepo.loadSnapshot();
    const updated = snapshot.leads.find((l) => l.id === id);
    if (!updated) {
      throw new Error('Could not find cached lead locally.');
    }
    return { ...updated, pendingSync: true };
  }
}

export async function deleteLeadRemote(id: string): Promise<{ pendingSync?: boolean }> {
  try {
    const res = await ownerFetch(apiUrl(`/api/leads/${encodeURIComponent(id)}`), {
      method: 'DELETE',
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new HttpClientError(
        data?.error || `Could not delete lead (${res.status}).`,
        res.status
      );
    }
    await relayCacheRepo.deleteLocalLead(id, false);
    emitRelayCacheChanged();
    return { pendingSync: false };
  } catch {
    await relayCacheRepo.deleteLocalLead(id, true);
    emitRelayCacheChanged();
    return { pendingSync: true };
  }
}

export async function requestPreviewToken(slug: string): Promise<string> {
  const res = await ownerFetch(apiUrl('/api/lead-pages/preview-token'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ slug }),
  });
  const data = (await res.json().catch(() => ({}))) as { token?: string; error?: string };
  if (!res.ok || !data.token) {
    throw new Error(data.error || 'Could not open the draft preview.');
  }
  return data.token;
}

export interface StorageStatus {
  backend: 'file' | 'file+upstash';
  durable: boolean;
  ephemeralHost: boolean;
  lastRemoteOkAt: string | null;
  lastRemoteError: string | null;
}

export async function fetchStorageStatus(): Promise<StorageStatus> {
  const res = await ownerFetch(apiUrl('/api/storage/status'));
  const data = (await res.json().catch(() => ({}))) as Partial<StorageStatus> & { error?: string };
  if (!res.ok) throw new Error(data.error || 'Could not check storage status.');
  return data as StorageStatus;
}
