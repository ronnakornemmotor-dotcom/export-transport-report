# CLAUDE.md — รายงานส่งออกขนส่ง

รายงานส่งสินค้าประจำวัน E-Bike / E-Motor แทนชีต "Sheet1 (เป้)" ในไฟล์ Excel `รายงาน ส่งออก ขนส่ง` (เจ้าของโปรเจกต์ให้ยึดชีตที่แสดงเท่านั้น ไม่ใช้ชีตซ่อน) · ผู้ใช้: ทีมขนส่ง/คลัง 5–6 คน · สร้างจาก skill `webapp-starter` (สาย Apps Script + หน้าเว็บบน GitHub Pages)
repo: `ronnakornemmotor-dotcom/export-transport-report` (public) · หน้าเว็บ: https://ronnakornemmotor-dotcom.github.io/export-transport-report/

## กติกาการทำงานกับเจ้าของโปรเจกต์
- ตอบ/เขียนเอกสารเป็น **ภาษาไทย** · commit message ภาษาอังกฤษสั้น ๆ
- **ถามก่อนแก้โค้ด** ทุกครั้ง: วิเคราะห์ → เสนอแนวทาง → รออนุมัติ แล้วค่อยลงมือ
- repo เป็น **public** → ห้าม commit ข้อมูลลูกค้า/key: `*.xlsx`, `*.csv`, key `*.json`, `.clasprc.json`, `.env*` · ข้อมูลตัวอย่างต้องสมมติขึ้น (ไม่ใช้ชื่อลูกค้าจริง)
- เจ้าของโปรเจกต์ไม่ใช่นักพัฒนาเต็มตัว: ขั้นที่ต้องทำเอง (วางโค้ด, Deploy, ตั้งค่า) เขียนเป็นข้อ ๆ ใน `ติดตั้ง.md`
- UI ไม่มีอิโมจิ ใช้ไอคอนเส้นจาก sprite `#i-*` ใน Index.html · สีจาก design tokens ใน Styles.html เท่านั้น

## สถาปัตยกรรม
```
หน้าเว็บ (apps-script/Index.html + Styles.html)
  ├─ GitHub Pages (dist/pages, build ด้วย Actions) → fetch POST text/plain {action,args} → URL /exec → doPost → handlePost_
  └─ เปิด URL /exec ตรง ๆ ก็ได้ → google.script.run.<ฟังก์ชัน>(token, ...)
Google Apps Script (apps-script/Code.gs) ผูกกับ Google Sheet: DAILY · USERS · LOG
```
- 1 แถวในชีต DAILY = ยอดของ 1 วัน × 1 ประเภท (E-Bike / E-Motor) · กรอกเฉพาะ แจ้งเบิก · ส่งทัน D+1 · ยอดยกมาตั้งต้น (ไม่บังคับ) · เหตุผล (`"สินค้าหมด=8; ลูกค้าระบุวันรับ"`) · หมายเหตุ
- ชีต DATA (แบบรายใบสั่งขาย รุ่นก่อน) ไม่ถูกใช้แล้ว
- เข้าใช้ด้วย **PIN 6 หลักอย่างเดียว** (ไม่มีช่องชื่อผู้ใช้) · PIN ของแต่ละคนห้ามซ้ำกัน → `findUserByPin_` เทียบ hash ทีละคนเพื่อรู้ว่าเป็นใคร · ห้าม PIN เลขซ้ำ/เลขเรียง (`weakPin_`)
- PIN เก็บเป็น HMAC-SHA256 + salt + PEPPER (Script Properties) → token ใน CacheService 6 ชม. · username ยังมีไว้ใช้ภายใน (ประวัติ, createdBy)
- PIN ผิดนับรวมทั้งระบบ (`fail_all`) ครบ `CFG.MAX_FAIL` ครั้ง = ปิดการเข้าใช้ `LOCK_SEC` วินาที · การตั้ง PIN ที่ชนกับคนอื่นก็นับด้วย (กันไล่เดา PIN คนอื่น)
- Apps Script deploy เป็น "ทุกคน" → **ทุก action ยกเว้น login/logout ต้องผ่าน `auth_`** (ไม่มี Worker proxy) · `PROXY_KEY` ไม่บังคับ (ตั้งเมื่อย้ายไปอยู่หลัง proxy)
- สิทธิ์: `PERMS` ใน Code.gs (admin / staff / viewer)
- ตัวเลขคำนวณที่หน้าเว็บด้วย `dailyReport_` (โค้ดเดียวกับเซิร์ฟเวอร์ ส่งผ่าน `sharedClientCode_`) · getData ส่งยอดทุกวันจนถึงสิ้นช่วง เพื่อคำนวณยอดยกมาต่อเนื่อง

