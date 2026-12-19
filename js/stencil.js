// Трафареты для разметки гвоздей (PDF в масштабе 1:1) и список шагов.
import { PdfDoc } from './pdf.js';
import { nailParts, nailLabel, shapeTitle, SHAPES, SECTORS, boardsOf } from './geometry.js';

const PAPER = { A4: [210, 297], A3: [297, 420] };
const PAD = 20;                              // поле вокруг холста, мм (кратно 10 — сетка крестиков совпадает с сантиметрами)
const MARG = { l: 8, r: 8, t: 16, b: 14 };   // поля листа, мм
const OVERLAP = 20;                          // перекрытие листов, мм
const FONT = 'system-ui, "Segoe UI", Roboto, Arial, sans-serif';

/** План раскладки: сколько листов, где они лежат, какие нужны. */
export function stencilPlan(g, paper, board = null) {
  const [pw, ph] = PAPER[paper];
  const cw = pw - MARG.l - MARG.r, ch = ph - MARG.t - MARG.b;
  const bx0 = board ? board.x0 : -g.W / 2, by0 = board ? board.y0 : -g.H / 2;
  const gw = (board ? board.w : g.W) * 10 + 2 * PAD, gh = (board ? board.h : g.H) * 10 + 2 * PAD;
  const sx = cw - OVERLAP, sy = ch - OVERLAP;
  const nx = gw <= cw ? 1 : Math.ceil((gw - cw) / sx) + 1;
  const ny = gh <= ch ? 1 : Math.ceil((gh - ch) / sy) + 1;
  const toG = (x, y) => [(x - bx0) * 10 + PAD, (y - by0) * 10 + PAD];
  const tiles = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) tiles.push({ i, j, x0: i * sx, y0: j * sy, has: false, num: 0 });
  // каждый гвоздь «принадлежит» листу, где он дальше всего от края
  (board ? board.nails.map((k) => g.nails[k]) : g.nails).forEach((n) => {
    const [x, y] = toG(n.x, n.y);
    let best = null, bm = -Infinity;
    for (const t of tiles) {
      const m = Math.min(x - t.x0, t.x0 + cw - x, y - t.y0, t.y0 + ch - y);
      if (m > bm) { bm = m; best = t; }
    }
    best.has = true;
  });
  let num = 0;
  tiles.forEach((t) => { if (t.has) t.num = ++num; });
  return { paper, pw, ph, cw, ch, sx, sy, nx, ny, gw, gh, toG, tiles, count: num, board };
}

/** Позиции больших букв секторов (в см), чуть снаружи от середины каждого сектора. */
export function sectorMarks(g, offCm) {
  const q = g.N / 4;
  return SECTORS.map((letter, s) => {
    const n = g.nails[s * q + Math.floor(q / 2)];
    return { letter, x: n.x + n.nx * offCm, y: n.y + n.ny * offCm };
  });
}

/* ───── русский текст → JPEG (во встроенных шрифтах PDF нет кириллицы) ───── */
async function textImage(items, widthMm) {
  const dpm = 300 / 25.4;
  const mc = document.createElement('canvas').getContext('2d');
  const out = [];
  for (const it of items) {
    const px = it.mm * dpm, font = `${it.bold ? 700 : 400} ${px}px ${FONT}`;
    mc.font = font;
    let cur = '';
    for (const word of it.t.split(' ')) {
      const t = cur ? cur + ' ' + word : word;
      if (mc.measureText(t).width > widthMm * dpm && cur) { out.push({ t: cur, px, font, gray: it.gray || 0 }); cur = word; }
      else cur = t;
    }
    out.push({ t: cur, px, font, gray: it.gray || 0 });
  }
  let wpx = 0, hpx = 0;
  for (const o of out) { mc.font = o.font; wpx = Math.max(wpx, mc.measureText(o.t).width); hpx += o.px * 1.35; }
  const cv = document.createElement('canvas');
  cv.width = Math.ceil(wpx) + 6; cv.height = Math.ceil(hpx) + 6;
  const x = cv.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, cv.width, cv.height);
  x.textBaseline = 'top';
  let y = 3;
  for (const o of out) {
    x.font = o.font; x.fillStyle = `rgb(${o.gray},${o.gray},${o.gray})`;
    x.fillText(o.t, 3, y + o.px * 0.1);
    y += o.px * 1.35;
  }
  const blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.92));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return { bytes, w: cv.width, h: cv.height, wmm: cv.width / dpm, hmm: cv.height / dpm };
}

