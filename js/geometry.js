// Геометрия холстов: контур, расстановка гвоздей, сектора A–D.
// Все размеры в сантиметрах, ось Y направлена вниз (как на экране),
// обход контура — по часовой стрелке, начиная с «верха» фигуры.

export const SHAPES = {
  circle:  { name: 'Круг',          ratio: true,  step: 4,  start: 'сверху (на 12 часов)' },
  square:  { name: 'Квадрат',       ratio: true,  step: 4,  start: 'в левом верхнем углу' },
  rhombus: { name: 'Ромб',          ratio: true,  step: 4,  start: 'в верхней вершине' },
  heart:   { name: 'Сердце',        ratio: false, step: 4,  start: 'в верхней ложбинке' },
  hexagon: { name: 'Шестиугольник', ratio: false, step: 12, start: 'в верхней вершине' },
  custom:  { name: 'Свой контур',  ratio: false, step: 4,  start: 'в самой верхней точке' },
};

export const SECTORS = ['A', 'B', 'C', 'D'];
export const MIN_N = 48;
export const MAX_N = 480;

/** Контур, нарисованный пальцем или взятый из SVG: ровняем, сглаживаем, ведём по часовой стрелке от самой верхней точки. */
export function normalizePts(raw, count = 240) {
  let P = raw.filter((p, i) => !i || Math.hypot(p[0] - raw[i - 1][0], p[1] - raw[i - 1][1]) > 1e-9);
  if (P.length < 3) return null;
  const closed = () => P.concat([P[0]]);
  const resample = (n) => {
    const Q = closed(), S = [0];
    for (let i = 1; i < Q.length; i++) S.push(S[i - 1] + Math.hypot(Q[i][0] - Q[i - 1][0], Q[i][1] - Q[i - 1][1]));
    const L = S[S.length - 1]; if (L < 1e-9) return null;
    const out = []; let j = 0;
    for (let k = 0; k < n; k++) {
      const s = (L * k) / n;
      while (j < S.length - 2 && S[j + 1] < s) j++;
      const f = (s - S[j]) / ((S[j + 1] - S[j]) || 1);
      out.push([Q[j][0] + (Q[j + 1][0] - Q[j][0]) * f, Q[j][1] + (Q[j + 1][1] - Q[j][1]) * f]);
    }
    return out;
  };
  P = resample(count); if (!P) return null;
  for (let it = 0; it < 3; it++) P = P.map((p, i) => { const a = P[(i + count - 1) % count], c = P[(i + 1) % count]; return [(a[0] + 2 * p[0] + c[0]) / 4, (a[1] + 2 * p[1] + c[1]) / 4]; });
  let area = 0;
  for (let i = 0; i < count; i++) { const a = P[i], c = P[(i + 1) % count]; area += a[0] * c[1] - c[0] * a[1]; }
  if (area < 0) P.reverse(); // в экранных координатах (Y вниз) положительная площадь — по часовой
  let top = 0;
  P.forEach((p, i) => { if (p[1] < P[top][1]) top = i; });
  P = P.slice(top).concat(P.slice(0, top));
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of P) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
  const sz = Math.max(x1 - x0, y1 - y0); if (sz < 1e-9 || (x1 - x0) / sz < 0.08 || (y1 - y0) / sz < 0.08) return null;
  const out = P.map((p) => [Math.round(((p[0] - (x0 + x1) / 2) / sz) * 10000) / 10000, Math.round(((p[1] - (y0 + y1) / 2) / sz) * 10000) / 10000]);
  let h = 0; for (const p of out) h = (h * 31 + Math.round(p[0] * 1e4) * 7 + Math.round(p[1] * 1e4)) | 0;
  return { pts: out, sig: (h >>> 0).toString(36) };
}

export function shapeTitle(cfg) {
  const near1 = Math.abs(cfg.ratio - 1) < 0.005;
  if (cfg.shape === 'circle') return near1 ? 'Круг' : 'Овал';
  if (cfg.shape === 'square') return near1 ? 'Квадрат' : 'Прямоугольник';
  return SHAPES[cfg.shape].name;
}

