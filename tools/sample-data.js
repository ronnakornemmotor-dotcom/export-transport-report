// ข้อมูลตัวอย่างสำหรับ tools/serve.js (สมมติขึ้นทั้งหมด ไม่ใช่ลูกค้าจริง — repo นี้เป็น public)
// สร้างใบสั่งขายย้อนหลัง ~45 วันจากวันนี้ ให้ Dashboard / ไทม์ไลน์มีข้อมูลให้ดู
// รายการที่ถูกปฏิเสธ (validateRecord_ / beforeSave_) จะถูกข้ามและแจ้งใน console
module.exports = function sampleRecords() {
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const today = new Date().toLocaleDateString('sv-SE');
  const add = (ymd, n) => { const p = ymd.split('-').map(Number); return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10); };

  const customers = {
    Dealer: ['ร้านตัวแทน ก ยนตรกิจ (ตัวอย่าง)', 'ร้านตัวแทน ข มอเตอร์ (ตัวอย่าง)', 'ร้านตัวแทน ค ไบค์ (ตัวอย่าง)', 'ร้านตัวแทน ง อีวี (ตัวอย่าง)'],
    HP: ['ห้างค้าปลีก สาขา 01 (ตัวอย่าง)', 'ห้างค้าปลีก สาขา 02 (ตัวอย่าง)', 'ห้างค้าปลีก สาขา 03 (ตัวอย่าง)'],
    'สยามชัย': ['ผู้ค้าส่ง ภาคอีสาน (ตัวอย่าง)', 'ผู้ค้าส่ง ภาคเหนือ (ตัวอย่าง)'],
  };
  const shipTo = { Dealer: ['ส่งหน้าร้าน', 'ส่งสาขา 2', ''], HP: ['ส่งตรงสาขา', 'ส่งศูนย์กระจายสินค้า'], 'สยามชัย': ['ร้านปลายทาง ขอนแก่น', 'ร้านปลายทาง อุดร', 'ร้านปลายทาง เชียงใหม่'] };
  const models = {
    'จักรยานไฟฟ้า': [['ECO X3 จักรยานไฟฟ้า 10IN สีน้ำเงิน', 11900], ['ECO Jenny จักรยานไฟฟ้า สีเขียว', 15250], ['EM9 สกู๊ตเตอร์ 3 ล้อ สีแดง', 14750], ['ECO X1 จักรยานไฟฟ้า สีขาว', 9900]],
    'มอไซค์ไฟฟ้า': [['EM LEGEND 2000W สีดำ', 33900], ['EM LEGEND PRO 2500W สีขาว', 41900], ['EM MILANO 4000W สีเทา', 49900]],
  };
  const out = [];
  let soNo = 1000;
  for (let back = 45; back >= 0; back--) {
    const day = add(today, -back);
    const n = 2 + Math.floor(rnd() * 5);
    for (let i = 0; i < n; i++) {
      const channel = pick(['Dealer', 'Dealer', 'HP', 'สยามชัย', 'สยามชัย', 'สยามชัย']);
      const so = 'SO-' + day.slice(2, 4) + day.slice(5, 7) + String(++soNo).slice(-4);
      const head = { so: so, orderDate: day, channel: channel, customer: pick(customers[channel]), shipTo: pick(shipTo[channel]), dueDate: '' };
      if (rnd() < 0.08) head.dueDate = add(day, 3 + Math.floor(rnd() * 4));
      // ความเร็วในการส่ง: ส่วนใหญ่ D+0/D+1 บางส่วนช้า (สินค้าหมด/รถไม่พอ)
      const r = rnd();
      let lag = r < 0.45 ? 0 : r < 0.75 ? 1 : r < 0.9 ? 2 + Math.floor(rnd() * 3) : 5 + Math.floor(rnd() * 6);
      if (head.dueDate) lag = Math.round((Date.parse(head.dueDate) - Date.parse(day)) / 864e5);
      const ship = add(day, lag);
      const lines = 1 + Math.floor(rnd() * (channel === 'สยามชัย' ? 3 : 2));
      for (let j = 0; j < lines; j++) {
        const ptype = rnd() < 0.78 ? 'จักรยานไฟฟ้า' : 'มอไซค์ไฟฟ้า';
        const m = pick(models[ptype]);
        const qty = ptype === 'มอไซค์ไฟฟ้า' ? 1 + Math.floor(rnd() * 3) : 1 + Math.floor(rnd() * (channel === 'HP' ? 2 : 6));
        const rec = Object.assign({}, head, { ptype: ptype, model: m[0], qty: String(qty), amount: String(m[1] * qty), shipDate: '', status: 'รอส่ง', doneDate: '', reason: '', note: '' });
        const late = !head.dueDate && lag > 1;
        if (ship <= today) {
          rec.shipDate = ship;
          const arrive = add(ship, channel === 'สยามชัย' ? 2 : 1);
          if (arrive <= today) {
            if (rnd() < 0.03) { rec.status = 'ไม่สำเร็จ'; rec.reason = pick(['ติดต่อลูกค้าไม่ได้', 'สินค้าเสียหาย']); }
            else { rec.status = 'ส่งสำเร็จ'; rec.doneDate = arrive; }
          } else rec.status = 'ระหว่างขนส่ง';
        }
        if (late) rec.reason = rec.reason || pick(['สินค้าหมด', 'สินค้าหมด', 'รถขนส่งไม่พอ', 'เอกสาร/ข้อมูลไม่ครบ']);
        if (head.dueDate) rec.reason = 'ลูกค้าระบุวันรับ';
        if (rnd() < 0.01) { rec.status = 'ยกเลิก'; rec.shipDate = ''; rec.doneDate = ''; rec.reason = ''; rec.note = 'ลูกค้ายกเลิกคำสั่งซื้อ'; }
        out.push(rec);
      }
    }
  }
  return out;
};
