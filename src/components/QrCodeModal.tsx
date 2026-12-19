import { useEffect, useMemo, useState } from 'react';
import { Download, Printer, X } from 'lucide-react';
import { useT } from '../i18n';

interface QrCodeModalProps {
  url: string;
  title: string;
  slug: string;
  onClose: () => void;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function downloadBlob(blob: Blob, filename: string): void {
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

export function QrCodeModal({ url, title, slug, onClose }: QrCodeModalProps) {
  const t = useT();
  const [trackScans, setTrackScans] = useState(true);
  const [svg, setSvg] = useState('');
  const [failed, setFailed] = useState(false);

  const target = useMemo(() => {
    if (!trackScans) return url;
    try {
      const u = new URL(url);
      u.searchParams.set('utm_source', 'qr');
      u.searchParams.set('utm_medium', 'print');
      u.searchParams.set('utm_campaign', slug);
      return u.toString();
    } catch {
      return url;
    }
  }, [url, slug, trackScans]);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    import('qrcode')
      .then((mod) => {
        const lib = (mod as { default?: unknown }).default ?? mod;
        return (
          lib as { toString: (text: string, options: object) => Promise<string> }
        ).toString(target, { type: 'svg', margin: 2, width: 320, errorCorrectionLevel: 'M' });
      })
      .then((result) => {
        if (!cancelled) setSvg(result);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [target]);

  const safeName = slug.replace(/[^a-z0-9-]/gi, '') || 'page';

  const downloadSvg = () => {
    if (svg) downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), `qr-${safeName}.svg`);
  };

  const downloadPng = () => {
    if (!svg) return;
    const img = new Image();
    const svgUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 1024;
      canvas.height = 1024;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, 1024, 1024);
        ctx.drawImage(img, 0, 0, 1024, 1024);
        canvas.toBlob((blob) => {
          if (blob) downloadBlob(blob, `qr-${safeName}.png`);
        }, 'image/png');
      }
      URL.revokeObjectURL(svgUrl);
    };
    img.src = svgUrl;
  };

  const print = () => {
    if (!svg) return;
    const win = window.open('', '_blank');
    if (!win) return;
    win.document.write(
      `<!doctype html><title>${escapeHtml(title)}</title><body style="font-family:sans-serif;text-align:center;margin:40px"><h1 style="font-size:28px">${escapeHtml(title)}</h1><div style="width:420px;max-width:90%;margin:20px auto">${svg}</div><p style="font-size:14px;color:#444;word-break:break-all">${escapeHtml(url)}</p></body>`
    );
    win.document.close();
    win.focus();
    win.print();
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center overflow-y-auto bg-black/70 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="qr-title"
        className="w-full max-w-sm rounded-xl border border-slate-800 bg-[#111927] p-6 text-slate-200"
      >
        <div className="flex items-start justify-between gap-4">
          <h2 id="qr-title" className="text-base font-semibold text-slate-50">
            {t('qr.title')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('qr.close')}
            className="text-slate-500 hover:text-slate-300"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 flex justify-center rounded-lg bg-white p-2">
          {failed ? (
            <p role="alert" className="p-6 text-center text-sm text-red-600">
              {t('qr.error')}
            </p>
          ) : svg ? (
            <div
              className="h-64 w-64 [&>svg]:h-full [&>svg]:w-full"
              role="img"
              aria-label={title}
              dangerouslySetInnerHTML={{ __html: svg }}
            />
          ) : (
            <div className="h-64 w-64" aria-busy="true" />
          )}
        </div>

        <p className="mt-3 text-xs leading-relaxed text-slate-400">{t('qr.hint')}</p>

        <label className="mt-3 flex items-center gap-2 text-xs text-slate-300">
          <input
            type="checkbox"
            checked={trackScans}
            onChange={(e) => setTrackScans(e.target.checked)}
            className="h-4 w-4 accent-teal-400"
          />
          {t('qr.track')}
        </label>

        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={downloadPng}
            disabled={!svg}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-400 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-teal-300 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            {t('qr.png')}
          </button>
          <button
            type="button"
            onClick={downloadSvg}
            disabled={!svg}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200 hover:border-slate-600 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            {t('qr.svg')}
          </button>
          <button
            type="button"
            onClick={print}
            disabled={!svg}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200 hover:border-slate-600 disabled:opacity-50"
          >
            <Printer className="h-3.5 w-3.5" />
            {t('qr.print')}
          </button>
        </div>
      </div>
    </div>
  );
}