/** Контур: цепочки точек (каждая цепочка — участок между «обязательными» гвоздями). */
export function outline(cfg) {
  const w = cfg.w;
  const r = SHAPES[cfg.shape].ratio ? cfg.ratio : 1;
  let chains = [];

  switch (cfg.shape) {
    case 'circle': {
      const rx = w / 2, ry = (w * r) / 2, n = 720, pts = [];
      for (let i = 0; i <= n; i++) {
        const t = (2 * Math.PI * i) / n;
        pts.push([rx * Math.sin(t), -ry * Math.cos(t)]);
      }
      chains = [pts];
      break;
    }
    case 'square': {
      const h = w * r;
      const a = [-w / 2, -h / 2], b = [w / 2, -h / 2], c = [w / 2, h / 2], d = [-w / 2, h / 2];
      chains = [[a, b], [b, c], [c, d], [d, a]];
      break;
    }
    case 'rhombus': {
      const h = w * r;
      const t = [0, -h / 2], rr = [w / 2, 0], b = [0, h / 2], l = [-w / 2, 0];
      chains = [[t, rr], [rr, b], [b, l], [l, t]];
      break;
    }
    case 'hexagon': {
      const R = w / Math.sqrt(3), v = [];
      for (let i = 0; i < 6; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 3;
        v.push([R * Math.cos(a), R * Math.sin(a)]);
      }
      chains = v.map((p, i) => [p, v[(i + 1) % 6]]);
      break;
    }
    case 'heart': {
      const k = w / 32;
      const f = (t) => [
        16 * Math.pow(Math.sin(t), 3) * k,
        -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) * k,
      ];
      const n = 400, right = [], left = [];
      for (let i = 0; i <= n; i++) {
        right.push(f((Math.PI * i) / n));
        left.push(f(Math.PI + (Math.PI * i) / n));
      }
      chains = [right, left];
      break;
    }
    case 'custom': {
      const P = cfg.pts;
      if (!P || P.length < 8) throw new Error('Нет контура');
      let a = Infinity, b = -Infinity;
      for (const p of P) { if (p[0] < a) a = p[0]; if (p[0] > b) b = p[0]; }
      const s = w / Math.max(1e-6, b - a);
      const pts = P.map((p) => [p[0] * s, p[1] * s]);
      pts.push([pts[0][0], pts[0][1]]);
      chains = [pts];
      break;
    }
    default:
      throw new Error('Неизвестная форма: ' + cfg.shape);
  }

  // центрируем по габаритам (новые массивы — точки в цепочках могут повторяться по ссылке)
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const ch of chains) for (const p of ch) {
    if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
    if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1];
  }
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  chains = chains.map((ch) => ch.map((p) => [p[0] - cx, p[1] - cy]));
  return { chains, W: maxX - minX, H: maxY - minY };
}

function polyLen(pts) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return s;
}

