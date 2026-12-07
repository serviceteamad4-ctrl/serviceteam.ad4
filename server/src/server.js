import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { supabase } from './supabase.js';
import { storeImage, removeImage, UPLOAD_DIR } from './storage.js';
import { runMigrations } from './migrate.js';
import { lineRouter, splitImages } from './line.js';
import { addEventsClient, broadcastRequestsChanged } from './events.js';
import { triggerBmnSync } from './bmnSheetsSync.js';

const app = express();
// Render (และ reverse proxy อื่นๆ) เชื่อม TLS เข้ามาแล้วส่งต่อเป็น http ภายใน
// ถ้าไม่ตั้งค่านี้ req.protocol จะรายงานเป็น "http" เสมอ ทำให้ URL รูปที่ fallback ไปเก็บบนดิสก์ผิดเป็น http://
app.set('trust proxy', true);
const PORT = Number(process.env.PORT || 4001);

const REQUEST_COLUMNS = [
  'id', 'customer', 'ref', 'source', 'receivedAt', 'ticket', 'location', 'site',
  'contact', 'phone', 'description', 'image', 'ma', 'jobType', 'status', 'assignee', 'supplier',
  'supplierNotifiedAt', 'supplierIssue', 'supplierStatus', 'supplierFollowUpAt', 'supplierNote',
  'appointment', 'appointmentEnd', 'action', 'result', 'equipment', 'completedImage',
  'completedAt', 'map', 'vehicle', 'notes', 'file', 'createdAt', 'updatedAt',
];

// ตัด "/" ท้ายออกก่อนเทียบ กัน FRONTEND_URL ที่ตั้งไว้ผิดแบบมี/ไม่มี "/" ต่อท้ายแล้วเทียบไม่ตรง
const normalizeOrigin = (value) => String(value || '').replace(/\/+$/, '');

// input type="datetime-local" ของฟอร์มส่ง string แบบไม่มี timezone มา (เช่น "2026-09-17T09:59")
// ซึ่งหมายถึงเวลาตามนาฬิกาไทย (Asia/Bangkok, UTC+7) เสมอ ไม่ใช่เวลาของเครื่อง/โซนของเซิร์ฟเวอร์
// ถ้าปล่อยให้ new Date(value) เดาเอง จะยึด timezone ของเซิร์ฟเวอร์ที่รันจริง (บน Render คือ UTC)
// ทำให้เวลาที่บันทึกเพี้ยนไป 7 ชั่วโมงจากที่ผู้ใช้กรอกจริง จึงต้องแปลงเป็น UTC ให้ตรงกับ Asia/Bangkok เอง
//
// แต่บาง field (เช่น receivedAt ของงานใหม่) ฝั่ง frontend ส่ง new Date().toISOString() มาตรงๆ
// ซึ่งเป็น UTC ที่ถูกต้องอยู่แล้ว (มี "Z"/offset ต่อท้าย) ต้องไม่เอาไปลบ 7 ชั่วโมงซ้ำอีกที
// เช็คก่อนว่ามี timezone designator ต่อท้ายเวลาหรือไม่ ถ้ามีแล้วให้ผ่านไปตรงๆ ไม่ต้องปรับ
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
  const year = parts[0];
  const month = parts[1];
  const day = parts[2];
  const hour = parts[3];
  const minute = parts[4];
  const second = parts[5] || 0;
  const utcMs = Date.UTC(year, month - 1, day, hour, minute, second) - BANGKOK_OFFSET_MS;
  return new Date(utcMs).toISOString();
};

app.use(cors({
  origin: (origin, callback) => {
    const isLocalFrontend = !origin
      || /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)(:\d+)?$/.test(origin);
    // อนุญาต *.onrender.com และ *.pages.dev / *.workers.dev ไว้เลย จะได้ไม่ติด CORS เวลา deploy
    const isOnRender = origin && /^https:\/\/[a-z0-9-]+\.onrender\.com$/i.test(origin);
    const isOnCloudflare = origin && /^https:\/\/([a-z0-9-]+\.)?(pages|workers)\.dev$/i.test(origin);
    const isConfiguredFrontend = origin && normalizeOrigin(origin) === normalizeOrigin(process.env.FRONTEND_URL);

    callback(null, isLocalFrontend || isOnRender || isOnCloudflare || isConfiguredFrontend);
  },
  credentials: true,
}));
// รูป 10 MB เมื่อเข้ารหัส base64 จะโตขึ้น ~33% จึงต้องเผื่อ limit ให้มากกว่า
// verify: เก็บ raw body ไว้ใน req.rawBody ด้วย เพราะ webhook ของ LINE ต้องเอา body ดิบไปคำนวณลายเซ็น
// เทียบกับ header x-line-signature ถ้าใช้ req.body (parse แล้ว) ไปคำนวณใหม่ ไบต์จะไม่ตรงกับที่ LINE เซ็นมา
app.use(express.json({
  limit: '25mb',
  verify: (req, _res, buf) => {
    req.rawBody = buf;
  },
}));
app.use('/api/uploads', express.static(UPLOAD_DIR, { maxAge: '1y' }));
app.use('/api/line', lineRouter);

