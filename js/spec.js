// Стандарты материалов, палитра ниток и расчёт метража — всё, что приложение подбирает само.

/** Гвозди: отделочные (финишные) — продаются в любом строительном магазине РФ. */
export const NAIL = { d: 1.0, len: 25, text: 'гвозди отделочные (финишные) 1,0 × 25 мм, оцинкованные, без шляпки или с маленькой' };
export const THREAD_MM = 0.45;      // эффективная толщина нитки (швейная 40ЛШ / мулине в 1–2 нити)
export const WRAP_CM = 0.35;        // запас на огибание гвоздя при каждой нити
export const TAIL_CM = 10;          // запас на узлы на каждом конце нитки
export const STEP_SEC = 7;          // в среднем секунд на одну нить
export const RES = 500;             // разрешение расчёта (пикселей по длинной стороне)
export const SPOOLS = [8, 20, 50, 100, 200, 500];
export const BOARD_MARGIN_CM = 4;   // поле основы вокруг холста с каждой стороны
export const MONO = { black: '#151515', white: '#F4F4F0' };

/** Нитки и краски, которые реально продаются: названия на русском. */
export const COLORS = [
  { id: 'white', name: 'Белый', hex: '#F4F4F0' },
  { id: 'cream', name: 'Молочный', hex: '#EFE3C8' },
  { id: 'beige', name: 'Бежевый', hex: '#D9BF94' },
  { id: 'skin', name: 'Телесный', hex: '#E8B796' },
  { id: 'yellow', name: 'Жёлтый', hex: '#F0C419' },
  { id: 'orange', name: 'Оранжевый', hex: '#EA7A17' },
  { id: 'red', name: 'Красный', hex: '#C62828' },
  { id: 'burgundy', name: 'Бордовый', hex: '#7A1C2C' },
  { id: 'pink', name: 'Розовый', hex: '#E98BB0' },
  { id: 'lilac', name: 'Сиреневый', hex: '#B39DDB' },
  { id: 'purple', name: 'Фиолетовый', hex: '#6A3D9A' },
  { id: 'lblue', name: 'Голубой', hex: '#6EC1E4' },
  { id: 'blue', name: 'Синий', hex: '#1F4FA3' },
  { id: 'navy', name: 'Тёмно-синий', hex: '#14274E' },
  { id: 'teal', name: 'Бирюзовый', hex: '#1BA3A3' },
  { id: 'lgreen', name: 'Салатовый', hex: '#8BC34A' },
  { id: 'green', name: 'Зелёный', hex: '#2E8B3E' },
  { id: 'dgreen', name: 'Тёмно-зелёный', hex: '#1F4D2E' },
  { id: 'lbrown', name: 'Светло-коричневый', hex: '#A9743F' },
  { id: 'brown', name: 'Коричневый', hex: '#6B4226' },
  { id: 'lgray', name: 'Светло-серый', hex: '#BDBDBD' },
  { id: 'gray', name: 'Серый', hex: '#7C7C7C' },
  { id: 'dgray', name: 'Тёмно-серый', hex: '#4A4A4A' },
  { id: 'black', name: 'Чёрный', hex: '#151515' },
];
export const byId = (id) => COLORS.find((c) => c.id === id);

export function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export const lum255 = (hex) => { const [r, g, b] = hexToRgb(hex); return 0.299 * r + 0.587 * g + 0.114 * b; };

const RGB01 = COLORS.map((c) => hexToRgb(c.hex).map((v) => v / 255));
function dist2(a, b) {
  const rm = (a[0] + b[0]) / 2, dr = a[0] - b[0], dg = a[1] - b[1], db = a[2] - b[2];
  return (2 + rm) * dr * dr + 4 * dg * dg + (3 - rm) * db * db;
}

/**
 * Автоподбор палитры: из реальных цветов магазина выбираем набор, который лучше всего
 * передаёт картинку. Самый «массовый» цвет — это основа холста (на неё нитки не нужны),
 * остальные — нитки. samples — Float32Array [r,g,b, …] в диапазоне 0..1.
 */
