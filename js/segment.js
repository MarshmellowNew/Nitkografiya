// Отделение предмета от фона (упрощённый GrabCut): модели цвета предмета и фона + минимальный разрез графа.
// Вход: RGBA-пиксели небольшого размера. Выход: маска 0..1 (1 — предмет).

const FEAT = 4; // r, g, b и «текстура» (локальный разброс яркости)

function features(d, w, h) {
  const P = w * h, F = new Float32Array(P * FEAT), lum = new Float32Array(P);
  for (let i = 0; i < P; i++) lum[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = y * w + x; let s = 0, s2 = 0, n = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const xx = x + i, yy = y + j; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      const v = lum[yy * w + xx]; s += v; s2 += v * v; n++;
    }
    const m = s / n;
    F[p * FEAT] = d[p * 4]; F[p * FEAT + 1] = d[p * 4 + 1]; F[p * FEAT + 2] = d[p * 4 + 2];
    F[p * FEAT + 3] = Math.sqrt(Math.max(0, s2 / n - m * m)) * 1.5;
  }
  return F;
}

/** k-means по выбранным пикселям; возвращает кластеры {w, mu[], var[]} */
function fitModel(F, idx, K) {
  const n = idx.length;
  if (n < K * 4) K = Math.max(1, Math.floor(n / 4));
  // начальные центры — по яркости
  const order = Array.from(idx).sort((a, b) => F[a * FEAT] + F[a * FEAT + 1] + F[a * FEAT + 2] - (F[b * FEAT] + F[b * FEAT + 1] + F[b * FEAT + 2]));
  let mu = [];
  for (let k = 0; k < K; k++) { const p = order[Math.floor(((k + 0.5) * (n - 1)) / K)]; mu.push(Array.from(F.subarray(p * FEAT, p * FEAT + FEAT))); }
  const asg = new Int32Array(n);
  for (let it = 0; it < 8; it++) {
    const sum = mu.map(() => new Float64Array(FEAT)), cnt = new Int32Array(K);
    for (let t = 0; t < n; t++) {
      const p = idx[t]; let bk = 0, bd = 1e18;
      for (let k = 0; k < K; k++) {
        let e = 0; for (let c = 0; c < FEAT; c++) { const dd = F[p * FEAT + c] - mu[k][c]; e += dd * dd; }
        if (e < bd) { bd = e; bk = k; }
      }
      asg[t] = bk; cnt[bk]++; for (let c = 0; c < FEAT; c++) sum[bk][c] += F[p * FEAT + c];
    }
    mu = mu.map((m, k) => (cnt[k] ? Array.from(sum[k], (v) => v / cnt[k]) : m));
  }
  const vr = mu.map(() => new Float64Array(FEAT)), cnt = new Int32Array(K);
  for (let t = 0; t < n; t++) { const p = idx[t], k = asg[t]; cnt[k]++; for (let c = 0; c < FEAT; c++) { const dd = F[p * FEAT + c] - mu[k][c]; vr[k][c] += dd * dd; } }
  const out = [];
  for (let k = 0; k < K; k++) {
    if (!cnt[k]) continue;
    const v = Array.from(vr[k], (s, c) => Math.max(c === 3 ? 4 : 64, s / cnt[k])); // нижняя граница разброса
    let ld = 0; for (let c = 0; c < FEAT; c++) ld += Math.log(2 * Math.PI * v[c]);
    out.push({ lw: Math.log(cnt[k] / n), mu: mu[k], v, ld });
  }
  return out;
}
function nll(model, F, p) {
  let best = 1e18;
  for (const m of model) {
    let e = 0; for (let c = 0; c < FEAT; c++) { const dd = F[p * FEAT + c] - m.mu[c]; e += (dd * dd) / m.v[c]; }
    const v = 0.5 * (m.ld + e) - m.lw; if (v < best) best = v;
  }
  return best;
}