app.get('/', (_req, res) => {
  res.json({
    ok: true,
    message: 'Service desk API is running',
    health: '/api/health',
  });
});

app.get('/api/health', async (_req, res) => {
  try {
    const { count, error } = await supabase
      .from('requests')
      .select('*', { count: 'exact', head: true });

    if (error) throw error;

    res.json({ ok: true, message: 'Service desk API is healthy', requestCount: count });
  } catch (error) {
    res.status(500).json({ ok: false, message: 'Database unavailable', error: String(error) });
  }
});

// SSE: บอกหน้าจอที่เปิดทิ้งไว้ว่าข้อมูลเปลี่ยน (เช่น มีคนแจ้งเปิด/ปิด/ย้ายงานผ่าน LINE) ให้ดึงข้อมูลใหม่เอง
// EventSource ฝั่งเบราว์เซอร์เชื่อมต่อใหม่เองอัตโนมัติเมื่อขาดการเชื่อมต่อ
app.get('/api/events', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(': connected\n\n');
  if (res.flushHeaders) res.flushHeaders();
  addEventsClient(res);
});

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

app.get('/api/requests/max-ticket', async (_req, res) => {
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
    res.json({ maxNumber });
  } catch (error) {
    res.status(500).json({ message: 'Failed to fetch max ticket number', error: String(error) });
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

app.get('/api/requests', async (req, res) => {
  try {
    const rangeBounds = bangkokDateRangeBounds(req.query.from, req.query.to);
    const monthBounds = rangeBounds ? null : bangkokMonthBounds(req.query.month);
    const applyFilter = (q) => {
      if (rangeBounds) {
        return q.gte('receivedAt', rangeBounds.startIso).lt('receivedAt', rangeBounds.endIso);
      }
      if (monthBounds) {
        return q.or(`and(receivedAt.gte.${monthBounds.startIso},receivedAt.lt.${monthBounds.endIso}),and(completedAt.gte.${monthBounds.startIso},completedAt.lt.${monthBounds.endIso})`);
      }
      return q;
    };

    // Supabase คืนได้ครั้งละ 1000 แถว และเซิร์ฟเวอร์ (Render, สหรัฐฯ) กับฐานข้อมูล (เกาหลี) อยู่ไกลกัน
    // ดึงทีละหน้าต่อกันใช้เวลา ~6 วินาที จึงนับจำนวนก่อนแล้วยิงทุกหน้าพร้อมกัน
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
        // id เป็นตัวตัดสินลำดับรอง กันแถวที่ receivedAt เท่ากันสลับหน้า (หลุด/ซ้ำ) ระหว่างยิงหลายหน้าพร้อมกัน
        .order('receivedAt', { ascending: false })
        .order('id', { ascending: true })
        .range(from, from + PAGE_SIZE - 1);
      if (error) throw error;
      return data;
    }));

    res.json(pages.flat());
  } catch (error) {
    res.status(500).json({ message: 'Failed to fetch requests', error: String(error) });
  }
});

app.get('/api/requests/:id', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('requests')
      .select('*')
      .eq('id', req.params.id)
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      return res.status(404).json({ message: 'Request not found' });
    }

    res.json(data);
  } catch (error) {
    res.status(500).json({ message: 'Failed to fetch request', error: String(error) });
  }
});

app.post('/api/requests', async (req, res) => {
  try {
    const body = req.body || {};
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
    triggerBmnSync(data);
    res.status(201).json(data);
  } catch (error) {
    res.status(500).json({ message: 'Failed to create request', error: String(error) });
  }
});

app.put('/api/requests/:id', async (req, res) => {
  try {
    const body = req.body || {};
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
    // ช่องวันที่ซัพ: ส่งค่าว่างมา = ล้างค่า (ต่างจากวันที่อื่นที่ข้ามไป)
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
      .eq('id', req.params.id)
      .select()
      .single();

    if (error) throw error;

    broadcastRequestsChanged();
    triggerBmnSync(data);
    res.json(data);
  } catch (error) {
    res.status(500).json({ message: 'Failed to update request', error: String(error) });
  }
});

