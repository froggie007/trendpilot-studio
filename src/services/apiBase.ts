import { getOwnerToken, requestOwnerUnlock } from './ownerSession';

const SERVER_URL_STORAGE_KEY = 'trendpilot_server_url_v1';

export function normalizeApiBaseUrl(raw: string | undefined | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.origin}${cleanPath === '/' ? '' : cleanPath}`;
  } catch {
    return '';
  }
}

export function getApiBaseUrl(): string {
  if (typeof localStorage !== 'undefined') {
    try {
      const stored = normalizeApiBaseUrl(localStorage.getItem(SERVER_URL_STORAGE_KEY));
      if (stored) return stored;
    } catch {
      // Ignore storage access restrictions
    }
  }
  return normalizeApiBaseUrl(import.meta.env.VITE_API_BASE_URL);
}

export function setConfiguredApiBaseUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) {
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(SERVER_URL_STORAGE_KEY);
      } catch {
        // Ignore storage errors
      }
    }
    return '';
  }

  const normalized = normalizeApiBaseUrl(trimmed);
  if (!normalized) {
    throw new Error('Server URL must start with http:// or https://');
  }
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(SERVER_URL_STORAGE_KEY, normalized);
  }
  return normalized;
}

export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base = getApiBaseUrl();
  return base ? `${base}${normalizedPath}` : normalizedPath;
}

export function publicShareUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base = getApiBaseUrl();
  if (base) return `${base}${normalizedPath}`;
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}${normalizedPath}`;
  }
  return normalizedPath;
}

export async function ownerFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const token = getOwnerToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch(input, { ...init, headers });
  if (response.status === 401) requestOwnerUnlock();
  return response;
}
