// จำลอง Google Apps Script service ในเครื่อง (ชีตเก็บในหน่วยความจำ) เพื่อรัน Code.gs ด้วย Node
// ใช้โดย tools/test_logic.js และ tools/serve.js · รองรับเฉพาะ method ที่ template ใช้ — เพิ่มได้เมื่อจำเป็น
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const signed = (buf) => Array.from(buf, (b) => (b > 127 ? b - 256 : b));
// เหมือน Sheets: ข้อความที่ขึ้นต้นด้วย ' = บังคับเป็นข้อความ (อ่านกลับมาไม่มี ')
const cell = (v) => (typeof v === 'string' && v[0] === "'" ? v.slice(1) : v);

function makeSheet(name) {
  let data = [];   // array ของแถว (array)
  const width = () => data.reduce((m, r) => Math.max(m, r.length), 0);
  const sheet = {
    getName: () => name,
    getLastRow: () => data.length,
    getLastColumn: () => width(),
    getMaxColumns: () => Math.max(26, width()),
    getMaxRows: () => Math.max(1000, data.length),
    insertRowsAfter: () => sheet,
    appendRow: (row) => { data.push(row.map(cell)); return sheet; },
    setFrozenRows: () => sheet,
    insertColumnsAfter: () => sheet,
    deleteRow: (r) => { data.splice(r - 1, 1); return sheet; },
    getDataRange: () => sheet.getRange(1, 1, Math.max(1, data.length), Math.max(1, width())),
    getRange: (row, col, nr = 1, nc = 1) => ({
      getValues: () => {
        const out = [];
        for (let i = 0; i < nr; i++) {
          const r = data[row - 1 + i] || [];
          const line = [];
          for (let j = 0; j < nc; j++) line.push(r[col - 1 + j] === undefined ? '' : r[col - 1 + j]);
          out.push(line);
        }
        return out;
      },
      setValues: (vals) => {
        vals.forEach((line, i) => {
          while (data.length < row + i) data.push([]);
          const r = data[row - 1 + i];
          line.forEach((v, j) => { while (r.length < col - 1 + j) r.push(''); r[col - 1 + j] = cell(v); });
        });
        return { setFontWeight: () => {} };
      },
      setFontWeight: () => {},
    }),
    _data: () => data,
  };
  return sheet;
}

function makeSpreadsheet() {
  const sheets = {};
  return {
    getSheetByName: (n) => sheets[n] || null,
    insertSheet: (n) => (sheets[n] = makeSheet(n)),
    getSheets: () => Object.values(sheets),
  };
}

function makeCache() {
  const m = new Map();
  return {
    get: (k) => (m.has(k) ? m.get(k) : null),
    put: (k, v) => { m.set(k, String(v)); },
    putAll: (o) => { Object.keys(o).forEach((k) => m.set(k, String(o[k]))); },
    getAll: (keys) => keys.reduce((o, k) => { if (m.has(k)) o[k] = m.get(k); return o; }, {}),
    remove: (k) => { m.delete(k); },
    removeAll: (keys) => { keys.forEach((k) => m.delete(k)); },
    _map: m,
  };
}

function formatDate(date, tz, fmt) {
  const parts = {};
  new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(date).forEach((p) => { parts[p.type] = p.value; });
  return fmt.replace(/yyyy|yy|MM|dd|HH|mm|ss/g, (t) => ({
    yyyy: parts.year, yy: parts.year.slice(2), MM: parts.month, dd: parts.day, HH: parts.hour, mm: parts.minute, ss: parts.second,
  })[t]);
}

// โหลด Code.gs เข้า sandbox ที่มี service จำลอง → คืน { ctx, run(expr), ss, cache, props }
function loadGas(codePath) {
  const ss = makeSpreadsheet();
  const cache = makeCache();
  const props = new Map();
  const logs = [];
  const ctx = {
    console,
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, getActive: () => ss },
    CacheService: { getScriptCache: () => cache },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (props.has(k) ? props.get(k) : null), setProperty: (k, v) => props.set(k, String(v)) }) },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
    Session: { getScriptTimeZone: () => 'Asia/Bangkok' },
    Logger: { log: (m) => logs.push(String(m)) },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      DigestAlgorithm: { SHA_256: 'sha256' },
      computeDigest: (alg, s) => signed(crypto.createHash(alg).update(String(s), 'utf8').digest()),
      computeHmacSha256Signature: (v, k) => signed(crypto.createHmac('sha256', String(k)).update(String(v), 'utf8').digest()),
      formatDate,
    },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => ({ content: s, setMimeType() { return this; } }) },
    HtmlService: { XFrameOptionsMode: { ALLOWALL: 1 } },
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(codePath, 'utf8'), ctx, { filename: path.basename(codePath) });
  return { ctx, run: (expr) => vm.runInContext(expr, ctx), ss, cache, props, logs };
}

module.exports = { loadGas, formatDate };
