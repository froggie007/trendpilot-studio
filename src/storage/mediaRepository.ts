import { Capacitor } from '@capacitor/core';
import {
  base64ToBlob as decodeBase64ToBlob,
  deleteMediaBlob,
  getMediaBlob,
  saveMediaBlob,
} from './mediaDb';
import { NativeMediaRepository } from './nativeMediaRepository';

export interface MediaUrlHandle {
  url: string;
  revoke: () => void;
}

export interface MediaRepository {
  saveMedia(mediaId: string, blob: Blob, fileNameHint?: string): Promise<string | void>;
  getMedia(
    mediaId: string,
    mimeTypeHint?: string,
    nativePathHint?: string
  ): Promise<Blob | null>;
  getMediaUrl(
    mediaId: string,
    mimeTypeHint?: string,
    nativePathHint?: string
  ): Promise<MediaUrlHandle | null>;
  hasMedia(mediaId: string, nativePathHint?: string): Promise<boolean>;
  deleteMedia(mediaId: string): Promise<void>;
  getNativeFilePath?(mediaId: string): string | undefined;
  base64ToBlob(base64Data: string, mimeType: string): Blob;
}

export class BrowserMediaRepository implements MediaRepository {
  saveMedia(mediaId: string, blob: Blob): Promise<void> {
    return saveMediaBlob(mediaId, blob);
  }

  getMedia(mediaId: string): Promise<Blob | null> {
    return getMediaBlob(mediaId);
  }

  async getMediaUrl(mediaId: string): Promise<MediaUrlHandle | null> {
    const blob = await getMediaBlob(mediaId);
    if (!blob) return null;
    const objectUrl = URL.createObjectURL(blob);
    return {
      url: objectUrl,
      revoke: () => URL.revokeObjectURL(objectUrl),
    };
  }

  async hasMedia(mediaId: string): Promise<boolean> {
    const blob = await getMediaBlob(mediaId);
    return blob !== null;
  }

  deleteMedia(mediaId: string): Promise<void> {
    return deleteMediaBlob(mediaId);
  }

  base64ToBlob(base64Data: string, mimeType: string): Blob {
    return decodeBase64ToBlob(base64Data, mimeType);
  }
}

export function createMediaRepository(): MediaRepository {
  if (Capacitor.isNativePlatform()) {
    return new NativeMediaRepository();
  }
  return new BrowserMediaRepository();
}

export const mediaRepo: MediaRepository = createMediaRepository();
