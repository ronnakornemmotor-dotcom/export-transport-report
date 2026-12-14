// node tools/build.js            → dist/pages/   หน้าเว็บสำหรับ GitHub Pages (เรียก Apps Script ตาม site.config.json → apiUrl)
// node tools/build.js --local    → dist/local/   สำหรับ tools/serve.js (เรียก /api ในเครื่อง)
// และสร้าง apps-script/Logo.html (โลโก้แบบ data URI ให้ Apps Script ใช้) จาก assets/em-logo.png
// ห้ามแก้ไฟล์ใน dist/ และ Logo.html ด้วยมือ — แก้ apps-script/Index.html, Styles.html, assets/ แล้ว build ใหม่
const fs = require('fs');
const path = require('path');
const { loadGas } = require('./gas-shim');

const root = path.join(__dirname, '..');
const src = path.join(root, 'apps-script');

function build(opts) {
  opts = opts || {};
  const local = !!opts.local;
  const out = path.join(root, 'dist', local ? 'local' : 'pages');
  const logoPng = fs.readFileSync(path.join(root, 'assets', 'em-logo.png'));
  const logo = 'data:image/png;base64,' + logoPng.toString('base64');
  fs.writeFileSync(path.join(src, 'Logo.html'), logo);   // Apps Script: include_('Logo')

  let apiUrl = '/api';
  if (!local) {
    const cfg = JSON.parse(fs.readFileSync(path.join(root, 'site.config.json'), 'utf8'));
    apiUrl = process.env.API_URL || cfg.apiUrl || '';
    if (!apiUrl) console.warn('คำเตือน: ยังไม่ได้ใส่ apiUrl ใน site.config.json — หน้าเว็บบน GitHub Pages จะเรียกข้อมูลไม่ได้');
    else if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(apiUrl)) throw new Error('apiUrl ต้องเป็น URL ของ Apps Script ที่ลงท้าย /exec');
  }

  const g = loadGas(path.join(src, 'Code.gs'));
  const appName = g.run('APP.NAME');
  const shared = g.run('sharedClientCode_()');
  const styles = fs.readFileSync(path.join(src, 'Styles.html'), 'utf8');
  let html = fs.readFileSync(path.join(src, 'Index.html'), 'utf8').replace(/\r\n/g, '\n');
  const swap = (from, to) => {
    if (html.indexOf(from) < 0) throw new Error('ไม่พบ ' + from + ' ใน Index.html');
    html = html.split(from).join(to);
  };
  swap("<?!= include_('Styles') ?>", styles);
  swap("<?!= include_('Logo') ?>", 'em-logo.png');
  swap('<?!= sharedClientCode_() ?>', shared);
  swap('<base target="_top">\n', '');
  swap("window.API_URL = window.API_URL || '';", 'window.API_URL = ' + JSON.stringify(apiUrl) + ';');
  html = html.replace('<meta charset="utf-8">', '<meta charset="utf-8">\n<meta name="robots" content="noindex">\n<link rel="icon" href="favicon.png">\n<title>' + appName + '</title>');
  if (html.indexOf('<?') >= 0) throw new Error('ยังมี scriptlet <? ?> ที่ไม่ได้แทนค่าใน Index.html — เพิ่มการแทนค่าใน tools/build.js');

  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'index.html'), html);
  fs.writeFileSync(path.join(out, 'em-logo.png'), logoPng);
  fs.copyFileSync(path.join(root, 'assets', 'favicon.png'), path.join(out, 'favicon.png'));
  fs.writeFileSync(path.join(out, '.nojekyll'), '');
  console.log('สร้าง ' + path.relative(root, out) + '/index.html แล้ว (' + Math.round(html.length / 1024) + ' KB)' + (local ? '' : ' · API: ' + (apiUrl || '(ยังไม่ตั้ง)')));
  return out;
}

module.exports = { build };
if (require.main === module) build({ local: process.argv.includes('--local') });
