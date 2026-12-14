/**
 * รายงานส่งออกขนส่ง — Google Apps Script (สร้างจาก webapp-starter)
 * ชีต DATA = ข้อมูล · USERS = ผู้ใช้ (PIN เก็บแบบ hash) · LOG = ประวัติการแก้ไข  (สร้างอัตโนมัติด้วย setup)
 *
 * ส่วนของไฟล์:  1) CONFIG  2) pure logic (ทดสอบได้ด้วย tools/test_logic.js)  3) ชีต/cache
 *              4) login/สิทธิ์  5) ฟังก์ชันที่หน้าเว็บเรียก  6) web app (doGet/doPost)
 * ฟังก์ชันที่ลงท้าย _ = ภายใน (หน้าเว็บเรียกไม่ได้)
 */

// ================================================================ 1) CONFIG — แก้เฉพาะบล็อกนี้
const APP = {
  NAME: 'รายงานส่งออกขนส่ง',
  SHORT: 'EM',
  RECORD_NOUN: 'รายการส่งออก',             // 1 รายการ = สินค้า 1 บรรทัดในใบสั่งขาย (SO)
  ID_PREFIX: 'T',                          // เลขที่ภายใน = T + yyMMdd + -001
  // type: text | textarea | number | date | time | select | tel   (date/time เก็บในชีตเป็นข้อความ)
  // list: แสดงบนการ์ด · search: ใช้ค้นหา (ช่องแรกที่ search=true เป็นหัวการ์ด) · status: ช่องสถานะ (ใช้สรุปยอด)
  // group: 'order' = ข้อมูลระดับใบสั่งขาย (ใช้ร่วมทุกบรรทัดของ SO เดียวกัน) · 'line' = ข้อมูลสินค้า · 'ship' = ข้อมูลการส่ง
  FIELDS: [
    { key: 'so', label: 'เลขที่ SO', type: 'text', required: true, list: true, search: true, group: 'order' },
    { key: 'orderDate', label: 'วันที่แจ้งเบิก', type: 'date', required: true, list: true, group: 'order' },
    { key: 'channel', label: 'ช่องทาง', type: 'select', options: ['Dealer', 'HP', 'สยามชัย'], required: true, list: true, group: 'order' },
    { key: 'customer', label: 'ลูกค้า', type: 'text', required: true, search: true, group: 'order' },
    { key: 'shipTo', label: 'สถานที่ส่ง', type: 'text', search: true, group: 'order' },
    { key: 'dueDate', label: 'ลูกค้านัดรับ', type: 'date', group: 'order' },
    { key: 'ptype', label: 'ประเภทสินค้า', type: 'select', options: ['จักรยานไฟฟ้า', 'มอไซค์ไฟฟ้า'], required: true, list: true, group: 'line' },
    { key: 'model', label: 'รุ่น / สินค้า', type: 'text', required: true, search: true, group: 'line' },
    { key: 'qty', label: 'จำนวน', type: 'number', unit: 'คัน', required: true, list: true, group: 'line' },
    { key: 'amount', label: 'มูลค่า', type: 'number', unit: 'บาท', group: 'line' },
    { key: 'shipDate', label: 'วันที่ส่งออก', type: 'date', group: 'ship' },
    { key: 'status', label: 'สถานะ', type: 'select', options: ['รอส่ง', 'ระหว่างขนส่ง', 'ส่งสำเร็จ', 'ไม่สำเร็จ', 'ยกเลิก'], required: true, list: true, status: true, group: 'ship' },
    { key: 'doneDate', label: 'วันที่ถึงลูกค้า', type: 'date', group: 'ship' },
    { key: 'reason', label: 'เหตุผลที่ล่าช้า / ไม่สำเร็จ', type: 'select', options: ['สินค้าหมด', 'ลูกค้าระบุวันรับ', 'รถขนส่งไม่พอ', 'เอกสาร/ข้อมูลไม่ครบ', 'ติดต่อลูกค้าไม่ได้', 'สินค้าเสียหาย', 'อื่น ๆ'], group: 'ship' },
    { key: 'note', label: 'หมายเหตุ', type: 'textarea', search: true, group: 'ship' },
  ],
  DONE_STATUS: 'ส่งสำเร็จ',
  OPEN_LABEL: 'ค้างส่ง',
  STATUS_TONE: { 'รอส่ง': 'warn', 'ระหว่างขนส่ง': 'info', 'ส่งสำเร็จ': 'ok', 'ไม่สำเร็จ': 'bad', 'ยกเลิก': 'muted' },
  SORT: [['orderDate', 'desc'], ['so', 'desc'], ['id', 'asc']],
  OWN_ONLY: false,
  RANGE_MAX_DAYS: 400,                     // ช่วงวันที่ที่ขอดูได้ต่อครั้ง (กันข้อมูลก้อนใหญ่เกิน)
};

// กติกาเฉพาะงาน — เรียกหลังตรวจฟิลด์ ภายใน lock ด้วยข้อมูลล่าสุดจากชีต
// throw new Error('ข้อความไทย') เพื่อปฏิเสธ · แก้ค่าใน rec ได้ · ctx = { records, id, old, user }
function beforeSave_(rec, ctx) {
  rec.so = String(rec.so).toUpperCase();
  // สถานะตามวันที่: มีวันที่ส่งออกแล้ว → อย่างน้อย "ระหว่างขนส่ง" · มีวันที่ถึงลูกค้า → "ส่งสำเร็จ"
  // (ใน Excel เดิมสถานะมักถูกลืมอัปเดต ทำให้หน้ารายการแสดง "รอส่ง" ทั้งที่ส่งแล้ว)
  if (rec.doneDate && (rec.status === 'รอส่ง' || rec.status === 'ระหว่างขนส่ง')) rec.status = 'ส่งสำเร็จ';
  if (rec.shipDate && rec.status === 'รอส่ง') rec.status = 'ระหว่างขนส่ง';
  if (rec.shipDate && rec.shipDate < rec.orderDate) throw new Error('วันที่ส่งออกต้องไม่ก่อนวันที่แจ้งเบิก');
  if (rec.doneDate && rec.shipDate && rec.doneDate < rec.shipDate) throw new Error('วันที่ถึงลูกค้าต้องไม่ก่อนวันที่ส่งออก');
  if (rec.dueDate && rec.dueDate < rec.orderDate) throw new Error('วันลูกค้านัดรับต้องไม่ก่อนวันที่แจ้งเบิก');
  if ((rec.status === 'ระหว่างขนส่ง' || rec.status === 'ส่งสำเร็จ' || rec.status === 'ไม่สำเร็จ') && !rec.shipDate) throw new Error('สถานะ "' + rec.status + '" ต้องใส่วันที่ส่งออก');
  if (rec.doneDate && rec.status !== 'ส่งสำเร็จ') throw new Error('ใส่วันที่ถึงลูกค้าได้เฉพาะสถานะ "ส่งสำเร็จ"');
  if (rec.status === 'ไม่สำเร็จ' && !rec.reason) throw new Error('สถานะ "ไม่สำเร็จ" ต้องเลือกเหตุผล');
  if (!(rec.qty > 0)) throw new Error('จำนวนต้องมากกว่า 0');
  if (rec.amount !== '' && rec.amount < 0) throw new Error('มูลค่าต้องไม่ติดลบ');
}

