// ทดสอบ Code.gs ในเครื่อง (ชีตจำลองในหน่วยความจำ):  node tools/test_logic.js
// ต้องผ่านก่อน commit ทุกครั้ง · เพิ่มเทสต์เมื่อเพิ่มฟังก์ชัน/กติกาใหม่
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { loadGas } = require('./gas-shim');

const CODE = path.join(__dirname, '..', 'apps-script', 'Code.gs');
let n = 0;
const t = (name, fn) => {
  try { fn(); n++; console.log('ok -', name); } catch (e) { console.error('FAIL -', name, '\n ', e.message); process.exitCode = 1; }
};
const fresh = () => { const g = loadGas(CODE); g.run('setup()'); return g; };
const throwsThai = (fn, re) => assert.throws(fn, (e) => re.test(e.message));

// ตัวช่วยสร้าง record ที่ถูกต้อง แล้วแก้เฉพาะช่องที่ต้องการ
const REC = { date: '2026-12-01', ptype: 'E-Bike', ordered: 10, shipped: 4, opening: '', reasons: '', note: '' };
const rec = (o) => JSON.stringify(Object.assign({}, REC, o || {}));
const OPT = JSON.stringify({ from: '2026-12-01', to: '2026-12-31' });

// ---------------------------------------------------------------- pure logic
const { run } = loadGas(CODE);

t('validateRecord_ ตรวจช่องบังคับ ตัวเลข วันที่ ตัวเลือก', () => {
  const ok = run(`validateRecord_(${rec({ ordered: '1,200', note: ' x ' })})`);
  assert.strictEqual(ok.ordered, 1200);
  assert.strictEqual(ok.note, 'x');
  assert.strictEqual(run(`validateRecord_(${rec({ shipped: '' })})`).shipped, '');
  throwsThai(() => run(`validateRecord_(${rec({ date: '' })})`), /กรุณากรอก วันที่แจ้งเบิก/);
  throwsThai(() => run(`validateRecord_(${rec({ date: '1/12/2026' })})`), /วันที่/);
  throwsThai(() => run(`validateRecord_(${rec({ ordered: 'abc' })})`), /ตัวเลข/);
  throwsThai(() => run(`validateRecord_(${rec({ ptype: 'รถบรรทุก' })})`), /เลือกจากรายการ/);
});

t('beforeSave_ ตัวเลข เหตุผล และ 1 วันมีได้แถวเดียวต่อประเภท', () => {
  const chk = (o, ctx) => { const r = run(`validateRecord_(${rec(o)})`); run('beforeSave_')(r, ctx || { records: [] }); return r; };
  throwsThai(() => chk({ ordered: -1 }), /จำนวนเต็มไม่ติดลบ/);
  throwsThai(() => chk({ shipped: 2.5 }), /จำนวนเต็มไม่ติดลบ/);
  throwsThai(() => chk({ ordered: '', shipped: '' }), /ยังไม่ได้กรอก/);
  assert.strictEqual(chk({ ordered: '', shipped: '', opening: 52 }).opening, 52);
  assert.strictEqual(chk({ reasons: ' สินค้าหมด = 8 ;ลูกค้าระบุวันรับ; ' }).reasons, 'สินค้าหมด=8; ลูกค้าระบุวันรับ');
  throwsThai(() => chk({ reasons: 'มั่ว=1' }), /ไม่อยู่ในรายการ/);
  assert.strictEqual(chk({ reasons: 'รอประกอบ=5; รอรอบออกFZ=3' }).reasons, 'รอประกอบ=5; รอรอบออกFZ=3');
  throwsThai(() => chk({ reasons: 'สินค้าหมด=0' }), /มากกว่า 0/);
  const others = [{ id: 'D1', date: '2026-12-01', ptype: 'E-Bike' }];
  throwsThai(() => chk({}, { records: others }), /แก้ไขแถวเดิม/);
  chk({}, { records: others, id: 'D1' });
  chk({ ptype: 'E-Motor' }, { records: others });
});

