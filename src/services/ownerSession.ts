let token: string | null = null;
let expiresMs = 0;

export const OWNER_UNLOCK_EVENT = 'trendpilot:owner-unlock-needed';

export function setOwnerSession(newToken: string, expiresAt: string): void {
  token = newToken;
  const parsed = Date.parse(expiresAt);
  expiresMs = Number.isFinite(parsed) ? parsed : Date.now() + 23 * 60 * 60 * 1000;
}

export function clearOwnerSession(): void {
  token = null;
  expiresMs = 0;
}

export function isOwnerUnlocked(): boolean {
  return Boolean(token) && Date.now() < expiresMs - 30_000;
}

export function getOwnerToken(): string | null {
  return isOwnerUnlocked() ? token : null;
}

export function requestOwnerUnlock(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(OWNER_UNLOCK_EVENT));
}
