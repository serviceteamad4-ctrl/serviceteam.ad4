import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { supabase } from './supabase.js';
import { storeImage, removeImage } from './storage.js';
import { lineRouter, splitImages } from './line.js';
import { broadcastRequestsChanged, getRequestsVersion } from './events.js';
import { triggerBmnSync } from './bmnSheetsSync.js';

const app = new Hono();

const REQUEST_COLUMNS = [
  'id', 'customer', 'ref', 'source', 'receivedAt', 'ticket', 'location', 'site',
  'contact', 'phone', 'description', 'image', 'ma', 'jobType', 'status', 'assignee', 'supplier',
  'supplierNotifiedAt', 'supplierIssue', 'supplierStatus', 'supplierFollowUpAt', 'supplierNote',
  'appointment', 'appointmentEnd', 'action', 'result', 'equipment', 'completedImage',
  'completedAt', 'map', 'vehicle', 'notes', 'file', 'createdAt', 'updatedAt',
];

const normalizeOrigin = (value) => String(value || '').replace(/\/+$/, '');
const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;

const bangkokInputToISOString = (value) => {
  if (!value) return null;
  const stringValue = String(value);
  const hasTimezoneDesignator = /(Z|[+-]\d{2}:?\d{2})$/.test(stringValue);
  if (hasTimezoneDesignator) {
    const asIs = new Date(stringValue);
    return Number.isNaN(asIs.getTime()) ? null : asIs.toISOString();
  }
  const match = stringValue.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!match) {
    const fallback = new Date(stringValue);
    return Number.isNaN(fallback.getTime()) ? null : fallback.toISOString();
  }
  const parts = match.slice(1).map(Number);
  const utcMs = Date.UTC(parts[0], parts[1] - 1, parts[2], parts[3], parts[4], parts[5] || 0) - BANGKOK_OFFSET_MS;
  return new Date(utcMs).toISOString();
};

const bangkokMonthBounds = (monthParam) => {
  const match = String(monthParam || '').trim().match(/^(\d{4})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  const startIso = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0) - BANGKOK_OFFSET_MS).toISOString();
  const endIso = new Date(Date.UTC(year, month, 1, 0, 0, 0) - BANGKOK_OFFSET_MS).toISOString();
  return { startIso, endIso };
};

// Populate process.env from Worker env bindings on each request
app.use('*', async (c, next) => {
  if (c.env) {
    globalThis.__CF_IMAGES__ = c.env.IMAGES || null;
    globalThis.__CF_LINE_STATE__ = c.env.LINE_STATE || null;
    for (const [key, val] of Object.entries(c.env)) {
      if (typeof val === 'string') process.env[key] = val;
    }
  }
  await next();
});

app.use('*', cors({
  origin: (origin, c) => {
    if (!origin) return '*';
    const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)(:\d+)?$/.test(origin);
    const isOnRender = /^https:\/\/[a-z0-9-]+\.onrender\.com$/i.test(origin);
    const isOnCloudflare = /^https:\/\/([a-z0-9-]+\.)?(pages|workers)\.dev$/i.test(origin);
    const isConfigured = normalizeOrigin(origin) === normalizeOrigin(c.env?.FRONTEND_URL || process.env.FRONTEND_URL);
    return (isLocal || isOnRender || isOnCloudflare || isConfigured) ? origin : '';
  },
  credentials: true,
}));

app.route('/api/line', lineRouter);

app.get('/', (c) => c.json({
  ok: true,
  message: 'Service desk API is running on Cloudflare Workers',
  health: '/api/health',
}));

app.get('/api/health', async (c) => {
  try {
    const { count, error } = await supabase
      .from('requests')
      .select('*', { count: 'exact', head: true });
    if (error) throw error;
    return c.json({ ok: true, message: 'Service desk API is healthy', requestCount: count });
  } catch (error) {
    return c.json({ ok: false, message: 'Database unavailable', error: String(error) }, 500);
  }
});