/** Максимальный поток (Динитц) на сетке: возвращает для каждого пикселя true, если он на стороне источника (предмет). */
function minCut(w, h, capS, capT, hw, vw) {
  const P = w * h, S = P, T = P + 1, V = P + 2;
  const to = [], cap = [], nxt = [], head = new Int32Array(V).fill(-1);
  const add = (a, b, c1, c2) => { to.push(b); cap.push(c1); nxt.push(head[a]); head[a] = to.length - 1; to.push(a); cap.push(c2); nxt.push(head[b]); head[b] = to.length - 1; };
  for (let p = 0; p < P; p++) {
    if (capS[p] > 0) add(S, p, capS[p], 0);
    if (capT[p] > 0) add(p, T, capT[p], 0);
    const x = p % w;
    if (x < w - 1 && hw[p] > 0) add(p, p + 1, hw[p], hw[p]);
    if (p + w < P && vw[p] > 0) add(p, p + w, vw[p], vw[p]);
  }
  const level = new Int32Array(V), it = new Int32Array(V), q = new Int32Array(V);
  const bfs = () => {
    level.fill(-1); level[S] = 0; let qh = 0, qt = 0; q[qt++] = S;
    while (qh < qt) { const u = q[qh++]; for (let e = head[u]; e >= 0; e = nxt[e]) if (cap[e] > 0 && level[to[e]] < 0) { level[to[e]] = level[u] + 1; q[qt++] = to[e]; } }
    return level[T] >= 0;
  };
  const stackV = new Int32Array(V + 1), stackE = new Int32Array(V + 1);
  const dfs = () => {
    let total = 0;
    for (;;) {
      let sp = 0; stackV[0] = S;
      for (;;) {
        const u = stackV[sp];
        if (u === T) {
          let f = 1e18; for (let i = 0; i < sp; i++) f = Math.min(f, cap[stackE[i]]);
          for (let i = 0; i < sp; i++) { cap[stackE[i]] -= f; cap[stackE[i] ^ 1] += f; }
          total += f; sp = 0; stackV[0] = S; continue;
        }
        let adv = false;
        for (; it[u] >= 0; it[u] = nxt[it[u]]) {
          const e = it[u], v = to[e];
          if (cap[e] > 0 && level[v] === level[u] + 1) { stackE[sp] = e; stackV[++sp] = v; adv = true; break; }
        }
        if (!adv) { if (sp === 0) return total; level[u] = -1; sp--; it[stackV[sp]] = nxt[it[stackV[sp]]]; }
      }
    }
  };
  while (bfs()) { for (let i = 0; i < V; i++) it[i] = head[i]; dfs(); }
  bfs(); // достижимые из источника — сторона предмета
  const fg = new Uint8Array(P); for (let p = 0; p < P; p++) fg[p] = level[p] >= 0 ? 1 : 0;
  return fg;
}

/** seeds — необязательная карта мазков: 1 «оставить», 2 «убрать». Мазки грубые, границу уточняет разрез по цвету. */
export function segment(d, w, h, sens = 0.5, seeds = null) {
  const P = w * h, F = features(d, w, h);
  let nFg = 0, nBg = 0;
  if (seeds) for (let p = 0; p < P; p++) { if (seeds[p] === 1) nFg++; else if (seeds[p] === 2) nBg++; }
  const useFg = nFg >= 6, useBg = nBg >= 6;
  // жёсткие участки: рамка кадра — фон, середина — предмет
  const hard = new Uint8Array(P); // 1 предмет, 2 фон
  const rim = Math.max(2, Math.round(Math.min(w, h) * 0.04));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = y * w + x;
    if (x < rim || y < rim || x >= w - rim || y >= h - rim) hard[p] = 2;
    else { const ex = (x / w - 0.5) / 0.14, ey = (y / h - 0.42) / 0.17; if (ex * ex + ey * ey < 1) hard[p] = 1; }
  }
  if (seeds) for (let p = 0; p < P; p++) { if (useFg && seeds[p] === 1) hard[p] = 1; else if (useBg && seeds[p] === 2) hard[p] = 2; }
  const strong = new Uint8Array(P); // мазки пользователя не отменяются проверкой рамки
  if (seeds) for (let p = 0; p < P; p++) if (hard[p] && seeds[p]) strong[p] = 1;
  // сила связи соседей: чем похожее цвета, тем дороже разрезать между ними
  let dsum = 0, dn = 0;
  const dif = (a, b) => { let e = 0; for (let c = 0; c < 3; c++) { const dd = F[a * FEAT + c] - F[b * FEAT + c]; e += dd * dd; } return e; };
  for (let p = 0; p < P; p++) { if (p % w < w - 1) { dsum += dif(p, p + 1); dn++; } if (p + w < P) { dsum += dif(p, p + w); dn++; } }
  const beta = 1 / (2 * (dsum / Math.max(1, dn)) + 1e-6), lam = 24;
  const hw = new Int32Array(P), vw = new Int32Array(P);
  for (let p = 0; p < P; p++) {
    if (p % w < w - 1) hw[p] = Math.round(lam * Math.exp(-beta * dif(p, p + 1)) * 16);
    if (p + w < P) vw[p] = Math.round(lam * Math.exp(-beta * dif(p, p + w)) * 16);
  }
  // Начальное приближение: фон — самые частые цвета рамки; всё, что на фон совсем не похоже, считаем предметом
  const rimIdx = []; for (let p = 0; p < P; p++) if (hard[p] === 2) rimIdx.push(p);
  const rimModel = fitModel(F, Int32Array.from(rimIdx), 3);
  const bgKeep = rimModel.filter((m) => Math.exp(m.lw) >= 0.15);
  const bgM = bgKeep.length ? bgKeep : [rimModel.reduce((a, m) => (m.lw > a.lw ? m : a))];
  const maha = (p) => { let best = 1e18; for (const m of bgM) { let e = 0; for (let c = 0; c < FEAT; c++) { const dd = F[p * FEAT + c] - m.mu[c]; e += (dd * dd) / m.v[c]; } if (e < best) best = e; } return best; };
  const lab0 = new Uint8Array(P);
  for (let p = 0; p < P; p++) {
    if (hard[p] === 2 && !strong[p] && maha(p) > 20) hard[p] = 0; // на рамке попал предмет (волосы у края, рука): не считаем фоном
    if (hard[p] === 1) lab0[p] = 1;
    else if (hard[p] !== 2 && maha(p) > 30 + (0.5 - sens) * 40) lab0[p] = 1;
  }
  let lab = lab0;
  const INF = 1e9, bias = (sens - 0.5) * 10;
  for (let iter = 0; iter < 4; iter++) {
    const fi = [], bi = [];
    // с мазками первый проход учит модели только по размеченному: так неразмеченные части предмета не портят модель фона
    const seedPass = false;
    for (let p = 0; p < P; p++) {
      if (seedPass) { if (hard[p] === 1) fi.push(p); else if (hard[p] === 2) bi.push(p); continue; }
      (hard[p] === 2 || (!lab[p] && hard[p] !== 1) ? bi : fi).push(p);
    }
    if (fi.length < 20 || bi.length < 20) break;
    const mf = fitModel(F, Int32Array.from(fi), 5), mb = fitModel(F, Int32Array.from(bi), 5);
    const capS = new Float64Array(P), capT = new Float64Array(P);
    for (let p = 0; p < P; p++) {
      if (hard[p] === 1) { capS[p] = INF; continue; }
      if (hard[p] === 2) { capT[p] = INF; continue; }
      const nf = nll(mf, F, p) + bias, nb = nll(mb, F, p);
      capS[p] = Math.max(0, Math.round(nb * 16)); // платим, если пиксель окажется фоном
      capT[p] = Math.max(0, Math.round(nf * 16)); // платим, если пиксель окажется предметом
      const m = Math.min(capS[p], capT[p]); capS[p] -= m; capT[p] -= m;
    }
    lab = minCut(w, h, capS, capT, hw, vw);
  }
  return finish(lab, w, h);
}