## นิยาม KPI (อย่าเปลี่ยนโดยไม่ถาม) — สูตรเดียวกับชีต "Sheet1 (เป้)"
- รวมยอดยกมา(วันนี้) = รวมยอดยกมา(เมื่อวาน) − ส่งทัน D+1(เมื่อวาน) + แจ้งเบิก(วันนี้) · วันที่กรอกยอดยกมาตั้งต้น → = ยอดยกมาตั้งต้น + แจ้งเบิกวันนั้น
- % สำเร็จรายวัน = ส่งทัน D+1 ÷ รวมยอดยกมา (ว่างถ้าไม่ได้กรอกส่งทัน)
- รวมช่วง: ยกมาต้นช่วง (= รวมยอดยกมาวันแรก − แจ้งเบิกวันแรก) + แจ้งเบิกทั้งช่วง = งานทั้งหมด · % = ส่งทันทั้งช่วง ÷ งานทั้งหมด · ค้าง = งานทั้งหมด − ส่งทัน
- ตรวจกับชีต ธ.ค.69 แล้วตรงทุกวัน: E-Bike 439 ÷ 521 = 84.3% ค้าง 82 · E-Motor 104 ÷ (52 + 60) = 92.9% ค้าง 8 (มีเทสต์)
- รวม E-Bike + E-Motor = บวกตัวเลขของสองประเภทตรง ๆ

## ไฟล์
| ไฟล์ | หน้าที่ |
|---|---|
| `apps-script/Code.gs` | CONFIG (`APP.FIELDS`, `beforeSave_`, `PERMS`) · pure logic (`dailyReport_`, `parseReasons_`) · ชีต/cache · login · API · doGet/doPost |
| `apps-script/Index.html` | หน้าเว็บทั้งหมด: ภาพรวม · รายงานรายวัน (แบบชีต) · ฟอร์มกรอกยอดรายวัน · ประวัติ · ผู้ใช้ |
| `apps-script/Styles.html` | design tokens + CSS (สีแบรนด์ `--brand*`, สีกราฟ `--series-*`) |
| `apps-script/Logo.html` | **สร้างโดย build.js** (โลโก้ data URI) ห้ามแก้มือ — แก้ `assets/em-logo.png` |
| `site.config.json` | `apiUrl` = URL /exec ของ Apps Script ที่หน้าเว็บ GitHub Pages เรียก |
| `tools/test_logic.js` | เทสต์ 21 ข้อ (กติกา, สูตรเทียบชีต ธ.ค.69, สิทธิ์, CRUD, doPost) |
| `tools/build.js` | `dist/pages` (GitHub Pages) · `--local` = `dist/local` (serve.js) |
| `tools/serve.js` | `:8080` ทดสอบทั้งระบบในเครื่อง (PIN 123456 = admin) ข้อมูลจาก `tools/sample-data.js` |
| `.github/workflows/` | `test` ทุก push · `pages` deploy หน้าเว็บ · `deploy-clasp` (เปิดเมื่อ `GAS_AUTO_DEPLOY=true`) |

## คำสั่ง (รันก่อน commit)
```
node tools/test_logic.js
node tools/build.js
node tools/serve.js        # เปิด http://localhost:8080  (PIN 123456)
```

## แนวเขียนโค้ด
- Apps Script V8: ไม่มี import · ฟังก์ชันภายในลงท้าย `_` · ฟังก์ชันที่ไม่มี `_` เรียกจากภายนอกได้ → ต้องมี `auth_` เสมอ
- ฟังก์ชันใหม่ที่หน้าเว็บเรียก: เพิ่มใน `PERMS`, `API_`, เรียกด้วย `api('ชื่อ', TOKEN, ...)` และเพิ่มเทสต์
- เขียนชีตผ่าน `saveMany_` (lock + ตรวจกติกากับข้อมูลล่าสุด + LOG) · กันวันซ้ำทั้งกับชีตและภายในชุดเดียวกัน
- ฟังก์ชันใน `sharedClientCode_` ต้องไม่พึ่งตัวแปรภายนอก (มีเทสต์ตรวจ)
- date เก็บในชีตเป็นข้อความ (`'` นำหน้า) อย่าเอาออก
- กราฟใช้ Chart.js 4.4.1 (jsdelivr) · สีซีรีส์ตามลำดับคงที่: แจ้งเบิก/E-Bike = series-1, ส่งทัน/E-Motor = series-2, รวมยอดยกมา = series-ref

## Deploy
ดู `ติดตั้ง.md` · push main → Actions `pages` build + deploy หน้าเว็บอัตโนมัติ · Apps Script วางโค้ดเอง หรือเปิด `deploy-clasp`
