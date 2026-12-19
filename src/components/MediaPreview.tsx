import { useEffect, useState } from 'react';
import { Download, FileText, Image as ImageIcon } from 'lucide-react';
import { mediaRepo } from '../storage/mediaRepository';
import type { CampaignMediaRef } from '../types/trendpilot';
import { downloadCampaignMedia, formatBytes } from '../services/mediaPublishClient';
import { sanitizeExternalUrl } from '../utils/claimCheck';

interface MediaPreviewProps {
  media: CampaignMediaRef;
  compact?: boolean;
}

export function MediaPreview({ media, compact = false }: MediaPreviewProps) {
  const [mediaUrl, setMediaUrl] = useState<string>('');
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let active = true;
    let revokeUrl: (() => void) | null = null;

    mediaRepo
      .getMediaUrl(media.mediaId, media.mimeType, media.nativePath)
      .then((handle) => {
        if (!active) {
          handle?.revoke();
          return;
        }
        if (!handle) {
          setMissing(true);
          setMediaUrl('');
          return;
        }
        revokeUrl = handle.revoke;
        setMissing(false);
        setMediaUrl(handle.url);
      })
      .catch(() => {
        if (!active) return;
        setMissing(true);
        setMediaUrl('');
      });

    return () => {
      active = false;
      revokeUrl?.();
    };
  }, [media.mediaId, media.mimeType, media.nativePath]);

  if (missing) {
    return (
      <div className="rounded-lg border border-dashed border-slate-700 bg-[#0b111b] px-3 py-2 text-xs text-slate-400">
        Attached file “{media.fileName}” is not stored on this device. JSON workspace backups do not transfer browser media files—re-attach it here if needed.
      </div>
    );
  }

  if (!mediaUrl) {
    return (
      <div className="h-24 w-full animate-pulse rounded-lg bg-slate-900/70" />
    );
  }

  if (media.kind === 'file') {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#0b111b] px-3.5 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-800 bg-[#111927] text-teal-400">
            <FileText className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-xs font-medium text-slate-200">{media.fileName}</p>
            <p className="font-mono-tabular text-[11px] text-slate-400">
              File · {formatBytes(media.sizeBytes)}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void downloadCampaignMedia(media)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#111927] px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-teal-400/70 hover:text-teal-300 whitespace-nowrap shrink-0"
        >
          <Download className="h-3.5 w-3.5" />
          Download
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="overflow-hidden rounded-lg border border-slate-800 bg-[#0b111b]">
        {media.kind === 'video' ? (
          <video
            src={mediaUrl}
            controls
            playsInline
            className={compact ? 'max-h-56 w-full object-contain' : 'max-h-72 w-full object-contain'}
          />
        ) : (
          <img
            src={mediaUrl}
            alt={media.fileName}
            className={compact ? 'max-h-56 w-full object-contain' : 'max-h-72 w-full object-contain'}
          />
        )}
      </div>
      <p className="font-mono-tabular text-[11px] text-slate-400">
        {media.kind === 'video' ? 'Video' : 'Image'} · {media.fileName} ·{' '}
        {formatBytes(media.sizeBytes)}
        {media.aspectRatio ? ` · ${media.aspectRatio}` : ''}
      </p>
    </div>
  );
}

interface ProductThumbnailProps {
  media?: CampaignMediaRef;
  imageUrl?: string;
  alt: string;
  size?: 'sm' | 'md' | 'lg';
}

export function ProductThumbnail({
  media,
  imageUrl,
  alt,
  size = 'md',
}: ProductThumbnailProps) {
  const [localUrl, setLocalUrl] = useState<string>('');
  const [remoteFailed, setRemoteFailed] = useState(false);

  const safeRemoteUrl = sanitizeExternalUrl(imageUrl || '') || '';
  const hasLocalImage = media?.kind === 'image' && Boolean(media.mediaId);

  useEffect(() => {
    setRemoteFailed(false);
  }, [safeRemoteUrl]);

  useEffect(() => {
    if (!hasLocalImage || !media?.mediaId) {
      setLocalUrl('');
      return;
    }
    let active = true;
    let revokeUrl: (() => void) | null = null;
    mediaRepo
      .getMediaUrl(media.mediaId, media.mimeType, media.nativePath)
      .then((handle) => {
        if (!active) {
          handle?.revoke();
          return;
        }
        if (!handle) {
          setLocalUrl('');
          return;
        }
        revokeUrl = handle.revoke;
        setLocalUrl(handle.url);
      })
      .catch(() => {
        if (!active) return;
        setLocalUrl('');
      });
    return () => {
      active = false;
      revokeUrl?.();
    };
  }, [hasLocalImage, media?.mediaId, media?.mimeType, media?.nativePath]);

  const sizeClass =
    size === 'sm'
      ? 'h-12 w-12 rounded-lg'
      : size === 'lg'
        ? 'h-36 w-36 rounded-xl'
        : 'h-16 w-16 rounded-lg';

  const resolvedSrc = localUrl || (!remoteFailed ? safeRemoteUrl : '');

  if (!resolvedSrc) {
    const isFileOnly = media?.kind === 'file';
    return (
      <div
        className={`${sizeClass} flex shrink-0 items-center justify-center border border-slate-800 bg-[#0b111b] ${
          isFileOnly ? 'text-teal-400' : 'text-slate-600'
        }`}
        title={isFileOnly ? media.fileName : 'No product picture'}
      >
        {isFileOnly ? (
          <FileText className={size === 'lg' ? 'h-7 w-7' : 'h-4 w-4'} />
        ) : (
          <ImageIcon className={size === 'lg' ? 'h-7 w-7' : 'h-4 w-4'} />
        )}
      </div>
    );
  }

  return (
    <div
      className={`${sizeClass} shrink-0 overflow-hidden border border-slate-800 bg-[#0b111b]`}
    >
      <img
        src={resolvedSrc}
        alt={alt}
        referrerPolicy="no-referrer"
        onError={() => {
          if (!localUrl) setRemoteFailed(true);
        }}
        className="h-full w-full object-contain"
      />
    </div>
  );
}
