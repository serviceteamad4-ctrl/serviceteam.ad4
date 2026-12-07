import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Swal from 'sweetalert2';
import { jsPDF } from 'jspdf';
import Dashboard from './Dashboard.jsx';
import WeeklyDashboard from './WeeklyDashboard.jsx';
import SupplierTracking from './SupplierTracking.jsx';
import RequestDetail from './RequestDetail.jsx';
import FilterPanel from './FilterPanel.jsx';
import EditableDropdown from './EditableDropdown.jsx';
import { getStoredDropdownData, addDropdownValue, removeDropdownValue } from './excelDataManager.js';
import { dateFields as filterDateFields, filterFieldLabels } from './FilterPanel.jsx';
import { isViewableImageUrl, splitImages, joinImages } from './requestUtils.js';
import { Mascot } from 'page-mascot';
import LinePendingImages from './LinePendingImages.jsx';
import LinePendingCloses from './LinePendingCloses.jsx';
import SettingsPanel from './SettingsPanel.jsx';
import { loadTheme, saveTheme, buildThemeCss } from './theme.js';

// ตัด "/" ท้ายออก กัน URL ซ้อนกัน (เช่น "https://api.example.com/" + "/api/requests" จะกลายเป็น "...com//api/requests" ซึ่ง 404)
const API_BASE_URL = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');

// ไอคอนเมนูซ้าย: ใช้ SVG เส้น (stroke) แทนตัวอักษร Unicode (▦ ◒) เพื่อให้ขนาด/น้ำหนักเส้นสม่ำเสมอกันทุกอัน
function IconRequests() {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="3" width="12" height="14" rx="2" />
      <path d="M7.5 3V2.6a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V3" />
      <path d="M7 9.5h6M7 12.5h6M7 15.5h3" />
    </svg>
  );
}

function IconReports() {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3.5 16.5V9" />
      <path d="M9.5 16.5V3" />
      <path d="M15.5 16.5v-6" />
      <path d="M3 16.5h14" />
    </svg>
  );
}

function IconSuppliers() {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 5.5h9v8H2z" />
      <path d="M11 8.5h3.5l3 3v2H11" />
      <circle cx="5.5" cy="14.5" r="1.5" />
      <circle cx="14.5" cy="14.5" r="1.5" />
    </svg>
  );
}

// ลำดับสถานะที่ต้องแสดง "รับเรื่อง" มาก่อนเสมอ ใช้ทั้งจัดเรียงก่อนแบ่งหน้าและจัดกลุ่มในตาราง
// เพื่อไม่ให้การแบ่งหน้าตัดกลุ่มสถานะเดียวกันขาดออกจากกันแบบสุ่มตามวันที่
const STATUS_ORDER = ['รับเรื่อง', 'รอดำเนินการ', 'รอจัดคิวช่าง', 'กำลังดำเนินการ', 'รอลูกค้าสรุปงาน', 'รอส่งสื่อตามวันที่ลูกค้ากำหนด', 'รออะไหล่', 'เสนอราคา', 'เรียบร้อยปกติ', 'ยกเลิก'];
const statusRank = (status) => {
  const index = STATUS_ORDER.indexOf(status);
  return index === -1 ? STATUS_ORDER.length : index;
};

const emptyRequest = {
  ref: '',
  customer: '',
  source: 'ไลน์',
  receivedAt: '',
  ticket: '',
  location: '',
  site: '',
  contact: '',
  phone: '',
  description: '',
  image: '',
  ma: '',
  jobType: 'แนะนำ',
  status: 'รับเรื่อง',
  assignee: '',
  appointment: '',
  appointmentEnd: '',
  action: '',
  result: '',
  equipment: '',
  completedAt: '',
  map: '',
  vehicle: '',
  notes: '',
  file: '',
};