t('parseReasons_ อ่านเหตุผลและจำนวนคัน', () => {
  const r = run(`parseReasons_('สินค้าหมด=8; ลูกค้าระบุวันรับ\\nรถขนส่งไม่พอ: 3')`);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(r)), [{ reason: 'สินค้าหมด', qty: 8 }, { reason: 'ลูกค้าระบุวันรับ', qty: '' }, { reason: 'รถขนส่งไม่พอ', qty: 3 }]);
  assert.strictEqual(run(`parseReasons_('')`).length, 0);
});

// ยอด ธ.ค.69 จากชีต "Sheet1 (เป้)" (ตัวเลขยอดรวม ไม่มีข้อมูลลูกค้า)
const DEC = {
  'E-Bike': { '02': [74, 13], '03': [36], '04': [88, 75], '05': [, 20], '06': [, 24], '08': [48], '09': [152, 79], '10': [73, 86], '11': [50, 62], '12': [, 42], '13': [, 38] },
  'E-Motor': { '01': [, , 52], '02': [1, 20], '03': [, 19], '08': [6], '09': [38, 25], '10': [, 9], '11': [15], '12': [, 6, , 'ลูกค้าระบุวันรับ'], '14': [, 25, , 'ลูกค้าระบุวันรับ'] },
};
const decRows = (t) => Object.keys(DEC[t]).map((d) => { const v = DEC[t][d]; return { id: t + d, date: '2026-12-' + d, ptype: t, ordered: v[0] == null ? '' : v[0], shipped: v[1] == null ? '' : v[1], opening: v[2] == null ? '' : v[2], reasons: v[3] || '' }; });

t('dailyReport_ รวมยอดยกมา/รวมเดือน ตรงกับสูตร Excel ทุกวัน', () => {
  const b = run('dailyReport_')(decRows('E-Bike'), '2026-12-01', '2026-12-31', '2026-12-14');
  assert.strictEqual(b.days.map((d) => d.carry).join(), '0,74,97,185,110,90,66,114,266,260,224,162,120,82');
  assert.strictEqual(b.days.length, 14, 'แสดงถึงวันนี้');
  assert.deepStrictEqual([b.sum.opening, b.sum.ordered, b.sum.workload, b.sum.shipped, b.sum.left], [0, 521, 521, 439, 82]);
  const m = run('dailyReport_')(decRows('E-Motor'), '2026-12-01', '2026-12-31', '2026-12-14');
  assert.strictEqual(m.days.map((d) => d.carry).join(), '52,53,33,14,14,14,14,20,58,33,39,39,33,33');
  assert.deepStrictEqual([m.sum.opening, m.sum.ordered, m.sum.workload, m.sum.shipped, m.sum.left], [52, 60, 112, 104, 8]);
  assert.strictEqual(m.sum.reasons['ลูกค้าระบุวันรับ'], 0);
  for (let i = 1; i < m.days.length; i++) if (m.days[i].opening == null) assert.strictEqual(m.days[i].carry, m.days[i - 1].carry - (m.days[i - 1].shipped || 0) + (m.days[i].ordered || 0));
});

