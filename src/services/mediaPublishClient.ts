import { apiUrl, ownerFetch } from './apiBase';
import { mediaRepo } from '../storage/mediaRepository';
import type { CampaignDraft, CampaignMediaRef } from '../types/trendpilot';

export const ALLOWED_ASPECT_RATIOS = [
  { id: '9:16', label: '9:16 Vertical (TikTok / Reels / Shorts)' },
  { id: '1:1', label: '1:1 Square (Feed)' },
  { id: '4:5', label: '4:5 Portrait (Instagram)' },
  { id: '16:9', label: '16:9 Landscape (YouTube)' },
] as const;

export const PLATFORM_UPLOAD_TARGETS = [
  {
    id: 'tiktok',
    label: 'Open TikTok Upload',
    url: 'https://www.tiktok.com/upload',
  },
  {
    id: 'youtube',
    label: 'Open YouTube Studio',
    url: 'https://studio.youtube.com/',
  },
  {
    id: 'instagram',
    label: 'Open Instagram / Meta',
    url: 'https://www.instagram.com/',
  },
] as const;

export async function storeUploadedMediaFile(file: File): Promise<CampaignMediaRef> {
  const isVideo = file.type.startsWith('video/');
  const isImage = file.type.startsWith('image/');
  if (!isVideo && !isImage) {
    throw new Error('Select an image (PNG, JPG, WebP) or video (MP4, MOV, WebM) file.');
  }

  const mediaId = `media-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const nativePath = await mediaRepo.saveMedia(mediaId, file, file.name);

  return {
    mediaId,
    kind: isVideo ? 'video' : 'image',
    fileName: file.name,
    mimeType: file.type || (isVideo ? 'video/mp4' : 'image/png'),
    sizeBytes: file.size,
    source: 'upload',
    ...(typeof nativePath === 'string' && nativePath ? { nativePath } : {}),
  };
}

export async function storeUploadedProductAttachment(file: File): Promise<CampaignMediaRef> {
  if (file.size === 0) {
    throw new Error('Selected file is empty.');
  }

  const isImage =
    file.type.startsWith('image/') ||
    /\.(png|jpe?g|webp|gif|heic|heif|avif|bmp)$/i.test(file.name);
  const isVideo = file.type.startsWith('video/');
  const isAllowedDoc =
    file.type === 'application/pdf' ||
    file.type.startsWith('text/') ||
    file.type.includes('document') ||
    file.type.includes('msword') ||
    /\.(pdf|txt|md|csv|doc|docx|rtf|odt|pages|xls|xlsx|ppt|pptx)$/i.test(file.name);

  if (!isImage && !isVideo && !isAllowedDoc) {
    throw new Error(
      'Select an image (JPG, PNG, WebP) or document/info sheet (PDF, TXT, DOC, DOCX, CSV).'
    );
  }

  const kind: CampaignMediaRef['kind'] = isImage ? 'image' : isVideo ? 'video' : 'file';
  const mediaId = `prod-${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const nativePath = await mediaRepo.saveMedia(mediaId, file, file.name);

  return {
    mediaId,
    kind,
    fileName: file.name || (kind === 'image' ? 'product-picture.jpg' : 'product-file'),
    mimeType: file.type || (kind === 'image' ? 'image/jpeg' : 'application/octet-stream'),
    sizeBytes: file.size,
    source: 'upload',
    ...(typeof nativePath === 'string' && nativePath ? { nativePath } : {}),
  };
}

export async function generateAndStoreCampaignImage(params: {
  prompt: string;
  aspectRatio: string;
  productName?: string;
  productFacts?: string;
}): Promise<CampaignMediaRef> {
  const response = await ownerFetch(apiUrl('/api/media/generate-image'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = (await response.json()) as {
    imageBase64?: string;
    mimeType?: string;
    aspectRatio?: string;
    error?: string;
  };
  if (!response.ok || !data.imageBase64) {
    throw new Error(data.error || `Image generation failed (HTTP ${response.status}).`);
  }

  const mimeType = data.mimeType || 'image/png';
  const blob = mediaRepo.base64ToBlob(data.imageBase64, mimeType);
  const ext = mimeType.includes('jpeg') ? 'jpg' : mimeType.includes('webp') ? 'webp' : 'png';
  const slug = (params.productName || 'campaign')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
  const fileName = `${slug || 'trendpilot'}-${(params.aspectRatio || '9x16').replace(':', 'x')}.${ext}`;
  const mediaId = `gen-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  const nativePath = await mediaRepo.saveMedia(mediaId, blob, fileName);

  return {
    mediaId,
    kind: 'image',
    fileName,
    mimeType,
    sizeBytes: blob.size,
    source: 'generated',
    aspectRatio: data.aspectRatio || params.aspectRatio,
    ...(typeof nativePath === 'string' && nativePath ? { nativePath } : {}),
  };
}

export function formatPostText(draft: CampaignDraft): string {
  return [draft.caption, draft.hashtags].filter(Boolean).join('\n\n');
}

export async function shareCampaignNatively(
  draft: CampaignDraft
): Promise<'shared_with_media' | 'shared_text' | 'copied_only' | 'cancelled'> {
  const postText = formatPostText(draft);
  try {
    await navigator.clipboard.writeText(postText);
  } catch {
    // Clipboard optional if navigator.share succeeds
  }

  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return 'copied_only';
  }

  try {
    if (draft.media?.mediaId) {
      const blob = await mediaRepo.getMedia(
        draft.media.mediaId,
        draft.media.mimeType,
        draft.media.nativePath
      );
      if (blob) {
        const file = new File([blob], draft.media.fileName, {
          type: draft.media.mimeType || blob.type,
        });
        if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
          await navigator.share({
            title: `${draft.brand} · ${draft.product}`,
            text: postText,
            files: [file],
          });
          return 'shared_with_media';
        }
      }
    }

    await navigator.share({
      title: `${draft.brand} · ${draft.product}`,
      text: postText,
      url: draft.destinationUrl || undefined,
    });
    return 'shared_text';
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return 'cancelled';
    }
    return 'copied_only';
  }
}

export async function downloadCampaignMedia(media: CampaignMediaRef): Promise<boolean> {
  const blob = await mediaRepo.getMedia(
    media.mediaId,
    media.mimeType,
    media.nativePath
  );
  if (!blob) return false;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = media.fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

export function exportMacroPublishPack(draft: CampaignDraft): void {
  const payload = {
    schema: 'trendpilot-publish-pack-v1',
    exportedAt: new Date().toISOString(),
    brand: draft.brand,
    product: draft.product,
    format: draft.format,
    goal: draft.goal,
    status: draft.status,
    destinationUrl: draft.destinationUrl || '',
    hook: draft.hook,
    script: draft.script,
    caption: draft.caption,
    hashtags: draft.hashtags,
    fullPostText: formatPostText(draft),
    attachedMedia: draft.media
      ? {
          kind: draft.media.kind,
          fileName: draft.media.fileName,
          mimeType: draft.media.mimeType,
          source: draft.media.source,
        }
      : null,
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const slug = draft.product
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 30);
  a.download = `publish-pack-${slug || draft.id}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
