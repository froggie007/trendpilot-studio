import { apiUrl, ownerFetch, publicShareUrl } from './apiBase';
import { relayCacheRepo } from '../storage/relayCacheRepository';
import type { TrackedLinkRecord, TrafficSummaryResponse } from '../types/trendpilot';

export async function fetchTrafficSummary(): Promise<
  TrafficSummaryResponse & { fromCache?: boolean; cachedAt?: string }
> {
  try {
    const res = await ownerFetch(apiUrl('/api/tracker/summary'));
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error || `Failed to load traffic summary (${res.status}).`);
    }
    const merged = await relayCacheRepo.cacheRemoteTrafficSummary(
      data as TrafficSummaryResponse
    );
    return { ...merged, fromCache: false };
  } catch (err) {
    const snapshot = await relayCacheRepo.loadSnapshot();
    if (snapshot.trafficSummary) {
      return {
        ...snapshot.trafficSummary,
        fromCache: true,
        cachedAt: snapshot.lastSyncedAt,
      };
    }
    if (snapshot.trackedLinks.length > 0) {
      return {
        totalHumanClicks: snapshot.trackedLinks.reduce((a, l) => a + l.humanClicks, 0),
        totalPageViews: 0,
        totalConversions: 0,
        totalBotFiltered: snapshot.trackedLinks.reduce((a, l) => a + l.botHits, 0),
        uniqueVisitors: 0,
        links: snapshot.trackedLinks,
        topCountries: [],
        topRegions: [],
        topCities: [],
        topSources: [],
        topDevices: [],
        recentEvents: [],
        fromCache: true,
        cachedAt: snapshot.lastSyncedAt,
      };
    }
    throw err instanceof Error ? err : new Error('Failed to load traffic summary.');
  }
}

export async function createTrackedLink(input: {
  destinationUrl: string;
  label?: string;
  campaignId?: number;
  productId?: number;
  platform?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
}): Promise<{ link: TrackedLinkRecord; shortUrl: string; pendingSync?: boolean }> {
  try {
    const res = await ownerFetch(apiUrl('/api/tracker/links'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    const data = await res.json();
    if (!res.ok || !data.link) {
      throw new Error(data?.error || `Could not create tracked link (${res.status}).`);
    }
    const link = data.link as TrackedLinkRecord;
    await relayCacheRepo.saveLocalTrackedLink(link, false);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('trendpilot:relay-cache-changed'));
    }
    const shortUrl = publicShareUrl(`/r/${link.code}`);
    return { link, shortUrl, pendingSync: false };
  } catch (err) {
    // Only queue locally on network unavailability (not validation 400 errors)
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('Enter a valid') || msg.includes('destination URL')) {
      throw err;
    }
    const prefix = (input.utmCampaign || input.label || 'tp')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 14);
    const rand = Math.random().toString(36).slice(2, 8);
    const code = `${prefix || 'tp'}-${rand}`;
    const offlineLink: TrackedLinkRecord = {
      code,
      label: (input.label || 'Tracked campaign link').trim().slice(0, 140),
      destinationUrl: input.destinationUrl.trim(),
      campaignId: input.campaignId,
      productId: input.productId,
      platform: input.platform,
      utmSource: input.utmSource,
      utmMedium: input.utmMedium,
      utmCampaign: input.utmCampaign,
      createdAt: new Date().toISOString(),
      humanClicks: 0,
      botHits: 0,
    };
    await relayCacheRepo.saveLocalTrackedLink(offlineLink, true);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('trendpilot:relay-cache-changed'));
    }
    return {
      link: offlineLink,
      shortUrl: publicShareUrl(`/r/${code}`),
      pendingSync: true,
    };
  }
}

export async function deleteTrackedLinkRemote(code: string): Promise<void> {
  try {
    const res = await ownerFetch(apiUrl(`/api/tracker/links/${encodeURIComponent(code)}`), {
      method: 'DELETE',
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data?.error || `Could not delete link (${res.status}).`);
    }
    await relayCacheRepo.deleteLocalTrackedLink(code, false);
  } catch {
    await relayCacheRepo.deleteLocalTrackedLink(code, true);
  } finally {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('trendpilot:relay-cache-changed'));
    }
  }
}

