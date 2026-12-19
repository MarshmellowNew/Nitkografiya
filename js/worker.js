// Расчёт нити: жадный алгоритм для одной или нескольких ниток разных цветов.
// Каждая нитка идёт непрерывно от гвоздя к гвоздю. На каждом шаге из всех ниток выбирается та
// линия, которая сильнее всего приближает холст к целевой картинке.
// Модель: нитка цвета c поверх пикселя C даёт C + alpha·(c − C).
// Основной расчёт идёт в WebAssembly (js/calc.wasm, исходник wasm/calc.c); если он недоступен, считается на чистом JS.

// Таблица допустимых ходов: нитка не должна выходить за контур (сердце, звезда, свой контур).
// Ход i→j допустим, если почти вся хорда лежит внутри формы (маска чуть расширена). Для выпуклых форм вернёт null.
function chordTable(mask, w, h, xi, yi, N) {
  let dm = mask;
  for (let pass = 0; pass < 2; pass++) {
    const o = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let v = 0;
      for (let dy = -1; dy <= 1 && !v; dy++) { const yy = y + dy; if (yy < 0 || yy >= h) continue; for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx >= 0 && xx < w && dm[yy * w + xx]) { v = 1; break; } } }
      o[y * w + x] = v;
    }
    dm = o;
  }
  const ok = new Uint8Array(N * N); let blocked = 0;
  for (let i = 0; i < N; i++) {
    ok[i * N + i] = 1;
    for (let j = i + 1; j < N; j++) {
      let x0 = xi[i], y0 = yi[i]; const x1 = xi[j], y1 = yi[j];
      const dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1, dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
      let err = dx + dy, bad = 0, len = 0;
      for (;;) {
        len++; if (!dm[y0 * w + x0]) bad++;
        if (x0 === x1 && y0 === y1) break;
        const e2 = 2 * err;
        if (e2 >= dy) { err += dy; x0 += sx; }
        if (e2 <= dx) { err += dx; y0 += sy; }
      }
      const good = bad <= 2 ? 1 : 0;
      ok[i * N + j] = ok[j * N + i] = good;
      if (!good) blocked += 2;
    }
  }
  return blocked ? ok : null;
}

