/**
 * รายงานส่งออกขนส่ง — Google Apps Script (สร้างจาก webapp-starter)
 * ชีต DATA = ข้อมูล · USERS = ผู้ใช้ (PIN เก็บแบบ hash) · LOG = ประวัติการแก้ไข  (สร้างอัตโนมัติด้วย setup)
 *
 * ส่วนของไฟล์:  1) CONFIG  2) pure logic (ทดสอบได้ด้วย tools/test_logic.js)  3) ชีต/cache
 *              4) login/สิทธิ์  5) ฟังก์ชันที่หน้าเว็บเรียก  6) web app (doGet/doPost)
 * ฟังก์ชันที่ลงท้าย _ = ภายใน (หน้าเว็บเรียกไม่ได้)
 */

// ================================================================ 1) CONFIG — แก้เฉพาะบล็อกนี้
// ข้อมูลแบบเดียวกับชีต "Sheet1 (เป้)": 1 แถว = ยอดของ 1 วัน × 1 ประเภท (E-Bike / E-Motor)
// กรอกเฉพาะ แจ้งเบิก · ส่งออก · เหตุผล — "รวมยอดยกมา" และ "% ทัน D+1" ระบบคำนวณเอง (dailyReport_)
const APP = {
  NAME: 'รายงานส่งออกขนส่ง',
  SHORT: 'EM',
  RECORD_NOUN: 'ยอดรายวัน',
  ID_PREFIX: 'D',                          // เลขที่ภายใน = D + yyMMdd + -001
  // type: text | textarea | number | date | select  (date เก็บในชีตเป็นข้อความ)
  FIELDS: [
    { key: 'date', label: 'วันที่แจ้งเบิก', type: 'date', required: true },
    { key: 'ptype', label: 'ประเภท', type: 'select', options: ['E-Bike', 'E-Motor'], required: true },
    { key: 'ordered', label: 'Order แจ้งเบิก', type: 'number', unit: 'คัน' },
    { key: 'shipped', label: 'ส่งออก', type: 'number', unit: 'คัน' },   // คันที่ส่งออกไปในวันนั้น (ทั้งของใหม่และค้างเก่า)
    { key: 'opening', label: 'ยอดยกมาตั้งต้น', type: 'number', unit: 'คัน' },   // เว้นว่าง = ต่อจากวันก่อน
    { key: 'reasons', label: 'เหตุผลที่ไม่สำเร็จ / จำนวนคัน', type: 'text' },   // "สินค้าหมด=8; ลูกค้าระบุวันรับ"
    { key: 'note', label: 'หมายเหตุ', type: 'textarea' },
  ],
  TYPE_NAMES: { 'E-Bike': 'Electric Bicycle (E-Bike)', 'E-Motor': 'Electric Motorcycle (E-Motor)' },
  REASONS: ['สินค้าหมด', 'ลูกค้าระบุวันรับ', 'รอประกอบ', 'รอรอบออกFZ', 'รถขนส่งไม่พอ', 'เอกสาร/ข้อมูลไม่ครบ', 'ติดต่อลูกค้าไม่ได้', 'สินค้าเสียหาย', 'อื่น ๆ'],
  SORT: [['date', 'desc'], ['ptype', 'asc']],
  OWN_ONLY: false,
};