t('dailyReport_ % ทัน D+1 (ระบบจับคู่: ส่งของเมื่อวานก่อน → วันนี้ → ค้างเก่า)', () => {
  const b = run('dailyReport_')(decRows('E-Bike'), '2026-12-01', '2026-12-31', '2026-12-14');
  const got = b.days.filter((d) => d.ordered).map((d) => d.date.slice(8) + ':' + d.ontime + '/' + d.ordered).join(' ');
  assert.strictEqual(got, '02:13/74 03:36/36 04:59/88 08:48/48 09:117/152 10:62/73 11:42/50');
  assert.ok(Math.abs(b.days[1].pct - 13 / 74) < 1e-9);
  assert.strictEqual(b.days[0].pct, null, 'ไม่มีแจ้งเบิก = ว่าง');
  assert.deepStrictEqual([b.sum.ontime, b.sum.due, b.sum.pending], [377, 521, 0]);
  assert.ok(Math.abs(b.sum.pct - 377 / 521) < 1e-9);
  const m = run('dailyReport_')(decRows('E-Motor'), '2026-12-01', '2026-12-31', '2026-12-14');
  assert.deepStrictEqual([m.sum.ontime, m.sum.due], [41, 60], 'ยอดยกมาตั้งต้น 52 เป็นค้างเก่า ไม่นับใน %');
  // วันสุดท้ายยังไม่มียอดส่งของวันถัดไป = รอผล ไม่นับในรวม
  const p = run('dailyReport_')(decRows('E-Bike').filter((r) => r.date <= '2026-12-11'), '2026-12-01', '2026-12-11', '2026-12-11');
  const last = p.days[p.days.length - 1];
  assert.deepStrictEqual([last.pending, last.pct, last.ontime, p.sum.pending, p.sum.due], [true, null, 0, 50, 471]);
  // ช่วงกลางเดือนใช้ผลการจับคู่ต่อจากวันก่อนช่วง และดูยอดส่งของวันถัดจากช่วง
  const mid = run('dailyReport_')(decRows('E-Bike'), '2026-12-09', '2026-12-11', '2026-12-14');
  assert.deepStrictEqual([mid.sum.ontime, mid.sum.due], [117 + 62 + 42, 275]);
  // รายละเอียดวิธีคิด (แสดงในตาราง/กล่องวิธีคิด): 4 ธ.ค. ยกมา 97 − 0 + 88 · ส่ง 75 = เมื่อวาน 36 + วันนี้ 39 · ทัน = 39 วันเดียวกัน + 20 วันถัดไป
  const d4 = b.days[3];
  assert.deepStrictEqual([d4.prev.carry, d4.prev.shipped, d4.before, d4.carry], [97, 0, 97, 185]);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(d4.alloc)), { yest: 36, today: 39, old: 0, over: 0 });
  assert.deepStrictEqual([d4.same, d4.next, d4.ontime, d4.waiting], [39, 20, 59, 29]);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(b.days[5].alloc)), { yest: 0, today: 0, old: 24, over: 0 }, '6 ธ.ค. ส่งค้างเก่าของ 2 ธ.ค.');
  assert.strictEqual(b.days[2].alloc, null, 'วันที่ไม่มีส่งออก');
  // ส่งครบในวันเดียวกัน = รู้ผลเลย ไม่ต้องรอวันถัดไป
  const full = run('dailyReport_')([{ date: '2026-12-14', ordered: 6, shipped: 6 }], '2026-12-14', '2026-12-14', '2026-12-14');
  assert.deepStrictEqual([full.days[0].pending, full.sum.pct], [false, 1]);
  // ส่งเกินที่มี ไม่ทำให้เกิน 100%
  const over = run('dailyReport_')([{ date: '2026-12-01', ordered: 5, shipped: 9 }], '2026-12-01', '2026-12-01', '2026-12-03');
  assert.strictEqual(over.sum.pct, 1);
});

t('dailyReport_ ช่วงกลางเดือนใช้ยอดยกมาต่อจากวันก่อนช่วง · ข้ามเดือนได้', () => {
  const b = run('dailyReport_')(decRows('E-Bike'), '2026-12-09', '2026-12-11', '2026-12-14');
  assert.strictEqual(b.days.length, 3);
  assert.strictEqual(b.sum.opening, 114, 'ค้างสิ้นวัน 8 ธ.ค. = 114 (ไม่มีส่งวันที่ 8)');
  assert.strictEqual(b.days[0].carry, 266);
  assert.deepStrictEqual([b.sum.ordered, b.sum.shipped, b.sum.workload], [275, 227, 114 + 275]);
  const e = run('dailyReport_')([], '2026-12-01', '2026-12-31', '2026-12-03');
  assert.strictEqual(e.days.length, 3); assert.strictEqual(e.sum.pct, null);
  const next = run('dailyReport_')(decRows('E-Bike').concat([{ date: '2027-01-02', ordered: 5, shipped: 3 }]), '2027-01-01', '2027-01-31', '2027-01-02');
  assert.strictEqual(next.sum.opening, 120 - 38, 'ค้างสิ้น ธ.ค. ยกไป ม.ค.');
  assert.strictEqual(next.days[1].carry, 82 + 5);
});

t('sharedClientCode_ รันได้ลำพัง (ไม่พึ่งตัวแปรภายนอก)', () => {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(run('sharedClientCode_()'), ctx);
  const d = vm.runInContext(`dailyReport_([{ date: '2026-12-01', ordered: 4, shipped: 2 }], '2026-12-01', '2026-12-02', '2026-12-02')`, ctx);
  assert.strictEqual(d.days[1].carry, 2);
  assert.strictEqual(vm.runInContext(`parseReasons_('สินค้าหมด=2')[0].qty`, ctx), 2);
  assert.strictEqual(vm.runInContext(`addDays_('2026-12-31', 1)`, ctx), '2027-01-01');
});

