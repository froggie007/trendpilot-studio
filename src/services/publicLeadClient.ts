import { apiUrl } from './apiBase';
import type { LeadPageRecord } from '../types/trendpilot';

export async function fetchPublicLeadPage(
  slug: string,
  previewToken = ''
): Promise<LeadPageRecord> {
  const qs = previewToken ? `?preview=${encodeURIComponent(previewToken)}` : '';
  const res = await fetch(apiUrl(`/api/public/pages/${encodeURIComponent(slug)}${qs}`));
  const data = await res.json();
  if (!res.ok || !data.page) {
    throw new Error(data?.error || 'This page is not available.');
  }
  return data.page as LeadPageRecord;
}

export async function submitPublicLead(
  slug: string,
  payload: {
    name: string;
    email: string;
    phone?: string;
    interest?: string;
    message?: string;
    consentGiven: boolean;
    utmSource?: string;
    utmMedium?: string;
    utmCampaign?: string;
    _hp?: string;
  }
): Promise<{ id: string; createdAt: string }> {
  const res = await fetch(apiUrl(`/api/public/pages/${encodeURIComponent(slug)}/submit`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Could not send inquiry. Please try again.');
  }
  return {
    id: String(data.id || ''),
    createdAt: String(data.createdAt || new Date().toISOString()),
  };
}