export function pickPalette(samples, threads, baseId = 'auto') {
  const n = samples.length / 3, total = threads + 1;
  const D = RGB01.map((c) => {
    const row = new Float32Array(n);
    for (let i = 0; i < n; i++) row[i] = dist2([samples[3 * i], samples[3 * i + 1], samples[3 * i + 2]], c);
    return row;
  });
  const chosen = [];
  let best = new Float32Array(n).fill(1e9);
  const fixed = baseId === 'auto' ? -1 : COLORS.findIndex((c) => c.id === baseId);
  if (fixed >= 0) { chosen.push(fixed); for (let i = 0; i < n; i++) best[i] = D[fixed][i]; }
  while (chosen.length < total) {
    let bi = -1, bs = Infinity;
    for (let c = 0; c < COLORS.length; c++) {
      if (chosen.includes(c)) continue;
      let s = 0;
      for (let i = 0; i < n; i++) s += Math.min(best[i], D[c][i]);
      if (s < bs) { bs = s; bi = c; }
    }
    chosen.push(bi);
    for (let i = 0; i < n; i++) best[i] = Math.min(best[i], D[bi][i]);
  }
  // население: к какому из выбранных ближе пиксель
  const pop = new Array(chosen.length).fill(0);
  for (let i = 0; i < n; i++) {
    let bj = 0, bv = Infinity;
    chosen.forEach((c, j) => { if (D[c][i] < bv) { bv = D[c][i]; bj = j; } });
    pop[bj]++;
  }
  let bi = 0;
  if (fixed >= 0) bi = 0; else pop.forEach((p, j) => { if (p > pop[bi]) bi = j; });
  const base = COLORS[chosen[bi]];
  const th = chosen.filter((_, j) => j !== bi).map((c) => COLORS[c]);
  // светлые нитки раскладываем первыми, тёмные — последними: контуры получаются чётче
  th.sort((a, b) => lum255(b.hex) - lum255(a.hex));
  return { base, threads: th };
}

/** Параметры расчёта подбираются автоматически по размеру холста и числу цветов. */
export const DENSITY = [
  { id: 0.6, label: 'Лёгкая' }, { id: 0.8, label: 'Реже' }, { id: 1, label: 'Авто' }, { id: 1.25, label: 'Гуще' }, { id: 1.5, label: 'Плотная' },
];
export function autoParams(g, colorCount, res = RES, dens = 1) {
  const pixMM = (Math.max(g.W, g.H) * 10) / res;
  const alpha = Math.min(0.11, Math.max(0.035, (0.13 * THREAD_MM) / pixMM));
  const N = g.N;
  const base = colorCount <= 1
    ? Math.min(8000, Math.max(2500, N * 24))
    : Math.min(9000, Math.max(3500, N * 28));
  const k = DENSITY.some((d) => d.id === dens) ? dens : 1; // только из допустимых значений
  const maxLines = Math.round(Math.min(13000, Math.max(1500, base * k)));
  const minGap = Math.min(Math.floor(N / 4), Math.max(2, Math.round(N * 0.04)));
  return { alpha, maxLines, minGap, perNail: (2 * maxLines) / N };
}

export const lineLenCm = (g, a, b) => Math.hypot(g.nails[a].x - g.nails[b].x, g.nails[a].y - g.nails[b].y);

/** Разбивка каждой нитки по катушкам: нитка заканчивается всегда на гвозде, между нитями. */
export function planSpools(g, threads, spoolM) {
  const cap = spoolM * 100 - 2 * TAIL_CM;
  return threads.map((th) => {
    const segs = [], n = th.seq.length - 1;
    let from = 0, used = 0;
    for (let i = 0; i < n; i++) {
      const L = lineLenCm(g, th.seq[i], th.seq[i + 1]) + WRAP_CM;
      if (used + L > cap && i > from) { segs.push({ from, to: i, cm: used }); from = i; used = 0; }
      used += L;
    }
    segs.push({ from, to: n, cm: used });
    return segs;
  });
}

/** Сводка по нитке: сколько всего метров с запасом на узлы и сколько катушек. */
export function threadStats(g, th, spoolM) {
  const segs = planSpools(g, [th], spoolM)[0];
  const cm = segs.reduce((s, x) => s + x.cm + 2 * TAIL_CM, 0);
  return { segs, meters: cm / 100, spools: segs.length, lines: th.seq.length - 1 };
}

/** Плоский порядок шагов: нитка за ниткой. */
export function flatten(res) {
  let n = 0;
  for (const t of res.threads) n += t.seq.length - 1;
  const a = new Uint16Array(n), b = new Uint16Array(n), c = new Uint8Array(n), s = new Uint16Array(n);
  let p = 0;
  res.threads.forEach((t, k) => {
    for (let i = 0; i < t.seq.length - 1; i++, p++) { a[p] = t.seq[i]; b[p] = t.seq[i + 1]; c[p] = k; s[p] = i; }
  });
  return { a, b, c, i: s, n };
}

