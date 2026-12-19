import { useCallback, useEffect, useState } from 'react';
import { fetchStorageStatus, type StorageStatus } from '../services/leadPagesClient';

export function StorageStatusBanner() {
  const [status, setStatus] = useState<StorageStatus | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    fetchStorageStatus()
      .then(setStatus)
      .catch(() => setFailed(true));
  }, []);

  useEffect(load, [load]);

  if (failed || !status) return null;

  let tone = 'border-slate-800 bg-[#111927] text-slate-300';
  let text = '';
  if (status.durable) {
    tone = 'border-teal-500/30 bg-teal-950/20 text-teal-200';
    text = 'Your leads and pages are backed up to hosted storage, so a redeploy will not erase them.';
  } else if (status.backend === 'file+upstash') {
    tone = 'border-amber-500/40 bg-amber-950/20 text-amber-200';
    text = `Hosted storage is not responding${
      status.lastRemoteError ? ` (${status.lastRemoteError})` : ''
    }. New leads are only on this server's temporary disk. Export your leads CSV now.`;
  } else if (status.ephemeralHost) {
    tone = 'border-red-500/40 bg-red-950/20 text-red-200';
    text =
      'Your leads are stored on a temporary disk and will be erased the next time the app is redeployed. Add free Upstash storage (see SECURITY-AND-DEPLOY.md) and export your leads CSV regularly.';
  } else {
    text = 'Leads are saved on this server\'s disk. Make sure that disk is persistent and backed up.';
  }

  return (
    <div className={`mb-6 flex items-start justify-between gap-4 rounded-lg border px-4 py-2.5 text-xs ${tone}`}>
      <span>{text}</span>
      <button type="button" onClick={load} className="shrink-0 underline opacity-80 hover:opacity-100">
        Re-check
      </button>
    </div>
  );
}
