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
const REC = { so: 'SO-1', orderDate: '2026-12-01', channel: 'Dealer', customer: 'ลูกค้า ก', shipTo: '', dueDate: '', ptype: 'จักรยานไฟฟ้า', model: 'X3', qty: 2, amount: '', shipDate: '', status: 'รอส่ง', doneDate: '', reason: '', note: '' };
const rec = (o) => JSON.stringify(Object.assign({}, REC, o || {}));
const OPT = JSON.stringify({ from: '2026-11-01', to: '2026-12-31' });

// ---------------------------------------------------------------- pure logic
const { run } = loadGas(CODE);

t('validateRecord_ ตรวจช่องบังคับ ตัวเลข วันที่ ตัวเลือก', () => {
  const ok = run(`validateRecord_(${rec({ customer: ' ร้าน ก ', qty: '1,200' })})`);
  assert.strictEqual(ok.customer, 'ร้าน ก');
  assert.strictEqual(ok.qty, 1200);
  throwsThai(() => run(`validateRecord_(${rec({ so: '' })})`), /กรุณากรอก เลขที่ SO/);
  throwsThai(() => run(`validateRecord_(${rec({ orderDate: '9/12/2026' })})`), /วันที่/);
  throwsThai(() => run(`validateRecord_(${rec({ qty: 'abc' })})`), /ตัวเลข/);
  throwsThai(() => run(`validateRecord_(${rec({ status: 'มั่ว' })})`), /เลือกจากรายการ/);
  assert.strictEqual(run(`validateRecord_(${rec({ reason: '' })})`).reason, '', 'select ที่ไม่บังคับเว้นว่างได้');
});

t('beforeSave_ กติกาวันที่/สถานะ', () => {
  const chk = (o) => run(`(function(){ const r = validateRecord_(${rec(o)}); beforeSave_(r, { records: [] }); return r; })()`);
  assert.strictEqual(chk({ so: 'so-9' }).so, 'SO-9', 'เลข SO เป็นตัวพิมพ์ใหญ่');
  throwsThai(() => chk({ shipDate: '2026-11-30', status: 'ระหว่างขนส่ง' }), /ไม่ก่อนวันที่แจ้งเบิก/);
  throwsThai(() => chk({ status: 'ส่งสำเร็จ' }), /ต้องใส่วันที่ส่งออก/);
  throwsThai(() => chk({ shipDate: '2026-12-02', status: 'ไม่สำเร็จ' }), /ต้องเลือกเหตุผล/);
  throwsThai(() => chk({ shipDate: '2026-12-03', status: 'ส่งสำเร็จ', doneDate: '2026-12-02' }), /ถึงลูกค้าต้องไม่ก่อน/);
  throwsThai(() => chk({ shipDate: '2026-12-03', status: 'ไม่สำเร็จ', reason: 'สินค้าหมด', doneDate: '2026-12-04' }), /เฉพาะสถานะ "ส่งสำเร็จ"/);
  // สถานะอัตโนมัติจากวันที่
  assert.strictEqual(chk({ shipDate: '2026-12-02', status: 'รอส่ง' }).status, 'ระหว่างขนส่ง');
  assert.strictEqual(chk({ shipDate: '2026-12-02', status: 'รอส่ง', doneDate: '2026-12-03' }).status, 'ส่งสำเร็จ');
  assert.strictEqual(chk({ shipDate: '2026-12-02', status: 'ระหว่างขนส่ง', doneDate: '2026-12-03' }).status, 'ส่งสำเร็จ');
  assert.strictEqual(chk({ status: 'รอส่ง' }).status, 'รอส่ง');
  assert.strictEqual(chk({ shipDate: '2026-12-02', status: 'ยกเลิก' }).status, 'ยกเลิก');
  throwsThai(() => chk({ dueDate: '2026-11-30' }), /นัดรับต้องไม่ก่อน/);
  throwsThai(() => chk({ qty: 0 }), /มากกว่า 0/);
  chk({ shipDate: '2026-12-02', status: 'ส่งสำเร็จ', doneDate: '2026-12-03' });
});