/** Раздать N гвоздей по цепочкам пропорционально длине (метод наибольших остатков). */
export function allocate(lens, N) {
  const total = lens.reduce((a, b) => a + b, 0);
  const ideal = lens.map((l) => Math.round(((N * l) / total) * 1e6) / 1e6);
  const cnt = ideal.map(Math.floor);
  let rest = N - cnt.reduce((a, b) => a + b, 0);
  const order = ideal
    .map((v, i) => ({ i, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; rest > 0; k = (k + 1) % order.length, rest--) cnt[order[k].i]++;
  return cnt.map((c) => Math.max(1, c));
}

export function perimeterOf(cfg) {
  return outline(cfg).chains.reduce((a, ch) => a + polyLen(ch), 0);
}

export function stepFor(shape) { return SHAPES[shape].step; }

export function fixN(shape, N) {
  const st = stepFor(shape);
  let n = Math.round(N / st) * st;
  const lo = Math.ceil(MIN_N / st) * st;
  const hi = Math.floor(MAX_N / st) * st;
  return Math.min(hi, Math.max(lo, n));
}

/**
 * Шаг гвоздей подбирается под холст: хотим около TARGET_NAILS гвоздей, но шаг не может быть
 * меньше 5 мм (гвоздь 1 мм и нитка не поместятся) и больше 12 мм (картинка потеряет детали).
 * Маленький холст получает частые гвозди, большой — реже, но их больше.
 */
export const TARGET_NAILS = 340;
export const PITCH_MIN_CM = 0.5;
export const PITCH_MAX_CM = 1.2;
export function autoPitchCm(cfg) {
  const p = perimeterOf(cfg) / TARGET_NAILS;
  return Math.min(PITCH_MAX_CM, Math.max(PITCH_MIN_CM, p));
}
export function defaultN(cfg) {
  return fixN(cfg.shape, perimeterOf(cfg) / autoPitchCm(cfg));
}

/** Полная геометрия холста: контур, гвозди с нормалями. */
export function buildGeometry(cfg) {
  const o = outline(cfg);
  const poly = [];
  const startIdx = [];
  o.chains.forEach((ch, ci) => {
    startIdx.push(ci === 0 ? 0 : poly.length - 1);
    for (let i = ci === 0 ? 0 : 1; i < ch.length; i++) poly.push(ch[i]);
  });
  const S = [0];
  for (let i = 1; i < poly.length; i++) {
    S.push(S[i - 1] + Math.hypot(poly[i][0] - poly[i - 1][0], poly[i][1] - poly[i - 1][1]));
  }
  const L = S[S.length - 1];
  const endIdx = startIdx.slice(1).concat([poly.length - 1]);
  const lens = startIdx.map((s, i) => S[endIdx[i]] - S[s]);
  const counts = allocate(lens, cfg.N);

  const at = (s) => {
    s = ((s % L) + L) % L;
    let lo = 0, hi = S.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (S[m] <= s) lo = m; else hi = m;
    }
    const seg = S[hi] - S[lo] || 1;
    const f = (s - S[lo]) / seg;
    return [poly[lo][0] + (poly[hi][0] - poly[lo][0]) * f, poly[lo][1] + (poly[hi][1] - poly[lo][1]) * f];
  };

  const delta = Math.min(0.3, L / (8 * cfg.N));
  const nails = [];
  startIdx.forEach((si, ci) => {
    const n = counts[ci];
    for (let j = 0; j < n; j++) {
      const s = S[si] + (j * lens[ci]) / n;
      const p = at(s), p0 = at(s - delta), p1 = at(s + delta);
      let tx = p1[0] - p0[0], ty = p1[1] - p0[1];
      const tl = Math.hypot(tx, ty) || 1;
      tx /= tl; ty /= tl;
      nails.push({ x: p[0], y: p[1], nx: ty, ny: -tx });
    }
  });

  return { cfg: { ...cfg }, W: o.W, H: o.H, poly, perimeter: L, nails, N: nails.length, pitch: L / nails.length };
}

/** Основа из досок. Самый длинный размер доски по умолчанию не больше 120 см. margin — поле основы вокруг холста, см. */
export const BOARD_MAX_CM = 120;
export function boardsOf(g, spec, margin = 0) {
  const BW = g.W + 2 * margin, BH = g.H + 2 * margin;
  let cols, rows;
  if (spec && !spec.auto && spec.cols >= 1 && spec.rows >= 1) { cols = spec.cols | 0; rows = spec.rows | 0; }
  else { cols = Math.max(1, Math.ceil(BW / BOARD_MAX_CM - 1e-9)); rows = Math.max(1, Math.ceil(BH / BOARD_MAX_CM - 1e-9)); }
  const bw = BW / cols, bh = BH / rows, list = [];
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    list.push({ n: list.length + 1, i, j, w: bw, h: bh, x0: -BW / 2 + i * bw, y0: -BH / 2 + j * bh, x1: -BW / 2 + (i + 1) * bw, y1: -BH / 2 + (j + 1) * bh, nails: [], set: new Set() });
  }
  g.nails.forEach((n, k) => {
    const i = Math.min(cols - 1, Math.max(0, Math.floor((n.x + BW / 2) / bw))), j = Math.min(rows - 1, Math.max(0, Math.floor((n.y + BH / 2) / bh)));
    const b = list[j * cols + i]; b.nails.push(k); b.set.add(k);
  });
  return { cols, rows, count: cols * rows, bw, bh, BW, BH, list, multi: cols * rows > 1 };
}

/** Имя гвоздя: буква сектора + номер внутри сектора (с нуля). */
export function nailParts(i, N) {
  const q = N / 4;
  return { sector: SECTORS[Math.floor(i / q) % 4], num: i % q, q };
}
export function nailLabel(i, N) {
  const { sector, num } = nailParts(i, N);
  return sector + num;
}