function infoLines(g, plan, bd) {
  const c = g.cfg, q = g.N / 4;
  if (bd && bd.multi) return [
    `${shapeTitle(c)} · ${g.W.toFixed(1)} × ${g.H.toFixed(1)} см · гвоздей: ${g.N} (по ${q} в секторах A, B, C, D; нумерация с 0 по часовой стрелке). Гвоздь A0 — ${SHAPES[c.shape].start}.`,
    `Основа из ${bd.count} досок ${bd.cols} × ${bd.rows} по ${bd.bw.toFixed(1)} × ${bd.bh.toFixed(1)} см. Трафареты напечатаны отдельно для каждой доски: размечайте и забивайте гвозди на каждой доске отдельно, потом соедините доски. Листов ${plan.paper} всего: ${plan.total}.`,
    'Печатайте в масштабе 100 %. Пунктир по краю доски — шов. Соседние листы одной доски перекрываются на 2 см: совместите крестики-метки.',
  ];
  return [
    `${shapeTitle(c)} · ${g.W.toFixed(1)} × ${g.H.toFixed(1)} см · гвоздей: ${g.N} (по ${q} в секторах A, B, C, D; нумерация с 0 по часовой стрелке)`,
    `Гвоздь A0 — ${SHAPES[c.shape].start}. Листов ${plan.paper}: ${plan.count}. Листы нумеруются слева направо и сверху вниз, пустые не печатаются.`,
    'Печатайте в масштабе 100 %. Соседние листы перекрываются на 2 см: совместите крестики-метки и закрепите. Забейте гвоздики в центры колечек и снимите бумагу.',
  ];
}

