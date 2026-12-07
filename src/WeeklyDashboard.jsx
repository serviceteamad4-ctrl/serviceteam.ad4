import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import html2canvas from 'html2canvas';

const bangkokDateFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Bangkok',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const thaiShortDateFmt = new Intl.DateTimeFormat('th-TH-u-ca-gregory', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Bangkok',
});

const thaiDateTimeFmt = new Intl.DateTimeFormat('th-TH-u-ca-gregory', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Asia/Bangkok',
});

const todayInBangkok = () => bangkokDateFmt.format(new Date());

const parseYmd = (dateStr) => {
  const [y, m, d] = String(dateStr || todayInBangkok()).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};

const formatYmd = (dt) => `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;

// หาวันจันทร์ (ต้นสัปดาห์) และวันอาทิตย์ (ปลายสัปดาห์) ของวันที่เลือก
const getWeekRange = (dateStr) => {
  const dt = parseYmd(dateStr);
  const day = dt.getUTCDay(); // 0 = Sun, 1 = Mon, ...
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(dt.getTime() + diffToMonday * 86400000);
  const sunday = new Date(monday.getTime() + 6 * 86400000);
  return {
    from: formatYmd(monday),
    to: formatYmd(sunday),
  };
};

const shiftDateByDays = (dateStr, deltaDays) => {
  const dt = parseYmd(dateStr);
  return formatYmd(new Date(dt.getTime() + deltaDays * 86400000));
};

const formatRangeLabel = (from, to) => {
  if (!from || !to) return '-';
  const f = thaiShortDateFmt.format(parseYmd(from));
  const t = thaiShortDateFmt.format(parseYmd(to));
  return from === to ? f : `${f} – ${t}`;
};

// จัดกลุ่มปัญหาที่พบบ่อยจากรายละเอียดการรับแจ้ง + ลักษณะงาน
const ISSUE_RULES = [
  [/จอ\s*ดำ|จอดับ|จอไม่ติด|เปิดไม่ติด|ดับทั้งจอ|ดับ\s*\d+|ภาพดับ|ไม่ติด/i, 'จอดำ / จอไม่ติด / จอดับ'],
  [/โมดูล|module|แผ่นดับ|แผ่นเสีย|แผ่นติดดับ|หลอดดับ|ไฟค้าง|เม็ดสี/i, 'แผ่นโมดูลดับ / สีเพี้ยน / เสีย'],
  [/สีเพี้ยน|เป็นเส้น|ลาย|กระพริบ|ติดๆ\s*ดับๆ|ติดติดดับดับ|ภาพผิดปกติ|ภาพแตก|ภาพซ้อน|ภาพสั่น|ภาพเอียง|ภาพกลับหัว|ภาพไม่เต็ม/i, 'ภาพผิดปกติ / กระพริบ / สีเพี้ยน'],
  [/ค้าง|ไม่เปลี่ยนภาพ|ภาพค้าง|ไม่เล่น|ไม่รัน|หมุนค้าง|สื่อไม่วิ่ง|สื่อไม่เปลี่ยน/i, 'จอค้าง / สื่อไม่เล่น'],
  [/offline|ออฟไลน์|เน็ต|internet|wifi|lan|สายแลน|ไม่เชื่อม|sim|ซิม/i, 'จอ Offline / เครือข่ายหลุด'],
  [/ขึ้นสื่อ|ลงสื่อ|ส่งสื่อ|เปลี่ยนสื่อ|แก้ไขสื่อ|อัพสื่อ|อัปสื่อ|อัพเดท\s*(vdo|สื่อ|วิดีโอ|วีดีโอ|ไฟล์)|อัปเดต\s*(vdo|สื่อ|วิดีโอ|วีดีโอ|ไฟล์)|เล่นตัวใหม่|วีดีโอ|วิดีโอ|\bvdo\b|\bvideo\b|promotion|โปรโมชั[่น]|แคมเปญ|campaign|คอนเทนต์|content|playlist|เพลย์ลิสต์|อัพไฟล์|อัปไฟล์|ลงไฟล์/i, 'ขึ้นสื่อ / อัปเดตวิดีโอ / แก้ไขสื่อ'],
  [/กล่อง|box|player|เครื่องเล่น|android|รีสตาร์ท|restart|การ์ด|card|sending|receiving/i, 'ปัญหากล่องเล่นสื่อ / การ์ด / รีสตาร์ท'],
  [/ไฟไม่เข้า|หม้อแปลง|power|psu|เบรกเกอร์|ปลั๊ก|ไฟฟ้า|ไฟดับ/i, 'ระบบไฟ / หม้อแปลง / Power'],
  [/ตั้งเวลา|เปิด-ปิด|เปิดปิด|ปรับแสง|ความสว่าง|สว่างเกิน|มืดไป/i, 'ตั้งเวลาเปิด-ปิด / ปรับแสงจอ'],
  [/เสียง|ลำโพง|audio/i, 'ปัญหาเสียง / ลำโพง'],
  [/kiosk|คีออส|ทัช|touch|สัมผัส/i, 'ปัญหา Kiosk / หน้าจอสัมผัส'],
  [/pm\b|ตรวจเช็ค|บำรุงรักษา|ติดตั้ง|รื้อถอน|ย้ายจอ|สำรวจหน้างาน/i, 'ตรวจเช็ค / บำรุงรักษา / ติดตั้ง'],
];

const stripGreeting = (text) => String(text || '')
  .replace(/^(สวัสดี(ค่ะ|ครับ|คับ)?|เรียน|รบกวน(ช่วย)?|ขออนุญาต|แจ้ง(ปัญหา|ซ่อม|งาน)?)\s*/gi, '')
  .replace(/^[\d.*\-•#\s]+/, '')
  .replace(/\s+/g, ' ')
  .trim();

const categorizeIssue = (item) => {
  const raw = String(item.description || item.action || '').replace(/\s+/g, ' ').trim();
  const jobType = String(item.jobType || '').trim();

  for (const [pattern, label] of ISSUE_RULES) {
    if (pattern.test(raw)) return label;
  }
  if (jobType === 'ขึ้นสื่อ' || jobType === 'แก้ไขสื่อ') {
    return 'ขึ้นสื่อ / อัปเดตวิดีโอ / แก้ไขสื่อ';
  }
  if (!raw) return 'ไม่ระบุรายละเอียดปัญหา';

  const cleaned = stripGreeting(raw);
  if (!cleaned || cleaned.length < 4) return 'ปัญหาอื่นๆ / ทั่วไป';
  return cleaned.length > 44 ? `${cleaned.slice(0, 44)}…` : cleaned;
};

const groupTop = (items, keyFn, limit = 10) => {
  const map = new Map();
  for (const item of items) {
    const key = keyFn(item);
    if (!key) continue;
    const list = map.get(key);
    if (list) list.push(item);
    else map.set(key, [item]);
  }
  return Array.from(map.entries())
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'th'))
    .slice(0, limit);
};

function TopRankCard({ title, subtitle, rows, total, accentColor, onSelectRow }) {
  const maxVal = rows[0]?.[1]?.length || 1;
  return (
    <div
      style={{
        background: 'rgba(255, 255, 255, 0.96)',
        borderRadius: '16px',
        padding: '20px 22px',
        border: '1px solid #e6ecea',
        boxShadow: '0 6px 20px rgba(15, 23, 42, 0.06)',
        color: '#18242b',
      }}
    >
      <div style={{ marginBottom: '14px' }}>
        <h3 style={{ margin: 0, fontSize: '17px', fontWeight: 700, color: '#18242b' }}>{title}</h3>
        {subtitle && <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#64748b' }}>{subtitle}</p>}
      </div>

      {rows.length === 0 ? (
        <p style={{ margin: '18px 0', color: '#94a3b8', fontSize: '14px', textAlign: 'center' }}>
          ไม่มีข้อมูลงานในช่วงวันที่เลือก
        </p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {rows.map(([label, matchedItems], idx) => {
            const count = matchedItems.length;
            const pct = total ? Math.round((count / total) * 100) : 0;
            const barWidth = Math.max(6, Math.round((count / maxVal) * 100));
            return (
              <button
                key={label}
                type="button"
                onClick={() => onSelectRow({ title: `${title}: ${label}`, items: matchedItems })}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '4px',
                  width: '100%',
                  textAlign: 'left',
                  background: 'transparent',
                  border: '1px solid transparent',
                  borderRadius: '10px',
                  padding: '6px 8px',
                  cursor: 'pointer',
                  font: 'inherit',
                  color: 'inherit',
                  transition: 'background 0.15s ease, border-color 0.15s ease',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = '#f1f5f9';
                  e.currentTarget.style.borderColor = '#e2e8f0';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = 'transparent';
                  e.currentTarget.style.borderColor = 'transparent';
                }}
                title="คลิกเพื่อดูรายการงานทั้งหมดในกลุ่มนี้"
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', fontSize: '13.5px', width: '100%' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        width: '24px',
                        height: '24px',
                        borderRadius: '8px',
                        fontSize: '12px',
                        fontWeight: 700,
                        flexShrink: 0,
                        background: idx < 3 ? accentColor : '#eef2f6',
                        color: idx < 3 ? '#ffffff' : '#475569',
                      }}
                    >
                      {idx + 1}
                    </span>
                    <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {label}
                    </span>
                  </div>
                  <span style={{ flexShrink: 0, fontWeight: 700, color: '#0f172a' }}>
                    {count} งาน <span style={{ fontWeight: 500, color: '#64748b', fontSize: '12px' }}>({pct}%)</span>{' '}
                    <span style={{ color: accentColor, fontSize: '12px' }}>›</span>
                  </span>
                </div>
                <div style={{ height: '7px', borderRadius: '999px', background: '#eef2f6', overflow: 'hidden', width: '100%' }}>
                  <div style={{ width: `${barWidth}%`, height: '100%', borderRadius: '999px', background: accentColor, transition: 'width 0.25s ease' }} />
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

const splitImages = (value) => String(value || '')
  .split(/\s*\n\s*/)
  .map((v) => v.trim())
  .filter((v) => /^https?:\/\//i.test(v));

const summarizeJob = (job) => {
  const source = String(job.action || job.description || '').trim();
  if (!source) return job.jobType || 'ไม่ระบุรายละเอียด';
  const cleaned = source
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\bLink\s*[:：]?\s*/gi, '')
    .replace(/^(สวัสดี(ค่ะ|ครับ|คับ)?|เรียน|รบกวน(ช่วย)?|ขออนุญาต)\s*/gi, '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const base = cleaned || categorizeIssue(job);
  return base.length > 90 ? `${base.slice(0, 90)}…` : base;
};

function DrilldownModal({ group, onClose }) {
  const [previewUrl, setPreviewUrl] = useState(null);
  if (!group) return null;
  return createPortal(
    <div className="modal" style={{ zIndex: 2000 }} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal-panel" style={{ maxWidth: '820px', width: '92vw', maxHeight: '85vh', overflowY: 'auto' }}>
        <div className="modal-head">
          <div>
            <h2 style={{ margin: 0, fontSize: '18px' }}>{group.title}</h2>
            <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#64748b' }}>
              ทั้งหมด {group.items.length} รายการ
            </p>
          </div>
          <button className="icon-btn" type="button" onClick={onClose}>×</button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '12px' }}>
          {group.items.map((job) => {
            const reportImages = splitImages(job.image);
            const doneImages = splitImages(job.completedImage);
            return (
              <div
                key={job.id}
                style={{
                  border: '1px solid #e2e8f0',
                  borderRadius: '12px',
                  padding: '12px 14px',
                  background: '#f8fafc',
                  color: '#18242b',
                }}
              >
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '6px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <strong style={{ color: '#0f172a', fontSize: '14px' }}>{job.ticket || '-'}</strong>
                    <span style={{ fontWeight: 600, fontSize: '13.5px' }}>{job.customer || 'ไม่ระบุลูกค้า'}</span>
                    {job.location && <span style={{ color: '#475569', fontSize: '13px' }}>· {job.location}</span>}
                  </div>
                  <span
                    style={{
                      fontSize: '12px',
                      fontWeight: 600,
                      padding: '2px 10px',
                      borderRadius: '999px',
                      background: job.status === 'เรียบร้อยปกติ' ? '#dcfce7' : '#fef3c7',
                      color: job.status === 'เรียบร้อยปกติ' ? '#166534' : '#92400e',
                    }}
                  >
                    {job.status || '-'}
                  </span>
                </div>
                <div style={{ fontSize: '12.5px', color: '#64748b', marginBottom: '6px' }}>
                  รับแจ้ง: {job.receivedAt ? thaiDateTimeFmt.format(new Date(job.receivedAt)) : '-'}
                  {job.assignee && ` · ผู้ดำเนินการ: ${job.assignee}`}
                  {job.jobType && ` · ลักษณะงาน: ${job.jobType}`}
                </div>
                <div style={{ fontSize: '13.5px', color: '#1e293b', lineHeight: 1.45 }}>
                  <strong>สรุป:</strong> {summarizeJob(job)}
                </div>
                {(reportImages.length > 0 || doneImages.length > 0) && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px', marginTop: '10px', paddingTop: '8px', borderTop: '1px dashed #e2e8f0' }}>
                    {reportImages.length > 0 && (
                      <div>
                        <div style={{ fontSize: '11.5px', color: '#64748b', marginBottom: '4px' }}>รูปที่แจ้ง ({reportImages.length})</div>
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                          {reportImages.map((url, idx) => (
                            <img
                              key={url + idx}
                              src={url}
                              alt={`รูปที่แจ้ง ${idx + 1}`}
                              onClick={() => setPreviewUrl(url)}
                              style={{ width: '68px', height: '68px', objectFit: 'cover', borderRadius: '8px', border: '1px solid #cbd5e1', cursor: 'zoom-in' }}
                            />
                          ))}
                        </div>
                      </div>
                    )}
                    {doneImages.length > 0 && (
                      <div>
                        <div style={{ fontSize: '11.5px', color: '#087f75', marginBottom: '4px' }}>รูปงานเสร็จ ({doneImages.length})</div>
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                          {doneImages.map((url, idx) => (
                            <img
                              key={url + idx}
                              src={url}
                              alt={`รูปงานเสร็จ ${idx + 1}`}
                              onClick={() => setPreviewUrl(url)}
                              style={{ width: '68px', height: '68px', objectFit: 'cover', borderRadius: '8px', border: '1px solid #99f6e4', cursor: 'zoom-in' }}
                            />
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {previewUrl && (
        <div
          onClick={() => setPreviewUrl(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.85)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
            padding: '20px',
            cursor: 'zoom-out',
          }}
        >
          <img
            src={previewUrl}
            alt="ขยายรูปภาพ"
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: '92vw', maxHeight: '90vh', borderRadius: '12px', boxShadow: '0 12px 40px rgba(0,0,0,0.45)', cursor: 'default' }}
          />
          <button
            type="button"
            onClick={() => setPreviewUrl(null)}
            style={{
              position: 'fixed',
              top: '18px',
              right: '22px',
              width: '40px',
              height: '40px',
              borderRadius: '999px',
              border: 'none',
              background: 'rgba(255,255,255,0.9)',
              color: '#0f172a',
              fontSize: '22px',
              cursor: 'pointer',
              fontWeight: 700,
            }}
            aria-label="ปิดรูป"
          >
            ×
          </button>
        </div>
      )}
    </div>,
    document.body,
  );
}

export default function WeeklyDashboard({ apiBaseUrl }) {
  const initialWeek = useMemo(() => getWeekRange(todayInBangkok()), []);
  const [fromDate, setFromDate] = useState(initialWeek.from);
  const [toDate, setToDate] = useState(initialWeek.to);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isExporting, setIsExporting] = useState(false);
  const [selectedGroup, setSelectedGroup] = useState(null);
  const reportRef = useRef(null);

  const rangeLabel = useMemo(() => formatRangeLabel(fromDate, toDate), [fromDate, toDate]);

  useEffect(() => {
    if (!fromDate || !toDate) return undefined;
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const res = await fetch(`${apiBaseUrl}/api/requests?from=${encodeURIComponent(fromDate)}&to=${encodeURIComponent(toDate)}`);
        if (!res.ok) throw new Error('Failed to fetch weekly requests');
        const data = await res.json();
        if (!cancelled) setItems(Array.isArray(data) ? data : []);
      } catch {
        if (!cancelled) setItems([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => { cancelled = true; };
  }, [apiBaseUrl, fromDate, toDate]);

  const stats = useMemo(() => {
    const total = items.length;
    const done = items.filter((i) => i.status === 'เรียบร้อยปกติ').length;
    const open = items.filter((i) => i.status !== 'เรียบร้อยปกติ' && i.status !== 'ยกเลิก').length;
    const uniqueCustomers = new Set(items.map((i) => String(i.customer || '').trim()).filter(Boolean)).size;

    const topIssues = groupTop(items, categorizeIssue, 10);
    const topCustomerBranches = groupTop(items, (i) => {
      const c = String(i.customer || '').trim() || 'ไม่ระบุลูกค้า';
      const loc = String(i.location || '').trim();
      return loc ? `${c} · ${loc}` : c;
    }, 10);
    const topCustomers = groupTop(items, (i) => String(i.customer || '').trim() || 'ไม่ระบุลูกค้า', 10);

    return { total, done, open, uniqueCustomers, topIssues, topCustomerBranches, topCustomers };
  }, [items]);

  const handleFromChange = (val) => {
    if (!val) return;
    setFromDate(val);
    if (toDate && val > toDate) setToDate(val);
  };

  const handleToChange = (val) => {
    if (!val) return;
    setToDate(val);
    if (fromDate && val < fromDate) setFromDate(val);
  };

  const shiftWeek = (deltaWeeks) => {
    const w = getWeekRange(shiftDateByDays(fromDate, deltaWeeks * 7));
    setFromDate(w.from);
    setToDate(w.to);
  };

  const resetThisWeek = () => {
    const w = getWeekRange(todayInBangkok());
    setFromDate(w.from);
    setToDate(w.to);
  };

  const exportPng = async () => {
    if (!reportRef.current || isExporting) return;
    setIsExporting(true);
    try {
      const canvas = await html2canvas(reportRef.current, {
        backgroundColor: '#f8fafc',
        scale: 2,
        useCORS: true,
      });
      const link = document.createElement('a');
      link.download = `weekly-summary-${fromDate}_to_${toDate}.png`;
      link.href = canvas.toDataURL('image/png');
      link.click();
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <section className="dashboard-page view active-view">
      <div className="page-heading">
        <div>
          <p className="eyebrow">REPORTS / WEEKLY SUMMARY</p>
          <h1>สรุปรายสัปดาห์ (Top 10)</h1>
          <p className="subheading">ช่วงวันที่: {rangeLabel} · คลิกแต่ละรายการเพื่อดูงานทั้งหมด</p>
        </div>
        <div className="dashboard-actions" style={{ flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
          <button type="button" className="secondary-btn" onClick={() => shiftWeek(-1)}>
            ‹ สัปดาห์ก่อน
          </button>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <input
              type="date"
              value={fromDate}
              onChange={(event) => handleFromChange(event.target.value)}
              title="ตั้งแต่วันที่"
            />
            <span style={{ fontSize: '13px', opacity: 0.8 }}>ถึง</span>
            <input
              type="date"
              value={toDate}
              onChange={(event) => handleToChange(event.target.value)}
              title="ถึงวันที่"
            />
          </div>
          <button type="button" className="secondary-btn" onClick={() => shiftWeek(1)}>
            สัปดาห์ถัดไป ›
          </button>
          <button type="button" className="secondary-btn" onClick={resetThisWeek}>
            สัปดาห์นี้
          </button>
          <button type="button" className="primary-btn" onClick={exportPng} disabled={isExporting || loading}>
            {isExporting ? 'กำลังส่งออก...' : 'ส่งออก PNG'}
          </button>
        </div>
      </div>

      <div ref={reportRef} style={{ padding: '4px 0 16px' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '14px', marginBottom: '18px' }}>
          {[
            { label: 'งานทั้งหมดในช่วงนี้', value: stats.total, color: '#5b5ce2' },
            { label: 'ปิดงานแล้ว', value: stats.done, color: '#087f75' },
            { label: 'กำลังดำเนินการ / ค้างอยู่', value: stats.open, color: '#e67e22' },
            { label: 'จำนวนลูกค้าที่แจ้งงาน', value: stats.uniqueCustomers, color: '#2563eb' },
          ].map((kpi) => (
            <div
              key={kpi.label}
              style={{
                background: 'rgba(255, 255, 255, 0.96)',
                borderRadius: '14px',
                padding: '16px 18px',
                border: '1px solid #e6ecea',
                boxShadow: '0 4px 14px rgba(15, 23, 42, 0.05)',
              }}
            >
              <div style={{ fontSize: '13px', color: '#64748b', marginBottom: '6px' }}>{kpi.label}</div>
              <div style={{ fontSize: '28px', fontWeight: 800, color: kpi.color }}>
                {loading ? '…' : kpi.value}
              </div>
            </div>
          ))}
        </div>

        {loading ? (
          <div style={{ textAlign: 'center', padding: '40px', color: '#94a3b8' }}>กำลังโหลดข้อมูล...</div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '18px' }}>
            <TopRankCard
              title="1. Top 10 ปัญหาที่เจอบ่อยสุด"
              subtitle={`จัดกลุ่มจากรายละเอียดแจ้งซ่อม (${rangeLabel})`}
              rows={stats.topIssues}
              total={stats.total}
              accentColor="#ef4444"
              onSelectRow={setSelectedGroup}
            />
            <TopRankCard
              title="2. Top 10 ลูกค้าและสาขาที่เปิดงานบ่อยสุด"
              subtitle={`เรียงตามจำนวนครั้งที่เปิดงานแยกตามสาขา (${rangeLabel})`}
              rows={stats.topCustomerBranches}
              total={stats.total}
              accentColor="#5b5ce2"
              onSelectRow={setSelectedGroup}
            />
            <TopRankCard
              title="Top 10 ลูกค้า (รวมทุกสาขา)"
              subtitle={`สรุปยอดเปิดงานรวมต่อบริษัทลูกค้า (${rangeLabel})`}
              rows={stats.topCustomers}
              total={stats.total}
              accentColor="#087f75"
              onSelectRow={setSelectedGroup}
            />
          </div>
        )}
      </div>

      <DrilldownModal group={selectedGroup} onClose={() => setSelectedGroup(null)} />
    </section>
  );
}
