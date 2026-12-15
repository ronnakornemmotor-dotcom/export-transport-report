// ทดสอบทั้งระบบในเครื่อง:  node tools/serve.js   (build dist/local ให้เอง)
//   http://localhost:8080/   → หน้าเว็บแบบเดียวกับบน GitHub Pages
//   POST /api                → จำลอง Apps Script: รัน Code.gs จริงบนชีตจำลองในหน่วยความจำ
// เข้าใช้ทดสอบ: PIN 123456 (admin) (ระบบจะให้เปลี่ยน PIN) · ข้อมูลหายเมื่อปิดโปรแกรม
const http = require('http');
const fs = require('fs');
const path = require('path');
const { loadGas } = require('./gas-shim');

const PORT = Number(process.env.PORT || 8080);
const root = path.join(__dirname, '..');
const pages = require('./build').build({ local: true });

const g = loadGas(path.join(root, 'apps-script', 'Code.gs'));
g.run('setup()');
// ข้อมูลตัวอย่างจาก tools/sample-data.js (บันทึกในนาม admin แล้วตั้งให้ admin ต้องเปลี่ยน PIN เหมือนของจริง)
const samples = require('./sample-data')(g.run('APP'));
const skipped = g.run(`(function (samples) {
  const a = findUser_('admin'); a.mustChange = false; writeUser_(a);
  const tk = login('123456').token;
  const bad = [];
  samples.forEach((rec, i) => { try { saveMany_(findUser_('admin'), [rec]); } catch (e) { bad.push('#' + (i + 1) + ' ' + e.message); } });
  // ปัญหาค้างตัวอย่าง (รุ่น/ฝ่ายสมมติ)
  const today = Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd'), d = (n) => addDays_(today, n);
  [{ ptype: 'E-Bike', opened: d(-6), reason: 'สินค้าหมด', model: 'EM9', qty: 10, owner: 'ฝ่ายผลิต', due: d(3), answer: 'รอรถจากโรงงาน' },
   { ptype: 'E-Bike', opened: d(-4), reason: 'สินค้าหมด', model: 'X3', qty: 25, owner: 'ฝ่ายจัดซื้อ', due: '', answer: '' },
   { ptype: 'E-Bike', opened: d(-9), reason: 'รอประกอบ', model: 'X1', qty: 5, owner: 'ฝ่ายประกอบ', due: d(-1), answer: 'ประกอบไม่ทัน' },
   { ptype: 'E-Motor', opened: d(-3), reason: 'รอรอบออกFZ', model: 'M5', qty: 4, owner: 'ฝ่ายขนส่ง', due: d(1), answer: 'รอบถัดไป' }]
    .forEach((x) => { try { saveIssue(tk, x, {}); } catch (e) { bad.push('ปัญหา ' + x.model + ' ' + e.message); } });
  try { const p = readIssues_().filter((x) => x.model === 'EM9')[0]; saveIssue(tk, Object.assign({}, p, { due: d(5), answer: 'โรงงานเลื่อนรอบส่ง' }), {}); } catch (e) { bad.push(e.message); }
  logout(tk);
  const b = findUser_('admin'); b.mustChange = true; writeUser_(b);
  return bad;
})(${JSON.stringify(samples)})`);
if (skipped.length) console.warn('ข้ามข้อมูลตัวอย่าง ' + skipped.length + ' รายการ (แก้ที่ tools/sample-data.js):\n  ' + skipped.join('\n  '));

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api') {
    if (req.method !== 'POST') { res.writeHead(405); return res.end(); }
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 200000) req.destroy(); });
    req.on('end', () => {
      let msg;
      try { msg = JSON.parse(body); } catch (e) { msg = null; }
      const out = g.ctx.handlePost_(JSON.stringify({ action: msg && msg.action, args: msg && msg.args }));
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(out));
    });
    return;
  }
  const p = decodeURIComponent(url.pathname);
  const file = path.join(pages, p.endsWith('/') ? p + 'index.html' : p);
  if (!file.startsWith(pages) || !fs.existsSync(file)) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, () => console.log('เปิด http://localhost:' + PORT + '/  (PIN 123456 = admin)'));
