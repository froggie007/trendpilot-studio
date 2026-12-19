import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { base64ToBlob as decodeBase64ToBlob } from './mediaDb';
import type { MediaRepository, MediaUrlHandle } from './mediaRepository';

const MEDIA_SUBDIR = 'media';
const CHUNK_SIZE_BYTES = 3 * 256 * 1024; // Multiple of 3 bytes for clean chunked base64 writes

const MIME_TO_EXT: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
  'image/bmp': '.bmp',
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/webm': '.webm',
  'application/pdf': '.pdf',
  'text/plain': '.txt',
  'text/csv': '.csv',
  'text/markdown': '.md',
};

const EXT_TO_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
  '.md': 'text/markdown',
};

interface CachedMediaEntry {
  path: string;
  mimeType: string;
}

function sanitizeMediaId(mediaId: string): string {
  const cleaned = mediaId.replace(/[^a-zA-Z0-9_-]/g, '_').trim();
  return cleaned || `media_${Date.now()}`;
}

function inferExtension(mimeType: string, fileNameHint?: string): string {
  const normalizedMime = mimeType.toLowerCase().split(';')[0].trim();
  if (MIME_TO_EXT[normalizedMime]) {
    return MIME_TO_EXT[normalizedMime];
  }
  if (fileNameHint) {
    const match = /\.[a-z0-9]{1,8}$/i.exec(fileNameHint.trim());
    if (match) return match[0].toLowerCase();
  }
  return '.bin';
}

function inferMimeTypeFromPath(filePath: string): string {
  const match = /\.[a-z0-9]{1,8}$/i.exec(filePath.trim());
  if (match && EXT_TO_MIME[match[0].toLowerCase()]) {
    return EXT_TO_MIME[match[0].toLowerCase()];
  }
  return 'application/octet-stream';
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  const sliceSize = 0x8000;
  for (let i = 0; i < bytes.length; i += sliceSize) {
    const slice = bytes.subarray(i, i + sliceSize);
    binary += String.fromCharCode.apply(null, Array.from(slice));
  }
  return btoa(binary);
}

export class NativeMediaRepository implements MediaRepository {
  private readonly entryCache = new Map<string, CachedMediaEntry>();

  private async ensureMediaDir(): Promise<void> {
    try {
      await Filesystem.mkdir({
        path: MEDIA_SUBDIR,
        directory: Directory.Data,
        recursive: true,
      });
    } catch {
      // Directory already exists
    }
  }

  private async resolveEntry(
    mediaId: string,
    mimeTypeHint?: string,
    nativePathHint?: string
  ): Promise<CachedMediaEntry | null> {
    const candidates: Array<{ path: string; mimeType: string }> = [];
    const cached = this.entryCache.get(mediaId);
    if (cached) {
      candidates.push(cached);
    }
    if (nativePathHint && nativePathHint !== cached?.path) {
      candidates.push({
        path: nativePathHint,
        mimeType: mimeTypeHint || inferMimeTypeFromPath(nativePathHint),
      });
    }

    for (const candidate of candidates) {
      try {
        await Filesystem.stat({
          path: candidate.path,
          directory: Directory.Data,
        });
        const resolved = {
          path: candidate.path,
          mimeType: mimeTypeHint || candidate.mimeType,
        };
        this.entryCache.set(mediaId, resolved);
        return resolved;
      } catch {
        // Stale cache or missing file; continue to directory scan
      }
    }

    this.entryCache.delete(mediaId);

    const safeId = sanitizeMediaId(mediaId);
    try {
      const listing = await Filesystem.readdir({
        path: MEDIA_SUBDIR,
        directory: Directory.Data,
      });
      const match = listing.files.find(
        (entry) =>
          entry.type === 'file' &&
          (entry.name === safeId || entry.name.startsWith(`${safeId}.`))
      );
      if (!match) return null;

      const path = `${MEDIA_SUBDIR}/${match.name}`;
      const resolved: CachedMediaEntry = {
        path,
        mimeType: mimeTypeHint || inferMimeTypeFromPath(match.name),
      };
      this.entryCache.set(mediaId, resolved);
      return resolved;
    } catch {
      return null;
    }
  }