const formatDate = (value) => value ? new Intl.DateTimeFormat('th-TH-u-ca-gregory', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' }).format(new Date(value)) : '-';

// input type="datetime-local" ต้องการ "YYYY-MM-DDTHH:mm" แบบเวลาท้องถิ่น ไม่ใช่ UTC
// toISOString() คืนเวลา UTC เสมอ ถ้าใช้ตรงๆ เวลาที่ขึ้นในฟอร์มจะเพี้ยนไปตาม timezone offset (เช่น ไทย +7 ชม.)
//
// เดิมใช้ date.getHours()/getFullYear() ฯลฯ ซึ่งอ่านค่าตาม timezone ของเครื่อง/เบราว์เซอร์ผู้ใช้เอง
// ถ้าเครื่องไม่ได้ตั้งเป็นเวลาไทย ฟอร์มแก้ไขจะโชว์เวลาผิดตั้งแต่เปิดขึ้นมา (ก่อนจะกดบันทึกซ้ำอีกที)
// ต้องดึงเป็นเวลาไทย (Asia/Bangkok) ตรงๆ เสมอ ไม่พึ่ง timezone ของเครื่องที่รันอยู่
const toDateTimeLocalValue = (value) => {
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(date).reduce((acc, part) => {
    acc[part.type] = part.value;
    return acc;
  }, {});
  const hour = parts.hour === '24' ? '00' : parts.hour;
  return `${parts.year}-${parts.month}-${parts.day}T${hour}:${parts.minute}`;
};

// formatter ตัวเดียวใช้ร่วมกัน: สร้างใหม่ทุกแถวกับงาน 6,000+ แถว ช้าเกือบ 1 วินาทีต่อการกรอง
const bangkokDateFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' });

// "YYYY-MM-DD" แบบ en-CA ตัดเอา 7 ตัวแรกได้ "YYYY-MM"
const monthKeyFromValue = (value) => (value ? bangkokDateFormatter.format(new Date(value)).slice(0, 7) : '');

// ค่าที่เก็บเป็น UTC ISO string การตัด 10 ตัวแรกตรงๆ จะได้วันที่ตาม UTC ไม่ใช่ตามเวลาไทย
// ทำให้ตัวกรองช่วงวันที่พลาดงานที่รับแจ้ง/เสร็จช่วงเที่ยงคืน-ตี 6 ของไทย (ซึ่ง UTC ยังเป็นวันก่อนหน้า)
const toBangkokDateKey = (value) => (value ? bangkokDateFormatter.format(new Date(value)) : '');

// "รอเสนอราคา" (ชื่อเก่า) เปลี่ยนเป็น "เสนอราคา" รวมให้เหลือชื่อเดียวเพื่อไม่ให้งานกระจายเป็นสองกลุ่ม
const STATUS_ALIASES = { 'รอเสนอราคา': 'เสนอราคา' };

const normalizeRequest = (item = {}) => {
  const nextItem = { ...emptyRequest, ...item };
  delete nextItem.priority;
  if (STATUS_ALIASES[nextItem.status]) {
    nextItem.status = STATUS_ALIASES[nextItem.status];
  }
  return nextItem;
};

const readRequests = async (month = '') => {
  try {
    const query = month ? `?month=${encodeURIComponent(month)}` : '';
    const response = await fetch(`${API_BASE_URL}/api/requests${query}`);
    if (!response.ok) {
      throw new Error('Failed to fetch requests');
    }
    const data = await response.json();
    return Array.isArray(data) ? data.map(normalizeRequest) : [];
  } catch {
    return [];
  }
};

const readMaxTicketNumber = async () => {
  try {
    const response = await fetch(`${API_BASE_URL}/api/requests/max-ticket`);
    if (!response.ok) return 0;
    const data = await response.json();
    return Number(data?.maxNumber) || 0;
  } catch {
    return 0;
  }
};

const buildTrackingPrefix = (customer = '') => {
  // ตัวอักษรอังกฤษเท่านั้น: ชื่อไทยที่มีเลขปน (เช่น "ทดสอบระบบ02") จะได้เลขที่งานเป็นตัวเลขล้วน
  // ซึ่ง /^\D+(\d{1,6})$/ ด้านล่างจับเลขวิ่งไม่ได้ ทำให้เลขซ้ำ/ถอยหลัง
  const cleaned = String(customer || '').replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase();
  return cleaned || 'REQ';
};

// เลขวิ่งท้ายรันต่อเนื่องกันทั้งระบบ (ไม่ใช่แยกนับใหม่ต่อลูกค้าแต่ละราย) ให้ตรงกับข้อมูลเก่าที่มีอยู่จริง
// เช่น RIC000010 -> VES000011 -> WOR000012 แม้เปลี่ยนลูกค้าตัวเลขก็ยังนับต่อ ไม่ย้อนกลับไป 000001
// ไม่นับเลขที่ไม่มีตัวอักษรนำหน้า (เช่น "100004725") เพราะเป็นข้อมูลเพี้ยนที่หลุดเข้ามาก่อนหน้านี้ ไม่ใช่เลขรันจริง
const generateTrackingNumber = (customer, existingRequests = [], minBaseNumber = 0) => {
  const prefix = buildTrackingPrefix(customer);
  const numbers = existingRequests
    .map((item) => item.ticket)
    .filter((value) => typeof value === 'string')
    .map((value) => value.match(/^\D+(\d{1,6})$/))
    .filter(Boolean)
    .map((match) => Number.parseInt(match[1], 10));

  const maxExisting = numbers.length ? Math.max(...numbers) : 0;
  const next = Math.max(maxExisting, minBaseNumber) + 1;
  return `${prefix}${String(next).padStart(6, '0')}`;
};

const pdfDetailFields = [
  ['customer', 'ลูกค้า'], ['ref', 'Ref.'], ['source', 'แหล่งที่มา'],
  ['receivedAt', 'วันเวลาที่รับแจ้ง'], ['ticket', 'เลขที่ติดตามงาน'], ['location', 'สถานที่/สาขา'],
  ['site', 'สถานที่ตั้ง'], ['contact', 'ผู้ติดต่อ'], ['phone', 'เบอร์ติดต่อ'], ['description', 'ข้อมูลการรับแจ้ง'],
  ['image', 'รูปภาพที่แจ้ง'], ['ma', 'MA'], ['jobType', 'ลักษณะงาน'], ['status', 'สถานะงาน'],
  ['assignee', 'ผู้ดำเนินการ'], ['appointment', 'วันนัดหมาย เวลาเริ่มต้น'], ['appointmentEnd', 'วันนัดหมาย เวลาสิ้นสุด'],
  ['action', 'รายละเอียดการดำเนินการ'], ['result', 'ผลการดำเนินการ'], ['equipment', 'เกี่ยวกับอุปกรณ์'],
  ['completedImage', 'รูปภาพที่ดำเนินการเสร็จแล้ว'], ['completedAt', 'วันเวลาเสร็จ'], ['map', 'MAP'],
  ['vehicle', 'ทะเบียนรถ'], ['notes', 'หมายเหตุ'], ['file', 'ไฟล์'],
];

const pdfValue = (key, value) => ['receivedAt', 'appointment', 'appointmentEnd', 'completedAt'].includes(key)
  ? new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok' }).format(new Date(value))
  : String(value);

const printPdf = async (title, exportItems = []) => {
  if (!exportItems.length) {
    await Swal.fire({
      icon: 'info',
      title: 'ไม่มีข้อมูลสำหรับส่งออก',
      text: 'ไม่พบรายการตามเงื่อนไขที่เลือก',
      confirmButtonText: 'ปิด',
      confirmButtonColor: '#5b5ce2',
    });
    return;
  }

  try {
    const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
    const pageWidth = 210;
    const pageHeight = 297;

    for (let itemIndex = 0; itemIndex < exportItems.length; itemIndex++) {
      const item = exportItems[itemIndex];
      if (itemIndex > 0) pdf.addPage();
      const canvas = document.createElement('canvas');
      canvas.width = 1240;
      canvas.height = 1754;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('ไม่สามารถสร้างพื้นที่วาด PDF ได้');
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = '#f6f7ff';
      context.roundRect(55, 45, 1130, 120, 24);
      context.fill();
      context.fillStyle = '#172033';
      context.font = '700 34px Arial, sans-serif';
      context.fillText(title, 82, 92);
      context.fillStyle = '#667085';
      context.font = '18px Arial, sans-serif';
      context.fillText(`รายการ ${itemIndex + 1} / ${exportItems.length}`, 82, 133);
      context.strokeStyle = '#dfe3ee';
      context.lineWidth = 2;
      context.roundRect(55, 195, 1130, 1500, 24);
      context.stroke();
      context.fillStyle = '#172033';
      context.font = '700 25px Arial, sans-serif';
      context.fillText(`${item.status || '-'}   ${item.ref || ''}`, 88, 252);
      let y = 305;
      const drawWrapped = (text, x, maxWidth) => {
        const words = String(text || '-').split('');
        let line = '';
        const lines = [];
        words.forEach((char) => {
          const next = line + char;
          if (context.measureText(next).width > maxWidth && line) {
            lines.push(line);
            line = char;
          } else line = next;
        });
        if (line) lines.push(line);
        lines.forEach((lineText) => {
          context.fillText(lineText, x, y);
          y += 27;
        });
      };

      // Draw fields with special handling for images
      pdfDetailFields.forEach(([key, label]) => {
        if (!item[key]) return;
        if (['image', 'completedImage'].includes(key)) return; // Skip images for now, handle separately
        context.fillStyle = '#778196';
        context.font = '17px Arial, sans-serif';
        context.fillText(label, 88, y);
        y += 25;
        context.fillStyle = '#172033';
        context.font = '20px Arial, sans-serif';
        drawWrapped(pdfValue(key, item[key]), 88, 1060);
        y += 14;
      });

      // Load and add images if they exist
      const loadImage = (src) => new Promise((resolve) => {
        const img = new Image();
        img.src = src;
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.crossOrigin = 'anonymous';
      });

      // หลายรูปต่อช่อง: วางเป็นตาราง 3 รูปต่อแถว (ช่องละ 300x225 รักษาสัดส่วนรูป)
      const drawImageGroup = async (title, urls) => {
        if (!urls.length) return;
        context.fillStyle = '#778196';
        context.font = '17px Arial, sans-serif';
        context.fillText(`${title} (${urls.length} รูป)`, 88, y);
        y += 25;
        const cellW = 300;
        const cellH = 225;
        const gap = 20;
        const imgs = await Promise.all(urls.map((url) => loadImage(url)));
        imgs.filter(Boolean).forEach((img, index) => {
          const col = index % 3;
          if (index > 0 && col === 0) y += cellH + gap;
          const scale = Math.min(cellW / img.width, cellH / img.height);
          context.drawImage(img, 88 + col * (cellW + gap), y, img.width * scale, img.height * scale);
        });
        if (imgs.some(Boolean)) y += cellH + gap;
      };

      const openImages = splitImages(item.image).filter(isViewableImageUrl);
      const doneImages = splitImages(item.completedImage).filter(isViewableImageUrl);
      if (openImages.length || doneImages.length) {
        y += 20;
        await drawImageGroup('รูปภาพที่แจ้ง', openImages);
        await drawImageGroup('รูปภาพที่ดำเนินการเสร็จแล้ว', doneImages);
      }

      pdf.addImage(canvas.toDataURL('image/jpeg', 0.94), 'JPEG', 0, 0, pageWidth, pageHeight);
    }
    pdf.save(`${title.replace(/[\\/:*?"<>|]/g, '-').trim()}.pdf`);
  } catch (error) {
    await Swal.fire({
      icon: 'error',
      title: 'ส่งออก PDF ไม่สำเร็จ',
      text: error instanceof Error ? error.message : 'ไม่สามารถสร้างไฟล์ PDF ได้',
      confirmButtonText: 'ปิด',
      confirmButtonColor: '#5b5ce2',
    });
  }
};

function App() {
  const [requests, setRequests] = useState([]);
  const [view, setView] = useState('requests');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [theme, setTheme] = useState(loadTheme);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // ลากเลือกสีจะยิงเปลี่ยนค่าหลายสิบครั้งต่อวินาที เปลี่ยนสีบนจอทันที แต่บันทึกลงเบราว์เซอร์
  // ตอนหยุดลากแล้ว (ถ้ามีรูปพื้นหลัง การเขียนทุกครั้งหนักหลายร้อย KB)
  const themeSaveTimer = useRef(null);
  // ยุบ SSE events ที่มาเป็นชุด (ข้อความแจ้งงาน + รูปตามมาอีกหลายใบ) ให้ดึงข้อมูลรอบเดียวตอนจบชุด
  const requestsRefreshTimer = useRef(null);
  // คืน false ถ้าเก็บลงเบราว์เซอร์ไม่ได้ (เช่นรูปพื้นหลังใหญ่เกิน) จะไม่เปลี่ยนธีม
  const updateTheme = (changes) => {
    const next = { ...theme, ...changes };
    clearTimeout(themeSaveTimer.current);
    if ('backgroundImage' in changes) {
      // รูปต้องบันทึกทันที จะได้รู้ว่าใหญ่เกินที่เก็บไหม
      if (!saveTheme(next)) return false;
    } else {
      themeSaveTimer.current = setTimeout(() => saveTheme(next), 400);
    }
    setTheme(next);
    return true;
  };
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [status, setStatus] = useState('ทั้งหมด');
  const [selectedMonth, setSelectedMonth] = useState(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit' }).format(new Date()));
  const selectedMonthRef = useRef(selectedMonth);
  useEffect(() => {
    selectedMonthRef.current = selectedMonth;
  }, [selectedMonth]);
  const maxTicketRef = useRef(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [filterOpen, setFilterOpen] = useState(false);
  const [advancedFilters, setAdvancedFilters] = useState({});
  const [editing, setEditing] = useState(null);
  const [selectedRequest, setSelectedRequest] = useState(null);
  // เก็บสำเนาล่าสุดของงานที่เปิดดูไว้ ให้ฟังก์ชัน SSE (ผูกตอน mount ครั้งเดียว) อ่านค่าใหม่ได้เสมอ
  const selectedRequestRef = useRef(null);
  useEffect(() => {
    selectedRequestRef.current = selectedRequest;
  }, [selectedRequest]);
  // จำตำแหน่งเลื่อนหน้าจอ + งานที่พึ่งเปิดดู ไว้ตอนกดแก้ไข/ดูรายละเอียด
  // เพื่อให้กด "ย้อนกลับ" แล้วกลับมาที่เดิมโดยไม่ต้องเลื่อนหาใหม่
  const listScrollRef = useRef(0);
  const [lastVisitedId, setLastVisitedId] = useState(null);
  const leaveList = (id) => {
    listScrollRef.current = window.scrollY;
    setLastVisitedId(id || null);
  };
  const [toast, setToast] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    readMaxTicketNumber().then((num) => {
      if (num > maxTicketRef.current) maxTicketRef.current = num;
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadRequests = async () => {
      setIsLoading(true);
      setError('');
      try {
        const nextRequests = await readRequests(selectedMonth);
        if (!cancelled) setRequests(nextRequests);
      } catch {
        if (!cancelled) setError('ไม่สามารถโหลดข้อมูลได้');
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };
    loadRequests();
    return () => {
      cancelled = true;
    };
  }, [selectedMonth]);

  // งานที่แจ้งเข้ามาผ่านกลุ่ม LINE แล้วแนบรูปมาหลายรูป รอให้เลือกว่าจะใช้รูปไหน
  const [linePending, setLinePending] = useState([]);
  const [linePendingOpen, setLinePendingOpen] = useState(false);
  // เปิดจากสัญลักษณ์ที่แถวของงาน = โชว์เฉพาะงานนั้น, เปิดจากปุ่มด้านบน (null) = โชว์ทุกงาน
  const [linePendingRequestId, setLinePendingRequestId] = useState(null);
  const pendingImageIds = useMemo(() => new Set(linePending.map((item) => item.request_id)), [linePending]);

  // "แจ้งปิดงาน" ที่ลูกค้า+สถานที่ซ้ำกันหลายงาน รอเลือกว่าจะปิดงานไหน
  const [linePendingCloses, setLinePendingCloses] = useState([]);
  const [linePendingClosesOpen, setLinePendingClosesOpen] = useState(false);
  const [linePendingCloseRequestId, setLinePendingCloseRequestId] = useState(null);
  const pendingCloseIds = useMemo(
    () => new Set(linePendingCloses.flatMap((item) => item.candidates.map((job) => job.id))),
    [linePendingCloses],
  );

  // ข้อความแจ้งปิดงานที่เขียนไม่ตรงแพทเทิร์น (ไม่มีเลขงาน/ลูกค้าไม่ตรง) แยกปุ่มแจ้งเตือนต่างหาก
  const [linePendingClosesFuzzyOnly, setLinePendingClosesFuzzyOnly] = useState(false);
  const fuzzyCloses = linePendingCloses.filter((item) => item.fields?.fuzzy);
  const normalCloses = linePendingCloses.filter((item) => !item.fields?.fuzzy);
  const seenFuzzyCloseIds = useRef(null);

  const refreshLineQueues = async () => {
    if (!API_BASE_URL) return;
    try {
      const [imagesResponse, closesResponse] = await Promise.all([
        fetch(`${API_BASE_URL}/api/line/pending-images`),
        fetch(`${API_BASE_URL}/api/line/pending-closes`),
      ]);
      if (imagesResponse.ok) setLinePending(await imagesResponse.json());
      if (closesResponse.ok) {
        const closes = await closesResponse.json();
        const fuzzyIds = closes.filter((item) => item.fields?.fuzzy).map((item) => item.id);
        // เด้งแจ้งเตือนเฉพาะรายการใหม่ที่เพิ่งเข้ามา (ตอนเปิดหน้าครั้งแรกไม่ต้องเด้ง ปุ่มด้านบนบอกอยู่แล้ว)
        if (seenFuzzyCloseIds.current && fuzzyIds.some((id) => !seenFuzzyCloseIds.current.has(id))) {
          setToast('⚠️ มีคนแจ้งปิดงานมาใน LINE แต่ไม่ตรงแพทเทิร์น กดปุ่มสีส้มด้านบนเพื่อตรวจสอบ');
          setTimeout(() => setToast(''), 8000);
        }
        seenFuzzyCloseIds.current = new Set(fuzzyIds);
        setLinePendingCloses(closes);
      }
    } catch {
      // เงียบไว้ ไม่ต้องรบกวนผู้ใช้ด้วย error ของการโพลระยะสั้นแบบนี้ รอบถัดไปค่อยลองใหม่
    }
  };

  useEffect(() => {
    refreshLineQueues();
    const interval = setInterval(refreshLineQueues, 20000);
    return () => clearInterval(interval);
  }, []);

  // เปิด/ปิด/ย้ายงานผ่าน LINE หรือจากเครื่องอื่น หน้าจอที่เปิดทิ้งไว้จะอัปเดตเองอัตโนมัติ
  // เช็ค version จากเซิร์ฟเวอร์ทุก 4 วินาที (เฉพาะตอนเปิดแท็บอยู่) ถ้าไม่รองรับ /api/version จะ fallback ไปใช้ SSE
  useEffect(() => {
    if (!API_BASE_URL) return undefined;
    let cancelled = false;
    let lastVersion = null;
    let fallbackSource = null;

    const refreshFromServer = () => {
      clearTimeout(requestsRefreshTimer.current);
      requestsRefreshTimer.current = setTimeout(async () => {
        const nextRequests = await readRequests(selectedMonthRef.current);
        setRequests(nextRequests);
        const opened = selectedRequestRef.current;
        if (opened) {
          const fresh = nextRequests.find((item) => item.id === opened.id);
          if (fresh) setSelectedRequest(fresh);
        }
        refreshLineQueues();
      }, 300);
    };

    const startSseFallback = () => {
      if (fallbackSource || cancelled) return;
      fallbackSource = new EventSource(`${API_BASE_URL}/api/events`);
      fallbackSource.addEventListener('requests-changed', refreshFromServer);
      let isFirstOpen = true;
      fallbackSource.onopen = () => {
        if (isFirstOpen) {
          isFirstOpen = false;
          return;
        }
        refreshFromServer();
      };
    };

    const checkVersion = async () => {
      if (cancelled || fallbackSource || document.visibilityState === 'hidden') return;
      try {
        const res = await fetch(`${API_BASE_URL}/api/version`, { cache: 'no-store' });
        if (res.status === 404) {
          startSseFallback();
          return;
        }
        if (!res.ok) return;
        const { version } = await res.json();
        if (lastVersion === null) {
          lastVersion = version;
        } else if (version !== lastVersion) {
          lastVersion = version;
          refreshFromServer();
        }
      } catch {
        // เงียบไว้ รอรอบถัดไป
      }
    };

    checkVersion();
    const interval = setInterval(checkVersion, 4000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') checkVersion();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', checkVersion);

    return () => {
      cancelled = true;
      clearInterval(interval);
      clearTimeout(requestsRefreshTimer.current);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', checkVersion);
      if (fallbackSource) fallbackSource.close();
    };
  }, []);

  const handleChooseLineClose = async (pendingId, requestId, jobType) => {
    await fetch(`${API_BASE_URL}/api/line/pending-closes/${pendingId}/choose`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId, jobType }),
    });
    setLinePendingCloses((prev) => prev.filter((item) => item.id !== pendingId));
    if (linePendingCloseRequestId) setLinePendingClosesOpen(false);
    // เลือกปิดแล้วถ้ามีรูปหลายรูป จะกลายเป็นรายการรอเลือกรูป ต้องดึงใหม่
    await refreshLineQueues();
    setRequests(await readRequests(selectedMonthRef.current));
  };

  // ระบบเดางานผิด/หาไม่เจอ: พิมพ์เลขงานเอง คืนข้อความ error ถ้าปิดไม่สำเร็จ (ให้หน้าต่างแสดง)
  const handleChooseLineCloseByTicket = async (pendingId, ticket, jobType) => {
    const response = await fetch(`${API_BASE_URL}/api/line/pending-closes/${pendingId}/choose`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket, jobType }),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      return body.message || 'ปิดงานไม่สำเร็จ';
    }
    setLinePendingCloses((prev) => prev.filter((item) => item.id !== pendingId));
    if (linePendingCloseRequestId) setLinePendingClosesOpen(false);
    await refreshLineQueues();
    setRequests(await readRequests(selectedMonthRef.current));
    return null;
  };

  const handleCreateAndCloseLine = async (pendingId, jobType, customer, location) => {
    const response = await fetch(`${API_BASE_URL}/api/line/pending-closes/${pendingId}/choose`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ createNew: true, jobType, customer, location }),
    });
    if (!response.ok) return;
    setLinePendingCloses((prev) => prev.filter((item) => item.id !== pendingId));
    if (linePendingCloseRequestId) setLinePendingClosesOpen(false);
    await refreshLineQueues();
    setRequests(await readRequests(selectedMonthRef.current));
  };

  const handleDismissLineClose = async (pendingId) => {
    await fetch(`${API_BASE_URL}/api/line/pending-closes/${pendingId}`, { method: 'DELETE' });
    setLinePendingCloses((prev) => prev.filter((item) => item.id !== pendingId));
    if (linePendingCloseRequestId) setLinePendingClosesOpen(false);
  };

  const handleChooseLineImage = async (pendingId, url) => {
    await fetch(`${API_BASE_URL}/api/line/pending-images/${pendingId}/choose`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    setLinePending((prev) => prev.filter((item) => item.id !== pendingId));
    if (linePendingRequestId) setLinePendingOpen(false);
    setRequests(await readRequests(selectedMonthRef.current));
  };

  const handleSkipLineImage = async (pendingId) => {
    await fetch(`${API_BASE_URL}/api/line/pending-images/${pendingId}`, { method: 'DELETE' });
    setLinePending((prev) => prev.filter((item) => item.id !== pendingId));
    if (linePendingRequestId) setLinePendingOpen(false);
  };

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query), 250);
    return () => clearTimeout(timer);
  }, [query]);

  const filtered = useMemo(() => {
    const q = debouncedQuery.trim().toLowerCase();
    const advancedEntries = Object.entries(advancedFilters).filter(([key, value]) => {
      if (filterDateFields.includes(key)) return value && (value.from || value.to);
      return Array.isArray(value) ? value.length : value;
    });
    return requests
      .filter((item) => {
        if (q) {
          const haystack = [
            item.customer,
            item.ticket,
            item.location,
            item.description,
            item.status,
            item.assignee,
            item.ref,
          ].join(' ').toLowerCase();
          if (!haystack.includes(q)) return false;
        }
        if (status !== 'ทั้งหมด' && item.status !== status) return false;
        if (selectedMonth && item.receivedAt && monthKeyFromValue(item.receivedAt) !== selectedMonth) return false;
        for (const [key, value] of advancedEntries) {
          if (filterDateFields.includes(key)) {
            const itemDate = toBangkokDateKey(item[key]);
            if (value.from && (!itemDate || itemDate < value.from)) return false;
            if (value.to && (!itemDate || itemDate > value.to)) return false;
            continue;
          }
          const selectedValues = Array.isArray(value) ? value : [value];
          if (!selectedValues.includes(String(item[key] || ''))) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const rankDiff = statusRank(a.status) - statusRank(b.status);
        if (rankDiff !== 0) return rankDiff;
        return (b.receivedAt ? Date.parse(b.receivedAt) : 0) - (a.receivedAt ? Date.parse(a.receivedAt) : 0);
      });
  }, [requests, debouncedQuery, status, advancedFilters, selectedMonth]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));

  useEffect(() => {
    setPage(1);
  }, [debouncedQuery, status, selectedMonth, advancedFilters]);

  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  const paginatedFiltered = useMemo(
    () => filtered.slice((page - 1) * pageSize, page * pageSize),
    [filtered, page, pageSize],
  );

  // untouchedKeys: ฟิลด์ที่ผู้ใช้ไม่ได้แก้ในฟอร์ม จะไม่ส่งไปทับ (เช่นรูปที่ LINE เพิ่งแนบเข้างานระหว่างเปิดฟอร์มค้างไว้
  // ถ้าส่งค่าเก่าที่ว่างกลับไป รูปใหม่จะหาย)
  const persist = async (requestItem, untouchedKeys = []) => {
    const normalized = normalizeRequest(requestItem);
    const isUpdate = Boolean(normalized.id);
    const endpoint = isUpdate ? `${API_BASE_URL}/api/requests/${normalized.id}` : `${API_BASE_URL}/api/requests`;
    const method = isUpdate ? 'PUT' : 'POST';

    try {
      const response = await fetch(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.fromEntries(Object.entries(normalized).filter(([key]) => !untouchedKeys.includes(key)))),
      });

      if (!response.ok) {
        const details = await response.json().catch(() => null);
        throw new Error(details?.message || 'API save failed');
      }

      const saved = normalizeRequest(await response.json());
      const updated = isUpdate
        ? requests.map((item) => item.id === saved.id ? saved : item)
        : [...requests, saved];

      setRequests(updated);
      return updated;
    } catch (error) {
      throw error;
    }
  };

  const saveRequest = async (request, untouchedKeys = []) => {
    const normalized = normalizeRequest({ ...request });
    const isExisting = Boolean(normalized.id);

    if (!isExisting) {
      normalized.receivedAt = new Date().toISOString();
    }

    const nextTicket = normalized.ticket && normalized.ticket.trim()
      ? normalized.ticket.trim()
      : generateTrackingNumber(normalized.customer, requests, maxTicketRef.current);
    normalized.ticket = nextTicket;
    const ticketMatch = nextTicket.match(/^\D+(\d{1,6})$/);
    if (ticketMatch) {
      const ticketNum = Number.parseInt(ticketMatch[1], 10);
      if (ticketNum > maxTicketRef.current) maxTicketRef.current = ticketNum;
    }

    try {
      const saved = await persist(normalized, untouchedKeys);
      setRequests(saved);
      setEditing(null);
      await Swal.fire({
        icon: 'success',
        title: isExisting ? 'บันทึกการแก้ไขแล้ว' : 'เพิ่มงานใหม่แล้ว',
        text: `เลขติดตาม ${normalized.ticket}`,
        confirmButtonText: 'ตกลง',
        confirmButtonColor: '#ef765e',
        timer: 2200,
        timerProgressBar: true,
      });
    } catch (error) {
      await Swal.fire({
        icon: 'error',
        title: 'บันทึกไม่สำเร็จ',
        text: error instanceof Error ? error.message : 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้',
        confirmButtonText: 'ปิด',
        confirmButtonColor: '#ef765e',
      });
    }
  };

  const handleDeleteRequest = async (requestId) => {
    if (!requestId) return;
    const confirmation = await Swal.fire({
      icon: 'warning',
      title: 'ยืนยันการลบงาน',
      text: 'ข้อมูลนี้จะถูกลบออกจากระบบและไม่สามารถกู้คืนได้',
      showCancelButton: true,
      confirmButtonText: 'ลบงาน',
      cancelButtonText: 'ยกเลิก',
      confirmButtonColor: '#dc5b56',
      cancelButtonColor: '#8b9aa1',
      reverseButtons: true,
    });
    if (!confirmation.isConfirmed) return;

    try {
      const response = await fetch(`${API_BASE_URL}/api/requests/${requestId}`, { method: 'DELETE' });
      if (!response.ok) {
        throw new Error('Delete failed');
      }

      const next = requests.filter((item) => item.id !== requestId);
      setRequests(next);
      setSelectedRequest(null);
      setEditing(null);
      await Swal.fire({
        icon: 'success',
        title: 'ลบงานแล้ว',
        confirmButtonText: 'ตกลง',
        confirmButtonColor: '#ef765e',
        timer: 1800,
        timerProgressBar: true,
      });
    } catch {
      setError('ลบงานไม่สำเร็จ');
      await Swal.fire({
        icon: 'error',
        title: 'ลบงานไม่สำเร็จ',
        text: 'กรุณาตรวจสอบการเชื่อมต่อเซิร์ฟเวอร์แล้วลองใหม่',
        confirmButtonText: 'ปิด',
        confirmButtonColor: '#ef765e',
      });
    }
  };

  const exportCsv = () => {
    const headers = ['ลูกค้า', 'Ref.', 'ช่องทาง', 'วันเวลารับแจ้ง', 'เลขติดตาม', 'สถานที่', 'ผู้ติดต่อ', 'รายละเอียด', 'ลักษณะงาน', 'สถานะ', 'ผู้ดำเนินการ', 'วันเวลานัดหมาย', 'วันเวลาเสร็จ', 'การดำเนินการ', 'หมายเหตุ'];
    const keys = ['customer', 'ref', 'source', 'receivedAt', 'ticket', 'location', 'contact', 'description', 'jobType', 'status', 'assignee', 'appointment', 'completedAt', 'action', 'notes'];
    const csv = '\ufeff' + [headers, ...requests.map((row) => keys.map((key) => row[key] || ''))]
      .map((row) => row.map((value) => `"${String(value).replaceAll('"', '""')}"`).join(','))
      .join('\n');

    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    link.download = `service-desk-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  return (
    <div className="app-shell">
      <aside className={`sidebar${sidebarCollapsed ? ' collapsed' : ''}`}>
        <div className="brand">
          <img className="brand-mark" src="/robot.webp" alt="Service Desk" />
          <div className="brand-text">
            <strong>Service Desk </strong>
            <small></small>
          </div>
          <button
            type="button"
            className="sidebar-toggle"
            onClick={() => setSidebarCollapsed((current) => !current)}
            aria-label={sidebarCollapsed ? 'ขยายเมนู' : 'ย่อเมนู'}
            title={sidebarCollapsed ? 'ขยายเมนู' : 'ย่อเมนู'}
          >
            ‹
          </button>
        </div>
        <div className="sidebar-mascot">
          <Mascot
            directions="/mascots/crt-directions.webp"
            reactions="/mascots/crt-reactions.webp"
            size={72}
            label="โรบอท Service Desk"
          />
        </div>
        <nav className="side-nav">
          <button className={`nav-item ${view === 'requests' ? 'active' : ''}`} onClick={() => setView('requests')} title="งานแจ้งบริการ">
            <span className="nav-icon"><IconRequests /></span> <span className="nav-label">งานแจ้งบริการ</span>
          </button>
          <button className={`nav-item ${view === 'reports' ? 'active' : ''}`} onClick={() => setView('reports')} title="รายงานและสถิติ ประจำวัน">
            <span className="nav-icon"><IconReports /></span> <span className="nav-label">รายงานและสถิติ ประจำวัน</span>
          </button>
          <button className={`nav-item ${view === 'weekly' ? 'active' : ''}`} onClick={() => setView('weekly')} title="สรุปรายสัปดาห์ (Top 10)">
            <span className="nav-icon"><IconReports /></span> <span className="nav-label">สรุปรายสัปดาห์</span>
          </button>
          <button className={`nav-item ${view === 'suppliers' ? 'active' : ''}`} onClick={() => setView('suppliers')} title="ติดตามงานซัพ">
            <span className="nav-icon"><IconSuppliers /></span> <span className="nav-label">ติดตามงานซัพ</span>
          </button>
        </nav>
        <div className="side-foot">
          <div className="status-dot" />
          <div className="side-foot-text">
            <strong></strong>
            <small></small>
          </div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="top-actions">
            {linePending.length > 0 && (
              <button type="button" className="secondary-btn" onClick={() => { setLinePendingRequestId(null); setLinePendingOpen(true); }}>
                🔔 เลือกรูปจาก LINE ({linePending.length})
              </button>
            )}
            {fuzzyCloses.length > 0 && (
              <button
                type="button"
                className="secondary-btn"
                style={{ background: '#fff4e5', borderColor: '#f0a43a', color: '#9a5a00' }}
                onClick={() => { setLinePendingCloseRequestId(null); setLinePendingClosesFuzzyOnly(true); setLinePendingClosesOpen(true); }}
              >
                ⚠️ แจ้งปิดงานไม่ตรงแพทเทิร์น ({fuzzyCloses.length})
              </button>
            )}
            {normalCloses.length > 0 && (
              <button type="button" className="secondary-btn" onClick={() => { setLinePendingCloseRequestId(null); setLinePendingClosesFuzzyOnly(false); setLinePendingClosesOpen(true); }}>
                🔔 เลือกงานที่จะปิดจาก LINE ({normalCloses.length})
              </button>
            )}
            <span>{requests.length} รายการ</span>
            {view !== 'reports' && (
              <button type="button" className="secondary-btn" onClick={() => setSettingsOpen(true)}>⚙ ตั้งค่า</button>
            )}
          </div>
        </header>

        <style>{buildThemeCss(theme)}</style>
        {settingsOpen && view !== 'reports' && (
          <SettingsPanel theme={theme} onChange={updateTheme} onClose={() => setSettingsOpen(false)} />
        )}

        {linePendingOpen && (
          <LinePendingImages
            items={linePendingRequestId ? linePending.filter((item) => item.request_id === linePendingRequestId) : linePending}
            onChoose={handleChooseLineImage}
            onSkip={handleSkipLineImage}
            onClose={() => setLinePendingOpen(false)}
          />
        )}

        {linePendingClosesOpen && (
          <LinePendingCloses
            items={linePendingCloseRequestId
              ? linePendingCloses.filter((item) => item.candidates.some((job) => job.id === linePendingCloseRequestId))
              : (linePendingClosesFuzzyOnly ? fuzzyCloses : normalCloses)}
            onChoose={handleChooseLineClose}
            onChooseTicket={handleChooseLineCloseByTicket}
            onCreateAndClose={handleCreateAndCloseLine}
            onDismiss={handleDismissLineClose}
            onClose={() => setLinePendingClosesOpen(false)}
          />
        )}

        {view === 'requests' ? (
          editing ? (
            <RequestEditor
              request={editing}
              requests={requests}
              onClose={() => setEditing(null)}
              onSave={saveRequest}
              onDelete={async () => {
                await handleDeleteRequest(editing.id);
                setEditing(null);
              }}
            />
          ) : (
            <div className={`requests-split${selectedRequest ? ' has-detail' : ''}`}>
              <div className="requests-split-list">
                <RequestsView
                  pendingImageIds={pendingImageIds}
                  onOpenPendingImages={(requestId) => { setLinePendingRequestId(requestId); setLinePendingOpen(true); }}
                  pendingCloseIds={pendingCloseIds}
                  onOpenPendingCloses={(requestId) => { setLinePendingCloseRequestId(requestId); setLinePendingClosesOpen(true); }}
                  compact={Boolean(selectedRequest)}
                  selectedId={selectedRequest?.id}
                  onView={(request) => setSelectedRequest(request)}
                  scrollRestoreRef={listScrollRef}
                  highlightId={lastVisitedId}
                  onHighlightExpire={() => setLastVisitedId(null)}
                  requests={requests}
                  filtered={filtered}
                  pageItems={paginatedFiltered}
                  query={query}
                  setQuery={setQuery}
                  status={status}
                  setStatus={setStatus}
                  selectedMonth={selectedMonth}
                  setSelectedMonth={setSelectedMonth}
                  page={page}
                  setPage={setPage}
                  totalPages={totalPages}
                  pageSize={pageSize}
                  setPageSize={setPageSize}
                  filterOpen={filterOpen}
                  setFilterOpen={setFilterOpen}
                  advancedFilters={advancedFilters}
                  setAdvancedFilters={setAdvancedFilters}
                  onAdd={() => { leaveList(null); setEditing({ ...emptyRequest }); }}
                  onEdit={(request) => { leaveList(request.id); setEditing(request); }}
                  onExport={exportCsv}
                  onExportPdf={() => printPdf('รายการที่กรอง', filtered)}
                  isLoading={isLoading}
                  error={error}
                />
              </div>
              <div className="requests-split-detail">
                {selectedRequest && (
                  <RequestDetail
                    embedded
                    request={selectedRequest}
                    onBack={() => setSelectedRequest(null)}
                    onEdit={(request) => { setSelectedRequest(null); setEditing(request); }}
                    onDelete={() => { setSelectedRequest(null); handleDeleteRequest(selectedRequest.id); }}
                  />
                )}
              </div>
            </div>
          )
        ) : view === 'suppliers' ? (
          <SupplierTracking />
        ) : view === 'weekly' ? (
          <WeeklyDashboard apiBaseUrl={API_BASE_URL} />
        ) : (
          <Dashboard requests={requests} />
        )}
      </main>

      {filterOpen && (
        <FilterPanel
          filters={advancedFilters}
          setFilters={setAdvancedFilters}
          onClose={() => setFilterOpen(false)}
          requests={requests}
        />
      )}

      {toast && <div className="toast show">{toast}</div>}
    </div>
  );
}

const formatChipDate = (value) => {
  if (!value) return '…';
  const [y, m, d] = value.split('-');
  return d && m && y ? `${d}/${m}/${y}` : value;
};

function RequestsView({ filtered, pageItems, query, setQuery, status, setStatus, selectedMonth, setSelectedMonth, page, setPage, totalPages, pageSize, setPageSize, setFilterOpen, advancedFilters, setAdvancedFilters, onAdd, onView, onEdit, onExport, onExportPdf, isLoading, error, scrollRestoreRef, highlightId, onHighlightExpire, compact = false, selectedId = null, pendingImageIds = null, onOpenPendingImages = () => {}, pendingCloseIds = null, onOpenPendingCloses = () => {} }) {
  const monthInputRef = useRef(null);

  // กลับมาหน้ารายการแล้วเลื่อนไปตำแหน่งเดิมที่เคยอยู่ก่อนกดดู/แก้ไขงาน แทนที่จะเริ่มจากบนสุดใหม่
  useLayoutEffect(() => {
    if (scrollRestoreRef?.current) {
      window.scrollTo(0, scrollRestoreRef.current);
    }
  }, []);

  // ไฮไลต์แถวที่พึ่งกลับมาจากหน้ารายละเอียด/แก้ไข ชั่วครู่ให้หาเจอง่าย แล้วค่อยจางหายไป
  useEffect(() => {
    if (!highlightId) return undefined;
    const timer = setTimeout(() => onHighlightExpire?.(), 2600);
    return () => clearTimeout(timer);
  }, [highlightId, onHighlightExpire]);
  const activeFilterChips = useMemo(() => Object.entries(advancedFilters || {}).reduce((chips, [key, value]) => {
    const label = filterFieldLabels[key] || key;
    if (filterDateFields.includes(key)) {
      if (value && (value.from || value.to)) {
        chips.push({ key, text: `${label}: ${formatChipDate(value.from)} – ${formatChipDate(value.to)}` });
      }
      return chips;
    }
    const values = Array.isArray(value) ? value : value ? [value] : [];
    if (values.length) {
      const preview = values.length > 2 ? `${values.slice(0, 2).join(', ')} +${values.length - 2}` : values.join(', ');
      chips.push({ key, text: `${label}: ${preview}` });
    }
    return chips;
  }, []), [advancedFilters]);
  const removeFilterChip = (key) => {
    const next = { ...advancedFilters };
    delete next[key];
    setAdvancedFilters(next);
  };
  const active = useMemo(() => filtered.filter((r) => !['เรียบร้อยปกติ', 'ยกเลิก'].includes(r.status)).length, [filtered]);
  const done = useMemo(() => filtered.filter((r) => r.status === 'เรียบร้อยปกติ').length, [filtered]);
  const groupedStatuses = useMemo(() => {
    const statuses = status === 'ทั้งหมด'
      ? Array.from(new Set([...STATUS_ORDER, ...pageItems.map((request) => request.status)])).sort(
        (a, b) => statusRank(a) - statusRank(b),
      )
      : [status];
    return statuses
      .map((groupStatus) => ({
        status: groupStatus,
        items: pageItems.filter((request) => request.status === groupStatus),
      }))
      .filter((group) => group.items.length > 0);
  }, [pageItems, status]);

  return (
    <section className="view active-view" style={{ paddingTop: '16px' }}>
      <div className="page-actions" style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px', flexWrap: 'wrap' }}>
        <label className="search-box" style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: '1 1 0', minWidth: '0', height: '42px', border: '1px solid #dfe6e4', borderRadius: '14px', background: '#fff', padding: '0 10px 0 8px', boxShadow: '0 4px 12px rgba(24, 36, 43, 0.03)' }}>
          <span className="field-icon" aria-hidden="true" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '24px', height: '24px', border: '1px solid #dfe6e4', borderRadius: '8px', background: '#f7faf9', color: '#6f7f7d', fontSize: '14px', flexShrink: 0, lineHeight: 1 }}>⌕</span>
          <input type="search" placeholder="ค้นหาลูกค้า เลขติดตาม สถานที่..." value={query} onChange={(event) => setQuery(event.target.value)} style={{ border: 'none', outline: 'none', background: 'transparent', width: '100%', flex: '1', font: 'inherit', color: '#18242b', padding: 0, margin: 0 }} />
        </label>
        <button className="primary-btn ui-button" onClick={onAdd} style={{ flexShrink: 0 }}><span>+</span> เพิ่มงานใหม่</button>
      </div>

      {!compact && (
        <div className="metric-row ui-card-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(180px, 1fr))', gap: '14px', marginBottom: '14px' }}>
          <Metric label="งานทั้งหมดในหน้านี้" value={filtered.length} style={{ boxShadow: '0 8px 22px rgba(24, 36, 43, 0.04)', borderRadius: '18px', padding: '14px 16px', minHeight: '112px' }} />
          <Metric label="งานที่ยังเปิดอยู่ในหน้านี้" value={active} className="accent" style={{ boxShadow: '0 8px 22px rgba(24, 36, 43, 0.04)', borderRadius: '18px', padding: '14px 16px', minHeight: '112px' }} />
          <Metric label="งานที่เสร็จแล้วในหน้านี้" value={done} style={{ boxShadow: '0 8px 22px rgba(24, 36, 43, 0.04)', borderRadius: '18px', padding: '14px 16px', minHeight: '112px' }} />
        </div>
      )}

      <div className="toolbar ui-toolbar" style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '16px', flexWrap: 'wrap' }}>
        <label className="search-box" style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: '1 1 0', minWidth: '0', width: '100%', height: '42px', border: '1px solid #dfe6e4', borderRadius: '14px', background: '#fff', padding: '0 10px 0 8px', boxShadow: '0 4px 12px rgba(24, 36, 43, 0.03)' }}>
          <button type="button" className="field-icon month-picker-button" aria-label="เลือกเดือน" onClick={() => {
            const input = monthInputRef.current;
            if (!input) return;
            if (typeof input.showPicker === 'function') input.showPicker();
            else input.focus();
          }} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '24px', height: '24px', border: '1px solid #dfe6e4', borderRadius: '8px', background: '#f7faf9', color: '#6f7f7d', fontSize: '14px', flexShrink: 0, lineHeight: 1, padding: 0, cursor: 'pointer' }}>📆</button>
          <input ref={monthInputRef} type="month" value={selectedMonth} onChange={(event) => setSelectedMonth(event.target.value)} style={{ border: 'none', outline: 'none', background: 'transparent', width: '100%', minWidth: 0, flex: '1', font: 'inherit', color: '#18242b', padding: 0, margin: 0, cursor: 'pointer' }} />
        </label>
        <select value={status} onChange={(event) => setStatus(event.target.value)} style={{ minWidth: '170px', flex: '0 0 170px', height: '42px', borderRadius: '14px', border: '1px solid #dfe6e4', padding: '0 12px', background: '#fff', color: '#18242b', boxShadow: '0 4px 12px rgba(24, 36, 43, 0.03)' }}>
          <option>ทั้งหมด</option>
          <option>รับเรื่อง</option>
          <option>รอดำเนินการ</option>
          <option>กำลังดำเนินการ</option>
          <option>รอลูกค้าสรุปงาน</option>
          <option>รออะไหล่</option>
          <option>เรียบร้อยปกติ</option>
          <option>เสนอราคา</option>
        </select>
        <button className="secondary-btn ui-button" onClick={() => setFilterOpen(true)} style={{ borderRadius: '12px', height: '42px', padding: '0 14px', boxShadow: '0 4px 12px rgba(24, 36, 43, 0.03)' }}>☷ ตัวกรอง</button>
        <button className="secondary-btn" onClick={onExport} style={{ borderRadius: '12px', height: '42px', padding: '0 14px', boxShadow: '0 4px 12px rgba(24, 36, 43, 0.03)' }}>ดาวน์โหลด CSV</button>
        <button className="secondary-btn" onClick={onExportPdf} style={{ borderRadius: '12px', height: '42px', padding: '0 14px', boxShadow: '0 4px 12px rgba(24, 36, 43, 0.03)' }}>ส่งออก PDF</button>
      </div>

      {activeFilterChips.length > 0 && (
        <div className="filter-chip-row">
          {activeFilterChips.map(({ key, text }) => (
            <span className="filter-chip" key={key}>
              <span>{text}</span>
              <button type="button" onClick={() => removeFilterChip(key)} aria-label={`ลบตัวกรอง ${filterFieldLabels[key] || key}`}>×</button>
            </span>
          ))}
          <button type="button" className="filter-chip-clear" onClick={() => setAdvancedFilters({})}>ล้างทั้งหมด</button>
        </div>
      )}

      {isLoading && <div className="empty-state">กำลังโหลดข้อมูล...</div>}
      {!isLoading && error && <div className="empty-state error">{error}</div>}

      {!isLoading && !error && (
        <>
          <div className="table-wrap ui-card" style={{ background: '#fff', border: '1px solid var(--line-color, #e4e9e8)', borderRadius: '18px', overflow: 'hidden', marginBottom: '12px', boxShadow: '0 12px 32px rgba(24, 36, 43, 0.05)' }}>
            {groupedStatuses.length === 0 ? (
              <div style={{ padding: '28px 20px', color: '#718087' }}>ไม่มีงานในเงื่อนไขนี้</div>
            ) : groupedStatuses.map((group) => (
              <div key={group.status} style={{ borderBottom: '1px solid var(--line-color, #eef1ef)' }}>
                <div style={{ background: 'var(--table-group-bg, linear-gradient(135deg, #f4f9f9 0%, #eef3f3 100%))', padding: '10px 14px', fontSize: '14px', fontWeight: 600, color: 'var(--ink)', borderBottom: '1px solid var(--line-color, #e4e9e8)' }}>
                  {group.status}
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: compact ? '1.4fr 1.2fr 1.4fr' : '1.3fr 0.8fr 1.3fr 1.7fr 1.2fr 0.8fr', fontSize: '12px', color: 'var(--ink)' }}>
                  {(compact ? ['ลูกค้า', 'เลขติดตาม', 'สถานที่/สาขา'] : ['ลูกค้า', 'อ้างอิง', 'เลขติดตาม', 'สถานที่/สาขา', 'ผู้ดำเนินการ', 'จัดการ']).map((label) => (
                    <div key={label} style={{ padding: '8px 10px', background: 'var(--table-head-bg, #f7f8fc)', borderBottom: '1px solid var(--line-color, #dfe3ee)', borderRight: '1px solid var(--line-color, #eef1ef)', fontWeight: 700, color: 'var(--table-head-text, #59627a)' }}>{label}</div>
                  ))}
                  {group.items.map((request) => {
                    const rowHighlight = {
                      backgroundColor: request.id === selectedId ? 'var(--row-selected-bg, #e7f1fb)' : request.id === highlightId ? 'var(--row-highlight-bg, #fff4d6)' : 'transparent',
                      transition: 'background-color 1.2s ease',
                    };
                    const cellStyle = { padding: '10px 10px', borderBottom: '1px solid var(--line-color, #eef1ef)', borderRight: '1px solid var(--line-color, #eef1ef)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', cursor: 'pointer', ...rowHighlight };
                    // งานที่แจ้งผ่าน LINE แล้วมีรูปหลายรูปรอเลือก: มีสัญลักษณ์ที่ช่องเลขที่งาน กดแล้วเปิดหน้าเลือกรูปของงานนี้
                    const ticketCell = (
                      <div style={cellStyle} onClick={() => onView(request)}>
                        {pendingImageIds?.has(request.id) && (
                          <button
                            type="button"
                            title="มีรูปจาก LINE หลายรูป รอเลือกว่าจะใช้รูปไหน"
                            onClick={(event) => { event.stopPropagation(); onOpenPendingImages(request.id); }}
                            style={{ marginRight: '6px', padding: '1px 6px', border: '1px solid #f1c75b', borderRadius: '999px', background: '#fff6dc', color: '#8a6a12', fontSize: '11px', cursor: 'pointer', verticalAlign: 'middle' }}
                          >
                            🖼️ เลือกรูป
                          </button>
                        )}
                        {pendingCloseIds?.has(request.id) && (
                          <button
                            type="button"
                            title="มีแจ้งปิดงานจาก LINE ที่ลูกค้า+สถานที่ตรงกับหลายงาน รอเลือกว่าจะปิดงานไหน"
                            onClick={(event) => { event.stopPropagation(); onOpenPendingCloses(request.id); }}
                            style={{ marginRight: '6px', padding: '1px 6px', border: '1px solid #f0a38f', borderRadius: '999px', background: '#fdece7', color: '#a1452d', fontSize: '11px', cursor: 'pointer', verticalAlign: 'middle' }}
                          >
                            ✅ เลือกปิด?
                          </button>
                        )}
                        {request.ticket || '-'}
                      </div>
                    );
                    return (
                    <React.Fragment key={request.id}>
                      <div style={cellStyle} onClick={() => onView(request)}>{request.customer || '—'}</div>
                      {compact ? (
                        <>
                          {ticketCell}
                          <div style={cellStyle} onClick={() => onView(request)}>{request.location || '—'}</div>
                        </>
                      ) : (
                        <>
                          <div style={cellStyle} onClick={() => onView(request)}>{request.ref || '-'}</div>
                          {ticketCell}
                          <div style={cellStyle} onClick={() => onView(request)}>{request.location || '—'}</div>
                          <div style={cellStyle} onClick={() => onView(request)}>{request.assignee || '—'}</div>
                          <div style={{ padding: '8px 8px', borderBottom: '1px solid var(--line-color, #eef1ef)', display: 'flex', alignItems: 'center', justifyContent: 'center', ...rowHighlight }}>
                            <button type="button" className="secondary-btn" onClick={(event) => { event.stopPropagation(); onEdit(request); }}>แก้ไข</button>
                          </div>
                        </>
                      )}
                    </React.Fragment>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', marginTop: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ color: '#718087', fontSize: '12px' }}>หน้า</span>
              <button type="button" className="secondary-btn" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={page === 1}>ก่อนหน้า</button>
              <span style={{ fontSize: '12px', color: 'var(--ink)' }}>{page} / {totalPages}</span>
              <button type="button" className="secondary-btn" onClick={() => setPage((current) => Math.min(totalPages, current + 1))} disabled={page === totalPages}>ถัดไป</button>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ color: '#718087', fontSize: '12px' }}>แสดง</span>
              <select value={pageSize} onChange={(event) => setPageSize(Number(event.target.value))} style={{ height: '36px', borderRadius: '6px', border: '1px solid #dfe5e4', background: '#fff', padding: '0 8px' }}>
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
                <option value={200}>200</option>
              </select>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

function Metric({ label, value, className = '', style = {} }) {
  return (
    <div className="metric" style={{ background: '#fff', border: '1px solid #edf0ef', borderRadius: '18px', boxShadow: '0 8px 22px rgba(24, 36, 43, 0.04)', padding: '16px', ...style }}>
      <label style={{ display: 'block', fontSize: '13px', color: '#718087', marginBottom: '10px' }}>{label}</label>
      <strong className={className} style={{ display: 'block', fontSize: '28px', lineHeight: 1.2, color: 'var(--ink)' }}>{value}</strong>
    </div>
  );
}

// ดึงค่าที่เคยกรอกจริงจากประวัติงาน (requests) มาเป็นตัวเลือกในดรอปดาวน์
// เพื่อให้ลูกค้า/สถานที่/ผู้ดำเนินการ ที่เคยมีอยู่จริงเลือกซ้ำได้ ไม่ต้องพิมพ์ใหม่ทุกครั้ง
const uniqueSorted = (values) => Array.from(new Set(values.map((v) => String(v || '').trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'th'));

const deriveOptionsFromRequests = (requests) => ({
  customer: uniqueSorted(requests.map((r) => r.customer)),
  location: uniqueSorted(requests.map((r) => r.location)),
  // ผู้ดำเนินการเก่าบางงานพิมพ์รวมกันเป็นสตริงเดียวคั่นด้วย "," (เช่น "PLAY, อีฟ")
  // แยกออกเป็นชื่อเดี่ยวๆ ก่อน ไม่ให้ตัวเลือกในดรอปดาวน์เหลือเป็นก้อนรวมชื่อ
  assignee: uniqueSorted(requests.flatMap((r) => String(r.assignee || '').split(','))),
});

const mergeOptions = (...lists) => uniqueSorted(lists.flat());

// เอาค่าที่ผู้ใช้กดลบทิ้งไว้ (hidden) ออกจากรายการ ไม่ว่าค่านั้นจะมาจากที่พิมพ์เพิ่มเองหรือดึงจากประวัติงานจริง
const excludeHidden = (options, hiddenList = []) => options.filter((opt) => !hiddenList.includes(opt));

// แยกข้อความแจ้งงานที่ก้อปมา (รูปแบบ "หัวข้อ : ค่า") แล้วแปลงเป็นค่าในฟอร์ม เติมเฉพาะช่องที่มีข้อมูล
const PASTE_KEYS = [
  ['ref', /^(เลข\s*)?case\s*id/i],
  ['customer', /^lease/i],
  ['vip', /^shop\s*vip/i],
  ['shopType', /^shop\s*type/i],
  ['location', /^ชื่อ\s*shop/i],
  ['code', /^code/i],
  ['problem', /^ปัญหา/],
  ['detail', /^รายละเอียดปัญหา/],
  ['area', /^บริเวณ/],
  ['contact', /^ชื่อผู้แจ้ง/],
  ['phone', /^เบอร์/],
  ['hours', /^เวลาเปิด/],
  ['site', /^ที่อยู่/],
  ['equipment', /^(เกี่ยวกับ)?อุปกรณ์/],
  // หัวข้อปิดงานต้องเป็นคำเหล่านี้ล้วนๆ (กันประโยค "รบกวนเข้าแก้ไขปัญหาภายใน 48 ชม ... 12:57")
  ['fix', /^((วิธี|แนวทาง(การ)?|การ)?แก้(ไข)?(ปัญหา)?|อ[ัะ]?[พป]เด[ทต]\s*เคส|update)\s*$/i],
];

function parsePastedCase(raw) {
  const data = {};
  String(raw || '').split(/\r?\n/).forEach((rawLine) => {
    // "วิธีแก้ไข แนะนำสาขา..." (ไม่มี : ) ให้ถือเป็น "วิธีแก้ไข : แนะนำสาขา..."
    const line = rawLine.trim().replace(/^(วิธี(?:การ)?แก้(?:ไข)?|แนวทาง(?:การ)?แก้(?:ไข)?|อ[ัะ]?[พป]เด[ทต]\s*เคส)\s+(?=[^:：\s])/, '$1 : ');
    const idx = line.search(/[:：]/);
    if (idx < 0) return;
    const label = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (!label || !value) return;
    // เช็ค "รายละเอียดปัญหา" ก่อน "ปัญหา"
    // หัวข้อที่มีคำว่า "แก้" (วิธีแก้/แนวทางแก้ไข/แก้ไข) = ปิดงาน ให้เช็คก่อน แล้วค่อย "รายละเอียดปัญหา" ก่อน "ปัญหา"
    const rank = (k) => (k === 'fix' ? 0 : k === 'detail' ? 1 : 2);
    const ordered = [...PASTE_KEYS].sort((a, b) => rank(a[0]) - rank(b[0]));
    const hit = ordered.find(([, re]) => re.test(label));
    if (hit && !data[hit[0]]) data[hit[0]] = value;
  });
  const result = {};
  ['location', 'site', 'contact', 'phone'].forEach((k) => {
    if (data[k]) result[k] = data[k];
  });
  // ข้อมูลการรับแจ้ง = รายละเอียดปัญหา (ถ้าไม่มี ใช้หัวข้อ "ปัญหา" แทน)
  if (data.detail || data.problem) result.description = data.detail || data.problem;
  // มี "วิธีแก้" หรือ "อัพเดทเคส" = แจ้งปิดงาน
  // บรรทัดแรก "แจ้งงานใหม่" / "แจ้งงานซ่อมใหม่" = เปิดงานเสมอ
  const firstLine = String(raw || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
  if (data.fix && !/^\**\s*แจ้งงาน(ซ่อม)?ใหม่/.test(firstLine)) {
    result.action = data.fix;
    result.status = 'เรียบร้อยปกติ';
    // ไม่ได้ระบุอุปกรณ์: เดาจากวิธีแก้ (กล่อง/บอร์ด = กล่องเล่นสื่อ, kiosk = Kiosk) ไม่งั้น จอ LED
    const t = String(data.fix).toLowerCase();
    result.equipment = data.equipment
      || (/kiosk|คีออส/.test(t) ? 'Kiosk'
        : /กล่อง|box|player|เครื่องเล่น|บอร์ด|board|android|firmware|เฟิร์มแวร์|3399|3566/.test(t) ? 'กล่องเล่นสื่อ'
          : 'จอ LED');
    result.completedAt = toDateTimeLocalValue();
  }
  if (!Object.keys(result).length) return result;
  // งานที่มาจากข้อความแจ้งของ True: Ref = P1, ลูกค้า = true เสมอ
  return { ref: 'P1', customer: 'true', ...result };
}

function RequestEditor({ request, requests = [], onClose, onSave, onDelete }) {
  const [form, setForm] = useState(() => ({
    ...emptyRequest,
    ...normalizeRequest(request),
    receivedAt: request.id ? toDateTimeLocalValue(request.receivedAt) : toDateTimeLocalValue(),
    appointment: request.appointment ? toDateTimeLocalValue(request.appointment) : '',
    appointmentEnd: request.appointmentEnd ? toDateTimeLocalValue(request.appointmentEnd) : '',
    completedAt: request.completedAt ? toDateTimeLocalValue(request.completedAt) : '',
    ticket: request.ticket || '',
  }));
  const [dropdownData, setDropdownData] = useState(getStoredDropdownData());
  const [isSaving, setIsSaving] = useState(false);
  const [pasteText, setPasteText] = useState('');

  const applyPaste = () => {
    const parsed = parsePastedCase(pasteText);
    if (!Object.keys(parsed).length) {
      alert('ไม่พบข้อมูลในข้อความ (ต้องเป็นรูปแบบ "หัวข้อ : ค่า")');
      return;
    }
    setForm((prev) => ({ ...prev, ...parsed }));
    setPasteText('');
  };

  const historyOptions = useMemo(() => deriveOptionsFromRequests(requests), [requests]);

  const update = (event) => {
    const nextForm = { ...form, [event.target.name]: event.target.value };
    setForm(nextForm);
  };

  const handleAddDropdownValue = (field, value) => {
    addDropdownValue(field, value);
    const newData = getStoredDropdownData();
    setDropdownData(newData);
  };

  const handleRemoveDropdownValue = (field, value) => {
    removeDropdownValue(field, value);
    const newData = getStoredDropdownData();
    setDropdownData(newData);
  };

  const text = (name, label, required = false, type = 'text') => (
    <label key={name} className="editor-field">
      <span>{label}{required && <em>*</em>}</span>
      <input name={name} type={type} value={form[name] || ''} onChange={update} required={required} />
    </label>
  );

  const textarea = (name, label, required = false) => (
    <label key={name} className="editor-field editor-field-span">
      <span>{label}{required && <em>*</em>}</span>
      <textarea name={name} rows={4} value={form[name] || ''} onChange={update} required={required} />
    </label>
  );

  return (
    <section className="view active-view">
      <div className="editor-shell">
        <div className="form-topbar">
          <button type="button" className="icon-btn" onClick={onClose}>×</button>
          <h2>{request.id ? 'แก้ไขงาน' : 'เพิ่มงานใหม่'}</h2>
          <div>
            {request.id && (
              <button
                type="button"
                className="icon-btn"
                title="ลบงานนี้"
                onClick={onDelete}
                style={{ color: '#dc5b56', marginRight: '8px' }}
              >
                🗑️
              </button>
            )}
            <button type="button" className="secondary-btn" onClick={onClose}>ยกเลิก</button>
            <button type="submit" form="serviceForm" className="primary-btn" disabled={isSaving}>
              {isSaving ? 'กำลังบันทึก...' : 'บันทึก'}
            </button>
          </div>
        </div>

        <form id="serviceForm" className="editor-form" onSubmit={async (event) => {
          event.preventDefault();
          if (isSaving) return;
          setIsSaving(true);
          try {
            // รูปที่ไม่ได้แก้ในฟอร์มนี้ไม่ต้องส่งกลับไป (กันทับรูปที่เข้ามาทางอื่นระหว่างเปิดฟอร์มค้างไว้)
            const untouchedImages = request.id
              ? ['image', 'completedImage'].filter((key) => (form[key] || '') === (request[key] || ''))
              : [];
            await onSave(form, untouchedImages);
          } finally {
            setIsSaving(false);
          }
        }}>
          <div className="editor-grid">
            <div className="editor-field editor-field-span">
              <span>วางข้อความแจ้งงาน (เติมฟอร์มอัตโนมัติ)</span>
              <textarea
                rows={3}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder={'เลข Case ID : CASE-xxxx\nชื่อ Shop : ...\nปัญหา : ...'}
              />
              <button type="button" className="secondary-btn" style={{ marginTop: 6, alignSelf: 'flex-start' }} onClick={applyPaste} disabled={!pasteText.trim()}>
                ดึงข้อมูลลงฟอร์ม
              </button>
            </div>
            {text('ref', 'Ref.', true)}
            <EditableDropdown
              name="source"
              label="แหล่งที่มา"
              value={form.source || ''}
              options={dropdownData.source || ['ไลน์', 'โทรศัพท์', 'อีเมล', 'เว็บไซต์']}
              onChange={update}
              onAddOption={(value) => {
                handleAddDropdownValue('source', value);
                update({ target: { name: 'source', value } });
              }}
              onRemoveOption={(value) => handleRemoveDropdownValue('source', value)}
            />
            {text('receivedAt', 'วันเวลาที่รับแจ้ง', true, 'datetime-local')}
            {!request.id && <div className="field-hint editor-field editor-field-span">เลขติดตามจะถูกสร้างอัตโนมัติหลังบันทึก</div>}
            {request.id && text('ticket', 'เลขติดตาม', false)}
            <EditableDropdown
              name="customer"
              label="ลูกค้า"
              value={form.customer || ''}
              options={excludeHidden(mergeOptions(dropdownData.customer || [], historyOptions.customer), dropdownData.hidden?.customer)}
              onChange={update}
              onAddOption={(value) => {
                handleAddDropdownValue('customer', value);
                update({ target: { name: 'customer', value } });
              }}
              onRemoveOption={(value) => handleRemoveDropdownValue('customer', value)}
              required
            />
            <EditableDropdown
              name="location"
              label="สถานที่/สาขา"
              value={form.location || ''}
              options={excludeHidden(mergeOptions(dropdownData.location || [], historyOptions.location), dropdownData.hidden?.location)}
              onChange={update}
              onAddOption={(value) => {
                handleAddDropdownValue('location', value);
                update({ target: { name: 'location', value } });
              }}
              onRemoveOption={(value) => handleRemoveDropdownValue('location', value)}
              required
            />
            {text('site', 'สถานที่ตั้ง')}
            {text('contact', 'ผู้ติดต่อ')}
            {text('phone', 'เบอร์ติดต่อ')}
            {textarea('description', 'ข้อมูลการรับแจ้ง', true)}
            <div className="editor-field editor-field-span">
              <FileField name="image" label="รูปภาพที่แจ้ง" value={form.image} onChange={update} />
            </div>
            <div className="field-group editor-field">
              <span>MA</span>
              <div className="segmented">
                <button type="button" className={form.ma === 'N' ? 'selected' : ''} onClick={() => setForm({ ...form, ma: form.ma === 'N' ? '' : 'N' })}>N</button>
                <button type="button" className={form.ma === 'Y' ? 'selected' : ''} onClick={() => setForm({ ...form, ma: form.ma === 'Y' ? '' : 'Y' })}>Y</button>
              </div>
            </div>
            <EditableDropdown
              name="jobType"
              label="ลักษณะงาน"
              value={form.jobType || ''}
              options={dropdownData.jobType || ['แนะนำ', 'แก้ไขหน้างาน', 'รีโมท', 'แก้ไขสื่อ', 'ขึ้นสื่อ', 'ประเมินราคา', 'เทรน']}
              onChange={update}
              onAddOption={(value) => {
                handleAddDropdownValue('jobType', value);
                update({ target: { name: 'jobType', value } });
              }}
              onRemoveOption={(value) => handleRemoveDropdownValue('jobType', value)}
              required
            />
            <EditableDropdown
              name="status"
              label="สถานะงาน"
              value={form.status || ''}
              options={dropdownData.status || STATUS_ORDER}
              onChange={update}
              onAddOption={(value) => {
                handleAddDropdownValue('status', value);
                update({ target: { name: 'status', value } });
              }}
              onRemoveOption={(value) => handleRemoveDropdownValue('status', value)}
              required
            />
            <EditableDropdown
              name="assignee"
              label="ผู้ดำเนินการ"
              value={form.assignee || ''}
              options={excludeHidden(mergeOptions(dropdownData.assignee || [], historyOptions.assignee), dropdownData.hidden?.assignee).filter((opt) => !opt.includes(','))}
              onChange={update}
              onAddOption={(value) => {
                handleAddDropdownValue('assignee', value);
                update({ target: { name: 'assignee', value } });
              }}
              onRemoveOption={(value) => handleRemoveDropdownValue('assignee', value)}
              multiple
            />
            {form.status === 'กำลังดำเนินการ' && (
              <>
                {text('appointment', 'วันที่นัดหมาย เวลาเริ่มต้น', false, 'datetime-local')}
                {text('appointmentEnd', 'วันที่นัดหมาย เวลาสิ้นสุด', false, 'datetime-local')}
              </>
            )}
            <EditableDropdown
              name="equipment"
              label="เกี่ยวกับอุปกรณ์"
              value={form.equipment || ''}
              options={dropdownData.equipment || ['จอ LED', 'Kiosk', 'กล่องเล่นสื่อ', 'อื่นๆ']}
              onChange={update}
              onAddOption={(value) => {
                handleAddDropdownValue('equipment', value);
                update({ target: { name: 'equipment', value } });
              }}
              onRemoveOption={(value) => handleRemoveDropdownValue('equipment', value)}
            />
            <div className="editor-field editor-field-span">
              <FileField name="completedImage" label="รูปภาพที่ดำเนินการเสร็จแล้ว" value={form.completedImage} onChange={update} />
            </div>
            {text('completedAt', 'วันเวลาเสร็จ', false, 'datetime-local')}
            {text('map', 'MAP')}
            {text('vehicle', 'ทะเบียนรถ')}
            {textarea('action', 'รายละเอียดการดำเนินการ')}
            {textarea('notes', 'หมายเหตุ')}
            {text('file', 'ไฟล์', false, 'url')}
          </div>
        </form>
      </div>
    </section>
  );
}

// เก็บได้หลายรูปต่อช่อง (เลือกหลายไฟล์พร้อมกัน / วางทีละรูป / กด × ลบทีละรูป)
// ค่าในฟอร์มคือ URL หลายอันคั่นด้วยขึ้นบรรทัดใหม่ (ดู splitImages/joinImages)
export function FileField({ name, label, value, onChange }) {
  const [uploadingCount, setUploadingCount] = useState(0);
  const isUploading = uploadingCount > 0;
  // ใช้ ref ถือค่าล่าสุด กันอัพโหลดหลายรูปพร้อมกันแล้วรูปหลังเขียนทับรูปแรก
  const valueRef = React.useRef(value);
  valueRef.current = value;
  const images = splitImages(value);

  const setImages = (list) => {
    const next = joinImages(list);
    valueRef.current = next;
    onChange({ target: { name, value: next } });
  };

  const handleFile = (event) => {
    uploadFiles(Array.from(event.target.files || []));
    event.target.value = '';
  };

  // วางรูปที่ก๊อปมา (Ctrl+V) เช่นรูปจาก LINE หรือภาพแคปหน้าจอ ไม่ต้องบันทึกเป็นไฟล์ก่อน
  const handlePaste = (event) => {
    const files = Array.from(event.clipboardData?.items || [])
      .filter((entry) => entry.type.startsWith('image/'))
      .map((entry) => entry.getAsFile())
      .filter(Boolean);
    if (!files.length) return;
    event.preventDefault();
    uploadFiles(files);
  };

  const pasteFromClipboard = async (event) => {
    event.preventDefault();
    if (isUploading) return;
    try {
      const items = await navigator.clipboard.read();
      const files = [];
      for (const item of items) {
        const type = item.types.find((entry) => entry.startsWith('image/'));
        if (type) {
          const blob = await item.getType(type);
          files.push(new File([blob], `pasted.${type.split('/')[1] || 'png'}`, { type }));
        }
      }
      if (files.length) {
        uploadFiles(files);
        return;
      }
      await Swal.fire({ icon: 'info', title: 'ไม่มีรูปในคลิปบอร์ด', text: 'ก๊อปรูปก่อน (คลิกขวาที่รูป > คัดลอก) แล้วค่อยกดวาง', confirmButtonText: 'ตกลง', confirmButtonColor: '#5b5ce2' });
    } catch {
      await Swal.fire({ icon: 'info', title: 'เบราว์เซอร์ไม่อนุญาตให้อ่านคลิปบอร์ด', text: 'คลิกที่กรอบ "วางรูปตรงนี้" แล้วกด Ctrl+V แทน', confirmButtonText: 'ตกลง', confirmButtonColor: '#5b5ce2' });
    }
  };

  const readBase64 = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('อ่านไฟล์ไม่สำเร็จ'));
    reader.readAsDataURL(file);
  });

  const convertImageToWebp = async (file) => {
    if (!file || file.type === 'image/webp' || file.type === 'image/svg+xml') return file;
    try {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close?.();
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.82));
      if (!blob || blob.size >= file.size) return file;
      const webpName = String(file.name || 'image').replace(/\.[^./\\]+$/, '') + '.webp';
      return new File([blob], webpName, { type: 'image/webp' });
    } catch {
      return file;
    }
  };

  const uploadOne = async (file) => {
    const prepared = await convertImageToWebp(file);
    const base64 = await readBase64(prepared);
    const response = await fetch(`${API_BASE_URL}/api/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file: base64, fileName: `${Date.now()}-${prepared.name}`, bucket: 'service-desk-images' }),
    });
    if (!response.ok) throw new Error('Upload failed');
    const { url } = await response.json();
    return url;
  };

  const uploadFiles = async (files) => {
    const valid = files.filter((file) => file && file.type.startsWith('image/') && file.size <= 10 * 1024 * 1024);
    const skipped = files.length - valid.length;
    if (skipped) {
      await Swal.fire({ icon: 'warning', title: 'ข้ามบางไฟล์', text: `${skipped} ไฟล์ไม่ใช่รูปภาพหรือใหญ่เกิน 10 MB`, confirmButtonText: 'ตกลง', confirmButtonColor: '#ef765e' });
    }
    if (!valid.length) return;

    setUploadingCount((n) => n + valid.length);
    let failed = 0;
    // อัพทีละรูปตามลำดับที่เลือก ได้ URL แล้วต่อท้ายรายการทันที
    for (const file of valid) {
      try {
        const url = await uploadOne(file);
        setImages([...splitImages(valueRef.current), url]);
      } catch {
        failed += 1;
      } finally {
        setUploadingCount((n) => n - 1);
      }
    }
    if (failed) {
      await Swal.fire({ icon: 'error', title: 'อัพโหลดไม่สำเร็จบางรูป', text: `อัพโหลดไม่สำเร็จ ${failed} รูป ลองใหม่อีกครั้ง`, confirmButtonText: 'ปิด', confirmButtonColor: '#ef765e' });
    }
  };

  const removeAt = (index) => setImages(images.filter((_, i) => i !== index));

  return (
    <div className="file-field">
      <span style={{ display: 'block' }}>{label}{images.length > 0 && ` (${images.length} รูป)`}</span>
      <input
        name={name}
        type="file"
        accept="image/*"
        multiple
        onChange={handleFile}
        disabled={isUploading}
      />
      <div
        className="paste-zone"
        tabIndex={0}
        onPaste={handlePaste}
        onClick={(event) => { event.preventDefault(); event.currentTarget.focus(); }}
      >
        <span>{isUploading ? `กำลังอัพโหลด... (เหลือ ${uploadingCount} รูป)` : '📋 วางรูปตรงนี้: คลิกกรอบนี้แล้วกด Ctrl+V (เพิ่มได้หลายรูป)'}</span>
        <button type="button" className="secondary-btn" onClick={pasteFromClipboard} disabled={isUploading}>วางรูป</button>
      </div>
      {images.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: '8px' }}>
          {images.map((url, index) => (
            <div key={url} style={{ position: 'relative' }}>
              {isViewableImageUrl(url) ? (
                <a href={url} target="_blank" rel="noreferrer">
                  <img className="image-preview" src={url} alt={`รูปที่ ${index + 1}`} style={{ height: '110px', maxHeight: 'none', objectFit: 'cover', marginTop: 0 }} />
                </a>
              ) : (
                <em className="image-unavailable">ไม่มีไฟล์รูปภาพ (ข้อมูลนำเข้าเก่า)</em>
              )}
              <button
                type="button"
                onClick={() => removeAt(index)}
                title="เอารูปนี้ออก"
                style={{ position: 'absolute', top: '4px', right: '4px', width: '24px', height: '24px', borderRadius: '50%', border: 'none', background: 'rgba(0,0,0,0.65)', color: '#fff', cursor: 'pointer', lineHeight: '24px', padding: 0, fontSize: '15px' }}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default App;
