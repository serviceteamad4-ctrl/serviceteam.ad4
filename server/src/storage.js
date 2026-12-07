import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { uploadImageToStorage, deleteImageFromStorage } from './supabase.js';

const currentDir = path.dirname(fileURLToPath(import.meta.url));

export const UPLOAD_DIR = path.resolve(currentDir, '../data/uploads');
export const LOCAL_URL_PREFIX = '/api/uploads/';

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

// ชื่อไฟล์ไทย/เว้นวรรค/อักขระพิเศษ ทำให้ storage key ใช้ไม่ได้ จึงสร้างชื่อใหม่เสมอ
const safeFileName = (fileName) => {
  const ext = extensionOf(fileName);
  return `${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`;
};

const publicBase = (requestOrigin) => (process.env.PUBLIC_API_URL || requestOrigin || '').replace(/\/+$/, '');

const saveLocally = (buffer, key, requestOrigin) => {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  fs.writeFileSync(path.join(UPLOAD_DIR, key), buffer);
  return `${publicBase(requestOrigin)}${LOCAL_URL_PREFIX}${key}`;
};

// รูปทุกไฟล์ที่เข้ามา (LINE ส่งมา หรืออัปโหลดจากหน้าเว็บ) ถูกแปลงเป็น WebP ก่อนเก็บ
// เพื่อลดพื้นที่ Storage และเวลาโหลดหน้าเว็บ; ไฟล์ที่แปลงไม่ได้ (เช่น SVG/HEIC ที่ไม่มีตัวถอดรหัส) เก็บตามเดิม
export const convertToWebp = async (buffer) => {
  try {
    const metadata = await sharp(buffer, { animated: true, failOn: 'none' }).metadata();
    if (!metadata.width || !metadata.height) return null;
    if (metadata.format === 'webp') return buffer;

    const encode = (quality) => sharp(buffer, { animated: true, failOn: 'none' })
      .rotate()
      .webp({ quality, effort: 5 })
      .toBuffer();

    // รูปล้วน ๆ บางรูป (ภาพถ่ายจากมือถือ) เข้ารหัส q80 แล้วไฟล์อาจใหญ่กว่า jpeg เดิม
    // ลดคุณภาพลงหนึ่งขั้นก่อน เพื่อให้ได้ไฟล์เล็กลงจริงทุกกรณี
    let output = await encode(80);
    if (output.length >= buffer.length) {
      const smaller = await encode(68);
      if (smaller.length < output.length) output = smaller;
    }
    return output;
  } catch (error) {
    console.warn(`Image -> WebP conversion failed (${error?.message || error}) - keeping original format`);
    return null;
  }
};

// requestOrigin (เช่น "https://serviceteam-api.onrender.com" จาก req.protocol+req.get('host'))
// ใช้เป็นค่า fallback เวลาไม่ได้ตั้ง PUBLIC_API_URL ไว้ กันไม่ให้ URL รูปที่บันทึกลงดิสก์ในเครื่อง
// กลายเป็นพาธที่ไม่มีโดเมน (เปิดจากหน้าเว็บ frontend คนละ origin แล้วเจอ 404)
export const storeImage = async (bucket, buffer, originalName, requestOrigin) => {
  if (!buffer?.length) return null;

  const webp = await convertToWebp(buffer);
  const payload = webp || buffer;
  const uploadName = webp ? String(originalName || 'image').replace(/\.[^./\\]+$/, '') + '.webp' : originalName;

  const key = safeFileName(uploadName);
  const contentType = CONTENT_TYPE_BY_EXTENSION[extensionOf(uploadName)];

  try {
    return await uploadImageToStorage(bucket, payload, key, contentType);
  } catch (error) {
    console.warn(
      `Supabase storage unavailable (${error?.message || error}) - saving image to local disk instead`,
    );
    return saveLocally(payload, key, requestOrigin);
  }
};

export const removeImage = async (bucket, url) => {
  if (!url) return;

  const localIndex = url.indexOf(LOCAL_URL_PREFIX);
  if (localIndex === -1) {
    await deleteImageFromStorage(bucket, url);
    return;
  }

  const key = path.basename(url.slice(localIndex + LOCAL_URL_PREFIX.length));
  try {
    fs.rmSync(path.join(UPLOAD_DIR, key), { force: true });
  } catch (error) {
    console.error('Local image deletion error:', error);
  }
};