const ROLES = { admin: 'ผู้ดูแลระบบ', staff: 'พนักงาน', viewer: 'ดูอย่างเดียว' };
// action → role ที่ทำได้ (แก้ตรงนี้ถ้าต้องการสิทธิ์แบบอื่น)
const PERMS = {
  getData: ['admin', 'staff', 'viewer'],
  getHistory: ['admin', 'staff', 'viewer'],
  saveRecord: ['admin', 'staff'],
  saveRecords: ['admin', 'staff'],
  bulkUpdate: ['admin', 'staff'],
  deleteRecord: ['admin'],
  listUsers: ['admin'],
  saveUser: ['admin'],
  deleteUser: ['admin'],
};
const CFG = {
  DATA: 'DATA', USERS: 'USERS', LOG: 'LOG',
  CACHE_KEY: 'data_v1', CACHE_TTL: 300, SESSION_TTL: 6 * 3600,
  // เข้าระบบด้วย PIN อย่างเดียว → นับ PIN ผิดรวมทั้งระบบ (ไม่รู้ว่าใครพิมพ์) ผิดครบ MAX_FAIL ครั้งใน LOCK_SEC วินาที = ปิดการเข้าระบบชั่วคราว
  MAX_FAIL: 8, LOCK_SEC: 900, FIRST_PIN: '123456',
  USER_HEADERS: ['Username', 'ชื่อ', 'Role', 'Salt', 'Hash', 'ต้องเปลี่ยน PIN', 'ใช้งาน', 'สร้างเมื่อ'],
  LOG_HEADERS: ['เวลา', 'ผู้ใช้', 'การกระทำ', 'ID', 'รายละเอียด'],
};

// ================================================================ 2) pure logic (ห้ามเรียก SpreadsheetApp/Utilities ในส่วนนี้)
const META_HEADERS = ['สร้างโดย', 'สร้างเมื่อ', 'แก้ไขโดย', 'แก้ไขเมื่อ'];
const META_KEYS = ['createdBy', 'createdAt', 'updatedBy', 'updatedAt'];

function dataHeaders_() {
  return ['ID'].concat(APP.FIELDS.map((f) => f.label), META_HEADERS);
}

function can_(role, action) {
  return (PERMS[action] || []).indexOf(role) >= 0;
}

// ข้อความที่ขึ้นต้น = + - @ จะกลายเป็นสูตรในชีต → ใส่ ' นำหน้า
function safeCell_(s) {
  s = String(s == null ? '' : s);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

// ตรวจและแปลงค่าจากฟอร์ม → record ที่พร้อมบันทึก (throw ข้อความไทยเมื่อไม่ถูกต้อง)
function validateRecord_(input) {
  input = input || {};
  const out = {};
  APP.FIELDS.forEach((f) => {
    let v = input[f.key];
    v = v == null ? '' : String(v).trim();
    if (v === '') {
      if (f.required) throw new Error('กรุณากรอก ' + f.label);
      out[f.key] = '';
      return;
    }
    if (v.length > 2000) throw new Error(f.label + ' ยาวเกินไป');
    if (f.type === 'number') {
      const n = Number(v.replace(/,/g, ''));
      if (!isFinite(n)) throw new Error(f.label + ' ต้องเป็นตัวเลข');
      out[f.key] = n;
    } else if (f.type === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error(f.label + ' ต้องเป็นวันที่ (ปปปป-ดด-วว)');
      out[f.key] = v;
    } else if (f.type === 'time') {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw new Error(f.label + ' ต้องเป็นเวลา (ชช:นน)');
      out[f.key] = v;
    } else if (f.type === 'select') {
      if ((f.options || []).indexOf(v) < 0) throw new Error(f.label + ' ต้องเลือกจากรายการ');
      out[f.key] = v;
    } else if (f.type === 'tel') {
      if (!/^[0-9+\-\s]{3,20}$/.test(v)) throw new Error(f.label + ' ไม่ถูกต้อง');
      out[f.key] = v;
    } else {
      out[f.key] = v;
    }
  });
  return out;
}

// แถวในชีต (แถวแรกเป็นหัวคอลัมน์) → array ของ object · จับคู่ตามชื่อหัวคอลัมน์ จึงสลับคอลัมน์ในชีตได้
function rowsToRecords_(values) {
  if (!values || values.length < 2) return [];
  const head = values[0].map((h) => String(h).trim());
  const idx = {};
  head.forEach((h, i) => { idx[h] = i; });
  const cols = [['id', 'ID']]
    .concat(APP.FIELDS.map((f) => [f.key, f.label]))
    .concat(META_KEYS.map((k, i) => [k, META_HEADERS[i]]));
  return values.slice(1)
    .filter((r) => r[idx.ID] !== '' && r[idx.ID] != null)
    .map((r) => {
      const o = {};
      cols.forEach(([key, label]) => { o[key] = idx[label] == null ? '' : r[idx[label]]; });
      o.id = String(o.id);
      return o;
    });
}

// record → แถวตามลำดับหัวคอลัมน์ที่มีในชีตจริง
function recordToRow_(rec, head) {
  const byLabel = { ID: rec.id };
  // date/time ใส่ ' นำหน้าให้ชีตเก็บเป็นข้อความ — ไม่งั้น Sheets แปลงเป็น Date และเวลาอ้างปี 1899 ทำให้ timezone เพี้ยน
  APP.FIELDS.forEach((f) => {
    const v = rec[f.key];
    byLabel[f.label] = f.type === 'number' || v === '' ? v : (f.type === 'date' || f.type === 'time') ? "'" + v : safeCell_(v);
  });
  META_KEYS.forEach((k, i) => { byLabel[META_HEADERS[i]] = rec[k] == null ? '' : rec[k]; });
  return head.map((h) => (byLabel[h] === undefined ? '' : byLabel[h]));
}

// เลขที่ถัดไปของวันนั้น เช่น R261209-001
function nextId_(existingIds, prefix, yymmdd) {
  const p = prefix + yymmdd + '-';
  let n = 0;
  (existingIds || []).forEach((id) => {
    id = String(id);
    if (id.indexOf(p) === 0) n = Math.max(n, Number(id.slice(p.length)) || 0);
  });
  return p + String(n + 1).padStart(3, '0');
}

// APP.OWN_ONLY: staff แก้/ลบได้เฉพาะของตัวเอง · admin ได้ทุกรายการ
function canEditRecord_(user, rec) {
  return !APP.OWN_ONLY || user.role === 'admin' || (rec && rec.createdBy === user.username);
}

// เรียงตาม APP.SORT (หน้าเว็บใช้ตัวเดียวกันผ่าน sharedClientCode_)
function sortRecords_(records, sort) {
  return (records || []).slice().sort((a, b) => {
    for (let i = 0; i < (sort || []).length; i++) {
      const k = sort[i][0], d = sort[i][1] === 'desc' ? -1 : 1;
      const x = a[k], y = b[k];
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x == null ? '' : x).localeCompare(String(y == null ? '' : y));
      if (c) return c * d;
    }
    return 0;
  });
}