t('% สำเร็จแบบรายงานเดิม = ส่งในช่วง ÷ (ยกมา + แจ้งใหม่) · รวมยอดยกมารายวัน', () => {
  const R = [
    { so: 'A', orderDate: '2026-11-29', ptype: 'จักรยานไฟฟ้า', qty: 5, shipDate: '2026-12-02', status: 'ระหว่างขนส่ง' }, // ยกมา 5 ส่งช้า
    { so: 'B', orderDate: '2026-12-01', ptype: 'จักรยานไฟฟ้า', qty: 10, shipDate: '2026-12-01', status: 'ระหว่างขนส่ง' },
    { so: 'C', orderDate: '2026-12-01', ptype: 'จักรยานไฟฟ้า', qty: 4, shipDate: '', status: 'รอส่ง', reason: 'สินค้าหมด' },
    { so: 'D', orderDate: '2026-11-20', ptype: 'จักรยานไฟฟ้า', qty: 7, shipDate: '2026-11-21', status: 'ส่งสำเร็จ' }, // ส่งก่อนช่วง ไม่นับ
    { so: 'E', orderDate: '2026-12-02', ptype: 'จักรยานไฟฟ้า', qty: 3, shipDate: '', status: 'ยกเลิก' },
  ];
  const d = run('buildDashboard_')(R, '2026-12-01', '2026-12-03', '2026-12-03');
  assert.strictEqual(d.kpi.opening, 5);
  assert.strictEqual(d.kpi.ordered, 14);
  assert.strictEqual(d.kpi.shippedInRange, 15);
  assert.strictEqual(d.kpi.workload, 19);
  assert.ok(Math.abs(d.kpi.clearPct - 15 / 19) < 1e-9);
  // 1 ธ.ค.: ยกมา 5 + แจ้ง 14 = 19 ส่ง 10 · 2 ธ.ค.: 19-10 = 9 ส่ง 5 · 3 ธ.ค.: 4 ส่ง 0
  assert.deepStrictEqual(d.days.map((x) => x.carry).join(), '19,9,4');
  assert.deepStrictEqual(d.days.map((x) => x.shipped).join(), '10,5,0');
  assert.ok(Math.abs(d.days[0].clearPct - 10 / 19) < 1e-9);
  // เลยกำหนด (D+1 = 2 ธ.ค.) ณ สิ้นวัน 3 ธ.ค. ยังไม่ส่ง → สินค้าหมด 4
  assert.strictEqual(d.days[2].lateReasons['สินค้าหมด'], 4);
  assert.strictEqual(d.days[1].lateReasons['สินค้าหมด'], undefined);
  // สูตรรายวันต่อกันได้เหมือน Excel: carry(วันนี้) = carry(เมื่อวาน) - ส่ง(เมื่อวาน) + แจ้ง(วันนี้)
  for (let i = 1; i < d.days.length; i++) assert.strictEqual(d.days[i].carry, d.days[i - 1].carry - d.days[i - 1].shipped + d.days[i].ordered);
});

t('shipTarget_ = วันนัดรับ หรือ D+1 · inRange_ รวมยอดยกมา', () => {
  assert.strictEqual(run(`shipTarget_({ orderDate: '2026-12-31' })`), '2027-01-01');
  assert.strictEqual(run(`shipTarget_({ orderDate: '2026-12-01', dueDate: '2026-12-05' })`), '2026-12-05');
  assert.strictEqual(run(`addDays_('2026-03-01', -1)`), '2026-02-28');
  const inR = (o) => run(`inRange_(${JSON.stringify(o)}, '2026-12-01', '2026-12-31')`);
  assert.strictEqual(inR({ orderDate: '2026-12-05' }), true);
  assert.strictEqual(inR({ orderDate: '2026-11-20', shipDate: '' }), true, 'แจ้งก่อนช่วงแต่ยังไม่ส่ง');
  assert.strictEqual(inR({ orderDate: '2026-11-20', shipDate: '2026-12-02' }), true, 'แจ้งก่อนช่วง ส่งในช่วง');
  assert.strictEqual(inR({ orderDate: '2026-11-20', shipDate: '2026-11-25' }), false);
  assert.strictEqual(inR({ orderDate: '2027-01-02' }), false);
});