app.get('/api/version', async (c) => {
  const version = await getRequestsVersion();
  return c.json({ version }, 200, { 'Cache-Control': 'no-store, no-cache, must-revalidate' });
});

app.get('/api/events', () => {
  return new Response(': connected\n\n', {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
    },
  });
});

app.get('/api/requests/max-ticket', async (c) => {
  try {
    const { data, error } = await supabase
      .from('requests')
      .select('ticket')
      .not('ticket', 'is', null)
      .order('createdAt', { ascending: false })
      .limit(1000);
    if (error) throw error;

    let maxNumber = 0;
    for (const row of data || []) {
      const match = typeof row.ticket === 'string' ? row.ticket.match(/^\D+(\d{1,6})$/) : null;
      if (match) {
        const num = Number.parseInt(match[1], 10);
        if (num > maxNumber) maxNumber = num;
      }
    }
    return c.json({ maxNumber });
  } catch (error) {
    return c.json({ message: 'Failed to fetch max ticket number', error: String(error) }, 500);
  }
});

const bangkokDateRangeBounds = (fromParam, toParam) => {
  const fromMatch = String(fromParam || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const toMatch = String(toParam || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!fromMatch || !toMatch) return null;
  const startIso = new Date(Date.UTC(Number(fromMatch[1]), Number(fromMatch[2]) - 1, Number(fromMatch[3]), 0, 0, 0) - BANGKOK_OFFSET_MS).toISOString();
  const endIso = new Date(Date.UTC(Number(toMatch[1]), Number(toMatch[2]) - 1, Number(toMatch[3]) + 1, 0, 0, 0) - BANGKOK_OFFSET_MS).toISOString();
  return { startIso, endIso };
};

app.get('/api/requests', async (c) => {
  try {
    const rangeBounds = bangkokDateRangeBounds(c.req.query('from'), c.req.query('to'));
    const monthBounds = rangeBounds ? null : bangkokMonthBounds(c.req.query('month'));
    const applyFilter = (q) => {
      if (rangeBounds) {
        return q.gte('receivedAt', rangeBounds.startIso).lt('receivedAt', rangeBounds.endIso);
      }
      if (monthBounds) {
        return q.or(`and(receivedAt.gte.${monthBounds.startIso},receivedAt.lt.${monthBounds.endIso}),and(completedAt.gte.${monthBounds.startIso},completedAt.lt.${monthBounds.endIso})`);
      }
      return q;
    };

    const PAGE_SIZE = 1000;
    const { count, error: countError } = await applyFilter(
      supabase.from('requests').select('id', { count: 'exact', head: true }),
    );
    if (countError) throw countError;

    const pageStarts = Array.from({ length: Math.ceil((count || 0) / PAGE_SIZE) }, (_, i) => i * PAGE_SIZE);
    const pages = await Promise.all(pageStarts.map(async (from) => {
      const { data, error } = await applyFilter(
        supabase.from('requests').select(REQUEST_COLUMNS.join(',')),
      )
        .order('receivedAt', { ascending: false })
        .order('id', { ascending: true })
        .range(from, from + PAGE_SIZE - 1);
      if (error) throw error;
      return data;
    }));

    return c.json(pages.flat());
  } catch (error) {
    return c.json({ message: 'Failed to fetch requests', error: String(error) }, 500);
  }
});

app.get('/api/requests/:id', async (c) => {
  try {
    const { data, error } = await supabase
      .from('requests')
      .select('*')
      .eq('id', c.req.param('id'))
      .maybeSingle();
    if (error) throw error;
    if (!data) return c.json({ message: 'Request not found' }, 404);
    return c.json(data);
  } catch (error) {
    return c.json({ message: 'Failed to fetch request', error: String(error) }, 500);
  }
});

app.post('/api/requests', async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const { data, error } = await supabase
      .from('requests')
      .insert({
        customer: body.customer || '',
        ref: body.ref || null,
        source: body.source || null,
        receivedAt: body.receivedAt ? bangkokInputToISOString(body.receivedAt) : new Date().toISOString(),
        ticket: body.ticket || null,
        location: body.location || null,
        site: body.site || null,
        contact: body.contact || null,
        phone: body.phone || null,
        description: body.description || null,
        image: body.image || null,
        ma: body.ma || 'N',
        jobType: body.jobType || null,
        status: body.status || null,
        assignee: body.assignee || null,
        supplier: body.supplier || null,
        supplierNotifiedAt: body.supplierNotifiedAt ? bangkokInputToISOString(body.supplierNotifiedAt) : null,
        supplierIssue: body.supplierIssue || null,
        supplierStatus: body.supplierStatus || null,
        supplierFollowUpAt: body.supplierFollowUpAt ? bangkokInputToISOString(body.supplierFollowUpAt) : null,
        supplierNote: body.supplierNote || null,
        appointment: body.appointment ? bangkokInputToISOString(body.appointment) : null,
        appointmentEnd: body.appointmentEnd ? bangkokInputToISOString(body.appointmentEnd) : null,
        action: body.action || null,
        result: body.result || null,
        equipment: body.equipment || null,
        completedImage: body.completedImage || null,
        completedAt: body.completedAt ? bangkokInputToISOString(body.completedAt) : null,
        map: body.map || null,
        vehicle: body.vehicle || null,
        notes: body.notes || null,
        file: body.file || null,
      })
      .select()
      .single();

    if (error) throw error;
    broadcastRequestsChanged();
    c.executionCtx.waitUntil(Promise.resolve(triggerBmnSync(data)).catch(() => {}));
    return c.json(data, 201);
  } catch (error) {
    return c.json({ message: 'Failed to create request', error: String(error) }, 500);
  }
});