// PIN = ตัวเลข 6 หลัก · ใช้ระบุตัวผู้ใช้ด้วย จึงห้ามใช้ชุดที่เดาง่าย (เลขซ้ำทั้งหมด / เรียงขึ้น-ลง)
function validPin_(pin) {
  return /^[0-9]{6}$/.test(String(pin || ''));
}
function weakPin_(pin) {
  const p = String(pin || '');
  if (/^(\d)\1+$/.test(p)) return true;
  const up = '01234567890', down = '09876543210';
  return up.indexOf(p) >= 0 || down.indexOf(p) >= 0;
}

function validUsername_(u) {
  return /^[a-z0-9._-]{2,30}$/.test(String(u || ''));
}

// สรุปยอดตามสถานะ (หน้าเว็บใช้ตัวเดียวกันผ่าน sharedClientCode_)
function summarize_(records, statusKey, doneStatus) {
  const by = {};
  let done = 0;
  (records || []).forEach((r) => {
    const s = String(r[statusKey] || 'ไม่ระบุ');
    by[s] = (by[s] || 0) + 1;
    if (s === doneStatus) done++;
  });
  return { total: (records || []).length, done: done, open: (records || []).length - done, byStatus: by };
}

// วันที่ 'YYYY-MM-DD' บวก/ลบวัน (หน้าเว็บใช้ตัวเดียวกัน)
function addDays_(ymd, n) {
  const p = String(ymd).split('-').map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10);
}

// กำหนดส่งของบรรทัด = วันลูกค้านัดรับ (ถ้ามี) ไม่งั้น วันแจ้งเบิก + 1 (D+1)
// ส่งทัน = มีวันที่ส่งออก และไม่เกินกำหนดส่ง · สถานะยกเลิก ไม่นับ
function shipTarget_(r) {
  if (r.dueDate) return r.dueDate;
  const p = String(r.orderDate).split('-').map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2] + 1)).toISOString().slice(0, 10);
}

// รายการที่เกี่ยวกับช่วง from..to: แจ้งเบิกในช่วง หรือแจ้งก่อนช่วงแต่ยังไม่ส่ง/ส่งในช่วง (ใช้คำนวณยอดยกมา)
function inRange_(r, from, to) {
  if (!r.orderDate || r.orderDate > to) return false;
  return r.orderDate >= from || !r.shipDate || r.shipDate >= from;
}