t('sortRecords_ เรียงตาม APP.SORT หลายคีย์', () => {
  const r = run(`sortRecords_([{ id: 'a', d: '2026-12-08', n: 2 }, { id: 'b', d: '2026-12-09', n: 5 }, { id: 'c', d: '2026-12-09', n: 1 }], [['d', 'desc'], ['n', 'asc']])`);
  assert.strictEqual(r.map((x) => x.id).join(), 'c,b,a');
});

t('canEditRecord_ ตาม APP.OWN_ONLY', () => {
  const st = "{ role: 'staff', username: 's1' }";
  assert.strictEqual(run(`canEditRecord_(${st}, { createdBy: 'x' })`), true);
  run('APP.OWN_ONLY = true');
  try {
    assert.strictEqual(run(`canEditRecord_(${st}, { createdBy: 'x' })`), false);
    assert.strictEqual(run(`canEditRecord_(${st}, { createdBy: 's1' })`), true);
    assert.strictEqual(run(`canEditRecord_({ role: 'admin', username: 'a' }, { createdBy: 'x' })`), true);
  } finally { run('APP.OWN_ONLY = false'); }
});

t('safeCell_ กันสูตรในชีต', () => {
  assert.strictEqual(run(`safeCell_('=IMPORTXML("x")')`), `'=IMPORTXML("x")`);
  assert.strictEqual(run(`safeCell_('ปกติ')`), 'ปกติ');
});

t('rowsToRecords_ จับคู่ตามหัวคอลัมน์แม้สลับลำดับ', () => {
  const recs = run(`rowsToRecords_([['ประเภท', 'ID', 'วันที่แจ้งเบิก'], ['E-Bike', 'D1', '2026-12-01'], ['', '', '']])`);
  assert.strictEqual(recs.length, 1);
  assert.strictEqual(recs[0].id, 'D1');
  assert.strictEqual(recs[0].ptype, 'E-Bike');
  assert.strictEqual(recs[0].ordered, '');
});

t('nextId_ นับต่อจากเลขสูงสุดของวัน', () => {
  assert.strictEqual(run(`nextId_(['T261209-001', 'T261209-007', 'T261208-020'], 'T', '261209')`), 'T261209-008');
  assert.strictEqual(run(`nextId_([], 'T', '261209')`), 'T261209-001');
});

t('can_ สิทธิ์ตาม role', () => {
  assert.strictEqual(run(`can_('viewer', 'saveRecord')`), false);
  assert.strictEqual(run(`can_('viewer', 'getHistory')`), true);
  assert.strictEqual(run(`can_('staff', 'saveRecords')`), true);
  assert.strictEqual(run(`can_('viewer', 'deleteRecord')`), false);
  assert.strictEqual(run(`can_('admin', 'deleteUser')`), true);
  assert.strictEqual(run(`can_('admin', 'ไม่มี')`), false);
});

// ---------------------------------------------------------------- login / สิทธิ์ / CRUD (ผ่านชีตจำลอง)
t('setup สร้าง admin ที่ต้องเปลี่ยน PIN และใช้งานอื่นไม่ได้จนกว่าจะเปลี่ยน', () => {
  const g = fresh();
  const r = g.run(`login('123456')`);
  assert.ok(r.token && r.me.mustChangePin);
  throwsThai(() => g.run(`getData(${JSON.stringify(r.token)})`), /เปลี่ยน PIN/);
  throwsThai(() => g.run(`changePin(${JSON.stringify(r.token)}, '123456', '12')`), /6 หลัก/);
  throwsThai(() => g.run(`changePin(${JSON.stringify(r.token)}, '123456', '111111')`), /เดาง่าย/);
  throwsThai(() => g.run(`changePin(${JSON.stringify(r.token)}, '123456', '987654')`), /เดาง่าย/);
  const c = g.run(`changePin(${JSON.stringify(r.token)}, '123456', '246810')`);
  assert.strictEqual(c.me.mustChangePin, false);
  assert.ok(g.run(`getData(${JSON.stringify(r.token)})`).can.deleteUser);
});