app.put('/api/requests/:id', async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const updates = {};
    const setIfDefined = (key, value) => {
      if (value !== undefined) updates[key] = value;
    };

    setIfDefined('customer', body.customer);
    setIfDefined('ref', body.ref);
    setIfDefined('source', body.source);
    setIfDefined('receivedAt', body.receivedAt ? bangkokInputToISOString(body.receivedAt) : undefined);
    setIfDefined('ticket', body.ticket);
    setIfDefined('location', body.location);
    setIfDefined('site', body.site);
    setIfDefined('contact', body.contact);
    setIfDefined('phone', body.phone);
    setIfDefined('description', body.description);
    setIfDefined('image', body.image);
    setIfDefined('ma', body.ma);
    setIfDefined('jobType', body.jobType);
    setIfDefined('status', body.status);
    setIfDefined('assignee', body.assignee);
    setIfDefined('appointment', body.appointment ? bangkokInputToISOString(body.appointment) : undefined);
    setIfDefined('appointmentEnd', body.appointmentEnd ? bangkokInputToISOString(body.appointmentEnd) : undefined);
    setIfDefined('action', body.action);
    setIfDefined('result', body.result);
    setIfDefined('equipment', body.equipment);
    setIfDefined('supplier', body.supplier);
    if (body.supplierNotifiedAt !== undefined) updates.supplierNotifiedAt = bangkokInputToISOString(body.supplierNotifiedAt);
    setIfDefined('supplierIssue', body.supplierIssue);
    setIfDefined('supplierStatus', body.supplierStatus);
    if (body.supplierFollowUpAt !== undefined) updates.supplierFollowUpAt = bangkokInputToISOString(body.supplierFollowUpAt);
    setIfDefined('supplierNote', body.supplierNote);
    setIfDefined('completedImage', body.completedImage);
    setIfDefined('completedAt', body.completedAt ? bangkokInputToISOString(body.completedAt) : undefined);
    setIfDefined('map', body.map);
    setIfDefined('vehicle', body.vehicle);
    setIfDefined('notes', body.notes);
    setIfDefined('file', body.file);

    const { data, error } = await supabase
      .from('requests')
      .update(updates)
      .eq('id', c.req.param('id'))
      .select()
      .single();

    if (error) throw error;
    broadcastRequestsChanged();
    c.executionCtx.waitUntil(Promise.resolve(triggerBmnSync(data)).catch(() => {}));
    return c.json(data);
  } catch (error) {
    return c.json({ message: 'Failed to update request', error: String(error) }, 500);
  }
});

