import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Lock,
  RefreshCw,
  Settings2,
  XCircle,
} from 'lucide-react';
import { getApiBaseUrl, setConfiguredApiBaseUrl } from '../services/apiBase';
import {
  isRelaySyncUnlocked,
  lockRelaySyncSession,
  RelayAuthRequiredError,
  syncWithPublicRelay,
  type RelaySyncResult,
} from '../services/relaySyncClient';
import {
  relayCacheRepo,
  type LocalRelaySnapshot,
  type SyncRunStatus,
} from '../storage/relayCacheRepository';

interface RelaySyncPanelProps {
  onSyncComplete?: (result: RelaySyncResult) => void;
  onSnapshotLoaded?: (snapshot: LocalRelaySnapshot) => void;
}

export function RelaySyncPanel({
  onSyncComplete,
  onSnapshotLoaded,
}: RelaySyncPanelProps) {
  const [snapshot, setSnapshot] = useState<LocalRelaySnapshot | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [status, setStatus] = useState<SyncRunStatus>('idle');
  const [message, setMessage] = useState('');
  const [warnings, setWarnings] = useState<string[]>([]);
  const [unlocked, setUnlocked] = useState<boolean>(() => isRelaySyncUnlocked());

  // Passphrase prompt state (held in memory only while entering)
  const [authPromptOpen, setAuthPromptOpen] = useState(false);
  const [needsClaim, setNeedsClaim] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [authError, setAuthError] = useState('');

  // Settings drawer state
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [relayUrlInput, setRelayUrlInput] = useState(() => getApiBaseUrl());
  const [settingsNotice, setSettingsNotice] = useState('');

  const refreshLocalSnapshot = useCallback(async () => {
    const snap = await relayCacheRepo.loadSnapshot();
    setSnapshot(snap);
    setStatus(snap.lastSyncStatus);
    setMessage(snap.lastSyncMessage);
    setUnlocked(isRelaySyncUnlocked());
    onSnapshotLoaded?.(snap);
  }, [onSnapshotLoaded]);

  useEffect(() => {
    void refreshLocalSnapshot();
    const handleCacheChange = () => {
      void refreshLocalSnapshot();
    };
    window.addEventListener('trendpilot:relay-cache-changed', handleCacheChange);
    return () => {
      window.removeEventListener('trendpilot:relay-cache-changed', handleCacheChange);
    };
  }, [refreshLocalSnapshot]);

  const handleSync = async () => {
    if (isSyncing) return;
    setIsSyncing(true);
    setAuthError('');
    setWarnings([]);
    try {
      const result = await syncWithPublicRelay();
      setSnapshot(result.snapshot);
      setStatus(result.status);
      setMessage(result.message);
      setWarnings(result.warnings);
      setUnlocked(isRelaySyncUnlocked());
      setAuthPromptOpen(false);
      onSyncComplete?.(result);
    } catch (err) {
      if (err instanceof RelayAuthRequiredError) {
        setNeedsClaim(err.needsClaim);
        setAuthPromptOpen(true);
        setAuthError(err.message);
      } else {
        const msg =
          err instanceof Error ? err.message : 'Unable to sync with public relay.';
        setStatus('error');
        setMessage(msg);
      }
      setUnlocked(isRelaySyncUnlocked());
    } finally {
      setIsSyncing(false);
    }
  };

  const handleSubmitPassphrase = async (e: FormEvent) => {
    e.preventDefault();
    if (isSyncing) return;
    const trimmed = passphrase.trim();
    if (!trimmed) {
      setAuthError('Enter your relay sync passphrase.');
      return;
    }
    setIsSyncing(true);
    setAuthError('');
    setWarnings([]);
    try {
      const result = await syncWithPublicRelay({
        passphrase: trimmed,
        claimIfNeeded: needsClaim,
      });
      setPassphrase('');
      setAuthPromptOpen(false);
      setSnapshot(result.snapshot);
      setStatus(result.status);
      setMessage(result.message);
      setWarnings(result.warnings);
      setUnlocked(isRelaySyncUnlocked());
      onSyncComplete?.(result);
    } catch (err) {
      if (err instanceof RelayAuthRequiredError) {
        setNeedsClaim(err.needsClaim);
        setAuthError(err.message);
      } else {
        setAuthError(
          err instanceof Error ? err.message : 'Passphrase verification failed.'
        );
      }
    } finally {
      setIsSyncing(false);
    }
  };

  const handleLockSession = () => {
    lockRelaySyncSession();
    setUnlocked(false);
    setPassphrase('');
    setAuthPromptOpen(false);
  };

  const handleToggleAutoSync = async (checked: boolean) => {
    await relayCacheRepo.setAutoSyncOnOpen(checked);
    const updated = await relayCacheRepo.loadSnapshot();
    setSnapshot(updated);
  };

  const handleSaveRelayUrl = (e: FormEvent) => {
    e.preventDefault();
    setSettingsNotice('');
    try {
      const saved = setConfiguredApiBaseUrl(relayUrlInput);
      setRelayUrlInput(saved);
      setSettingsNotice(
        saved
          ? `Relay server set to ${saved}. Public links and sync will use this relay.`
          : 'Cleared custom relay URL; using default app server origin.'
      );
    } catch (err) {
      setSettingsNotice(
        err instanceof Error ? err.message : 'Invalid relay server URL.'
      );
    }
  };

  const pendingCount = snapshot?.pendingCount ?? 0;

  return (
    <section className="rounded-xl border border-slate-800 bg-[#111927] p-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h3 className="text-sm font-semibold text-slate-100">Public relay sync</h3>
            {pendingCount > 0 && (
              <span className="font-mono-tabular text-xs font-medium text-amber-400">
                · {pendingCount} pending offline {pendingCount === 1 ? 'change' : 'changes'}
              </span>
            )}
            {unlocked && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400">
                <KeyRound className="h-3 w-3" />
                Unlocked
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400">
            {snapshot?.lastSyncedAt
              ? `Last synced: ${new Date(snapshot.lastSyncedAt).toLocaleString()}`
              : 'Sync pushes lead pages & tracked links to the relay and pulls captured leads & traffic offline.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {unlocked && (
            <button
              type="button"
              onClick={handleLockSession}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0b111b] px-3 py-2 text-xs font-medium text-slate-300 hover:border-slate-600"
            >
              <Lock className="h-3.5 w-3.5" />
              Lock
            </button>
          )}
          <button
            type="button"
            onClick={() => setSettingsOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0b111b] px-3 py-2 text-xs font-medium text-slate-300 hover:border-slate-600"
          >
            <Settings2 className="h-3.5 w-3.5" />
            Relay settings
          </button>
          <button
            type="button"
            onClick={() => void handleSync()}
            disabled={isSyncing}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-400 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-teal-300 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            {isSyncing ? 'Syncing...' : 'Sync with Public Relay'}
          </button>
        </div>
      </div>

      {status !== 'idle' && message && (
        <div
          className={`mt-4 flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs ${
            status === 'success'
              ? 'border-emerald-800/70 bg-emerald-950/30 text-emerald-200'
              : status === 'partial'
                ? 'border-amber-800/70 bg-amber-950/30 text-amber-200'
                : 'border-red-900/70 bg-red-950/30 text-red-200'
          }`}
        >
          {status === 'success' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
          ) : status === 'partial' ? (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          ) : (
            <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
          )}
          <div className="space-y-1">
            <p>{message}</p>
            {warnings.length > 0 && (
              <ul className="list-disc pl-4 text-[11px] text-amber-300/90">
                {warnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {authPromptOpen && (
        <form
          onSubmit={handleSubmitPassphrase}
          className="mt-4 space-y-3 rounded-lg border border-slate-700 bg-[#0b111b] p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-slate-100">
              {needsClaim
                ? 'First-time setup: create a relay sync passphrase'
                : 'Unlock relay sync session'}
            </p>
            <button
              type="button"
              onClick={() => {
                setAuthPromptOpen(false);
                setPassphrase('');
                setAuthError('');
              }}
              className="text-xs text-slate-400 hover:text-slate-200"
            >
              Cancel
            </button>
          </div>
          <p className="text-xs text-slate-400">
            {needsClaim
              ? 'Choose an owner passphrase (8+ characters) to protect the relay sync endpoint. Stored hashed on the server; your session token stays in memory only.'
              : 'Enter your relay sync passphrase to authenticate sync for this session (held in memory only).'}
          </p>
          {authError && <p className="text-xs text-amber-300">{authError}</p>}
          <div className="flex flex-wrap gap-2.5">
            <input
              type="password"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              placeholder={
                needsClaim ? 'Create passphrase (min 8 characters)' : 'Enter relay sync passphrase'
              }
              autoComplete="current-password"
              className="min-w-[220px] flex-1 rounded-lg border border-slate-700 bg-[#111927] px-3 py-2 text-xs text-slate-100 focus:border-teal-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={isSyncing}
              className="rounded-lg bg-teal-400 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-teal-300 disabled:opacity-50"
            >
              {isSyncing ? 'Verifying...' : needsClaim ? 'Save & Sync' : 'Unlock & Sync'}
            </button>
          </div>
        </form>
      )}

      {settingsOpen && (
        <div className="mt-4 space-y-4 rounded-lg border border-slate-800 bg-[#0b111b] p-4">
          <form onSubmit={handleSaveRelayUrl} className="space-y-2">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-300">
                Public relay server URL (for Android APK or custom relay)
              </span>
              <div className="flex flex-wrap gap-2">
                <input
                  type="url"
                  value={relayUrlInput}
                  onChange={(e) => setRelayUrlInput(e.target.value)}
                  placeholder="https://relay.yourdomain.com (leave blank for same origin)"
                  className="min-w-[240px] flex-1 rounded-lg border border-slate-700 bg-[#111927] px-3 py-2 font-mono-tabular text-xs text-slate-100 focus:border-teal-400 focus:outline-none"
                />
                <button
                  type="submit"
                  className="rounded-lg border border-slate-700 bg-[#111927] px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-teal-400 hover:text-teal-300"
                >
                  Save URL
                </button>
              </div>
            </label>
            {settingsNotice && (
              <p className="text-xs text-teal-300">{settingsNotice}</p>
            )}
          </form>

          <label className="flex cursor-pointer items-start gap-2.5 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={Boolean(snapshot?.autoSyncOnOpen)}
              onChange={(e) => void handleToggleAutoSync(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-[#111927] text-teal-400"
            />
            <span>
              Sync automatically on app open when session is unlocked (product records,
              campaigns, and media always stay strictly local-first).
            </span>
          </label>
        </div>
      )}
    </section>
  );
}
