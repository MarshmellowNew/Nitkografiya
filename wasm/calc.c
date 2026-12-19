// Ядро расчёта нити на C для WebAssembly. Сборка: см. wasm/build.sh
// Повторяет жадный алгоритм из js/worker.js (запасной вариант на JS остаётся).
typedef unsigned char u8;
typedef unsigned short u16;
#define EXP(n) __attribute__((export_name(n)))

static int w, h, N, K, P, minGap, maxLines, total, nbad, status_;
static float *T, *C, *G, *Wt, *pal, *powT;
static float alpha, neg, gMin;
static u8 *mask, *outK;
static u16 *outJ;
static int *xi, *yi, *cur;
static u8 *ok;

static inline float gainAt(int p, int k) {
  float er = pal[3 * k] - C[3 * p], eg = pal[3 * k + 1] - C[3 * p + 1], eb = pal[3 * k + 2] - C[3 * p + 2];
  float dr = T[3 * p] - C[3 * p], dg = T[3 * p + 1] - C[3 * p + 1], db = T[3 * p + 2] - C[3 * p + 2];
  float gg = alpha * (2.f * (dr * er + dg * eg + db * eb) - alpha * (er * er + eg * eg + eb * eb));
  float v = gg < 0.f ? gg * neg : gg;
  return Wt ? v * Wt[p] : v;
}

EXP("init") void init(int w_, int h_, int N_, int K_, int minGap_, int maxLines_,
                      float *T_, u8 *mask_, float *Wt_, float *pal_, float *base, int *xi_, int *yi_, float *powT_,
                      float *C_, float *G_, int *cur_, u8 *outK_, u16 *outJ_, float alpha_, float neg_, float gMin_, u8 *ok_) {
  ok = ok_;
  w = w_; h = h_; N = N_; K = K_; P = w * h; minGap = minGap_; maxLines = maxLines_;
  T = T_; mask = mask_; Wt = Wt_; pal = pal_; xi = xi_; yi = yi_; powT = powT_; C = C_; G = G_; cur = cur_;
  outK = outK_; outJ = outJ_; alpha = alpha_; neg = neg_; gMin = gMin_;
  total = 0; nbad = 0; status_ = 0;
  for (int p = 0; p < P; p++) { C[3 * p] = base[0]; C[3 * p + 1] = base[1]; C[3 * p + 2] = base[2]; }
  for (int k = 0; k < K; k++) for (int p = 0; p < P; p++) G[(long)k * P + p] = mask[p] ? gainAt(p, k) : 0.f;
  for (int k = 0; k < K; k++) cur[k] = 0;
}

static inline double lineSum(const float *g, int x0, int y0, int x1, int y1) {
  // Без ветвлений: идём по длинной оси, вторая координата в фиксированной точке 16.16
  int dx = x1 - x0, dy = y1 - y0, adx = dx < 0 ? -dx : dx, ady = dy < 0 ? -dy : dy;
  double s = 0;
  if (adx >= ady) {
    int n = adx, sx = dx < 0 ? -1 : 1;
    int stepY = n ? (int)(((long long)dy << 16) / n) : 0, y = (y0 << 16) + 32768, x = x0;
    for (int i = 0; i <= n; i++, x += sx, y += stepY) s += g[(y >> 16) * w + x];
  } else {
    int n = ady, sy = dy < 0 ? -1 : 1;
    int stepX = (int)(((long long)dx << 16) / n), x = (x0 << 16) + 32768, y = y0;
    for (int i = 0; i <= n; i++, y += sy, x += stepX) s += g[y * w + (x >> 16)];
  }
  return s;
}

static void applyLine(int k, int x0, int y0, int x1, int y1) {
  float cr = pal[3 * k], cg = pal[3 * k + 1], cb = pal[3 * k + 2];
  int dx = x1 > x0 ? x1 - x0 : x0 - x1, sx = x0 < x1 ? 1 : -1;
  int dy = -(y1 > y0 ? y1 - y0 : y0 - y1), sy = y0 < y1 ? 1 : -1;
  int err = dx + dy;
  for (;;) {
    int p = y0 * w + x0;
    C[3 * p] += alpha * (cr - C[3 * p]); C[3 * p + 1] += alpha * (cg - C[3 * p + 1]); C[3 * p + 2] += alpha * (cb - C[3 * p + 2]);
    if (mask[p]) for (int q = 0; q < K; q++) G[(long)q * P + p] = gainAt(p, q);
    if (x0 == x1 && y0 == y1) break;
    int e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
}

/** Делает до n линий. Возвращает сколько всего готово. status: 0 идёт, 1 «done», 2 «limit». */
EXP("step") int step(int n) {
  for (int it = 0; it < n; it++) {
    if (total >= maxLines) { status_ = 2; return total; }
    int bk = -1, bj = -1; double bScore = -1e300, bMean = 0;
    for (int k = 0; k < K; k++) {
      int c = cur[k], x0 = xi[c], y0 = yi[c]; const float *g = G + (long)k * P;
      for (int j = 0; j < N; j++) {
        int gap = j > c ? j - c : c - j;
        if (N - gap < gap) gap = N - gap;
        if (gap < minGap) continue;
        if (ok && !ok[c * N + j]) continue;
        int ax = xi[j] > x0 ? xi[j] - x0 : x0 - xi[j], ay = yi[j] > y0 ? yi[j] - y0 : y0 - yi[j];
        int len = (ax > ay ? ax : ay) + 1;
        double sum = lineSum(g, x0, y0, xi[j], yi[j]);
        double score = sum / powT[len];
        if (score > bScore) { bScore = score; bk = k; bj = j; bMean = sum / len; }
      }
    }
    if (bk < 0) { status_ = 1; return total; }
    if (bMean < gMin) { nbad++; if (nbad > 90) { nbad--; status_ = 1; return total; } } else nbad = 0;
    applyLine(bk, xi[cur[bk]], yi[cur[bk]], xi[bj], yi[bj]);
    cur[bk] = bj; outK[total] = (u8)bk; outJ[total] = (u16)bj; total++;
  }
  return total;
}
EXP("status") int status(void) { return status_; }
EXP("badcount") int badcount(void) { return nbad; }
EXP("heapbase") int heapbase(void) { extern unsigned char __heap_base; return (int)&__heap_base; }