t('buildDashboard_ KPI ส่งทันกำหนด ยอดค้าง และรายวัน', () => {
  const recs = [
    { so: 'A', orderDate: '2026-12-01', qty: 10, ptype: 'จักรยานไฟฟ้า', channel: 'HP', model: 'X3', shipDate: '2026-12-02', status: 'ส่งสำเร็จ' },
    { so: 'B', orderDate: '2026-12-01', qty: 5, ptype: 'มอไซค์ไฟฟ้า', channel: 'Dealer', model: 'LEGEND', shipDate: '2026-12-04', status: 'ระหว่างขนส่ง', reason: 'สินค้าหมด' },
    { so: 'C', orderDate: '2026-12-02', qty: 4, ptype: 'จักรยานไฟฟ้า', channel: 'HP', model: 'X3', dueDate: '2026-12-06', shipDate: '2026-12-06', status: 'ส่งสำเร็จ' },
    { so: 'D', orderDate: '2026-12-03', qty: 3, ptype: 'จักรยานไฟฟ้า', channel: 'สยามชัย', model: 'Jenny', shipDate: '', status: 'รอส่ง' },
    { so: 'E', orderDate: '2026-11-28', qty: 2, ptype: 'จักรยานไฟฟ้า', channel: 'HP', model: 'Jenny', shipDate: '', status: 'รอส่ง' },
    { so: 'F', orderDate: '2026-12-03', qty: 9, ptype: 'จักรยานไฟฟ้า', channel: 'HP', model: 'X3', shipDate: '', status: 'ยกเลิก' },
  ];
  const d = run(`buildDashboard_(${JSON.stringify(recs)}, '2026-12-01', '2026-12-07', '2026-12-05')`);
  assert.strictEqual(d.kpi.ordered, 22, 'ไม่นับ E (เดือนก่อน) และ F (ยกเลิก)');
  assert.strictEqual(d.kpi.onTime, 14, 'A ทัน D+1 + C ทันวันนัดรับ');
  assert.strictEqual(d.kpi.pending, 5);
  assert.strictEqual(d.kpi.overdue, 5, 'D (กำหนด 4 ธ.ค.) และ E เกินกำหนด ณ 5 ธ.ค.');
  assert.strictEqual(d.kpi.inTransit, 5);
  assert.strictEqual(d.kpi.orders, 4);
  assert.strictEqual(d.days.length, 7);
  const d1 = d.days[0];
  assert.deepStrictEqual([d1.ordered, d1.shipped, d1.onTime, d1.backlog], [15, 0, 10, 17]);
  assert.strictEqual(d.days[1].backlog, 11, '2 ธ.ค.: E2 + B5 + C4 (A ส่งแล้ว)');
  assert.strictEqual(d.days[6].backlog, null, 'วันหลัง asOf ไม่คำนวณยอดค้าง');
  assert.strictEqual(d.byType['มอไซค์ไฟฟ้า'].ordered, 5);
  assert.strictEqual(d.byChannel.HP.pending, 2);
  assert.strictEqual(d.reasons['สินค้าหมด'], 5);
  assert.strictEqual(d.reasons['ยังไม่ระบุเหตุผล'], 3);
  assert.strictEqual(d.topPending[0].model, 'Jenny');
  assert.strictEqual(d.topPending[0].qty, 5);
});

t('groupOrders_ รวมบรรทัดเป็นใบ และสถานะทั้งใบ = ที่ล้าหลังที่สุด', () => {
  const o = run(`groupOrders_([{ so: 'A', orderDate: '2026-12-02', qty: 1, status: 'ส่งสำเร็จ', shipDate: '2026-12-03' }, { so: 'A', orderDate: '2026-12-02', qty: 2, status: 'รอส่ง', shipDate: '' }, { so: 'B', orderDate: '2026-12-01', qty: 1, status: 'ยกเลิก' }])`);
  assert.strictEqual(o.length, 2);
  assert.strictEqual(o[0].qty, 3);
  assert.strictEqual(o[0].status, 'รอส่ง');
  assert.strictEqual(o[0].mixed, true);
  assert.strictEqual(o[0].shipDate, '2026-12-03');
  assert.strictEqual(o[1].status, 'ยกเลิก');
});