/** Убрать мелкие острова, закрыть мелкие дырки, сгладить границу. */
function finish(lab, w, h) {
  const P = w * h, st = [];
  const comps = (val, minKeep, relBig) => {
    const id = new Int32Array(P).fill(-1), sizes = [], touch = [];
    for (let p0 = 0; p0 < P; p0++) {
      if (lab[p0] !== val || id[p0] >= 0) continue;
      const c = sizes.length; let n = 0, tb = 0; id[p0] = c; st.push(p0);
      while (st.length) {
        const p = st.pop(); n++; const x = p % w, y = (p / w) | 0;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) tb++;
        for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) if (q >= 0 && lab[q] === val && id[q] < 0) { id[q] = c; st.push(q); }
      }
      sizes.push(n); touch.push(tb > 0.07 * (w + h));
    }
    return { id, sizes, touch, big: Math.max(0, ...sizes) };
  };
  const fg = comps(1);
  for (let p = 0; p < P; p++) if (lab[p] === 1 && fg.sizes[fg.id[p]] < fg.big * 0.08) lab[p] = 0;
  const bg = comps(0);
  for (let p = 0; p < P; p++) if (lab[p] === 0 && !bg.touch[bg.id[p]] && bg.sizes[bg.id[p]] < P * 0.10) lab[p] = 1;
  let m = Float32Array.from(lab);
  const blur = (a, r) => { const o = new Float32Array(P), t = new Float32Array(P);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0, n = 0; for (let i = -r; i <= r; i++) { const xx = x + i; if (xx >= 0 && xx < w) { s += a[y * w + xx]; n++; } } t[y * w + x] = s / n; }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0, n = 0; for (let j = -r; j <= r; j++) { const yy = y + j; if (yy >= 0 && yy < h) { s += t[yy * w + x]; n++; } } o[y * w + x] = s / n; }
    return o; };
  m = blur(m, 1);
  let cov = 0; for (let p = 0; p < P; p++) { m[p] = Math.min(1, Math.max(0, (m[p] - 0.5) * 2.2 + 0.5)); cov += m[p]; }
  return { mask: m, cover: cov / P };
}
