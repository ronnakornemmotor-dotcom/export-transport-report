// ข้อมูลตัวอย่างสำหรับ tools/serve.js (ตัวเลขสมมติขึ้นทั้งหมด — repo นี้เป็น public)
// ยอดรายวัน E-Bike / E-Motor ย้อนหลัง ~45 วันจากวันนี้ ให้ Dashboard / ตารางรายวันมีข้อมูลให้ดู
// แถวที่ถูกปฏิเสธ (validateRecord_ / beforeSave_) จะถูกข้ามและแจ้งใน console
module.exports = function sampleRecords() {
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const today = new Date().toLocaleDateString('sv-SE');
  const add = (ymd, n) => { const p = ymd.split('-').map(Number); return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10); };
  const start = add(today, -45);
  const out = [];
  [['E-Bike', 60, 0], ['E-Motor', 14, 30]].forEach(([ptype, avg, opening]) => {
    let carry = opening;
    for (let back = 45; back >= 0; back--) {
      const date = add(today, -back);
      const sunday = new Date(date + 'T00:00:00').getDay() === 0;
      const ordered = sunday || rnd() < 0.3 ? 0 : Math.round(avg * (0.3 + rnd() * 1.6));
      carry += ordered;
      const shipped = rnd() < 0.15 ? 0 : Math.min(carry, Math.round(carry * (0.25 + rnd() * 0.5)));
      const left = carry - shipped;
      const reasons = [];
      if (left > 0 && rnd() < 0.45) {
        const a = Math.max(1, Math.round(left * (0.3 + rnd() * 0.4)));
        reasons.push(['สินค้าหมด', 'รถขนส่งไม่พอ', 'ลูกค้าระบุวันรับ', 'เอกสาร/ข้อมูลไม่ครบ'][Math.floor(rnd() * 4)] + '=' + a);
        if (rnd() < 0.3 && reasons[0].indexOf('ลูกค้า') < 0) reasons.push('ลูกค้าระบุวันรับ');
      }
      if (ordered || shipped || date === start) {
        out.push({ date: date, ptype: ptype, ordered: ordered ? String(ordered) : '', shipped: shipped ? String(shipped) : '',
          opening: date === start ? String(opening) : '', reasons: reasons.join('; '), note: '' });
      }
      carry = left;
    }
  });
  return out;
};