t('sharedClientCode_ รันได้ลำพัง (ไม่พึ่งตัวแปรภายนอก)', () => {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(run('sharedClientCode_()'), ctx);
  const d = vm.runInContext(`buildDashboard_([{ so: 'A', orderDate: '2026-12-01', qty: 1, shipDate: '2026-12-01', status: 'ส่งสำเร็จ' }], '2026-12-01', '2026-12-02', '2026-12-02')`, ctx);
  assert.strictEqual(d.kpi.onTime, 1);
  assert.strictEqual(vm.runInContext(`groupOrders_([{ so: 'A', qty: 1, status: 'รอส่ง' }]).length`, ctx), 1);
  assert.strictEqual(vm.runInContext(`shipTarget_({ orderDate: '2026-12-01' })`, ctx), '2026-12-02');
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
  const recs = run(`rowsToRecords_([['สถานะ', 'ID', 'เลขที่ SO'], ['ส่งสำเร็จ', 'T1', 'SO-1'], ['', '', '']])`);
  assert.strictEqual(recs.length, 1);
  assert.strictEqual(recs[0].id, 'T1');
  assert.strictEqual(recs[0].status, 'ส่งสำเร็จ');
  assert.strictEqual(recs[0].qty, '');
});

t('nextId_ นับต่อจากเลขสูงสุดของวัน', () => {
  assert.strictEqual(run(`nextId_(['T261209-001', 'T261209-007', 'T261208-020'], 'T', '261209')`), 'T261209-008');
  assert.strictEqual(run(`nextId_([], 'T', '261209')`), 'T261209-001');
});

t('can_ สิทธิ์ตาม role', () => {
  assert.strictEqual(run(`can_('viewer', 'saveRecord')`), false);
  assert.strictEqual(run(`can_('viewer', 'getHistory')`), true);
  assert.strictEqual(run(`can_('staff', 'bulkUpdate')`), true);
  assert.strictEqual(run(`can_('staff', 'deleteRecord')`), false);
  assert.strictEqual(run(`can_('admin', 'deleteUser')`), true);
  assert.strictEqual(run(`can_('admin', 'ไม่มี')`), false);
});