t('PIN ไม่ถูกเก็บเป็นข้อความ และใส่ PIN ผิดครบ MAX_FAIL ครั้ง (รวมทั้งระบบ) ถูกล็อก', () => {
  const g = fresh();
  const users = g.ss.getSheetByName('USERS')._data();
  assert.ok(!users.some((row) => row.includes('123456')));
  throwsThai(() => g.run(`login('12345')`), /ไม่ถูกต้อง/);
  const max = g.run('CFG.MAX_FAIL');
  for (let i = 1; i < max; i++) throwsThai(() => g.run(`login('000000')`), /ไม่ถูกต้อง/);
  throwsThai(() => g.run(`login('123456')`), /ผิดหลายครั้ง/);
});

const adminToken = (g) => {
  const tk = JSON.stringify(g.run(`login('123456')`).token);
  g.run(`changePin(${tk}, '123456', '246810')`);
  return tk;
};

t('เข้าระบบด้วย PIN อย่างเดียว: PIN ระบุตัวผู้ใช้ · ห้าม PIN ซ้ำกัน · ผู้ใช้ปิดใช้งานเข้าไม่ได้', () => {
  const g = fresh();
  const tk = adminToken(g);
  throwsThai(() => g.run(`saveUser(${tk}, { username: 'staff1', name: 'พนักงาน', role: 'staff', pin: '246810' })`), /ใช้ไม่ได้/);
  throwsThai(() => g.run(`saveUser(${tk}, { username: 'staff1', name: 'พนักงาน', role: 'staff', pin: '1234' })`), /6 หลัก/);
  g.run(`saveUser(${tk}, { username: 'staff1', name: 'พนักงาน', role: 'staff', pin: '135790' })`);
  const r = g.run(`login('135790')`);
  assert.strictEqual(r.me.username, 'staff1');
  assert.strictEqual(r.me.mustChangePin, true);
  const s = JSON.stringify(r.token);
  throwsThai(() => g.run(`changePin(${s}, '135790', '246810')`), /ใช้ไม่ได้/);
  g.run(`changePin(${s}, '135790', '864209')`);
  assert.strictEqual(g.run(`login('864209')`).me.username, 'staff1');
  assert.strictEqual(g.run(`login('246810')`).me.username, 'admin');
  g.run(`saveUser(${tk}, { username: 'staff1', name: 'พนักงาน', role: 'staff', active: false })`);
  throwsThai(() => g.run(`login('864209')`), /ไม่ถูกต้อง/);
});


t('เพิ่ม/แก้/ลบยอด + LOG + สิทธิ์ viewer/staff', () => {
  const g = fresh();
  const tk = adminToken(g);
  let d = g.run(`saveRecord(${tk}, ${rec()}, ${OPT})`);
  assert.strictEqual(d.records.length, 1);
  const id = d.records[0].id;
  assert.match(id, /^D\d{6}-001$/);
  d = g.run(`saveRecord(${tk}, ${rec({ id: id, shipped: 9, reasons: 'สินค้าหมด=1' })}, ${OPT})`);
  assert.strictEqual(d.records[0].shipped, 9);
  assert.strictEqual(d.records[0].createdBy, 'admin');
  throwsThai(() => g.run(`saveRecord(${tk}, ${rec()}, ${OPT})`), /แก้ไขแถวเดิม/);

  g.run(`saveUser(${tk}, { username: 'viewer1', name: 'ผู้ดู', role: 'viewer', pin: '135790' })`);
  g.run(`saveUser(${tk}, { username: 'staff1', name: 'พนักงาน', role: 'staff', pin: '246813' })`);
  const v = JSON.stringify(g.run(`login('135790')`).token);
  g.run(`changePin(${v}, '135790', '975310')`);
  assert.strictEqual(g.run(`getData(${v}, ${OPT})`).records.length, 1);
  throwsThai(() => g.run(`saveRecord(${v}, ${rec({ date: '2026-12-02' })})`), /ไม่มีสิทธิ์/);
  throwsThai(() => g.run(`deleteRecord(${v}, '${id}')`), /ไม่มีสิทธิ์/);
  assert.ok(g.run(`getHistory(${v}, ['${id}'])`).length >= 2, 'viewer ดูประวัติได้');
  const s = JSON.stringify(g.run(`login('246813')`).token);
  g.run(`changePin(${s}, '246813', '864209')`);
  d = g.run(`deleteRecord(${s}, '${id}', ${OPT})`);
  assert.strictEqual(d.records.length, 0, 'staff ลบยอดที่กรอกผิดได้');
  const log = g.ss.getSheetByName('LOG')._data().map((r) => r[2]);
  assert.deepStrictEqual(log.slice(1).filter((a) => /เพิ่ม$|แก้ไข$|ลบ$/.test(a)), ['เพิ่ม', 'แก้ไข', 'ลบ']);
});