// สรุป Dashboard ของช่วง from..to (หน้าเว็บเรียกเองหลังกรองช่องทาง/ประเภท) — ฟังก์ชันนี้ต้องไม่พึ่งตัวแปรภายนอก
function buildDashboard_(records, from, to, today) {
  const add = (ymd, n) => { const p = String(ymd).split('-').map(Number); return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10); };
  const target = (r) => r.dueDate || add(r.orderDate, 1);
  const q = (r) => Number(r.qty) || 0;
  const live = (records || []).filter((r) => r.status !== 'ยกเลิก' && r.orderDate);
  const inPeriod = live.filter((r) => r.orderDate >= from && r.orderDate <= to);
  const sum = (arr) => arr.reduce((a, r) => a + q(r), 0);
  today = today || new Date().toISOString().slice(0, 10);
  const asOf = to < today ? to : today;
  const isLate = (r) => (r.shipDate ? r.shipDate > target(r) : asOf > target(r));
  const k = {
    ordered: sum(inPeriod),
    orders: Object.keys(inPeriod.reduce((o, r) => { o[r.so] = 1; return o; }, {})).length,
    onTime: sum(inPeriod.filter((r) => r.shipDate && r.shipDate <= target(r))),
    shipped: sum(inPeriod.filter((r) => r.shipDate)),
    delivered: sum(inPeriod.filter((r) => r.status === 'ส่งสำเร็จ')),
    failed: sum(inPeriod.filter((r) => r.status === 'ไม่สำเร็จ')),
    pending: sum(live.filter((r) => !r.shipDate && r.orderDate <= to)),
    overdue: sum(live.filter((r) => !r.shipDate && r.orderDate <= to && asOf > target(r))),
    inTransit: sum(live.filter((r) => r.status === 'ระหว่างขนส่ง' && r.orderDate <= to)),
    amount: inPeriod.reduce((a, r) => a + (Number(r.amount) || 0), 0),
  };
  k.onTimePct = k.ordered ? k.onTime / k.ordered : null;
  // % สำเร็จแบบรายงานเดิม (Excel "Sheet1 (เป้)"): ส่งออกในช่วง ÷ (ยอดยกมาต้นช่วง + แจ้งเบิกในช่วง)
  // = เคลียร์งานในมือได้กี่ % (นับคันที่ส่งช้าด้วย) ต่างจาก onTimePct ที่ดูว่าส่งทันกำหนดหรือไม่
  k.opening = sum(live.filter((r) => r.orderDate < from && (!r.shipDate || r.shipDate >= from)));
  k.shippedInRange = sum(live.filter((r) => r.shipDate && r.shipDate >= from && r.shipDate <= to));
  k.workload = k.opening + k.ordered;
  k.clearPct = k.workload ? k.shippedInRange / k.workload : null;
  const lead = inPeriod.filter((r) => r.shipDate);
  const leadQty = sum(lead);
  k.leadDays = leadQty ? lead.reduce((a, r) => a + q(r) * Math.round((Date.parse(r.shipDate) - Date.parse(r.orderDate)) / 864e5), 0) / leadQty : null;

  // รายวัน: แจ้งเบิก · ส่งออก · ยอดค้างสิ้นวัน · ส่งทัน
  // + แบบรายงานเดิม: carry = รวมยอดยกมา (ค้างจากวันก่อน + แจ้งวันนี้) · clearPct = ส่งออกวันนั้น ÷ carry
  // · lateReasons = เหตุผลของคันที่เลยกำหนดแล้วยังไม่ส่ง ณ สิ้นวัน
  const days = [];
  for (let d = from; d <= to && days.length < 400; d = add(d, 1)) {
    const ord = live.filter((r) => r.orderDate === d);
    const future = d > asOf;
    const shipped = sum(live.filter((r) => r.shipDate === d));
    const carry = future ? null : sum(live.filter((r) => r.orderDate <= d && (!r.shipDate || r.shipDate >= d)));
    const lateReasons = {};
    if (!future) live.filter((r) => r.orderDate <= d && (!r.shipDate || r.shipDate > d) && target(r) < d).forEach((r) => {
      const x = r.reason || 'ยังไม่ระบุเหตุผล';
      lateReasons[x] = (lateReasons[x] || 0) + q(r);
    });
    days.push({
      date: d,
      ordered: sum(ord),
      shipped: shipped,
      onTime: sum(ord.filter((r) => r.shipDate && r.shipDate <= target(r))),
      backlog: future ? null : sum(live.filter((r) => r.orderDate <= d && (!r.shipDate || r.shipDate > d))),
      carry: carry,
      clearPct: carry ? shipped / carry : null,
      lateReasons: lateReasons,
    });
  }

  const groupBy = (key, keys) => {
    const out = {};
    (keys || []).forEach((x) => { out[x] = { ordered: 0, onTime: 0, pending: 0 }; });
    inPeriod.forEach((r) => {
      const g = out[r[key]] || (out[r[key]] = { ordered: 0, onTime: 0, pending: 0 });
      g.ordered += q(r);
      if (r.shipDate && r.shipDate <= target(r)) g.onTime += q(r);
    });
    live.filter((r) => !r.shipDate && r.orderDate <= to).forEach((r) => {
      const g = out[r[key]] || (out[r[key]] = { ordered: 0, onTime: 0, pending: 0 });
      g.pending += q(r);
    });
    return out;
  };

  // เหตุผล: นับจำนวนคันของบรรทัดที่ล่าช้าหรือไม่สำเร็จ (ไม่ระบุ = ยังไม่ได้ใส่เหตุผล)
  const reasons = {};
  inPeriod.filter((r) => isLate(r) || r.status === 'ไม่สำเร็จ').forEach((r) => {
    const x = r.reason || 'ยังไม่ระบุเหตุผล';
    reasons[x] = (reasons[x] || 0) + q(r);
  });

  // รุ่นที่ค้างส่งมากที่สุด
  const pend = {};
  live.filter((r) => !r.shipDate && r.orderDate <= to).forEach((r) => { pend[r.model] = (pend[r.model] || 0) + q(r); });
  const topPending = Object.keys(pend).map((m) => ({ model: m, qty: pend[m] })).sort((a, b) => b.qty - a.qty).slice(0, 8);

  return { from: from, to: to, asOf: asOf, kpi: k, days: days, byType: groupBy('ptype', ['จักรยานไฟฟ้า', 'มอไซค์ไฟฟ้า']),
    byChannel: groupBy('channel', ['Dealer', 'HP', 'สยามชัย']), reasons: reasons, topPending: topPending };
}

// รวมบรรทัดเป็นใบสั่งขาย (SO) — ใช้ในหน้ารายการและไทม์ไลน์
function groupOrders_(records) {
  const map = {}, list = [];
  (records || []).forEach((r) => {
    let o = map[r.so];
    if (!o) {
      o = map[r.so] = { so: r.so, orderDate: r.orderDate, channel: r.channel, customer: r.customer, shipTo: r.shipTo, dueDate: r.dueDate, lines: [], qty: 0, amount: 0, statuses: {} };
      list.push(o);
    }
    o.lines.push(r);
    o.qty += Number(r.qty) || 0;
    o.amount += Number(r.amount) || 0;
    o.statuses[r.status] = (o.statuses[r.status] || 0) + (Number(r.qty) || 0);
    if (r.orderDate < o.orderDate) o.orderDate = r.orderDate;
  });
  // สถานะของทั้งใบ = สถานะที่ "ล้าหลังที่สุด" ของบรรทัดที่ไม่ยกเลิก
  const order = ['ไม่สำเร็จ', 'รอส่ง', 'ระหว่างขนส่ง', 'ส่งสำเร็จ', 'ยกเลิก'];
  list.forEach((o) => {
    const has = Object.keys(o.statuses);
    o.status = order.filter((s) => has.indexOf(s) >= 0 && (s !== 'ยกเลิก' || has.length === 1))[0] || has[0];
    o.mixed = has.filter((s) => s !== 'ยกเลิก').length > 1;
    const ships = o.lines.map((l) => l.shipDate).filter(Boolean).sort();
    o.shipDate = ships.length ? ships[ships.length - 1] : '';
  });
  return list;
}