t('summarize_ นับตามสถานะ', () => {
  const s = run(`summarize_([{ status: 'ส่งสำเร็จ' }, { status: 'รอส่ง' }, { status: 'รอส่ง' }], 'status', 'ส่งสำเร็จ')`);
  assert.strictEqual(s.total, 3); assert.strictEqual(s.done, 1); assert.strictEqual(s.byStatus['รอส่ง'], 2);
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


t('เพิ่ม/แก้/ลบรายการ + LOG + สิทธิ์ viewer/staff', () => {
  const g = fresh();
  const tk = adminToken(g);
  let d = g.run(`saveRecord(${tk}, ${rec()}, ${OPT})`);
  assert.strictEqual(d.records.length, 1);
  const id = d.records[0].id;
  assert.match(id, /^T\d{6}-001$/);
  d = g.run(`saveRecord(${tk}, ${rec({ id: id, shipDate: '2026-12-02', status: 'ส่งสำเร็จ', doneDate: '2026-12-03' })}, ${OPT})`);
  assert.strictEqual(d.records[0].status, 'ส่งสำเร็จ');
  assert.strictEqual(d.records[0].createdBy, 'admin');
  assert.strictEqual(d.summary.done, 1);

  g.run(`saveUser(${tk}, { username: 'viewer1', name: 'ผู้ดู', role: 'viewer', pin: '135790' })`);
  g.run(`saveUser(${tk}, { username: 'staff1', name: 'พนักงาน', role: 'staff', pin: '246813' })`);
  const v = JSON.stringify(g.run(`login('135790')`).token);
  g.run(`changePin(${v}, '135790', '975310')`);
  assert.strictEqual(g.run(`getData(${v}, ${OPT})`).records.length, 1);
  throwsThai(() => g.run(`saveRecord(${v}, ${rec()})`), /ไม่มีสิทธิ์/);
  throwsThai(() => g.run(`bulkUpdate(${v}, ['${id}'], { note: 'x' })`), /ไม่มีสิทธิ์/);
  assert.ok(g.run(`getHistory(${v}, ['${id}'])`).length >= 2, 'viewer ดูประวัติได้');
  const s = JSON.stringify(g.run(`login('246813')`).token);
  g.run(`changePin(${s}, '246813', '864209')`);
  throwsThai(() => g.run(`deleteRecord(${s}, '${id}')`), /ไม่มีสิทธิ์/);

  d = g.run(`deleteRecord(${tk}, '${id}', ${OPT})`);
  assert.strictEqual(d.records.length, 0);
  const log = g.ss.getSheetByName('LOG')._data().map((r) => r[2]);
  assert.deepStrictEqual(log.slice(1).filter((a) => /เพิ่ม$|แก้ไข$|ลบ$/.test(a)), ['เพิ่ม', 'แก้ไข', 'ลบ']);
});

t('saveRecords เพิ่มหลายบรรทัด: เลขที่ไม่ซ้ำ และผิด 1 บรรทัด = ไม่บันทึกทั้งชุด', () => {
  const g = fresh();
  const tk = adminToken(g);
  const d = g.run(`saveRecords(${tk}, [${rec({ model: 'X3' })}, ${rec({ model: 'Jenny' })}, ${rec({ model: 'LEGEND', ptype: 'มอไซค์ไฟฟ้า' })}], ${OPT})`);
  assert.strictEqual(d.records.length, 3);
  assert.strictEqual(new Set(d.records.map((r) => r.id)).size, 3);
  throwsThai(() => g.run(`saveRecords(${tk}, [${rec({ so: 'SO-2' })}, ${rec({ so: 'SO-2', status: 'ส่งสำเร็จ' })}], ${OPT})`), /รายการที่ 2: .*วันที่ส่งออก/);
  assert.strictEqual(g.run(`getData(${tk}, ${OPT})`).records.length, 3, 'ชุดที่ผิดไม่ถูกบันทึกเลย');
  throwsThai(() => g.run(`saveRecords(${tk}, [], ${OPT})`), /ไม่มีรายการ/);
});

t('bulkUpdate เปลี่ยนเฉพาะช่องที่อนุญาต และตรวจกติกาทุกรายการ', () => {
  const g = fresh();
  const tk = adminToken(g);
  const d = g.run(`saveRecords(${tk}, [${rec({ note: 'เดิม' })}, ${rec({ model: 'Jenny' })}], ${OPT})`);
  const ids = JSON.stringify(d.records.map((r) => r.id));
  throwsThai(() => g.run(`bulkUpdate(${tk}, ${ids}, { status: 'ส่งสำเร็จ' }, ${OPT})`), /วันที่ส่งออก/);
  const e = g.run(`bulkUpdate(${tk}, ${ids}, { shipDate: '2026-12-02', status: 'ระหว่างขนส่ง', qty: 99, createdBy: 'x' }, ${OPT})`);
  e.records.forEach((r) => {
    assert.strictEqual(r.status, 'ระหว่างขนส่ง');
    assert.strictEqual(r.qty, 2, 'ช่องนอกรายการที่อนุญาตไม่ถูกแก้');
    assert.strictEqual(r.createdBy, 'admin');
  });
  assert.strictEqual(e.records.filter((r) => r.model === 'X3')[0].note, 'เดิม');
  throwsThai(() => g.run(`bulkUpdate(${tk}, ['ไม่มี'], { note: 'x' }, ${OPT})`), /ไม่พบรายการ/);
  const h = g.run(`getHistory(${tk}, ${ids})`);
  assert.strictEqual(h.filter((x) => x.action === 'แก้ไข').length, 2);
  assert.strictEqual(h[h.length - 1].detail.status, 'ระหว่างขนส่ง');
});

t('getData กรองตามช่วงวันที่ (รวมรายการค้างจากก่อนช่วง)', () => {
  const g = fresh();
  const tk = adminToken(g);
  g.run(`saveRecords(${tk}, [${rec({ so: 'OLD-DONE', orderDate: '2026-10-01', shipDate: '2026-10-02', status: 'ระหว่างขนส่ง' })}, ${rec({ so: 'OLD-OPEN', orderDate: '2026-10-05' })}, ${rec({ so: 'NOW' })}], ${OPT})`);
  const d = g.run(`getData(${tk}, { from: '2026-12-01', to: '2026-12-31' })`);
  assert.strictEqual(d.records.map((r) => r.so).sort().join(), 'NOW,OLD-OPEN');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(d.range)), { from: '2026-12-01', to: '2026-12-31' });
  throwsThai(() => g.run(`getData(${tk}, { from: '2026-12-31', to: '2026-12-01' })`), /ช่วงวันที่/);
});