app.delete('/api/requests/:id', async (c) => {
  try {
    const id = c.req.param('id');
    const { data: existing, error: fetchError } = await supabase
      .from('requests')
      .select('image, completedImage')
      .eq('id', id)
      .maybeSingle();
    if (fetchError) throw fetchError;

    for (const url of [...splitImages(existing?.image), ...splitImages(existing?.completedImage)]) {
      await removeImage('service-desk-images', url).catch(() => {});
    }

    const { error } = await supabase.from('requests').delete().eq('id', id);
    if (error) throw error;
    broadcastRequestsChanged();
    return c.json({ ok: true });
  } catch (error) {
    return c.json({ message: 'Failed to delete request', error: String(error) }, 500);
  }
});

app.post('/api/upload', async (c) => {
  try {
    const { file, fileName, bucket = 'service-desk-images' } = await c.req.json().catch(() => ({}));
    if (!file) return c.json({ message: 'No file provided' }, 400);
    const buffer = Buffer.from(file, 'base64');
    if (!buffer.length) return c.json({ message: 'File is empty or not valid base64' }, 400);
    const publicUrl = await storeImage(bucket, buffer, fileName);
    return c.json({ url: publicUrl });
  } catch (error) {
    return c.json({ message: 'Failed to upload image', error: String(error) }, 500);
  }
});

// Supplier tasks
const SUPPLIER_TASK_TEXT = ['supplier', 'topic', 'location', 'status', 'note', 'image', 'fixed_image'];
const SUPPLIER_TASK_DATES = ['notified_at', 'follow_up_at'];
const supplierTaskFields = (body) => {
  const out = {};
  SUPPLIER_TASK_TEXT.forEach((key) => { if (body[key] !== undefined) out[key] = body[key] || null; });
  SUPPLIER_TASK_DATES.forEach((key) => { if (body[key] !== undefined) out[key] = body[key] ? bangkokInputToISOString(body[key]) : null; });
  return out;
};

app.get('/api/supplier-tasks', async (c) => {
  const { data, error } = await supabase.from('supplier_tasks').select('*').order('created_at', { ascending: false });
  if (error) return c.json({ message: 'Failed to fetch supplier tasks', error: String(error.message || error) }, 500);
  return c.json(data);
});

app.post('/api/supplier-tasks', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const fields = supplierTaskFields(body);
  if (!fields.supplier) return c.json({ message: 'ต้องระบุชื่อซัพ' }, 400);
  const { data, error } = await supabase.from('supplier_tasks').insert({ status: 'แจ้งแล้ว', ...fields }).select().single();
  if (error) return c.json({ message: 'Failed to create supplier task', error: String(error.message || error) }, 500);
  return c.json(data, 201);
});

app.put('/api/supplier-tasks/:id', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const fields = { ...supplierTaskFields(body), updated_at: new Date().toISOString() };
  const { data, error } = await supabase.from('supplier_tasks').update(fields).eq('id', c.req.param('id')).select().single();
  if (error) return c.json({ message: 'Failed to update supplier task', error: String(error.message || error) }, 500);
  return c.json(data);
});

app.delete('/api/supplier-tasks/:id', async (c) => {
  const id = c.req.param('id');
  const { data: existing } = await supabase.from('supplier_tasks').select('image, fixed_image').eq('id', id).maybeSingle();
  for (const url of [existing?.image, existing?.fixed_image].flatMap(splitImages)) {
    if (url) await removeImage('service-desk-images', url).catch(() => {});
  }
  const { error } = await supabase.from('supplier_tasks').delete().eq('id', id);
  if (error) return c.json({ message: 'Failed to delete supplier task', error: String(error.message || error) }, 500);
  return c.body(null, 204);
});

export default app;