t('saveRecords บันทึก E-Bike + E-Motor วันเดียวกัน · ผิด 1 แถว = ไม่บันทึกทั้งชุด', () => {
  const g = fresh();
  const tk = adminToken(g);
  const d = g.run(`saveRecords(${tk}, [${rec()}, ${rec({ ptype: 'E-Motor' })}], ${OPT})`);
  assert.strictEqual(d.records.length, 2);
  assert.strictEqual(new Set(d.records.map((r) => r.id)).size, 2);
  throwsThai(() => g.run(`saveRecords(${tk}, [${rec({ date: '2026-12-02' })}, ${rec({ date: '2026-12-02', ptype: 'E-Motor', ordered: -3 })}], ${OPT})`), /รายการที่ 2: .*ไม่ติดลบ/);
  throwsThai(() => g.run(`saveRecords(${tk}, [${rec({ date: '2026-12-03' })}, ${rec({ date: '2026-12-03' })}], ${OPT})`), /รายการที่ 2: .*แถวเดิม/);
  assert.strictEqual(g.run(`getData(${tk}, ${OPT})`).records.length, 2, 'ชุดที่ผิดไม่ถูกบันทึกเลย');
  throwsThai(() => g.run(`saveRecords(${tk}, [], ${OPT})`), /ไม่มีรายการ/);
});

t('getData ส่งยอดทุกวันจนถึงสิ้นช่วง (ใช้คำนวณยอดยกมา)', () => {
  const g = fresh();
  const tk = adminToken(g);
  g.run(`saveRecords(${tk}, [${rec({ date: '2026-10-01' })}, ${rec({ date: '2026-12-05' })}, ${rec({ date: '2027-01-02' })}], ${OPT})`);
  const d = g.run(`getData(${tk}, { from: '2026-12-01', to: '2026-12-31' })`);
  assert.strictEqual(d.records.map((r) => r.date).sort().join(), '2026-10-01,2026-12-05');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(d.range)), { from: '2026-12-01', to: '2026-12-31' });
  assert.strictEqual(d.app.reasons[0], 'สินค้าหมด');
  throwsThai(() => g.run(`getData(${tk}, { from: '2026-12-31', to: '2026-12-01' })`), /ช่วงวันที่/);
});

t('วันที่ไม่ถูกชีตแปลงเป็น Date · OWN_ONLY ฝั่งเซิร์ฟเวอร์', () => {
  const g = fresh();
  const tk = adminToken(g);
  const d = g.run(`saveRecord(${tk}, ${rec()}, ${OPT})`);
  const id = d.records[0].id;
  assert.strictEqual(d.records[0].date, '2026-12-01');
  const row = g.ss.getSheetByName('DAILY')._data()[1];
  assert.ok(row.includes('2026-12-01'), 'ชีตเก็บวันที่เป็นข้อความ');

  g.run('APP.OWN_ONLY = true');
  g.run(`saveUser(${tk}, { username: 'staff1', name: 'พนักงาน', role: 'staff', pin: '246813' })`);
  const s1 = JSON.stringify(g.run(`login('246813')`).token);
  g.run(`changePin(${s1}, '246813', '864209')`);
  throwsThai(() => g.run(`saveRecord(${s1}, ${rec({ id: id, note: 'x' })})`), /เฉพาะรายการของตัวเอง/);
  throwsThai(() => g.run(`deleteRecord(${s1}, '${id}')`), /เฉพาะรายการของตัวเอง/);
});

