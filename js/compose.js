// Составные картины: несколько отдельных панелей (триптих, галерея, лесенка…), у каждой свой холст и своя нитка.
// Шаблоны задают раскладку панелей в условных сантиметрах; ширина всей композиции масштабирует их.

export const TEMPLATES = [
  { id: 'triptych', name: 'Триптих', note: 'три вертикальные', mode: 'one', widths: [60, 80, 100, 120, 150], panels: [[0, 0, 30, 40], [33, 0, 30, 40], [66, 0, 30, 40]] },
  { id: 'triptych-center', name: 'Триптих с акцентом', note: 'средняя крупнее', mode: 'one', widths: [60, 80, 100, 120, 150], panels: [[0, 4, 28, 38], [31, 0, 34, 46], [68, 4, 28, 38]] },
  { id: 'stairs', name: 'Лесенка', note: 'три панели вверх', mode: 'one', widths: [60, 80, 100, 120], panels: [[0, 24, 30, 40], [33, 12, 30, 40], [66, 0, 30, 40]] },
  { id: 'diptych', name: 'Диптих', note: 'две вертикальные', mode: 'one', widths: [40, 60, 80, 100], panels: [[0, 0, 30, 40], [33, 0, 30, 40]] },
  { id: 'offset', name: 'Диптих со сдвигом', note: 'два квадрата по диагонали', mode: 'one', widths: [50, 70, 90, 110], panels: [[0, 25, 40, 40], [32, 0, 40, 40]] },
  { id: 'strip3', name: 'Колонна из трёх', note: 'друг над другом', mode: 'one', widths: [30, 40, 50, 60], panels: [[0, 0, 30, 36], [0, 38, 30, 36], [0, 76, 30, 36]] },
  { id: 'squares4', name: 'Четыре квадрата', note: 'колонной', mode: 'one', widths: [25, 30, 40, 50], panels: [[0, 0, 30, 30], [0, 33, 30, 30], [0, 66, 30, 30], [0, 99, 30, 30]] },
  { id: 'narrow', name: 'Две узкие', note: 'высокие рейки', mode: 'one', widths: [20, 28, 36, 44], panels: [[0, 0, 12, 80], [16, 4, 12, 72]] },
  { id: 'panorama', name: 'Панорама', note: 'одна длинная, над кроватью', mode: 'one', widths: [80, 100, 120, 150, 180], panels: [[0, 0, 120, 30]] },
  { id: 'wide3', name: 'Панорама из трёх', note: 'три горизонтальные', mode: 'one', widths: [90, 120, 150, 180], panels: [[0, 0, 40, 30], [43, 0, 40, 30], [86, 0, 40, 30]] },
  { id: 'gallery6', name: 'Галерея', note: 'шесть разных размеров', mode: 'each', widths: [60, 80, 100, 120], panels: [[7.8, 0, 10.5, 13.8], [20.9, 6, 15.3, 21.2], [39, 8.2, 10.5, 13.5], [0, 16.9, 18.3, 25.7], [20.9, 30, 15.3, 21.3], [39.2, 24.1, 18.3, 25.7]] },
];

export const tplById = (id) => TEMPLATES.find((t) => t.id === id) || TEMPLATES[0];

/** Раскладка: размеры панелей в см (целые) при заданной ширине всей композиции. */
export function layoutFor(tpl, totalW) {
  const bw = Math.max(...tpl.panels.map((p) => p[0] + p[2])), bh = Math.max(...tpl.panels.map((p) => p[1] + p[3]));
  const s = totalW / bw;
  const panels = tpl.panels.map((p, i) => {
    const w = Math.max(8, Math.round(p[2] * s)), h = Math.max(8, Math.round(p[3] * s));
    return { i, x: p[0] * s, y: p[1] * s, w: p[2] * s, h: p[3] * s, wc: w, hc: h, ratio: Math.round((h / w) * 100) / 100 };
  });
  // зазор: расстояние между соседними панелями по ближайшей паре
  let gap = null;
  for (const a of panels) for (const b of panels) {
    if (a === b) continue;
    const gx = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w)), gy = Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h));
    const g = Math.max(gx, gy); if (g > 0 && (gap === null || g < gap)) gap = g;
  }
  return { W: totalW, H: bh * s, s, panels, gap: gap === null ? 0 : Math.round(gap * 2) / 2 };
}

/** Какая часть фото попадает в панель. tf: {zoom, ox, oy} — масштаб и сдвиг фото в см относительно центра композиции. */
export function photoScale(L, iw, ih, tf) { return Math.max(L.W / iw, L.H / ih) * Math.max(1, tf.zoom); }
export function clampTf(L, iw, ih, tf) {
  const k = photoScale(L, iw, ih, tf), mx = Math.max(0, (iw * k - L.W) / 2), my = Math.max(0, (ih * k - L.H) / 2);
  return { zoom: Math.max(1, tf.zoom), ox: Math.min(mx, Math.max(-mx, tf.ox)), oy: Math.min(my, Math.max(-my, tf.oy)) };
}
export function cropRect(L, iw, ih, tf, p) {
  const k = photoScale(L, iw, ih, tf), cx = L.W / 2 + tf.ox, cy = L.H / 2 + tf.oy;
  const sx = (p.x - cx) / k + iw / 2, sy = (p.y - cy) / k + ih / 2, sw = p.w / k;
  return { sx, sy, sw, sh: sw * p.ratio };
}

/** Схема раскладки для карточек и окна. imgs — миниатюры панелей (data URL), labels — подписи размеров. */
export function layoutSvg(L, { imgs = [], labels = false, nums = true, ids = [] } = {}) {
  const pad = Math.max(L.W, L.H) * 0.04, vw = L.W + 2 * pad, vh = L.H + 2 * pad + (labels ? Math.max(L.W, L.H) * 0.06 : 0);
  const fs = Math.max(L.W, L.H) * 0.05;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-pad} ${-pad} ${vw} ${vh}" preserveAspectRatio="xMidYMid meet">`;
  L.panels.forEach((p, i) => {
    const id = ids[i] ? ` data-id="${ids[i]}"` : '';
    s += `<g${id} class="lp">`;
    s += `<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" fill="#1a1a1e" stroke="rgba(255,255,255,.55)" stroke-width="1" vector-effect="non-scaling-stroke" rx="${L.W * 0.004}"/>`;
    if (imgs[i]) s += `<image href="${imgs[i]}" x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" preserveAspectRatio="xMidYMid slice"/>`;
    if (nums) s += `<text x="${p.x + p.w / 2}" y="${p.y + p.h / 2}" font-size="${fs}" fill="#fff" fill-opacity="${imgs[i] ? 0.0 : 0.5}" text-anchor="middle" dominant-baseline="central" font-family="system-ui,sans-serif" font-weight="700">${i + 1}</text>`;
    if (labels) s += `<text x="${p.x + p.w / 2}" y="${p.y + p.h + fs * 1.15}" font-size="${fs * 0.8}" fill="#9a9aa2" text-anchor="middle" font-family="system-ui,sans-serif">${p.wc}×${p.hc}</text>`;
    s += '</g>';
  });
  return s + '</svg>';
}