  async saveMedia(
    mediaId: string,
    blob: Blob,
    fileNameHint?: string
  ): Promise<string> {
    await this.ensureMediaDir();
    await this.deleteMedia(mediaId);

    const mimeType = blob.type || 'application/octet-stream';
    const inferredName =
      fileNameHint ||
      (typeof File !== 'undefined' && blob instanceof File ? blob.name : undefined);
    const ext = inferExtension(mimeType, inferredName);
    const path = `${MEDIA_SUBDIR}/${sanitizeMediaId(mediaId)}${ext}`;

    const arrayBuffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);

    if (bytes.length === 0) {
      await Filesystem.writeFile({
        path,
        data: '',
        directory: Directory.Data,
        recursive: true,
      });
    } else {
      for (let offset = 0; offset < bytes.length; offset += CHUNK_SIZE_BYTES) {
        const chunk = bytes.subarray(
          offset,
          Math.min(offset + CHUNK_SIZE_BYTES, bytes.length)
        );
        const base64Chunk = uint8ArrayToBase64(chunk);
        if (offset === 0) {
          await Filesystem.writeFile({
            path,
            data: base64Chunk,
            directory: Directory.Data,
            recursive: true,
          });
        } else {
          await Filesystem.appendFile({
            path,
            data: base64Chunk,
            directory: Directory.Data,
          });
        }
      }
    }

    this.entryCache.set(mediaId, { path, mimeType });
    return path;
  }

  async getMedia(
    mediaId: string,
    mimeTypeHint?: string,
    nativePathHint?: string
  ): Promise<Blob | null> {
    const entry = await this.resolveEntry(mediaId, mimeTypeHint, nativePathHint);
    if (!entry) return null;

    try {
      const result = await Filesystem.readFile({
        path: entry.path,
        directory: Directory.Data,
      });
      const resolvedMime = mimeTypeHint || entry.mimeType;
      if (result.data instanceof Blob) {
        return result.data.type === resolvedMime
          ? result.data
          : new Blob([result.data], { type: resolvedMime });
      }
      return decodeBase64ToBlob(result.data, resolvedMime);
    } catch {
      return null;
    }
  }

  async getMediaUrl(
    mediaId: string,
    mimeTypeHint?: string,
    nativePathHint?: string
  ): Promise<MediaUrlHandle | null> {
    const entry = await this.resolveEntry(mediaId, mimeTypeHint, nativePathHint);
    if (!entry) return null;

    try {
      const { uri } = await Filesystem.getUri({
        path: entry.path,
        directory: Directory.Data,
      });
      const converted = Capacitor.convertFileSrc(uri);
      if (converted) {
        return {
          url: converted,
          revoke: () => {
            // Native file URIs do not allocate object URLs in WebView memory
          },
        };
      }
    } catch {
      // Fallback to Blob URL below
    }

    const blob = await this.getMedia(mediaId, mimeTypeHint, entry.path);
    if (!blob) return null;
    const objectUrl = URL.createObjectURL(blob);
    return {
      url: objectUrl,
      revoke: () => URL.revokeObjectURL(objectUrl),
    };
  }

  async hasMedia(mediaId: string, nativePathHint?: string): Promise<boolean> {
    const entry = await this.resolveEntry(mediaId, undefined, nativePathHint);
    return entry !== null;
  }

  async deleteMedia(mediaId: string): Promise<void> {
    this.entryCache.delete(mediaId);
    const safeId = sanitizeMediaId(mediaId);
    try {
      const listing = await Filesystem.readdir({
        path: MEDIA_SUBDIR,
        directory: Directory.Data,
      });
      const matches = listing.files.filter(
        (entry) =>
          entry.type === 'file' &&
          (entry.name === safeId || entry.name.startsWith(`${safeId}.`))
      );
      for (const file of matches) {
        try {
          await Filesystem.deleteFile({
            path: `${MEDIA_SUBDIR}/${file.name}`,
            directory: Directory.Data,
          });
        } catch {
          // Best-effort native cleanup
        }
      }
    } catch {
      // Directory may not exist yet
    }
  }

  getNativeFilePath(mediaId: string): string | undefined {
    return this.entryCache.get(mediaId)?.path;
  }

  base64ToBlob(base64Data: string, mimeType: string): Blob {
    return decodeBase64ToBlob(base64Data, mimeType);
  }
}