app.delete('/api/requests/:id', async (req, res) => {
  try {
    const { data: existing, error: fetchError } = await supabase
      .from('requests')
      .select('image, completedImage')
      .eq('id', req.params.id)
      .maybeSingle();

    if (fetchError) throw fetchError;

    // แต่ละช่องอาจมีหลายรูป (URL คั่นด้วยขึ้นบรรทัดใหม่) ลบทุกรูป
    for (const url of [...splitImages(existing?.image), ...splitImages(existing?.completedImage)]) {
      await removeImage('service-desk-images', url).catch(() => {});
    }

    const { error } = await supabase
      .from('requests')
      .delete()
      .eq('id', req.params.id);

    if (error) throw error;

    broadcastRequestsChanged();
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ message: 'Failed to delete request', error: String(error) });
  }
});

app.post('/api/upload', async (req, res) => {
  try {
    const { file, fileName, bucket = 'service-desk-images' } = req.body;

    if (!file) {
      return res.status(400).json({ message: 'No file provided' });
    }

    const buffer = Buffer.from(file, 'base64');

    if (!buffer.length) {
      return res.status(400).json({ message: 'File is empty or not valid base64' });
    }

    const publicUrl = await storeImage(bucket, buffer, fileName, `${req.protocol}://${req.get('host')}`);

    res.json({ url: publicUrl });
  } catch (error) {
    console.error('Upload failed:', error);
    res.status(500).json({ message: 'Failed to upload image', error: String(error) });
  }
});

// รัน migration (CREATE TABLE IF NOT EXISTS) ทุกครั้งที่ start ปลอดภัยเพราะ idempotent
// ถ้าพังก็แค่ log ไว้ ไม่ปล่อยให้ทั้งเซิร์ฟเวอร์ start ไม่ขึ้นเพราะ migration เดียว

// ---------- งานติดตามซัพ (ตาราง supplier_tasks แยกจากงานแจ้งบริการ) ----------
const SUPPLIER_TASK_TEXT = ['supplier', 'topic', 'location', 'status', 'note', 'image', 'fixed_image'];
const SUPPLIER_TASK_DATES = ['notified_at', 'follow_up_at'];
const supplierTaskFields = (body) => {
  const out = {};
  SUPPLIER_TASK_TEXT.forEach((key) => { if (body[key] !== undefined) out[key] = body[key] || null; });
  SUPPLIER_TASK_DATES.forEach((key) => { if (body[key] !== undefined) out[key] = body[key] ? bangkokInputToISOString(body[key]) : null; });
  return out;
};

app.get('/api/supplier-tasks', async (_req, res) => {
  const { data, error } = await supabase.from('supplier_tasks').select('*').order('created_at', { ascending: false });
  if (error) return res.status(500).json({ message: 'Failed to fetch supplier tasks', error: String(error.message || error) });
  res.json(data);
});

app.post('/api/supplier-tasks', async (req, res) => {
  const fields = supplierTaskFields(req.body || {});
  if (!fields.supplier) return res.status(400).json({ message: 'ต้องระบุชื่อซัพ' });
  const { data, error } = await supabase.from('supplier_tasks').insert({ status: 'แจ้งแล้ว', ...fields }).select().single();
  if (error) return res.status(500).json({ message: 'Failed to create supplier task', error: String(error.message || error) });
  res.status(201).json(data);
});

app.put('/api/supplier-tasks/:id', async (req, res) => {
  const fields = { ...supplierTaskFields(req.body || {}), updated_at: new Date().toISOString() };
  const { data, error } = await supabase.from('supplier_tasks').update(fields).eq('id', req.params.id).select().single();
  if (error) return res.status(500).json({ message: 'Failed to update supplier task', error: String(error.message || error) });
  res.json(data);
});

app.delete('/api/supplier-tasks/:id', async (req, res) => {
  const { data: existing } = await supabase.from('supplier_tasks').select('image, fixed_image').eq('id', req.params.id).maybeSingle();
  for (const url of [existing?.image, existing?.fixed_image].flatMap(splitImages)) {
    if (url) await removeImage('service-desk-images', url).catch(() => {});
  }
  const { error } = await supabase.from('supplier_tasks').delete().eq('id', req.params.id);
  if (error) return res.status(500).json({ message: 'Failed to delete supplier task', error: String(error.message || error) });
  res.status(204).end();
});

runMigrations()
  .catch((error) => console.error('Migration failed on startup:', error))
  .finally(() => {
    app.listen(PORT, () => {
      console.log(`Service desk API listening on http://localhost:${PORT}`);
    });
  });