t('วันที่ไม่ถูกชีตแปลงเป็น Date · OWN_ONLY ฝั่งเซิร์ฟเวอร์', () => {
  const g = fresh();
  const tk = adminToken(g);
  const d = g.run(`saveRecord(${tk}, ${rec()}, ${OPT})`);
  const id = d.records[0].id;
  assert.strictEqual(d.records[0].orderDate, '2026-12-01');
  const row = g.ss.getSheetByName('DATA')._data()[1];
  assert.ok(row.includes('2026-12-01'), 'ชีตเก็บวันที่เป็นข้อความ');

  g.run('APP.OWN_ONLY = true');
  g.run(`saveUser(${tk}, { username: 'staff1', name: 'พนักงาน', role: 'staff', pin: '246813' })`);
  const s1 = JSON.stringify(g.run(`login('246813')`).token);
  g.run(`changePin(${s1}, '246813', '864209')`);
  throwsThai(() => g.run(`saveRecord(${s1}, ${rec({ id: id, note: 'x' })})`), /เฉพาะรายการของตัวเอง/);
  throwsThai(() => g.run(`bulkUpdate(${s1}, ['${id}'], { note: 'x' })`), /เฉพาะรายการของตัวเอง/);
});

t('ต้องมี admin อย่างน้อย 1 คน และลบตัวเองไม่ได้', () => {
  const g = fresh();
  const tk = adminToken(g);
  throwsThai(() => g.run(`saveUser(${tk}, { username: 'admin', name: 'x', role: 'staff' })`), /อย่างน้อย 1 คน/);
  throwsThai(() => g.run(`deleteUser(${tk}, 'admin')`), /ตัวเอง/);
});

t('handlePost_ เรียกได้เฉพาะ action ที่อนุญาต · ทุก action ยกเว้น login ต้องมี token · PROXY_KEY (ถ้าตั้ง) ต้องตรง', () => {
  const g = fresh();
  const post = (o) => g.run(`handlePost_(${JSON.stringify(JSON.stringify(o))})`);
  assert.strictEqual(post({ action: 'setup', args: [] }).error, 'ไม่รู้จัก action');
  assert.strictEqual(post({ action: 'constructor', args: [] }).error, 'ไม่รู้จัก action');
  assert.strictEqual(post({ action: 'saveMany_', args: [] }).error, 'ไม่รู้จัก action');
  assert.match(post({ action: 'getData', args: ['token-ปลอม'] }).error, /SESSION/);
  assert.match(post({ action: 'bulkUpdate', args: [null, ['x'], { note: 'x' }] }).error, /SESSION/);
  assert.match(post({ action: 'listUsers', args: [] }).error, /SESSION/);
  const r = post({ action: 'login', args: ['123456'] });
  assert.ok(r.ok && r.data.token);
  assert.strictEqual(g.run('handlePost_("ไม่ใช่ json")').error, 'คำขอไม่ถูกต้อง');
  g.props.set('PROXY_KEY', 'secret-key');
  assert.strictEqual(post({ key: 'ผิด', action: 'login', args: ['123456'] }).error, 'ไม่อนุญาต');
  assert.ok(post({ key: 'secret-key', action: 'login', args: ['123456'] }).ok);
});

console.log(process.exitCode ? '\nมีเทสต์ไม่ผ่าน' : '\nผ่านทั้งหมด ' + n + ' ข้อ');