t('ต้องมี admin อย่างน้อย 1 คน และลบตัวเองไม่ได้', () => {
  const g = fresh();
  const tk = adminToken(g);
  throwsThai(() => g.run(`saveUser(${tk}, { username: 'admin', name: 'x', role: 'staff' })`), /อย่างน้อย 1 คน/);
  throwsThai(() => g.run(`deleteUser(${tk}, 'admin')`), /ตัวเอง/);
});

const ISS = { ptype: 'E-Bike', opened: '2026-12-10', reason: 'สินค้าหมด', model: ' Em9 ', qty: '10', owner: 'ฝ่ายผลิต', due: '', answer: '' };
const iss = (o) => JSON.stringify(Object.assign({}, ISS, o || {}));

t('ปัญหาค้าง: ตรวจค่า · สถานะ · ช่วงวันที่ · นับครั้งที่เลื่อน', () => {
  const v = run(`validateIssue_(${iss()})`);
  assert.strictEqual(v.model, 'EM9');
  assert.strictEqual(v.qty, 10);
  assert.strictEqual(v.status, 'open');
  throwsThai(() => run(`validateIssue_(${iss({ reason: 'มั่ว' })})`), /เลือกจากรายการ/);
  throwsThai(() => run(`validateIssue_(${iss({ qty: '0' })})`), /มากกว่า 0/);
  throwsThai(() => run(`validateIssue_(${iss({ model: ' ' })})`), /รุ่น/);
  throwsThai(() => run(`validateIssue_(${iss({ owner: '' })})`), /ผู้รับผิดชอบ/);
  throwsThai(() => run(`validateIssue_(${iss({ due: '2026-12-09' })})`), /ไม่ก่อนวันที่เปิด/);
  throwsThai(() => run(`validateIssue_(${iss({ status: 'closed' })})`), /วันที่ได้รับของ/);
  const st = (o) => run('issueStatus_')(Object.assign({ status: 'open', due: '' }, o), '2026-12-15');
  assert.deepStrictEqual([st({}), st({ due: '2026-12-15' }), st({ due: '2026-12-14' }), st({ status: 'closed', due: '2026-12-01' })], ['wait', 'due', 'late', 'closed']);
  const list = [
    { id: 'a', opened: '2026-11-20', status: 'open' },
    { id: 'b', opened: '2026-11-20', status: 'closed', closed: '2026-11-30' },
    { id: 'c', opened: '2026-11-20', status: 'closed', closed: '2026-12-02' },
    { id: 'd', opened: '2027-01-02', status: 'open' },
  ];
  assert.deepStrictEqual(run('issuesInRange_')(list, '2026-12-01', '2026-12-31').map((x) => x.id), ['a', 'c']);
  assert.strictEqual(run('issueMoves_')([{ due: '' , answer: 'รอถาม' }, { due: '2026-12-20' }, { due: '2026-12-20', answer: 'x' }, { due: '2026-12-24' }, { due: '2026-12-28' }]), 2);
});

