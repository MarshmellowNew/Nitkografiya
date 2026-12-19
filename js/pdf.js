// Минимальный генератор PDF без зависимостей: векторная графика, текст (Helvetica/Courier),
// JPEG-картинки (для русского текста). Координаты — в миллиметрах, начало в левом верхнем углу.

export const MM = 72 / 25.4;
const enc = new TextEncoder();
const f = (n) => {
  const v = Math.round(n * 1000) / 1000;
  return Object.is(v, -0) ? '0' : String(v);
};

// ширины символов Helvetica (в тысячных em) — достаточно для подписей гвоздей
const W_HELV = { 0: 556, 1: 556, 2: 556, 3: 556, 4: 556, 5: 556, 6: 556, 7: 556, 8: 556, 9: 556, A: 667, B: 667, C: 722, D: 722, ' ': 278, '.': 278, ',': 278, '>': 584, '-': 333 };
export function textWidthMm(str, sizePt, mono = false) {
  let w = 0;
  for (const ch of str) w += mono ? 600 : (W_HELV[ch] || 556);
  return (w / 1000) * sizePt / MM;
}

class PdfPage {
  constructor(doc, w, h) { this.doc = doc; this.w = w; this.h = h; this.ops = []; }
  X(x) { return f(x * MM); }
  Y(y) { return f((this.h - y) * MM); }
  save() { this.ops.push('q'); }
  restore() { this.ops.push('Q'); }
  lineWidth(mm) { this.ops.push(`${f(mm * MM)} w`); }
  strokeGray(g) { this.ops.push(`${f(g)} G`); }
  fillGray(g) { this.ops.push(`${f(g)} g`); }
  dash(a, b) { this.ops.push(a ? `[${f(a * MM)} ${f(b * MM)}] 0 d` : '[] 0 d'); }
  clipRect(x, y, w, h) { this.ops.push(`${this.X(x)} ${this.Y(y + h)} ${f(w * MM)} ${f(h * MM)} re W n`); }
  line(x1, y1, x2, y2) { this.ops.push(`${this.X(x1)} ${this.Y(y1)} m ${this.X(x2)} ${this.Y(y2)} l S`); }
  polyline(pts, close = false) {
    if (pts.length < 2) return;
    let s = `${this.X(pts[0][0])} ${this.Y(pts[0][1])} m`;
    for (let i = 1; i < pts.length; i++) s += ` ${this.X(pts[i][0])} ${this.Y(pts[i][1])} l`;
    this.ops.push(s + (close ? ' h S' : ' S'));
  }
  rect(x, y, w, h, mode = 'S') { this.ops.push(`${this.X(x)} ${this.Y(y + h)} ${f(w * MM)} ${f(h * MM)} re ${mode}`); }
  circle(cx, cy, r, mode = 'S') {
    const k = 0.5523 * r;
    const P = (x, y) => `${this.X(x)} ${this.Y(y)}`;
    this.ops.push(
      `${P(cx + r, cy)} m ` +
      `${P(cx + r, cy + k)} ${P(cx + k, cy + r)} ${P(cx, cy + r)} c ` +
      `${P(cx - k, cy + r)} ${P(cx - r, cy + k)} ${P(cx - r, cy)} c ` +
      `${P(cx - r, cy - k)} ${P(cx - k, cy - r)} ${P(cx, cy - r)} c ` +
      `${P(cx + k, cy - r)} ${P(cx + r, cy - k)} ${P(cx + r, cy)} c ${mode}`);
  }
  /** Текст. angle — по часовой стрелке на экране, градусы. anchor: start | middle | end. */
  text(str, x, y, size, o = {}) {
    str = String(str).replace(/[^\x20-\x7e]/g, '?').replace(/([\\()])/g, '\\$1');
    const font = o.font || 'F1', ang = ((o.angle || 0) * Math.PI) / 180;
    const c = Math.cos(ang), s = Math.sin(ang);
    const plain = str.replace(/\\/g, '');
    const wmm = textWidthMm(plain, size, font === 'F3');
    const sh = o.anchor === 'middle' ? -wmm / 2 : o.anchor === 'end' ? -wmm : 0;
    let ox = x + c * sh, oy = y + s * sh;
    if (o.vcenter) { const d = size / MM * 0.36; ox += -s * d; oy += c * d; }
    this.ops.push(`BT /${font} ${f(size)} Tf ${f(c)} ${f(-s)} ${f(s)} ${f(c)} ${this.X(ox)} ${this.Y(oy)} Tm (${str}) Tj ET`);
  }
  image(idx, x, y, w, h) {
    this.ops.push(`q ${f(w * MM)} 0 0 ${f(h * MM)} ${this.X(x)} ${this.Y(y + h)} cm /Im${idx} Do Q`);
  }
}

export class PdfDoc {
  constructor() { this.pages = []; this.images = []; }
  addJpeg(bytes, w, h) { this.images.push({ bytes, w, h }); return this.images.length - 1; }
  addPage(wmm, hmm) { const p = new PdfPage(this, wmm, hmm); this.pages.push(p); return p; }

  build() {
    const parts = [];
    let pos = 0;
    const push = (u8) => { parts.push(u8); pos += u8.length; };
    const str = (s) => push(enc.encode(s));
    const offs = [];
    const nImg = this.images.length;
    const imgId = (i) => 6 + i;
    const pageId = (i) => 6 + nImg + i * 2;
    const total = 5 + nImg + this.pages.length * 2;

    push(enc.encode('%PDF-1.4\n'));
    push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
    const begin = (id) => { offs[id] = pos; str(`${id} 0 obj\n`); };
    const end = () => str('endobj\n');

    begin(1); str('<< /Type /Catalog /Pages 2 0 R >>\n'); end();
    begin(2);
    str(`<< /Type /Pages /Count ${this.pages.length} /Kids [${this.pages.map((_, i) => `${pageId(i)} 0 R`).join(' ')}] >>\n`);
    end();
    begin(3); str('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\n'); end();
    begin(4); str('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\n'); end();
    begin(5); str('<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>\n'); end();

    this.images.forEach((im, i) => {
      begin(imgId(i));
      str(`<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>\nstream\n`);
      push(im.bytes);
      str('\nendstream\n');
      end();
    });

    const xobj = nImg ? `/XObject << ${this.images.map((_, i) => `/Im${i} ${imgId(i)} 0 R`).join(' ')} >>` : '';
    this.pages.forEach((p, i) => {
      const pid = pageId(i), cid = pid + 1;
      begin(pid);
      str(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(p.w * MM)} ${f(p.h * MM)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> ${xobj} >> /Contents ${cid} 0 R >>\n`);
      end();
      const body = enc.encode(p.ops.join('\n'));
      begin(cid);
      str(`<< /Length ${body.length} >>\nstream\n`);
      push(body);
      str('\nendstream\n');
      end();
    });

    const xref = pos;
    str(`xref\n0 ${total + 1}\n0000000000 65535 f \n`);
    for (let i = 1; i <= total; i++) str(String(offs[i]).padStart(10, '0') + ' 00000 n \n');
    str(`trailer\n<< /Size ${total + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

    const out = new Uint8Array(pos);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }
}
