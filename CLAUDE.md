# CLAUDE.md — รายงานส่งออกขนส่ง

ระบบติดตามการส่งออกรถ (จักรยานไฟฟ้า / มอไซค์ไฟฟ้า) ตั้งแต่แจ้งเบิกจนถึงลูกค้า พร้อม KPI "ส่งทันกำหนด (D+1)" แทนไฟล์ Excel `รายงาน ส่งออก ขนส่ง` · ผู้ใช้: ทีมขนส่ง/คลัง 5–6 คน · สร้างจาก skill `webapp-starter` (สาย Apps Script + หน้าเว็บบน GitHub Pages)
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
Google Apps Script (apps-script/Code.gs) ผูกกับ Google Sheet: DATA · USERS · LOG
```
- 1 แถวใน DATA = สินค้า 1 บรรทัดของใบสั่งขาย (SO) · หน้าเว็บรวมเป็นใบด้วย `groupOrders_`
- เข้าใช้ด้วย **PIN 6 หลักอย่างเดียว** (ไม่มีช่องชื่อผู้ใช้) · PIN ของแต่ละคนห้ามซ้ำกัน → `findUserByPin_` เทียบ hash ทีละคนเพื่อรู้ว่าเป็นใคร · ห้าม PIN เลขซ้ำ/เลขเรียง (`weakPin_`)
- PIN เก็บเป็น HMAC-SHA256 + salt + PEPPER (Script Properties) → token ใน CacheService 6 ชม. · username ยังมีไว้ใช้ภายใน (ประวัติ, createdBy)
- PIN ผิดนับรวมทั้งระบบ (`fail_all`) ครบ `CFG.MAX_FAIL` ครั้ง = ปิดการเข้าใช้ `LOCK_SEC` วินาที · การตั้ง PIN ที่ชนกับคนอื่นก็นับด้วย (กันไล่เดา PIN คนอื่น)
- Apps Script deploy เป็น "ทุกคน" → **ทุก action ยกเว้น login/logout ต้องผ่าน `auth_`** (ไม่มี Worker proxy) · `PROXY_KEY` ไม่บังคับ (ตั้งเมื่อย้ายไปอยู่หลัง proxy)
- สิทธิ์: `PERMS` ใน Code.gs (admin / staff / viewer)
- KPI คำนวณที่หน้าเว็บด้วย `buildDashboard_` (โค้ดเดียวกับเซิร์ฟเวอร์ ส่งผ่าน `sharedClientCode_`) → กรองช่องทาง/ประเภทได้ทันที

## นิยาม KPI (อย่าเปลี่ยนโดยไม่ถาม)
- กำหนดส่ง = `ลูกค้านัดรับ` ถ้ามี ไม่งั้น `วันที่แจ้งเบิก + 1` (`shipTarget_`)
- ส่งทันกำหนด = มี `วันที่ส่งออก` และไม่เกินกำหนดส่ง · % = คันที่ส่งทัน ÷ คันที่แจ้งเบิกในช่วง (ไม่นับ "ยกเลิก")
- ค้างส่ง = ยังไม่มีวันที่ส่งออก (รวมที่แจ้งก่อนช่วง) · เกินกำหนด = ค้างและเลยกำหนดส่งแล้ว
- ค้างส่งสิ้นวัน = แจ้งเบิกแล้วถึงวันนั้น และยังไม่ส่งออกภายในวันนั้น
- **% สำเร็จแบบรายงานเดิม** (สูตร Excel "Sheet1 (เป้)", แสดงคู่กับส่งทันกำหนด) = ส่งออกในช่วง ÷ (ยอดยกมาต้นช่วง + แจ้งเบิกในช่วง) → `kpi.clearPct`
  · รายวัน: รวมยอดยกมา `carry` = ค้างจากวันก่อน + แจ้งวันนี้ · % = ส่งออกวันนั้น ÷ carry · ตรวจกับข้อมูลจริง พ.ย.69 ตรงกับชีต "แยก EB-EM" ทุกวัน
  · ต่างจากส่งทันกำหนด: นับคันที่ส่งช้าด้วย จึงสูงกว่า (พ.ย.69 จักรยาน: เดิม 100% / ทันกำหนด 60.5%)
- สถานะอัตโนมัติ (`beforeSave_` + ฟอร์ม): มีวันที่ส่งออกแต่สถานะ "รอส่ง" → "ระหว่างขนส่ง" · มีวันที่ถึงลูกค้า → "ส่งสำเร็จ"
- getData ส่งรายการที่ "แจ้งในช่วง" + "แจ้งก่อนช่วงแต่ยังไม่ส่ง/ส่งในช่วง" (`inRange_`)

## ไฟล์
| ไฟล์ | หน้าที่ |
|---|---|
| `apps-script/Code.gs` | CONFIG (`APP.FIELDS`, `beforeSave_`, `PERMS`) · pure logic (KPI, groupOrders) · ชีต/cache · login · API · doGet/doPost |
| `apps-script/Index.html` | หน้าเว็บทั้งหมด: ภาพรวม · ใบสั่งขาย · รายละเอียด+ประวัติ · ไทม์ไลน์ · ผู้ใช้ · ฟอร์ม |
| `apps-script/Styles.html` | design tokens + CSS (สีแบรนด์ `--brand*`, สีกราฟ `--series-*`) |
| `apps-script/Logo.html` | **สร้างโดย build.js** (โลโก้ data URI) ห้ามแก้มือ — แก้ `assets/em-logo.png` |
| `site.config.json` | `apiUrl` = URL /exec ของ Apps Script ที่หน้าเว็บ GitHub Pages เรียก |
| `tools/test_logic.js` | เทสต์ 24 ข้อ (กติกา, KPI, สิทธิ์, CRUD, bulk, doPost) |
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
- เขียนชีตผ่าน `saveMany_` (lock + ตรวจกติกากับข้อมูลล่าสุด + LOG) · `bulkUpdate` แก้ได้เฉพาะ `BULK_KEYS_`
- ฟังก์ชันใน `sharedClientCode_` ต้องไม่พึ่งตัวแปรภายนอก (มีเทสต์ตรวจ)
- date เก็บในชีตเป็นข้อความ (`'` นำหน้า) อย่าเอาออก
- กราฟใช้ Chart.js 4.4.1 (jsdelivr) · สีซีรีส์ตามลำดับคงที่: แจ้งเบิก/จักรยาน/Dealer = series-1, ส่งออก/มอไซค์/HP = series-2, สยามชัย = series-3

## Deploy
ดู `ติดตั้ง.md` · push main → Actions `pages` build + deploy หน้าเว็บอัตโนมัติ · Apps Script วางโค้ดเอง หรือเปิด `deploy-clasp`