// กติกาเฉพาะงาน — เรียกหลังตรวจฟิลด์ ภายใน lock ด้วยข้อมูลล่าสุดจากชีต
// throw new Error('ข้อความไทย') เพื่อปฏิเสธ · แก้ค่าใน rec ได้ · ctx = { records, id, old, user }
function beforeSave_(rec, ctx) {
  ['ordered', 'shipped', 'opening'].forEach((k) => {
    if (rec[k] !== '' && !(Number.isInteger(rec[k]) && rec[k] >= 0)) throw new Error(APP.FIELDS.filter((f) => f.key === k)[0].label + ' ต้องเป็นจำนวนเต็มไม่ติดลบ');
  });
  const rs = parseReasons_(rec.reasons);
  rs.forEach((x) => {
    if (APP.REASONS.indexOf(x.reason) < 0) throw new Error('เหตุผล "' + x.reason + '" ไม่อยู่ในรายการ');
    if (x.qty !== '' && !(Number.isInteger(x.qty) && x.qty > 0)) throw new Error('จำนวนคันของเหตุผล "' + x.reason + '" ต้องเป็นจำนวนเต็มมากกว่า 0');
  });
  rec.reasons = rs.map((x) => x.reason + (x.qty !== '' ? '=' + x.qty : '')).join('; ');
  if (rec.ordered === '' && rec.shipped === '' && rec.opening === '' && !rec.reasons && !rec.note) throw new Error('ยังไม่ได้กรอกยอด');
  // 1 วัน มีได้ 1 แถวต่อประเภท
  const dup = (ctx.records || []).filter((r) => r.date === rec.date && r.ptype === rec.ptype && r.id !== ctx.id)[0];
  if (dup) throw new Error('มียอด ' + rec.ptype + ' ของวันที่ ' + rec.date + ' แล้ว ให้แก้ไขแถวเดิม');
}