// ================================================================ 3) ชีต / cache
function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }

// หาชีต ถ้าไม่มีสร้างพร้อมหัวคอลัมน์ · ชีตเดิมที่ขาดคอลัมน์ใหม่ → เติมหัวคอลัมน์ต่อท้าย
function sheet_(name, headers) {
  const ss = ss_();
  const sh = ss.getSheetByName(name) || ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.appendRow(headers);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    return sh;
  }
  const have = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  const missing = headers.filter((h) => have.indexOf(h) < 0);
  if (missing.length) {
    const start = sh.getLastColumn() + 1;
    if (sh.getMaxColumns() < start + missing.length - 1) sh.insertColumnsAfter(sh.getMaxColumns(), missing.length);
    sh.getRange(1, start, 1, missing.length).setValues([missing]).setFontWeight('bold');
  }
  return sh;
}

function tz_() { return Session.getScriptTimeZone() || 'Asia/Bangkok'; }
function now_() { return Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd HH:mm:ss'); }

// ค่า Date จากชีต → ข้อความ (กัน timezone เพี้ยนฝั่งหน้าเว็บ)
function cellText_(v, type) {
  if (v instanceof Date) return Utilities.formatDate(v, tz_(), type === 'date' ? 'yyyy-MM-dd' : type === 'time' ? 'HH:mm' : 'yyyy-MM-dd HH:mm:ss');
  return v;
}

function readRecords_() {
  const hit = cacheGet_(CFG.CACHE_KEY);
  if (hit) return JSON.parse(hit);
  const sh = sheet_(CFG.DATA, dataHeaders_());
  const recs = rowsToRecords_(sh.getDataRange().getValues()).map((r) => {
    APP.FIELDS.forEach((f) => { r[f.key] = cellText_(r[f.key], f.type); });
    r.createdAt = cellText_(r.createdAt); r.updatedAt = cellText_(r.updatedAt);
    return r;
  });
  cachePut_(CFG.CACHE_KEY, JSON.stringify(recs));
  return recs;
}

// CacheService เก็บได้ ≤ 100KB ต่อคีย์ → แบ่งเป็นก้อน ~90KB
function cachePut_(key, str) {
  const size = 90000, n = Math.ceil(str.length / size) || 1, o = {};
  for (let i = 0; i < n; i++) o[key + '_' + i] = str.substr(i * size, size);
  o[key + '_n'] = String(n);
  try { CacheService.getScriptCache().putAll(o, CFG.CACHE_TTL); } catch (e) { /* ใหญ่เกิน cache ก็อ่านจากชีตแทน */ }
}
function cacheGet_(key) {
  const c = CacheService.getScriptCache(), n = Number(c.get(key + '_n'));
  if (!n) return null;
  const keys = [];
  for (let i = 0; i < n; i++) keys.push(key + '_' + i);
  const g = c.getAll(keys);
  let out = '';
  for (let i = 0; i < n; i++) { const p = g[key + '_' + i]; if (p == null) return null; out += p; }
  return out;
}
function cacheClear_(key) {
  const c = CacheService.getScriptCache(), n = Number(c.get(key + '_n')) || 0;
  const keys = [key + '_n'];
  for (let i = 0; i < n; i++) keys.push(key + '_' + i);
  c.removeAll(keys);
}

function log_(user, action, id, detail) {
  sheet_(CFG.LOG, CFG.LOG_HEADERS).appendRow([now_(), user, action, id || '', safeCell_(detail ? JSON.stringify(detail).slice(0, 1000) : '')]);
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try { return fn(); } finally { lock.releaseLock(); }
}

// ================================================================ 4) login / สิทธิ์
// PIN hash = HMAC-SHA256(salt + pin, PEPPER) · PEPPER อยู่ใน Script Properties (ไม่อยู่ในชีต) → ชีตหลุดอย่างเดียวเดา PIN ไม่ได้
function pepper_() {
  const p = PropertiesService.getScriptProperties();
  let v = p.getProperty('PEPPER');
  if (!v) { v = Utilities.getUuid() + Utilities.getUuid(); p.setProperty('PEPPER', v); }
  return v;
}
function hashPin_(salt, pin) {
  return Utilities.computeHmacSha256Signature(salt + String(pin), pepper_())
    .map((b) => ('0' + (b & 255).toString(16)).slice(-2)).join('');
}

function usersSheet_() { return sheet_(CFG.USERS, CFG.USER_HEADERS); }

function readUsers_() {
  const v = usersSheet_().getDataRange().getValues();
  return v.slice(1).map((r, i) => ({
    row: i + 2, username: String(r[0]).trim().toLowerCase(), name: String(r[1]), role: String(r[2]),
    salt: String(r[3]), hash: String(r[4]), mustChange: r[5] === true || String(r[5]).toUpperCase() === 'TRUE',
    active: !(r[6] === false || String(r[6]).toUpperCase() === 'FALSE'),
  })).filter((u) => u.username);
}
// หาผู้ใช้จาก PIN (เทียบ hash ทีละคน · ผู้ใช้ไม่กี่คนจึงเร็วพอ) · exceptUsername = ไม่นับคนนี้
function findUserByPin_(pin, exceptUsername) {
  return readUsers_().filter((u) => u.username !== exceptUsername && hashPin_(u.salt, pin) === u.hash)[0] || null;
}
// ตรวจ PIN ใหม่: 6 หลัก · ไม่เดาง่าย · ไม่ซ้ำกับคนอื่น (ข้อความไม่บอกว่าซ้ำกับใคร)
function checkNewPin_(pin, username) {
  if (!validPin_(pin)) throw new Error('PIN ต้องเป็นตัวเลข 6 หลัก');
  if (weakPin_(pin)) throw new Error('PIN นี้เดาง่ายเกินไป (เลขซ้ำหรือเลขเรียง) กรุณาเลือกชุดอื่น');
  if (findUserByPin_(pin, username)) throw new Error('PIN นี้ใช้ไม่ได้ กรุณาเลือกชุดอื่น');
}
function findUser_(username) {
  username = String(username || '').trim().toLowerCase();
  return readUsers_().filter((u) => u.username === username)[0] || null;
}
function writeUser_(u, pin) {
  const sh = usersSheet_();
  let salt = u.salt, hash = u.hash;
  if (pin) { salt = Utilities.getUuid(); hash = hashPin_(salt, pin); }
  const row = [u.username, safeCell_(u.name), u.role, salt, hash, !!u.mustChange, u.active !== false, u.createdAt || now_()];
  if (u.row) sh.getRange(u.row, 1, 1, row.length).setValues([row]);
  else sh.appendRow(row);
}

const me_ = (u) => ({ username: u.username, name: u.name, role: u.role, roleName: ROLES[u.role] || u.role, mustChangePin: u.mustChange });

// ตรวจ token → ผู้ใช้ · action = ชื่อใน PERMS (ไม่ใส่ = แค่ต้อง login)
function auth_(token, action) {
  const username = token && CacheService.getScriptCache().get('s_' + token);
  const u = username && findUser_(username);
  if (!u || !u.active) throw new Error('SESSION หมดอายุ กรุณาเข้าสู่ระบบใหม่');
  if (u.mustChange && action) throw new Error('กรุณาเปลี่ยน PIN ก่อนใช้งาน');
  if (action && !can_(u.role, action)) throw new Error('ไม่มีสิทธิ์ทำรายการนี้');
  return u;
}

// รันครั้งเดียวจากตัวแก้ไข Apps Script: สร้างชีต + ผู้ใช้ admin (PIN 123456 ระบบจะบังคับเปลี่ยนตอน login ครั้งแรก)
function setup() {
  sheet_(CFG.DATA, dataHeaders_());
  sheet_(CFG.LOG, CFG.LOG_HEADERS);
  pepper_();
  if (!readUsers_().length) {
    writeUser_({ username: 'admin', name: 'ผู้ดูแลระบบ', role: 'admin', mustChange: true }, CFG.FIRST_PIN);
    Logger.log('สร้างผู้ใช้ admin / PIN ' + CFG.FIRST_PIN + ' แล้ว — login ครั้งแรกระบบจะให้เปลี่ยน PIN');
  }
  return 'ok';
}

// ================================================================ 5) ฟังก์ชันที่หน้าเว็บเรียก (google.script.run หรือผ่าน doPost)
// เข้าระบบด้วย PIN 6 หลักอย่างเดียว (PIN ของแต่ละคนไม่ซ้ำกัน จึงรู้ว่าเป็นใคร)
function login(pin) {
  pin = String(pin == null ? '' : pin).trim();
  const c = CacheService.getScriptCache(), lk = 'fail_all';
  if (Number(c.get(lk)) >= CFG.MAX_FAIL) throw new Error('ใส่ PIN ผิดหลายครั้ง ระบบปิดการเข้าใช้ชั่วคราว กรุณารอ ' + CFG.LOCK_SEC / 60 + ' นาทีแล้วลองใหม่');
  const u = validPin_(pin) ? findUserByPin_(pin) : null;
  if (!u || !u.active) {
    c.put(lk, String((Number(c.get(lk)) || 0) + 1), CFG.LOCK_SEC);
    throw new Error('PIN ไม่ถูกต้อง');
  }
  const token = Utilities.getUuid() + Utilities.getUuid();
  c.put('s_' + token, u.username, CFG.SESSION_TTL);
  return { token: token, me: me_(u) };
}

function logout(token) {
  if (token) CacheService.getScriptCache().remove('s_' + token);
  return true;
}

function changePin(token, oldPin, newPin) {
  const u = auth_(token);
  if (hashPin_(u.salt, oldPin) !== u.hash) throw new Error('PIN เดิมไม่ถูกต้อง');
  newPin = String(newPin == null ? '' : newPin).trim();
  if (newPin === String(oldPin)) throw new Error('PIN ใหม่ต้องไม่ซ้ำ PIN เดิม');
  // PIN ซ้ำกับคนอื่น → นับเป็นครั้งผิดด้วย กันการใช้หน้านี้ไล่เดา PIN ของคนอื่น
  const c = CacheService.getScriptCache();
  if (Number(c.get('fail_all')) >= CFG.MAX_FAIL) throw new Error('ลองหลายครั้งเกินไป กรุณารอ ' + CFG.LOCK_SEC / 60 + ' นาทีแล้วลองใหม่');
  withLock_(() => {
    try { checkNewPin_(newPin, u.username); }
    catch (e) { if (/ใช้ไม่ได้/.test(e.message)) c.put('fail_all', String((Number(c.get('fail_all')) || 0) + 1), CFG.LOCK_SEC); throw e; }
    u.mustChange = false;
    writeUser_(u, newPin);
  });
  log_(u.username, 'เปลี่ยน PIN', '', null);
  return { me: me_(u) };
}

// opts = { from, to } ('YYYY-MM-DD') · ไม่ใส่ = 2 เดือนล่าสุด
function getData(token, opts) {
  const u = auth_(token, 'getData');
  opts = opts || {};
  const ymd = /^\d{4}-\d{2}-\d{2}$/;
  const today = Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd');
  const to = ymd.test(opts.to || '') ? opts.to : today;
  let from = ymd.test(opts.from || '') ? opts.from : addDays_(to, -60);
  if (from > to) throw new Error('ช่วงวันที่ไม่ถูกต้อง');
  if (from < addDays_(to, -APP.RANGE_MAX_DAYS)) from = addDays_(to, -APP.RANGE_MAX_DAYS);
  const statusField = APP.FIELDS.filter((f) => f.status)[0];
  const records = readRecords_().filter((r) => inRange_(r, from, to));
  return {
    me: me_(u),
    app: { name: APP.NAME, short: APP.SHORT, noun: APP.RECORD_NOUN, fields: APP.FIELDS, done: APP.DONE_STATUS, roles: ROLES,
      openLabel: APP.OPEN_LABEL || 'ค้างอยู่', tone: APP.STATUS_TONE || {}, sort: APP.SORT || [['id', 'desc']], ownOnly: !!APP.OWN_ONLY },
    can: Object.keys(PERMS).reduce((o, a) => { o[a] = can_(u.role, a); return o; }, {}),
    range: { from: from, to: to },
    records: records,
    summary: statusField ? summarize_(records, statusField.key, APP.DONE_STATUS) : null,
    updated: now_(),
  };
}

// บันทึกหลายรายการในครั้งเดียว (เพิ่มใหม่ = ไม่มี id · แก้ = มี id) — ทั้งชุดผ่านหรือไม่บันทึกเลย
function saveMany_(u, inputs) {
  if (!Array.isArray(inputs) || !inputs.length) throw new Error('ไม่มีรายการที่จะบันทึก');
  if (inputs.length > 200) throw new Error('บันทึกได้ครั้งละไม่เกิน 200 รายการ');
  const recs = inputs.map((inp, i) => {
    try { return validateRecord_(inp); } catch (e) { throw new Error((inputs.length > 1 ? 'รายการที่ ' + (i + 1) + ': ' : '') + e.message); }
  });
  return withLock_(() => {
    const sh = sheet_(CFG.DATA, dataHeaders_());
    const values = sh.getDataRange().getValues();
    const head = values[0].map(String);
    const idCol = head.indexOf('ID');
    const stamp = now_();
    const ids = values.slice(1).map((r) => String(r[idCol]));
    cacheClear_(CFG.CACHE_KEY);   // กติกาตรวจกับข้อมูลล่าสุดในชีต ไม่ใช่ cache
    const current = readRecords_();
    const yymmdd = Utilities.formatDate(new Date(), tz_(), 'yyMMdd');
    const updates = [], appends = [], saved = [];
    recs.forEach((rec, i) => {
      const id = inputs[i] && inputs[i].id ? String(inputs[i].id) : '';
      const at = id ? values.findIndex((r, k) => k > 0 && String(r[idCol]) === id) : -1;
      const pre = inputs.length > 1 ? 'รายการที่ ' + (i + 1) + ': ' : '';
      if (id && at < 0) throw new Error(pre + 'ไม่พบรายการ ' + id + ' (อาจถูกลบไปแล้ว)');
      const old = id ? rowsToRecords_([values[0], values[at]])[0] : null;
      if (old && !canEditRecord_(u, old)) throw new Error(pre + 'แก้ไขได้เฉพาะรายการของตัวเอง');
      try { beforeSave_(rec, { records: current, id: id, old: old, user: me_(u) }); } catch (e) { throw new Error(pre + e.message); }
      if (id) {
        updates.push({ row: at + 1, rec: Object.assign({}, rec, { id: id, createdBy: old.createdBy, createdAt: old.createdAt, updatedBy: u.username, updatedAt: stamp }) });
        saved.push(['แก้ไข', id, rec]);
      } else {
        const newId = nextId_(ids, APP.ID_PREFIX, yymmdd);
        ids.push(newId);
        appends.push(Object.assign({}, rec, { id: newId, createdBy: u.username, createdAt: stamp, updatedBy: '', updatedAt: '' }));
        saved.push(['เพิ่ม', newId, rec]);
      }
    });
    updates.forEach((x) => sh.getRange(x.row, 1, 1, head.length).setValues([recordToRow_(x.rec, head)]));
    if (appends.length) {
      const start = sh.getLastRow() + 1, need = start + appends.length - 1 - sh.getMaxRows();
      if (need > 0) sh.insertRowsAfter(sh.getMaxRows(), need);
      sh.getRange(start, 1, appends.length, head.length).setValues(appends.map((r) => recordToRow_(r, head)));
    }
    saved.forEach((x) => log_(u.username, x[0], x[1], x[2]));
    cacheClear_(CFG.CACHE_KEY);
    return saved.map((x) => x[1]);
  });
}

function saveRecord(token, input, opts) {
  const u = auth_(token, 'saveRecord');
  saveMany_(u, [input]);
  return getData(token, opts);
}

// เพิ่มใบสั่งขายหลายบรรทัด หรือแก้หลายรายการพร้อมกัน
function saveRecords(token, inputs, opts) {
  const u = auth_(token, 'saveRecords');
  saveMany_(u, inputs);
  return getData(token, opts);
}

// อัปเดตเฉพาะช่องที่ส่งมา (เช่น วันที่ส่งออก/สถานะ) ให้หลายรายการ — อ่านค่าล่าสุดจากชีตก่อนรวม
const BULK_KEYS_ = ['shipDate', 'status', 'doneDate', 'reason', 'note', 'dueDate'];
function bulkUpdate(token, ids, patch, opts) {
  const u = auth_(token, 'bulkUpdate');
  if (!Array.isArray(ids) || !ids.length) throw new Error('ยังไม่ได้เลือกรายการ');
  patch = patch || {};
  const keys = Object.keys(patch).filter((k) => BULK_KEYS_.indexOf(k) >= 0);
  if (!keys.length) throw new Error('ไม่มีข้อมูลที่จะอัปเดต');
  cacheClear_(CFG.CACHE_KEY);
  const byId = {};
  readRecords_().forEach((r) => { byId[r.id] = r; });
  const inputs = ids.map((id) => {
    const r = byId[String(id)];
    if (!r) throw new Error('ไม่พบรายการ ' + id + ' (อาจถูกลบไปแล้ว)');
    const x = Object.assign({}, r);
    keys.forEach((k) => { x[k] = patch[k]; });
    return x;
  });
  saveMany_(u, inputs);
  return getData(token, opts);
}

// ประวัติการแก้ไขของรายการ (จากชีต LOG) — ใช้แสดงไทม์ไลน์ในหน้ารายละเอียด
function getHistory(token, ids) {
  auth_(token, 'getHistory');
  const want = {};
  (Array.isArray(ids) ? ids : [ids]).slice(0, 200).forEach((id) => { want[String(id)] = 1; });
  const v = sheet_(CFG.LOG, CFG.LOG_HEADERS).getDataRange().getValues();
  return v.slice(1).filter((r) => want[String(r[3])]).map((r) => {
    let detail = null;
    try { detail = JSON.parse(String(r[4]).replace(/^'/, '')); } catch (e) { detail = null; }
    return { at: cellText_(r[0]), user: String(r[1]), action: String(r[2]), id: String(r[3]), detail: detail };
  });
}

function deleteRecord(token, id, opts) {
  const u = auth_(token, 'deleteRecord');
  id = String(id || '');
  return withLock_(() => {
    const sh = sheet_(CFG.DATA, dataHeaders_());
    const values = sh.getDataRange().getValues();
    const idCol = values[0].map(String).indexOf('ID');
    const at = values.findIndex((r, i) => i > 0 && String(r[idCol]) === id);
    if (at < 0) throw new Error('ไม่พบรายการ ' + id);
    const old = rowsToRecords_([values[0], values[at]])[0];
    if (!canEditRecord_(u, old)) throw new Error('ลบได้เฉพาะรายการของตัวเอง');
    log_(u.username, 'ลบ', id, old);
    sh.deleteRow(at + 1);
    cacheClear_(CFG.CACHE_KEY);
    return getData(token, opts);
  });
}

function listUsers(token) {
  auth_(token, 'listUsers');
  return readUsers_().map((u) => ({ username: u.username, name: u.name, role: u.role, active: u.active, mustChangePin: u.mustChange }));
}

// เพิ่ม/แก้ผู้ใช้ · ใส่ pin = ตั้ง PIN ชั่วคราว (ผู้ใช้ต้องเปลี่ยนตอน login)
function saveUser(token, input) {
  const admin = auth_(token, 'saveUser');
  input = input || {};
  const username = String(input.username || '').trim().toLowerCase();
  if (!validUsername_(username)) throw new Error('Username ใช้ a-z 0-9 . _ - ยาว 2–30 ตัว');
  if (!ROLES[input.role]) throw new Error('Role ไม่ถูกต้อง');
  const name = String(input.name || '').trim();
  if (!name) throw new Error('กรุณาใส่ชื่อ');
  const pin = String(input.pin || '').trim();
  return withLock_(() => {
    const old = findUser_(username);
    if (!old && !pin) throw new Error('ผู้ใช้ใหม่ต้องตั้ง PIN ชั่วคราว');
    if (pin) checkNewPin_(pin, username);
    const users = readUsers_();
    const admins = users.filter((x) => x.role === 'admin' && x.active && x.username !== username).length;
    if (old && old.role === 'admin' && (input.role !== 'admin' || input.active === false) && admins === 0) throw new Error('ต้องมีผู้ดูแลระบบที่ใช้งานอยู่อย่างน้อย 1 คน');
    const u = Object.assign({}, old || {}, { username: username, name: name, role: input.role, active: input.active !== false });
    if (pin) u.mustChange = true;
    writeUser_(u, pin);
    log_(admin.username, old ? 'แก้ไขผู้ใช้' : 'เพิ่มผู้ใช้', username, { role: u.role, active: u.active, resetPin: !!pin });
    return listUsers(token);
  });
}

function deleteUser(token, username) {
  const admin = auth_(token, 'deleteUser');
  username = String(username || '').trim().toLowerCase();
  if (username === admin.username) throw new Error('ลบบัญชีตัวเองไม่ได้');
  return withLock_(() => {
    const u = findUser_(username);
    if (!u) throw new Error('ไม่พบผู้ใช้');
    usersSheet_().deleteRow(u.row);
    log_(admin.username, 'ลบผู้ใช้', username, null);
    return listUsers(token);
  });
}

// ================================================================ 6) web app
// เปิด URL /exec ตรง ๆ → หน้าเว็บของ Apps Script (google.script.run)
function doGet() {
  return HtmlService.createTemplateFromFile('Index').evaluate()
    .setTitle(APP.NAME)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function include_(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}

// โค้ดที่หน้าเว็บใช้ร่วมกับเซิร์ฟเวอร์
function sharedClientCode_() {
  return [summarize_, sortRecords_, addDays_, shipTarget_, buildDashboard_, groupOrders_].map((f) => f.toString()).join('\n');
}

// ฟังก์ชันที่เรียกผ่าน doPost ได้ (args ตามลำดับพารามิเตอร์)
const API_ = { login: login, logout: logout, changePin: changePin, getData: getData, getHistory: getHistory, saveRecord: saveRecord, saveRecords: saveRecords, bulkUpdate: bulkUpdate, deleteRecord: deleteRecord, listUsers: listUsers, saveUser: saveUser, deleteUser: deleteUser };

// POST จากหน้าเว็บบน GitHub Pages: body = {action, args} (text/plain JSON กัน CORS preflight)
// ทุก action ยกเว้น login/logout ต้องมี token จาก login (auth_) · ถ้าภายหลังย้ายไปอยู่หลัง Worker proxy
// ให้ตั้ง PROXY_KEY ใน Script Properties → ระบบจะบังคับให้ body มี key ตรงกัน
// ห้าม log body (มี PIN/token)
function doPost(e) {
  return ContentService.createTextOutput(JSON.stringify(handlePost_(e && e.postData ? e.postData.contents : '')))
    .setMimeType(ContentService.MimeType.JSON);
}

function handlePost_(text) {
  try {
    text = String(text || '');
    if (!text || text.length > 200000) throw new Error('คำขอไม่ถูกต้อง');
    let req;
    try { req = JSON.parse(text); } catch (err) { throw new Error('คำขอไม่ถูกต้อง'); }
    const want = PropertiesService.getScriptProperties().getProperty('PROXY_KEY');
    if (!req || typeof req !== 'object') throw new Error('คำขอไม่ถูกต้อง');
    if (want && req.key !== want) throw new Error('ไม่อนุญาต');
    const fn = Object.prototype.hasOwnProperty.call(API_, req.action) ? API_[req.action] : null;
    if (!fn) throw new Error('ไม่รู้จัก action');
    const args = Array.isArray(req.args) ? req.args : [];
    return { ok: true, data: fn.apply(null, args) };
  } catch (err) {
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
}