t('ปัญหาค้าง: เปิด/ตอบ/เลื่อน/ปิด + ประวัติคำตอบ + สิทธิ์', () => {
  const g = fresh();
  const tk = adminToken(g);
  let d = g.run(`saveIssue(${tk}, ${iss()}, ${OPT})`);
  assert.strictEqual(d.issues.length, 1);
  const id = d.issues[0].id;
  assert.match(id, /^P\d{6}-001$/);
  assert.strictEqual(d.issues[0].history.length, 0, 'ยังไม่มีคำตอบ');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(d.models)), ['EM9']);
  const cur = () => g.run(`getData(${tk}, ${OPT})`).issues[0];
  g.run(`saveIssue(${tk}, ${iss({ id: id, due: '2026-12-20', answer: 'รอรถจากโรงงาน' })}, ${OPT})`);
  g.run(`saveIssue(${tk}, ${iss({ id: id, due: '2026-12-20', answer: 'รอรถจากโรงงาน' })}, ${OPT})`);
  g.run(`saveIssue(${tk}, ${iss({ id: id, due: '2026-12-24', answer: 'โรงงานเลื่อน' })}, ${OPT})`);
  let x = cur();
  assert.strictEqual(x.history.length, 2, 'บันทึกซ้ำค่าเดิมไม่เพิ่มประวัติ');
  assert.strictEqual(x.history[1].by, 'admin');
  assert.strictEqual(x.due, '2026-12-24');
  assert.strictEqual(g.run('issueMoves_')(x.history), 1);
  g.run(`saveIssue(${tk}, ${iss({ id: id, due: '2026-12-24', answer: 'โรงงานเลื่อน', status: 'closed', closed: '2026-12-23' })}, ${OPT})`);
  x = cur();
  assert.strictEqual(x.status, 'closed');
  assert.strictEqual(x.closed, '2026-12-23');
  assert.strictEqual(g.run(`getData(${tk}, { from: '2027-01-01', to: '2027-01-31' })`).issues.length, 0, 'ปิดแล้วไม่โผล่ในเดือนถัดไป');
  const row = g.ss.getSheetByName('ISSUES')._data()[1];
  assert.ok(row.includes('ปิดแล้ว') && row.includes('2026-12-10'), 'ชีตเก็บสถานะภาษาไทยและวันที่เป็นข้อความ');

  g.run(`saveUser(${tk}, { username: 'viewer1', name: 'ผู้ดู', role: 'viewer', pin: '135790' })`);
  g.run(`saveUser(${tk}, { username: 'staff1', name: 'พนักงาน', role: 'staff', pin: '246813' })`);
  const v = JSON.stringify(g.run(`login('135790')`).token);
  g.run(`changePin(${v}, '135790', '975310')`);
  assert.strictEqual(g.run(`getData(${v}, ${OPT})`).issues.length, 1, 'viewer ดูได้');
  throwsThai(() => g.run(`saveIssue(${v}, ${iss()})`), /ไม่มีสิทธิ์/);
  const s = JSON.stringify(g.run(`login('246813')`).token);
  g.run(`changePin(${s}, '246813', '864209')`);
  d = g.run(`saveIssue(${s}, ${iss({ model: 'x3', qty: 25 })}, ${OPT})`);
  assert.strictEqual(d.issues.length, 2, 'staff เปิดปัญหาได้');
  throwsThai(() => g.run(`deleteIssue(${s}, '${id}')`), /ไม่มีสิทธิ์/);
  d = g.run(`deleteIssue(${tk}, '${id}', ${OPT})`);
  assert.strictEqual(d.issues.length, 1, 'admin ลบได้');
  throwsThai(() => g.run(`saveIssue(${tk}, ${iss({ id: 'P000000-999' })}, ${OPT})`), /ไม่พบปัญหา/);
});

t('handlePost_ เรียกได้เฉพาะ action ที่อนุญาต · ทุก action ยกเว้น login ต้องมี token · PROXY_KEY (ถ้าตั้ง) ต้องตรง', () => {
  const g = fresh();
  const post = (o) => g.run(`handlePost_(${JSON.stringify(JSON.stringify(o))})`);
  assert.strictEqual(post({ action: 'setup', args: [] }).error, 'ไม่รู้จัก action');
  assert.strictEqual(post({ action: 'constructor', args: [] }).error, 'ไม่รู้จัก action');
  assert.strictEqual(post({ action: 'saveMany_', args: [] }).error, 'ไม่รู้จัก action');
  assert.match(post({ action: 'getData', args: ['token-ปลอม'] }).error, /SESSION/);
  assert.strictEqual(post({ action: 'bulkUpdate', args: [] }).error, 'ไม่รู้จัก action');
  assert.match(post({ action: 'saveRecords', args: [null, []] }).error, /SESSION/);
  assert.match(post({ action: 'listUsers', args: [] }).error, /SESSION/);
  const r = post({ action: 'login', args: ['123456'] });
  assert.ok(r.ok && r.data.token);
  assert.strictEqual(g.run('handlePost_("ไม่ใช่ json")').error, 'คำขอไม่ถูกต้อง');
  g.props.set('PROXY_KEY', 'secret-key');
  assert.strictEqual(post({ key: 'ผิด', action: 'login', args: ['123456'] }).error, 'ไม่อนุญาต');
  assert.ok(post({ key: 'secret-key', action: 'login', args: ['123456'] }).ok);
});

console.log(process.exitCode ? '\nมีเทสต์ไม่ผ่าน' : '\nผ่านทั้งหมด ' + n + ' ข้อ');