const ROLES = { admin: 'ผู้ดูแลระบบ', staff: 'พนักงาน', viewer: 'ดูอย่างเดียว' };
// action → role ที่ทำได้ (แก้ตรงนี้ถ้าต้องการสิทธิ์แบบอื่น)
const PERMS = {
  getData: ['admin', 'staff', 'viewer'],
  getHistory: ['admin', 'staff', 'viewer'],
  saveRecord: ['admin', 'staff'],
  saveRecords: ['admin', 'staff'],
  deleteRecord: ['admin', 'staff'],
  listUsers: ['admin'],
  saveUser: ['admin'],
  deleteUser: ['admin'],
  saveIssue: ['admin', 'staff'],     // เปิด/ตอบ/ปิดปัญหาค้าง
  deleteIssue: ['admin'],
};
const CFG = {
  DATA: 'DAILY',   // ชีตใหม่ (ชีต DATA แบบรายใบสั่งขายเดิมไม่ถูกใช้แล้ว)
  USERS: 'USERS', LOG: 'LOG', ISSUES: 'ISSUES',
  CACHE_KEY: 'daily_v1', CACHE_TTL: 300, SESSION_TTL: 6 * 3600,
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

// ---------------------------------------------------------------- ปัญหาค้าง (ชีต ISSUES)
// 1 แถว = 1 เรื่อง เช่น "สินค้าหมด · EM9 ขาด 10 คัน · ฝ่ายผลิต · รับ 20 ธ.ค." ค้างจนกว่าจะกดปิด
// ไม่เกี่ยวกับการคำนวณ % ทัน D+1 · history = ประวัติคำตอบ (กำหนดรับ/คำตอบ) เก็บเป็น JSON ในเซลล์
const ISSUE_COLS = [['id', 'ID'], ['ptype', 'ประเภท'], ['opened', 'วันที่เปิด'], ['reason', 'ปัญหา'], ['model', 'รุ่น'], ['qty', 'ขาด (คัน)'],
  ['owner', 'ผู้รับผิดชอบ'], ['due', 'กำหนดรับ'], ['answer', 'คำตอบล่าสุด'], ['status', 'สถานะ'], ['closed', 'วันที่ปิด'], ['history', 'ประวัติคำตอบ']]
  .concat(META_KEYS.map((k, i) => [k, META_HEADERS[i]]));
const ISSUE_DATES = ['opened', 'due', 'closed'];
function issueHeaders_() { return ISSUE_COLS.map((c) => c[1]); }

// ชื่อรุ่นให้เหมือนกันเสมอ: ตัดช่องว่างซ้ำ + ตัวพิมพ์ใหญ่ ("Em9 " → "EM9")
function normModel_(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().toUpperCase();
}

function validateIssue_(input) {
  input = input || {};
  const s = (k) => (input[k] == null ? '' : String(input[k]).trim());
  const ymd = /^\d{4}-\d{2}-\d{2}$/;
  const types = APP.FIELDS.filter((x) => x.key === 'ptype')[0].options;
  const out = { ptype: s('ptype'), opened: s('opened'), reason: s('reason'), model: normModel_(input.model), owner: s('owner'),
    due: s('due'), answer: s('answer'), status: s('status') === 'closed' ? 'closed' : 'open', closed: '' };
  if (types.indexOf(out.ptype) < 0) throw new Error('ประเภท ต้องเลือกจากรายการ');
  if (!ymd.test(out.opened)) throw new Error('กรุณากรอก วันที่เปิดปัญหา');
  if (APP.REASONS.indexOf(out.reason) < 0) throw new Error('ปัญหา ต้องเลือกจากรายการ');
  if (!out.model) throw new Error('กรุณากรอก รุ่น');
  if (out.model.length > 40) throw new Error('รุ่น ยาวเกินไป');
  const q = Number(s('qty').replace(/,/g, ''));
  if (s('qty') === '' || !Number.isInteger(q) || q <= 0) throw new Error('ขาด (คัน) ต้องเป็นจำนวนเต็มมากกว่า 0');
  out.qty = q;
  if (!out.owner) throw new Error('กรุณากรอก ผู้รับผิดชอบ');
  if (out.owner.length > 60) throw new Error('ผู้รับผิดชอบ ยาวเกินไป');
  if (out.due && !ymd.test(out.due)) throw new Error('กำหนดรับ ต้องเป็นวันที่ (ปปปป-ดด-วว)');
  if (out.due && out.due < out.opened) throw new Error('กำหนดรับ ต้องไม่ก่อนวันที่เปิดปัญหา');
  if (out.answer.length > 500) throw new Error('คำตอบ ยาวเกินไป');
  if (out.status === 'closed') {
    out.closed = s('closed');
    if (!ymd.test(out.closed)) throw new Error('กรุณากรอก วันที่ได้รับของ / ปิดปัญหา');
    if (out.closed < out.opened) throw new Error('วันที่ปิด ต้องไม่ก่อนวันที่เปิดปัญหา');
  }
  return out;
}

// closed = ปิดแล้ว · wait = รอตอบ (ยังไม่มีกำหนดรับ) · late = เลยกำหนดรับแล้วยังไม่ปิด · due = รอรับ
function issueStatus_(iss, today) {
  if (iss.status === 'closed') return 'closed';
  if (!iss.due) return 'wait';
  return iss.due < today ? 'late' : 'due';
}

// ปัญหาที่ค้างอยู่ในช่วงวันที่ดู: เปิดไม่หลังวันสิ้นช่วง และยังไม่ปิด หรือปิดไม่ก่อนวันเริ่มช่วง
function issuesInRange_(issues, from, to) {
  return (issues || []).filter((x) => x.opened && x.opened <= to && (x.status !== 'closed' || !x.closed || x.closed >= from));
}

// จำนวนครั้งที่เลื่อนกำหนดรับ (กำหนดรับเปลี่ยนจากวันหนึ่งไปอีกวัน)
function issueMoves_(history) {
  let n = 0, last = '';
  (history || []).forEach((h) => {
    if (h && h.due) { if (last && h.due !== last) n++; last = h.due; }
  });
  return n;
}

function rowToIssue_(head, r) {
  const o = {};
  ISSUE_COLS.forEach(([k, label]) => {
    const i = head.indexOf(label);
    o[k] = i < 0 ? '' : r[i];
  });
  o.id = String(o.id);
  o.model = String(o.model);
  o.owner = String(o.owner);
  o.answer = String(o.answer);
  o.qty = Number(o.qty) || 0;
  o.status = String(o.status) === 'ปิดแล้ว' ? 'closed' : 'open';
  let h = [];
  try { h = JSON.parse(String(o.history || '[]')); } catch (e) { h = []; }
  o.history = Array.isArray(h) ? h : [];
  return o;
}

function issueToRow_(o, head) {
  const by = {};
  ISSUE_COLS.forEach(([k, label]) => {
    let v = o[k] == null ? '' : o[k];
    if (k === 'status') v = v === 'closed' ? 'ปิดแล้ว' : 'ค้าง';
    else if (k === 'history') v = JSON.stringify(v || []);
    else if (ISSUE_DATES.indexOf(k) >= 0) v = v ? "'" + v : '';
    else if (k !== 'qty') v = safeCell_(v);
    by[label] = v;
  });
  return head.map((h) => (by[h] === undefined ? '' : by[h]));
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

// วันที่ 'YYYY-MM-DD' บวก/ลบวัน (หน้าเว็บใช้ตัวเดียวกัน)
function addDays_(ymd, n) {
  const p = String(ymd).split('-').map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10);
}

// "สินค้าหมด=8; ลูกค้าระบุวันรับ" → [{reason:'สินค้าหมด', qty:8}, {reason:'ลูกค้าระบุวันรับ', qty:''}]
function parseReasons_(text) {
  return String(text == null ? '' : text).split(/[;\n]/).map((s) => s.trim()).filter(Boolean).map((s) => {
    const m = s.match(/^(.*?)\s*[=:]\s*([^=:]*)$/);
    const reason = (m ? m[1] : s).trim(), q = m ? m[2].trim() : '';
    return { reason: reason, qty: q === '' ? '' : Number(q.replace(/,/g, '')) };
  });
}

// รายงานรายวันแบบชีต "Sheet1 (เป้)" ของ 1 ประเภท (records = ยอดรายวันของประเภทนั้น ทุกวันจนถึง to)
//   รวมยอดยกมา(วันนี้) = รวมยอดยกมา(เมื่อวาน) − ส่งออก(เมื่อวาน) + แจ้งเบิก(วันนี้)   [Excel: =D4-E4+C5]
//   วันที่กรอก "ยอดยกมาตั้งต้น" → รวมยอดยกมา = ยอดยกมาตั้งต้น + แจ้งเบิกวันนั้น (เริ่มนับใหม่ เช่น ต้นเดือน)
//   รวมช่วง: ยกมาต้นช่วง + แจ้งเบิกทั้งช่วง = งานทั้งหมด · ค้างยกไป = งานทั้งหมด − ส่งออก
// % ทัน D+1 (ระบบจับคู่): แจ้งเบิกวันนี้ ส่งวันนี้หรือพรุ่งนี้ = ทัน
//   ยอดส่งออกของแต่ละวัน ตัดให้แจ้งเบิกของเมื่อวานก่อน (วันนี้คือวันสุดท้ายที่ยังทัน) → แจ้งเบิกวันนี้ → ค้างเก่าสุดก่อน
//   ทัน D+1(วัน D) = ส่วนของแจ้งเบิกวัน D ที่ถูกตัดในวัน D หรือ D+1 · % = ทัน D+1 ÷ แจ้งเบิก
//   ผลของวัน D ยังรอ (pending) จนกว่าจะกรอกยอดส่งของวัน D+1 หรือพ้นวัน D+1 ไปแล้ว — ไม่นับในรวมช่วง
// วันหลัง lastDay (วันนี้ หรือวันล่าสุดที่มีข้อมูล) ไม่แสดง · records ควรมีถึง to+1 วัน · ฟังก์ชันนี้ต้องไม่พึ่งตัวแปรภายนอก
function dailyReport_(records, from, to, today) {
  const add = (ymd, n) => { const p = String(ymd).split('-').map(Number); return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10); };
  const num = (v) => (v === '' || v == null || isNaN(Number(v)) ? null : Number(v));
  const parse = (text) => String(text == null ? '' : text).split(/[;\n]/).map((s) => s.trim()).filter(Boolean).map((s) => {
    const m = s.match(/^(.*?)\s*[=:]\s*([^=:]*)$/);
    return { reason: (m ? m[1] : s).trim(), qty: m && m[2].trim() !== '' ? Number(m[2].trim()) : null };
  });
  const byDate = {}, toNext = add(to, 1);
  (records || []).forEach((r) => { if (r.date && r.date <= toNext) byDate[r.date] = r; });
  const dates = Object.keys(byDate).filter((d) => d <= to).sort();
  const latest = dates.length && dates[dates.length - 1] > today ? dates[dates.length - 1] : today;
  const lastDay = latest < to ? latest : to;
  const start = dates.length && dates[0] < from ? dates[0] : from;
  const days = [];
  const sum = { opening: null, ordered: 0, shipped: 0, workload: 0, pct: null, left: 0, reasons: {}, entered: 0, ontime: 0, due: 0, pending: 0 };
  let carry = 0, prevShipped = 0;
  // คิวแจ้งเบิกที่ยังไม่ได้ส่ง: { day, qty, ontime } · day '' = ยอดยกมาตั้งต้น (นับเป็นค้างเก่า)
  let queue = [];
  const bucket = {}, alloc = {};
  // ตัดยอดส่งออกของวัน d · เก็บรายละเอียดไว้แสดงวิธีคิด: alloc[d] = ส่งให้ {yest เมื่อวาน, today วันนี้, old ค้างเก่า, over เกินยอดที่มี}
  //   bucket[วันแจ้งเบิก] = { same ส่งวันเดียวกัน, next ส่งวันถัดไป, late ส่งช้ากว่านั้น }
  const shipDay = (d, qty) => {
    const yest = add(d, -1), a = { yest: 0, today: 0, old: 0, over: 0 };
    const order = queue.filter((b) => b.day === yest).concat(queue.filter((b) => b.day === d), queue.filter((b) => b.day !== yest && b.day !== d));
    order.forEach((b) => {
      const m = Math.min(qty, b.qty);
      if (m <= 0) return;
      b.qty -= m; qty -= m;
      if (b.day === d) { b.ontime += m; b.same += m; a.today += m; } else if (b.day === yest) { b.ontime += m; b.next += m; a.yest += m; } else { b.late += m; a.old += m; }
    });
    a.over = qty;
    alloc[d] = a;
    queue = queue.filter((b) => b.qty > 0);
  };
  const endDay = lastDay < to ? lastDay : to;
  for (let d = start; d <= add(endDay, 1); d = add(d, 1)) {
    const r = byDate[d] || null;
    const ordered = r ? num(r.ordered) : null, shipped = r ? num(r.shipped) : null, opening = r ? num(r.opening) : null;
    if (opening != null) queue = opening > 0 ? [{ day: '', qty: opening, ontime: 0, same: 0, next: 0, late: 0 }] : [];
    if (ordered) { bucket[d] = { day: d, qty: ordered, ontime: 0, same: 0, next: 0, late: 0 }; queue.push(bucket[d]); }
    if (shipped) shipDay(d, shipped);
    if (d > endDay) break;   // วันถัดไปใช้แค่ตัดยอดให้วันสุดท้าย
    const before = opening != null ? opening : carry - prevShipped;
    const prev = { carry: carry, shipped: prevShipped };   // ใช้แสดงวิธีคิด: รวมยอดยกมาเมื่อวาน − ส่งออกเมื่อวาน
    carry = before + (ordered || 0);
    prevShipped = shipped || 0;
    if (d < from) continue;
    if (sum.opening == null) sum.opening = before;
    const reasons = r ? parse(r.reasons) : [];
    days.push({ date: d, id: r ? r.id : '', ordered: ordered, carry: carry, shipped: shipped, opening: opening,
      reasons: reasons, note: r ? r.note || '' : '', left: carry - (shipped || 0), ontime: null, pct: null, pending: false,
      before: before, prev: prev, alloc: alloc[d] || null, same: 0, next: 0, waiting: 0 });
    sum.ordered += ordered || 0; sum.shipped += shipped || 0;
    if (r) sum.entered++;
    reasons.forEach((x) => { sum.reasons[x.reason] = (sum.reasons[x.reason] || 0) + (x.qty || 0); });
  }
  // ผลทัน D+1 ของแต่ละวัน (รู้ผลเมื่อมียอดส่งของวันถัดไป หรือพ้นวันถัดไปแล้ว)
  days.forEach((x) => {
    if (!x.ordered) return;
    const next = add(x.date, 1), nr = byDate[next];
    const bk = bucket[x.date] || { ontime: 0, same: 0, next: 0, qty: 0 };
    x.ontime = bk.ontime; x.same = bk.same; x.next = bk.next; x.waiting = x.ordered - bk.ontime;   // waiting = ยังไม่ส่งภายใน D+1 (ส่งช้าหรือยังค้าง)
    x.pending = x.ontime < x.ordered && !(next < today || (nr && num(nr.shipped) != null));   // ส่งครบแล้ว = รู้ผลทันที
    if (x.pending) { sum.pending += x.ordered; return; }
    x.pct = x.ontime / x.ordered;
    sum.ontime += x.ontime; sum.due += x.ordered;
  });
  if (sum.opening == null) sum.opening = carry - prevShipped;
  sum.workload = sum.opening + sum.ordered;
  sum.pct = sum.due ? sum.ontime / sum.due : null;
  sum.left = sum.workload - sum.shipped;
  return { days: days, sum: sum };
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
  sheet_(CFG.ISSUES, issueHeaders_());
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

// opts = { from, to } ('YYYY-MM-DD') · ไม่ใส่ = 2 เดือนล่าสุด · ส่งยอดทุกวันจนถึง to (ใช้คำนวณยอดยกมา)
function getData(token, opts) {
  const u = auth_(token, 'getData');
  opts = opts || {};
  const ymd = /^\d{4}-\d{2}-\d{2}$/;
  const today = Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd');
  const to = ymd.test(opts.to || '') ? opts.to : today;
  let from = ymd.test(opts.from || '') ? opts.from : addDays_(to, -60);
  if (from > to) throw new Error('ช่วงวันที่ไม่ถูกต้อง');
  const records = readRecords_().filter((r) => r.date && r.date <= addDays_(to, 1));   // ทุกวันก่อนหน้า (ยอดยกมาต่อเนื่อง) + วันถัดจาก to (ผลทัน D+1 ของวันสุดท้าย)
  const issues = readIssues_();
  return {
    me: me_(u),
    app: { name: APP.NAME, short: APP.SHORT, noun: APP.RECORD_NOUN, fields: APP.FIELDS, types: APP.TYPE_NAMES, reasons: APP.REASONS, roles: ROLES,
      sort: APP.SORT, ownOnly: !!APP.OWN_ONLY },
    can: Object.keys(PERMS).reduce((o, a) => { o[a] = can_(u.role, a); return o; }, {}),
    range: { from: from, to: to },
    records: records,
    issues: issuesInRange_(issues, from, to),
    models: issues.map((x) => x.model).filter((m, i, a) => m && a.indexOf(m) === i).sort(),   // แนะนำรุ่นที่เคยกรอก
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
    let current = readRecords_();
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
      // แถวที่ผ่านแล้วในชุดเดียวกันนับเป็นข้อมูลล่าสุดด้วย (กันวันซ้ำภายในชุด)
      current = current.filter((r) => r.id !== id).concat([Object.assign({}, rec, { id: id || 'new-' + i })]);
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

// บันทึกยอดหลายประเภทของวันเดียวกันพร้อมกัน (E-Bike + E-Motor)
function saveRecords(token, inputs, opts) {
  const u = auth_(token, 'saveRecords');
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

function readIssues_() {
  const v = sheet_(CFG.ISSUES, issueHeaders_()).getDataRange().getValues();
  if (v.length < 2) return [];
  const head = v[0].map((h) => String(h).trim());
  return v.slice(1).filter((r) => String(r[head.indexOf('ID')] || '') !== '').map((r) => {
    const o = rowToIssue_(head, r);
    ISSUE_DATES.forEach((k) => { o[k] = o[k] ? String(cellText_(o[k], 'date')) : ''; });
    o.createdAt = cellText_(o.createdAt); o.updatedAt = cellText_(o.updatedAt);
    return o;
  });
}

// เปิดปัญหาใหม่ (ไม่มี id) หรือแก้/ตอบ/ปิด (มี id) · คำตอบที่เปลี่ยน (กำหนดรับหรือข้อความ) ต่อท้ายประวัติ พร้อมผู้ตอบและเวลา
function saveIssue(token, input, opts) {
  const u = auth_(token, 'saveIssue');
  input = input || {};
  const rec = validateIssue_(input);
  withLock_(() => {
    const sh = sheet_(CFG.ISSUES, issueHeaders_());
    const values = sh.getDataRange().getValues();
    const head = values[0].map((h) => String(h).trim());
    const idCol = head.indexOf('ID');
    const id = input.id ? String(input.id) : '';
    const at = id ? values.findIndex((r, k) => k > 0 && String(r[idCol]) === id) : -1;
    if (id && at < 0) throw new Error('ไม่พบปัญหา ' + id + ' (อาจถูกลบไปแล้ว)');
    const old = id ? rowToIssue_(head, values[at]) : null;
    if (old) ISSUE_DATES.forEach((k) => { old[k] = old[k] ? String(cellText_(old[k], 'date')) : ''; });
    const stamp = now_();
    const history = old ? old.history.slice() : [];
    if ((rec.due || rec.answer) && (!old || old.due !== rec.due || old.answer !== rec.answer)) {
      history.push({ at: stamp, by: u.username, name: u.name, due: rec.due, answer: rec.answer });
    }
    const row = Object.assign({}, rec, { history: history.slice(-50) });
    if (old) {
      Object.assign(row, { id: id, createdBy: old.createdBy, createdAt: cellText_(old.createdAt), updatedBy: u.username, updatedAt: stamp });
      sh.getRange(at + 1, 1, 1, head.length).setValues([issueToRow_(row, head)]);
      log_(u.username, rec.status === 'closed' && old.status !== 'closed' ? 'ปิดปัญหา' : 'แก้ปัญหา', id, rec);
    } else {
      const ids = values.slice(1).map((r) => String(r[idCol]));
      Object.assign(row, { id: nextId_(ids, 'P', Utilities.formatDate(new Date(), tz_(), 'yyMMdd')), createdBy: u.username, createdAt: stamp, updatedBy: '', updatedAt: '' });
      sh.getRange(sh.getLastRow() + 1, 1, 1, head.length).setValues([issueToRow_(row, head)]);
      log_(u.username, 'เปิดปัญหา', row.id, rec);
    }
  });
  return getData(token, opts);
}

function deleteIssue(token, id, opts) {
  const u = auth_(token, 'deleteIssue');
  id = String(id || '');
  withLock_(() => {
    const sh = sheet_(CFG.ISSUES, issueHeaders_());
    const values = sh.getDataRange().getValues();
    const head = values[0].map((h) => String(h).trim());
    const at = values.findIndex((r, i) => i > 0 && String(r[head.indexOf('ID')]) === id);
    if (at < 0) throw new Error('ไม่พบปัญหา ' + id);
    log_(u.username, 'ลบปัญหา', id, rowToIssue_(head, values[at]));
    sh.deleteRow(at + 1);
  });
  return getData(token, opts);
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
  return [sortRecords_, addDays_, parseReasons_, dailyReport_, issueStatus_, issueMoves_].map((f) => f.toString()).join('\n');
}

// ฟังก์ชันที่เรียกผ่าน doPost ได้ (args ตามลำดับพารามิเตอร์)
const API_ = { login: login, logout: logout, changePin: changePin, getData: getData, getHistory: getHistory, saveRecord: saveRecord, saveRecords: saveRecords, deleteRecord: deleteRecord, listUsers: listUsers, saveUser: saveUser, deleteUser: deleteUser, saveIssue: saveIssue, deleteIssue: deleteIssue };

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
