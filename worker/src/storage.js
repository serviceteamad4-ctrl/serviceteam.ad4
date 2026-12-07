import crypto from 'node:crypto';
import { uploadImageToStorage, deleteImageFromStorage } from './supabase.js';

const CONTENT_TYPE_BY_EXTENSION = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  heic: 'image/heic',
  heif: 'image/heif',
};

const extensionOf = (fileName) => {
  const ext = String(fileName || '').split('.').pop()?.toLowerCase() || '';
  return CONTENT_TYPE_BY_EXTENSION[ext] ? ext : 'jpg';
};

const safeFileName = (fileName) => {
  const ext = extensionOf(fileName);
  return `${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`;
};

const convertToWebp = async (buffer, originalName) => {
  const ext = extensionOf(originalName);
  if (ext === 'webp' || ext === 'svg') return null;
  const images = globalThis.__CF_IMAGES__;
  if (!images) return null;

  try {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(buffer));
        controller.close();
      },
    });
    const result = await images.input(stream).output({ format: 'image/webp', quality: 80 });
    const response = result.response();
    if (!response.ok) return null;
    const out = Buffer.from(await response.arrayBuffer());
    return out.length ? out : null;
  } catch (error) {
    console.warn('CF Images WebP conversion failed, keeping original:', error?.message || error);
    return null;
  }
};

export const storeImage = async (bucket, buffer, originalName) => {
  if (!buffer?.length) return null;
  const webp = await convertToWebp(buffer, originalName);
  const payload = webp || buffer;
  const uploadName = webp ? String(originalName || 'image').replace(/\.[^./\\]+$/, '') + '.webp' : originalName;
  const key = safeFileName(uploadName);
  const contentType = CONTENT_TYPE_BY_EXTENSION[extensionOf(uploadName)];
  return uploadImageToStorage(bucket, payload, key, contentType);
};

export const removeImage = async (bucket, url) => {
  if (!url) return;
  await deleteImageFromStorage(bucket, url);
};
