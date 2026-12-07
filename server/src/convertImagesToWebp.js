// ย้ายรูปเก่าใน Supabase Storage (bucket service-desk-images) ที่ยังเป็น jpg/png/gif ให้เป็น WebP
// แล้วอัปเดต URL ในฐานข้อมูลให้ชี้ไฟล์ใหม่ จากนั้นลบไฟล์เดิม
// วิธีใช้: node --env-file=.env src/convertImagesToWebp.js [--dry-run] [--limit=N] [--delete-old]
// ค่าเริ่มต้นจะ "ไม่ลบ" ไฟล์เดิม เพื่อให้ตรวจความถูกต้องก่อน แล้วค่อยรันซ้ำด้วย --delete-old เพื่อเก็บกวาด
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { supabase } from './supabase.js';
import { convertToWebp } from './storage.js';

const BUCKET = 'service-desk-images';
const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const DELETE_OLD = args.includes('--delete-old');
const LIMIT = Number(args.find((arg) => arg.startsWith('--limit='))?.split('=')[1] || 0);

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const backupFile = path.resolve(currentDir, `../data/webp-migration-${Date.now()}.json`);
fs.mkdirSync(path.dirname(backupFile), { recursive: true });
const backup = [];

const publicUrlOf = (key) => supabase.storage.from(BUCKET).getPublicUrl(key).data.publicUrl;

const listObjects = async () => {
  const objects = [];
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await supabase.storage.from(BUCKET).list('', { limit: 100, offset });
    if (error) throw error;
    objects.push(...data.filter((item) => item.id));
    if (data.length < 100) break;
  }
  return objects;
};

const updateReferences = async (client, oldUrl, newUrl) => {
  const requests = await client.query('update requests set image = $1 where image = $2', [newUrl, oldUrl]);
  const completed = await client.query('update requests set "completedImage" = $1 where "completedImage" = $2', [newUrl, oldUrl]);
  const pendingImages = await client.query(
    "update line_pending_images set images = replace(images::text, $2, $1)::jsonb where images::text like '%' || $2 || '%'",
    [newUrl, oldUrl],
  );
  const pendingCloses = await client.query(
    "update line_pending_closes set images = replace(images::text, $2, $1)::jsonb where images::text like '%' || $2 || '%'",
    [newUrl, oldUrl],
  );
  return requests.rowCount + completed.rowCount + pendingImages.rowCount + pendingCloses.rowCount;
};

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();

const objects = await listObjects();
const targets = objects.filter((item) => !item.name.toLowerCase().endsWith('.webp'));
const batch = LIMIT ? targets.slice(0, LIMIT) : targets;
const totalBytes = batch.reduce((sum, item) => sum + (item.metadata?.size || 0), 0);

console.log(`objects=${objects.length} targets=${targets.length} processing=${batch.length} size=${(totalBytes / 1024 / 1024).toFixed(1)}MB dryRun=${DRY_RUN}`);

let convertedBytes = 0;
let failed = 0;

for (const [index, item] of batch.entries()) {
  const oldUrl = publicUrlOf(item.name);
  const newKey = `${item.name.replace(/\.[^./]+$/, '')}.webp`;
  try {
    const response = await fetch(oldUrl, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`download ${response.status}`);
    const buffer = Buffer.from(await response.arrayBuffer());
    const webp = await convertToWebp(buffer);
    if (!webp) throw new Error('not a convertible image');

    if (!DRY_RUN) {
      const { error: uploadError } = await supabase.storage
        .from(BUCKET)
        .upload(newKey, webp, { contentType: 'image/webp', cacheControl: '3600', upsert: true });
      if (uploadError) throw uploadError;

      const newUrl = publicUrlOf(newKey);
      await updateReferences(client, oldUrl, newUrl);
      backup.push({ oldUrl, newUrl });
      fs.writeFileSync(backupFile, JSON.stringify(backup, null, 2));

      if (DELETE_OLD) {
        const { error: removeError } = await supabase.storage.from(BUCKET).remove([item.name]);
        if (removeError) console.warn(`  ! remove ${item.name}: ${removeError.message}`);
      }
    }

    convertedBytes += (item.metadata?.size || 0) - webp.length;
    console.log(`[${index + 1}/${batch.length}] ${item.name} ${((item.metadata?.size || 0) / 1024).toFixed(0)}KB -> ${(webp.length / 1024).toFixed(0)}KB`);
  } catch (error) {
    failed += 1;
    console.log(`[${index + 1}/${batch.length}] ${item.name} FAILED: ${error?.message || error}`);
  }
}

console.log(`done: converted=${batch.length - failed} failed=${failed} saved=${(convertedBytes / 1024 / 1024).toFixed(1)}MB`);
if (!DRY_RUN) console.log(`backup mapping: ${backupFile}`);

await client.end();
process.exit(0);
