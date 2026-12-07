import { createClient } from '@supabase/supabase-js';

let cachedClient = null;
let cachedKey = '';

export const getSupabase = () => {
  const supabaseUrl = process.env.SUPABASE_URL || '';
  const supabaseKey = process.env.SUPABASE_ANON_KEY || '';
  const cacheKey = `${supabaseUrl}:${supabaseKey}`;
  if (!cachedClient || cachedKey !== cacheKey) {
    cachedClient = createClient(supabaseUrl, supabaseKey);
    cachedKey = cacheKey;
  }
  return cachedClient;
};

export const supabase = new Proxy({}, {
  get(_target, prop) {
    const client = getSupabase();
    const val = client[prop];
    return typeof val === 'function' ? val.bind(client) : val;
  },
});

export const uploadImageToStorage = async (bucket, file, fileName, contentType) => {
  if (!file) return null;
  const client = getSupabase();
  const { error } = await client.storage
    .from(bucket)
    .upload(fileName, file, {
      cacheControl: '3600',
      upsert: false,
      contentType: contentType || 'application/octet-stream',
    });

  if (error) throw error;

  const { data: { publicUrl } } = client.storage.from(bucket).getPublicUrl(fileName);
  return publicUrl;
};

export const deleteImageFromStorage = async (bucket, filePath) => {
  if (!filePath) return;
  try {
    const fileName = filePath.split('/').pop();
    await getSupabase().storage.from(bucket).remove([fileName]);
  } catch (error) {
    console.error('Image deletion error:', error);
  }
};