/** PDF с трафаретами: схема сборки + листы 1:1. */
export async function buildStencilPdf(g, { paper = 'A4', labels = true, boards = null, margin = 0 } = {}) {
  const bd = boards ? boardsOf(g, boards, margin) : null;
  const multi = !!(bd && bd.multi);
  const parts = multi ? bd.list.filter((b) => b.nails.length).map((b) => ({ b, plan: stencilPlan(g, paper, b) })) : [{ b: null, plan: stencilPlan(g, paper) }];
  const plan = multi ? stencilPlan(g, paper, { x0: -bd.BW / 2, y0: -bd.BH / 2, w: bd.BW, h: bd.BH, nails: g.nails.map((_, k) => k) }) : parts[0].plan;
  plan.total = parts.reduce((a, x) => a + x.plan.count, 0);
  const { pw, ph, cw, ch } = plan;
  const doc = new PdfDoc();
  const reg = (im) => ({ idx: doc.addJpeg(im.bytes, im.w, im.h), w: im.wmm, h: im.hmm });
  const N = g.N;
  const title = `${shapeTitle(g.cfg)} ${g.W.toFixed(0)}×${g.H.toFixed(0)} см · ${N} гвоздей`;

  /* страница-схема */
  {
    const pg = doc.addPage(pw, ph);
    const t1 = reg(await textImage([{ t: 'Ниткография: схема сборки трафаретов', mm: 6, bold: true }], pw - 20));
    pg.image(t1.idx, 10, 8, t1.w, t1.h);
    const t2 = reg(await textImage(infoLines(g, plan, bd).map((t) => ({ t, mm: 3.4, gray: 40 })), pw - 20));
    pg.image(t2.idx, 10, 8 + t1.h + 3, t2.w, t2.h);
    const top = 8 + t1.h + 3 + t2.h + 8;
    const fs = Math.min((pw - 20) / plan.gw, (ph - 12 - top) / plan.gh);
    const ox = (pw - plan.gw * fs) / 2, oy = top + (ph - 12 - top - plan.gh * fs) / 2;
    const P = (gx, gy) => [ox + gx * fs, oy + gy * fs];
    pg.lineWidth(0.4); pg.strokeGray(0);
    pg.polyline(g.poly.map((p) => P(...plan.toG(p[0], p[1]))), true);
    pg.fillGray(0);
    g.nails.forEach((n) => { const [x, y] = P(...plan.toG(n.x, n.y)); pg.circle(x, y, Math.min(0.55, g.pitch * 10 * fs * 0.15), 'f'); });
    if (multi) {
      bd.list.forEach((b) => {
        const [ax, ay] = plan.toG(b.x0, b.y0);
        pg.lineWidth(0.5); pg.strokeGray(0.2); pg.dash(3, 2);
        pg.rect(ox + ax * fs, oy + ay * fs, b.w * 10 * fs, b.h * 10 * fs); pg.dash(0);
        pg.fillGray(b.nails.length ? 0.45 : 0.75);
        pg.text(`#${b.n}`, ox + (ax + 4) * fs, oy + (ay + 4) * fs + 14, 16, { font: 'F2' });
      });
    }
    (multi ? [] : plan.tiles).forEach((t) => {
      if (!t.has) return;
      pg.lineWidth(0.25); pg.strokeGray(0.35); pg.dash(2, 1.5);
      pg.rect(ox + t.x0 * fs, oy + t.y0 * fs, cw * fs, ch * fs);
      pg.dash(0);
      pg.fillGray(0.45);
      pg.text(String(t.num), ox + t.x0 * fs + 2, oy + t.y0 * fs + 7, 18, { font: 'F2' });
    });
    pg.fillGray(0.3);
    sectorMarks(g, 1.4).forEach((s) => { const [x, y] = P(...plan.toG(s.x, s.y)); pg.text(s.letter, x, y, 22, { font: 'F2', anchor: 'middle', vcenter: true }); });
    const n0 = g.nails[0], [x0, y0] = P(...plan.toG(n0.x + n0.nx * 0.8, n0.y + n0.ny * 0.8));
    pg.fillGray(0);
    pg.text('A0', x0, y0, 9, { font: 'F2', anchor: 'middle', vcenter: true });
  }

  /* общий подвал листов */
  const foot = reg(await textImage([{ t: 'Печатайте в масштабе 100 % (не «по размеру страницы»): отрезок слева должен быть ровно 10 см. Совмещайте листы по крестикам.', mm: 2.9, gray: 50 }], pw - MARG.l - MARG.r - 106));

  for (const { b: bo, plan: pl } of parts) for (const t of pl.tiles) {
    if (!t.has) continue;
    const pg = doc.addPage(pw, ph);
    const ox = MARG.l - t.x0, oy = MARG.t - t.y0;      // гост. координата → страница
    const X = (gx) => gx + ox, Y = (gy) => gy + oy;

    pg.save();
    pg.clipRect(MARG.l, MARG.t, cw, ch);
    if (bo) pg.clipRect(X(0), Y(0), pl.gw, pl.gh); // за краем доски ничего не рисуем

    // сетка крестиков через 10 мм (через 50 мм — крупнее, с подписью в см)
    const gx0 = Math.ceil(t.x0 / 10) * 10, gy0 = Math.ceil(t.y0 / 10) * 10;
    for (let gx = gx0; gx <= t.x0 + cw; gx += 10) {
      for (let gy = gy0; gy <= t.y0 + ch; gy += 10) {
        const heavy = gx % 50 === 0 && gy % 50 === 0;
        const r = heavy ? 3.2 : 1.6;
        pg.lineWidth(heavy ? 0.22 : 0.12); pg.strokeGray(heavy ? 0.25 : 0.6);
        pg.line(X(gx) - r, Y(gy), X(gx) + r, Y(gy));
        pg.line(X(gx), Y(gy) - r, X(gx), Y(gy) + r);
        if (heavy) {
          pg.fillGray(0.4);
          pg.text(`${(gx - PAD) / 10},${(gy - PAD) / 10}`, X(gx) + 1.2, Y(gy) - 1, 5);
        }
      }
    }

    // контур холста
    pg.lineWidth(0.25); pg.strokeGray(0.35);
    pg.polyline(g.poly.map((p) => { const [gx, gy] = pl.toG(p[0], p[1]); return [X(gx), Y(gy)]; }), true);

    // буквы секторов
    pg.fillGray(0.62);
    sectorMarks(g, 1.25).forEach((s) => {
      const [gx, gy] = pl.toG(s.x, s.y);
      if (gx > t.x0 - 12 && gx < t.x0 + cw + 12 && gy > t.y0 - 12 && gy < t.y0 + ch + 12) {
        pg.text(s.letter, X(gx), Y(gy), 26, { font: 'F2', anchor: 'middle', vcenter: true });
      }
    });

    // шов: край доски
    if (bo) { pg.lineWidth(0.5); pg.strokeGray(0.2); pg.dash(3, 2); pg.rect(X(PAD), Y(PAD), bo.w * 10, bo.h * 10); pg.dash(0); }

    // гвозди
    const q = N / 4;
    g.nails.forEach((n, i) => {
      if (bo && !bo.set.has(i)) return;
      const [gx, gy] = pl.toG(n.x, n.y);
      if (gx < t.x0 - 9 || gx > t.x0 + cw + 9 || gy < t.y0 - 9 || gy > t.y0 + ch + 9) return;
      const x = X(gx), y = Y(gy), first = i % q === 0;
      pg.strokeGray(0); pg.lineWidth(0.25);
      pg.circle(x, y, 1.3);
      if (first) { pg.lineWidth(0.3); pg.circle(x, y, 2.3); }
      pg.lineWidth(0.15);
      pg.line(x - 2.2, y, x + 2.2, y); pg.line(x, y - 2.2, x, y + 2.2);
      pg.fillGray(0); pg.circle(x, y, 0.3, 'f');
      if (labels) {
        const { sector, num } = nailParts(i, N);
        let ang = (Math.atan2(n.ny, n.nx) * 180) / Math.PI, anchor = 'start';
        if (n.nx < -1e-3) { ang += 180; anchor = 'end'; }
        const off = first ? 3.8 : 3.2;
        pg.text(sector + num, x + n.nx * off, y + n.ny * off, first ? 8 : 6.5, {
          font: first || num % 10 === 0 ? 'F2' : 'F1', angle: ang, anchor, vcenter: true,
        });
      }
    });
    pg.restore();

    // шапка: номер листа и соседи
    const nb = (di, dj, sym) => { const o = pl.tiles.find((u) => u.i === t.i + di && u.j === t.j + dj && u.has); return o ? `${sym} ${o.num}` : null; };
    const neighbours = [nb(-1, 0, '←'), nb(0, -1, '↑'), nb(1, 0, '→'), nb(0, 1, '↓')].filter(Boolean).join('    ');
    const hdr = reg(await textImage([
      { t: `${bo ? `Доска ${bo.n} из ${bd.count} (ряд ${bo.j + 1}, столбец ${bo.i + 1}) · ` : ''}Лист ${t.num} из ${pl.count} — ряд ${t.j + 1}, столбец ${t.i + 1}   ·   ${title}`, mm: 3.7, bold: true },
      ...(neighbours ? [{ t: `Соседние листы:  ${neighbours}`, mm: 3.1, gray: 60 }] : []),
    ], pw - MARG.l - MARG.r));
    pg.image(hdr.idx, MARG.l, 2.5, hdr.w, hdr.h);

    // подвал: линейка 100 мм + пояснение
    const fy = ph - 8;
    pg.strokeGray(0); pg.lineWidth(0.3);
    pg.line(MARG.l, fy, MARG.l + 100, fy);
    for (let k = 0; k <= 10; k++) pg.line(MARG.l + k * 10, fy, MARG.l + k * 10, fy - (k % 5 === 0 ? 2.4 : 1.4));
    pg.fillGray(0);
    pg.text('100 mm', MARG.l + 50, fy + 3.6, 7, { anchor: 'middle' });
    pg.image(foot.idx, MARG.l + 106, ph - 12.5, foot.w, foot.h);
  }

  return new Blob([doc.build()], { type: 'application/pdf' });
}