function runJS(d) {
  const { T, mask, w, h, N, pal, base, alpha, maxLines, minGap } = d;
  const lenPow = d.lenPow == null ? 0.5 : d.lenPow;
  const K = pal.length / 3, P = w * h;
  const Wt = d.weight || null;        // необязательные веса пикселей (важные детали)
  const neg = d.negK == null ? 1 : d.negK; // штраф за «перетемнение»

  const C = new Float32Array(P * 3);
  for (let p = 0; p < P; p++) { C[3 * p] = base[0]; C[3 * p + 1] = base[1]; C[3 * p + 2] = base[2]; }

  // G[k][p] — выигрыш (уменьшение квадрата ошибки), если на пиксель p лечь ниткой цвета k
  const G = [];
  const gainAt = (p, k) => {
    const er = pal[3 * k] - C[3 * p], eg = pal[3 * k + 1] - C[3 * p + 1], eb = pal[3 * k + 2] - C[3 * p + 2];
    const dr = T[3 * p] - C[3 * p], dg = T[3 * p + 1] - C[3 * p + 1], db = T[3 * p + 2] - C[3 * p + 2];
    const gg = alpha * (2 * (dr * er + dg * eg + db * eb) - alpha * (er * er + eg * eg + eb * eb));
    const v = gg < 0 ? gg * neg : gg;
    return Wt ? v * Wt[p] : v;
  };
  for (let k = 0; k < K; k++) {
    const g = new Float32Array(P);
    for (let p = 0; p < P; p++) if (mask[p]) g[p] = gainAt(p, k);
    G.push(g);
  }

  const xi = new Int32Array(N), yi = new Int32Array(N);
  for (let i = 0; i < N; i++) {
    xi[i] = Math.min(w - 1, Math.max(0, Math.round(d.nx[i])));
    yi[i] = Math.min(h - 1, Math.max(0, Math.round(d.ny[i])));
  }
  const powT = new Float32Array(w + h + 2);
  for (let i = 1; i < powT.length; i++) powT[i] = Math.pow(i, lenPow);
  const ok = d.noClip ? null : chordTable(mask, w, h, xi, yi, N);

  function lineSum(g, x0, y0, x1, y1) {
    const dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1;
    const dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
    let err = dx + dy, s = 0;
    for (;;) {
      s += g[y0 * w + x0];
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
    return s;
  }
  function applyLine(k, x0, y0, x1, y1) {
    const cr = pal[3 * k], cg = pal[3 * k + 1], cb = pal[3 * k + 2];
    const dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1;
    const dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      const p = y0 * w + x0;
      C[3 * p] += alpha * (cr - C[3 * p]);
      C[3 * p + 1] += alpha * (cg - C[3 * p + 1]);
      C[3 * p + 2] += alpha * (cb - C[3 * p + 2]);
      if (mask[p]) for (let q = 0; q < K; q++) G[q][p] = gainAt(p, q);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }

  const cur = new Int32Array(K), seqs = [];
  for (let k = 0; k < K; k++) seqs.push([0]);
  const gMin = (d.gMinK == null ? 0.15 : d.gMinK) * alpha * alpha;
  const snap = () => seqs.map((s) => Uint16Array.from(s));
  let reason = 'limit', total = 0;
  const bad = []; // «пустые» ходы: нитка переходит туда, где снова будет польза

  for (; total < maxLines; total++) {
    let bk = -1, bj = -1, bScore = -Infinity, bMean = 0;
    for (let k = 0; k < K; k++) {
      const c = cur[k], g = G[k], x0 = xi[c], y0 = yi[c];
      for (let j = 0; j < N; j++) {
        let gap = Math.abs(j - c);
        if (N - gap < gap) gap = N - gap;
        if (gap < minGap) continue;
        if (ok && !ok[c * N + j]) continue;
        const len = Math.max(Math.abs(xi[j] - x0), Math.abs(yi[j] - y0)) + 1;
        const sum = lineSum(g, x0, y0, xi[j], yi[j]);
        const score = sum / powT[len];
        if (score > bScore) { bScore = score; bk = k; bj = j; bMean = sum / len; }
      }
    }
    if (bk < 0) { reason = 'done'; break; }
    if (bMean < gMin) { bad.push(bk); if (bad.length > 90) { reason = 'done'; bad.pop(); break; } } else bad.length = 0;
    applyLine(bk, xi[cur[bk]], yi[cur[bk]], xi[bj], yi[bj]);
    cur[bk] = bj;
    seqs[bk].push(bj);
    if (total % 200 === 0) self.postMessage({ type: 'progress', n: total, total: maxLines, seqs: snap() });
  }
  while (bad.length) { const k = bad.pop(); seqs[k].pop(); total--; }
  self.postMessage({ type: 'done', reason, seqs: snap(), lines: total, C: d.debug ? C : undefined });
}

let wasmP = null;
function loadWasm() {
  if (!wasmP) wasmP = fetch('calc.wasm').then((r) => { if (!r.ok) throw new Error('wasm'); return r.arrayBuffer(); })
    .then((b) => WebAssembly.instantiate(b, {})).then((m) => m.instance.exports);
  return wasmP;
}

function runWasm(X, d) {
  const { T, mask, w, h, N, pal, base, alpha, maxLines, minGap } = d;
  const K = pal.length / 3, P = w * h, lenPow = d.lenPow == null ? 0.5 : d.lenPow;
  const sz = { T: 12 * P, mask: P, Wt: d.weight ? 4 * P : 0, pal: 12 * K, base: 12, xi: 4 * N, yi: 4 * N, ok: N * N, powT: 4 * (w + h + 2), C: 12 * P, G: 4 * P * K, cur: 4 * K, outK: maxLines, outJ: 2 * maxLines };
  let off = X.heapbase(); const at = {};
  for (const k of Object.keys(sz)) { off = (off + 15) & ~15; at[k] = off; off += sz[k]; }
  const need = off + 65536, have = X.memory.buffer.byteLength;
  if (need > have) X.memory.grow(Math.ceil((need - have) / 65536));
  const mem = X.memory.buffer;
  new Float32Array(mem, at.T, 3 * P).set(T);
  new Uint8Array(mem, at.mask, P).set(mask);
  if (d.weight) new Float32Array(mem, at.Wt, P).set(d.weight);
  new Float32Array(mem, at.pal, 3 * K).set(pal);
  new Float32Array(mem, at.base, 3).set(base);
  const xi = new Int32Array(mem, at.xi, N), yi = new Int32Array(mem, at.yi, N);
  for (let i = 0; i < N; i++) {
    xi[i] = Math.min(w - 1, Math.max(0, Math.round(d.nx[i])));
    yi[i] = Math.min(h - 1, Math.max(0, Math.round(d.ny[i])));
  }
  const okT = d.noClip ? null : chordTable(mask, w, h, xi, yi, N);
  if (okT) new Uint8Array(mem, at.ok, N * N).set(okT);
  const pw = new Float32Array(mem, at.powT, w + h + 2);
  for (let i = 1; i < pw.length; i++) pw[i] = Math.pow(i, lenPow);
  const gMin = (d.gMinK == null ? 0.15 : d.gMinK) * alpha * alpha;
  X.init(w, h, N, K, minGap, maxLines, at.T, at.mask, d.weight ? at.Wt : 0, at.pal, at.base, at.xi, at.yi, at.powT, at.C, at.G, at.cur, at.outK, at.outJ, alpha, d.negK == null ? 1 : d.negK, gMin, okT ? at.ok : 0);
  const outK = new Uint8Array(mem, at.outK, maxLines), outJ = new Uint16Array(mem, at.outJ, maxLines);
  const snap = (n) => {
    const seqs = []; for (let k = 0; k < K; k++) seqs.push([0]);
    for (let i = 0; i < n; i++) seqs[outK[i]].push(outJ[i]);
    return seqs.map((s) => Uint16Array.from(s));
  };
  let total = 0;
  for (;;) {
    total = X.step(200);
    if (X.status()) break;
    self.postMessage({ type: 'progress', n: total, total: maxLines, seqs: snap(total) });
  }
  const reason = X.status() === 1 ? 'done' : 'limit';
  total -= X.badcount();
  self.postMessage({ type: 'done', reason, seqs: snap(total), lines: total, C: d.debug ? new Float32Array(mem, at.C, 3 * P).slice() : undefined });
}

self.onmessage = async (e) => {
  const d = e.data;
  if (!d.noWasm) {
    try { const X = await loadWasm(); runWasm(X, d); return; } catch (err) { wasmP = null; /* запасной путь ниже */ }
  }
  runJS(d);
};
