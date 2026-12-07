import { supabase } from './supabase.js';

const pendingWrites = new Set();

export const broadcastRequestsChanged = () => {
  const kv = globalThis.__CF_LINE_STATE__;
  if (!kv) return Promise.resolve();
  const p = kv.put('requests_version', String(Date.now())).catch(() => {});
  pendingWrites.add(p);
  p.finally(() => pendingWrites.delete(p));
  return p;
};

export const flushBroadcasts = () => Promise.allSettled([...pendingWrites]);

export const getRequestsVersion = async () => {
  try {
    const { data, count, error } = await supabase
      .from('requests')
      .select('updatedAt', { count: 'exact' })
      .order('updatedAt', { ascending: false })
      .limit(1);
    if (!error) {
      return `${count || 0}:${data?.[0]?.updatedAt || ''}`;
    }
  } catch {}
  const kv = globalThis.__CF_LINE_STATE__;
  if (!kv) return '0';
  return (await kv.get('requests_version')) || '0';
};