/** PDF со списком шагов: нитка за ниткой, с отметками о смене цвета и соединении катушек. */
export async function buildStepsPdf(g, rows, title) {
  const [pw, ph] = PAPER.A4;
  const cols = 4, colW = (pw - 16) / cols, rowH = 4.7, top = 26;
  const rowsPer = Math.floor((ph - top - 10) / rowH);
  // раскладываем по колонкам: обычная строка занимает 1 слот, заголовок и пометка — 2
  const pages = [];
  let cur = [], pos = 0;
  const cap = cols * rowsPer;
  for (const r of rows) {
    const h = r.kind === 'step' ? 1 : 2;
    if (r.kind !== 'step' && (pos % rowsPer) + h > rowsPer) pos += rowsPer - (pos % rowsPer);
    if (pos + h > cap) { pages.push(cur); cur = []; pos = 0; }
    cur.push({ ...r, pos, h });
    pos += h;
  }
  pages.push(cur);
  const doc = new PdfDoc();
  for (let p = 0; p < pages.length; p++) {
    const pg = doc.addPage(pw, ph);
    const items = [{ t: `Ниткография: порядок нити · ${title} · стр. ${p + 1} из ${pages.length}`, mm: 3.6, bold: true }];
    if (p === 0) items.push({ t: 'В строке: номер шага, от какого гвоздя, к какому. Квадратик — для отметки. Нитку соединяйте у гвоздя, как указано в строке «Нитка кончилась».', mm: 3.1, gray: 60 });
    const im = await textImage(items, pw - 16);
    pg.image(doc.addJpeg(im.bytes, im.w, im.h), 8, 6, im.wmm, im.hmm);
    for (const r of pages[p]) {
      const col = Math.floor(r.pos / rowsPer), row = r.pos % rowsPer;
      const x = 8 + col * colW, y = top + row * rowH;
      if (r.kind === 'step') {
        pg.strokeGray(0.3); pg.lineWidth(0.15);
        pg.rect(x, y + 0.9, 2.6, 2.6);
        pg.fillGray(0);
        const line = `${String(r.n).padStart(4, ' ')}  ${r.a.padEnd(4, ' ')}> ${r.b}`;
        pg.text(line, x + 4.2, y + rowH / 2 + 0.2, 8.5, { font: 'F3', vcenter: true });
        if (r.n % 10 === 0) { pg.strokeGray(0.75); pg.lineWidth(0.1); pg.line(x, y + rowH, x + colW - 3, y + rowH); }
      } else {
        const ti = await textImage([{ t: r.text, mm: 2.7, bold: true, gray: r.kind === 'note' ? 0 : 20 }], colW - 4);
        pg.strokeGray(0); pg.lineWidth(r.kind === 'head' ? 0.35 : 0.2);
        pg.line(x, y + 0.3, x + colW - 3, y + 0.3);
        pg.image(doc.addJpeg(ti.bytes, ti.w, ti.h), x, y + 0.8, Math.min(ti.wmm, colW - 3), ti.hmm);
      }
    }
  }
  return new Blob([doc.build()], { type: 'application/pdf' });
}
