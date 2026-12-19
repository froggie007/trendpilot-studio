import { useEffect, useState } from 'react';
import { Lock, X } from 'lucide-react';
import { OWNER_UNLOCK_EVENT } from '../services/ownerSession';
import {
  checkRelayStatus,
  claimRelayPassphrase,
  unlockRelayWithPassphrase,
} from '../services/relaySyncClient';

export function OwnerUnlockModal() {
  const [open, setOpen] = useState(false);
  const [needsClaim, setNeedsClaim] = useState(false);
  const [envManaged, setEnvManaged] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  useEffect(() => {
    const onNeeded = () => {
      setDone(false);
      setError('');
      setPassphrase('');
      setConfirm('');
      setOpen(true);
      checkRelayStatus()
        .then((s) => {
          setNeedsClaim(s.needsClaim);
          setEnvManaged(s.envSecretActive);
        })
        .catch((err) =>
          setError(err instanceof Error ? err.message : 'Could not reach the TrendPilot server.')
        );
    };
    window.addEventListener(OWNER_UNLOCK_EVENT, onNeeded);
    return () => window.removeEventListener(OWNER_UNLOCK_EVENT, onNeeded);
  }, []);

  if (!open) return null;

  const submit = async () => {
    setError('');
    if (needsClaim && passphrase !== confirm) {
      setError('The two passphrases do not match.');
      return;
    }
    setBusy(true);
    try {
      if (needsClaim) await claimRelayPassphrase(passphrase);
      else await unlockRelayWithPassphrase(passphrase);
      setDone(true);
      setPassphrase('');
      setConfirm('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign in.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="owner-unlock-title"
        className="w-full max-w-md rounded-xl border border-slate-800 bg-[#111927] p-6 text-slate-200"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-2">
            <Lock className="h-5 w-5 text-teal-300" />
            <h2 id="owner-unlock-title" className="text-lg font-semibold">
              {needsClaim ? 'Protect your TrendPilot' : 'Owner sign-in'}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close"
            className="text-slate-500 hover:text-slate-300"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {done ? (
          <div className="mt-4 space-y-4 text-sm">
            <p className="text-teal-300">Signed in. You can now repeat what you were doing.</p>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-lg bg-teal-400 px-4 py-2 text-sm font-semibold text-slate-950"
            >
              Continue
            </button>
          </div>
        ) : (
          <div className="mt-4 space-y-3 text-sm">
            <p className="text-slate-400">
              {needsClaim
                ? 'Choose a passphrase (8+ characters). It protects your leads, your AI usage and your server. Do this right after you deploy, before sharing the link with anyone.'
                : 'Enter your owner passphrase to use AI drafting, lead pages, link tracking and the importer.'}
            </p>
            {needsClaim && !envManaged && (
              <p className="rounded-lg border border-amber-500/30 bg-amber-950/20 px-3 py-2 text-xs text-amber-200">
                Tip: more secure is to set RELAY_SYNC_SECRET in your server secrets, so nobody else
                can claim a fresh server first.
              </p>
            )}
            <input
              type="password"
              autoComplete={needsClaim ? 'new-password' : 'current-password'}
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !needsClaim && void submit()}
              placeholder="Passphrase"
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100 outline-none focus:border-teal-400"
            />
            {needsClaim && (
              <input
                type="password"
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void submit()}
                placeholder="Confirm passphrase"
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100 outline-none focus:border-teal-400"
              />
            )}
            {error && <p className="text-xs text-red-300">{error}</p>}
            <button
              type="button"
              disabled={busy || passphrase.length === 0}
              onClick={() => void submit()}
              className="rounded-lg bg-teal-400 px-4 py-2 text-sm font-semibold text-slate-950 disabled:opacity-50"
            >
              {busy ? 'Working…' : needsClaim ? 'Set passphrase' : 'Sign in'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
