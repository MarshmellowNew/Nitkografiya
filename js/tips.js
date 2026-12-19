/* Направленные подсказки: затемняют экран, подсвечивают нужный элемент и объясняют, зачем он. */
const KEY = 'nitko.tips';
const seenSet = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (_) { return {}; } };
const markSeen = (k) => { try { const s = seenSet(); s[k] = 1; localStorage.setItem(KEY, JSON.stringify(s)); } catch (_) { /* без хранилища подсказки просто покажутся снова */ } };
export const tipsSeen = (k) => !!seenSet()[k];
export const resetTips = () => { try { localStorage.removeItem(KEY); } catch (_) { /* ничего */ } };

let root = null, cur = null;
const visible = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 4 && r.height > 4 && getComputedStyle(el).visibility !== 'hidden' && !el.closest('[hidden]'); };

export const tourActive = () => !!root;
export function endTour() { if (root) { root.remove(); root = null; } window.removeEventListener('resize', place); window.removeEventListener('keydown', onKey, true); cur = null; }

function onKey(e) { if (e.key === 'Escape') { e.preventDefault(); finish(); } else if (e.key === 'Enter' || e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); next(); } }
function finish() { if (cur && cur.key) markSeen(cur.key); endTour(); }
function next() { if (!cur) return; cur.i++; cur.i >= cur.steps.length ? finish() : render(); }

function place() {
  if (!root || !cur) return;
  const st = cur.steps[cur.i], el = document.querySelector(st.sel);
  const spot = root.querySelector('.tspot'), bub = root.querySelector('.tbub');
  if (!visible(el)) { next(); return; }
  const r = el.getBoundingClientRect(), pad = 6, vw = innerWidth, vh = innerHeight;
  const x = Math.max(4, r.left - pad), y = Math.max(4, r.top - pad);
  const w = Math.min(vw - 8, r.right + pad) - x, h = Math.min(vh - 8, r.bottom + pad) - y;
  Object.assign(spot.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' });
  const bw = Math.min(300, vw - 24), bh = bub.offsetHeight;
  const below = vh - (y + h) >= bh + 16, above = y >= bh + 16;
  let by = below ? y + h + 12 : above ? y - bh - 12 : Math.max(12, vh - bh - 12);
  let bx = Math.min(Math.max(12, x + w / 2 - bw / 2), vw - bw - 12);
  Object.assign(bub.style, { left: bx + 'px', top: by + 'px', width: bw + 'px' });
  const ax = Math.min(Math.max(18, x + w / 2 - bx), bw - 18);
  bub.style.setProperty('--ax', ax + 'px');
  bub.dataset.side = below ? 'below' : above ? 'above' : 'over';
}

function render() {
  const st = cur.steps[cur.i], el = document.querySelector(st.sel);
  if (!visible(el)) { next(); return; }
  const n = cur.steps.length, last = cur.i === n - 1;
  root.querySelector('.tbub').innerHTML =
    `<div class="ttext">${st.text}</div><div class="tfoot"><span class="tdots">${cur.steps.map((_, j) => `<i class="${j === cur.i ? 'on' : ''}"></i>`).join('')}</span>` +
    `${last ? '' : '<button class="tskip" data-t="skip">Пропустить</button>'}<button class="tnext" data-t="next">${last ? 'Понятно' : 'Дальше'}</button></div>`;
  try { el.scrollIntoView({ block: 'center', behavior: 'instant' }); } catch (_) { /* старые браузеры */ }
  root.classList.add('moving');
  requestAnimationFrame(() => { place(); setTimeout(() => { place(); root && root.classList.remove('moving'); }, 120); });
}

/** steps: [{sel, text}]. Шаги, чьих элементов нет на экране, пропускаются. key — запомнить, что показано. */
export function runTour(key, steps, force = false) {
  if (!force && key && tipsSeen(key)) return false;
  const ok = steps.filter((s) => visible(document.querySelector(s.sel)));
  if (!ok.length) return false;
  endTour();
  root = document.createElement('div'); root.id = 'tour'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'Подсказка');
  root.innerHTML = '<div class="tspot"></div><div class="tbub"></div>';
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-t]');
    if (b) { b.dataset.t === 'skip' ? finish() : next(); }
  });
  document.body.appendChild(root);
  cur = { key, steps: ok, i: 0 };
  window.addEventListener('resize', place); window.addEventListener('keydown', onKey, true);
  render();
  return true;
}