export function fmtHours(lines) {
  const h = (lines * STEP_SEC) / 3600;
  return h < 1 ? `≈ ${Math.max(1, Math.round(h * 60))} мин` : `≈ ${h.toFixed(h < 10 ? 1 : 0)} ч`;
}
export function plural(n, one, two, five) {
  const m = Math.abs(n) % 100, d = m % 10;
  if (m > 10 && m < 20) return five;
  if (d > 1 && d < 5) return two;
  if (d === 1) return one;
  return five;
}

/* ───── схемы «как привязать / соединить нитку» (одинаково для всех, цвета — из проекта) ───── */
function nailBase(loops) {
  let s = '<rect x="20" y="125" width="200" height="20" rx="3" fill="#262626" stroke="#4a4a4a"/>';
  s += '<rect x="117.5" y="44" width="5" height="82" rx="2" fill="#d6d6d6"/><ellipse cx="120" cy="44" rx="6" ry="2.4" fill="#eee"/>';
  return s + loops;
}
const loop = (y, col, op = 1) => `<ellipse cx="120" cy="${y}" rx="12" ry="3.6" fill="none" stroke="${col}" stroke-width="2.6" opacity="${op}"/>`;
const knot = (x, y, col) =>
  `<circle cx="${x}" cy="${y}" r="3.8" fill="${col}" stroke="#fff" stroke-width=".8"/><path d="M${x} ${y}l8 -6M${x} ${y}l6 7" stroke="${col}" stroke-width="1.6" stroke-linecap="round"/>`;
const wrap = (svg) => `<svg viewBox="0 0 240 150" xmlns="http://www.w3.org/2000/svg" role="img">${svg}</svg>`;

export function figEnd(ca) {
  return wrap(nailBase(
    `<path d="M8 55C60 50 85 100 108 112" stroke="${ca}" stroke-width="2.6" fill="none" stroke-linecap="round"/>` +
    loop(112, ca) + loop(106, ca) + loop(100, ca) + knot(133, 104, ca)));
}
export function figJoin(ca, cb) {
  return wrap(nailBase(
    loop(112, ca, 0.55) + loop(106, ca, 0.55) + loop(100, ca, 0.55) + knot(133, 104, ca) +
    `<path d="M232 40C195 48 170 75 132 90" stroke="${cb}" stroke-width="2.6" fill="none" stroke-linecap="round"/>` +
    loop(93, cb) + loop(87, cb) + knot(107, 90, cb)));
}
export function figCut(ca, cb) {
  return wrap(nailBase(
    '<ellipse cx="120" cy="100" rx="20" ry="16" fill="rgba(255,255,255,.1)"/>' +
    loop(112, ca, 0.55) + loop(106, ca, 0.55) + loop(100, ca, 0.55) + loop(93, cb) + loop(87, cb) +
    `<path d="M132 88C175 76 200 45 232 22" stroke="${cb}" stroke-width="2.6" fill="none" stroke-linecap="round"/>` +
    '<circle cx="135" cy="102" r="1.6" fill="#fff"/><circle cx="105" cy="92" r="1.6" fill="#fff"/>'));
}
export function figStart(cb) {
  return wrap(nailBase(
    `<path d="M232 40C195 48 170 75 132 100" stroke="${cb}" stroke-width="2.6" fill="none" stroke-linecap="round"/>` +
    loop(108, cb) + loop(102, cb) + knot(107, 105, cb)));
}

export function joinHtml(ca, cb) {
  return `<div class="figs">
    <figure>${figEnd(ca)}<figcaption><b>1. Закончите нитку на гвозде.</b> Оберните конец 2–3 раза вокруг гвоздя у самой основы и завяжите двойной узел.</figcaption></figure>
    <figure>${figJoin(ca, cb)}<figcaption><b>2. Привяжите новую нитку.</b> К тому же гвоздю, тоже у основы: 2 оборота и двойной узел. Концы оставьте по 3–5 см.</figcaption></figure>
    <figure>${figCut(ca, cb)}<figcaption><b>3. Закрепите и продолжайте.</b> Концы подрежьте до 3–5 мм, на узел капните каплю клея ПВА. Узел останется у основы под нитями и будет незаметен.</figcaption></figure>
  </div>`;
}
export function startHtml(cb) {
  return `<div class="figs one"><figure>${figStart(cb)}<figcaption><b>Как начать нитку.</b> Привяжите её к гвоздю у самой основы: 2 оборота и двойной узел, конец оставьте 3–5 см. Потом обрежьте его и капните клеем.</figcaption></figure></div>`;
}
