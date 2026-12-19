import {
  SHAPES, shapeTitle, outline, buildGeometry, nailLabel, nailParts, fixN, defaultN, normalizePts, boardsOf,
} from './geometry.js';
import { stencilPlan, sectorMarks, buildStencilPdf, buildStepsPdf } from './stencil.js';
import {
  NAIL, RES, SPOOLS, MONO, BOARD_MARGIN_CM, hexToRgb, lum255, pickPalette, autoParams, DENSITY,
  planSpools, threadStats, flatten, fmtHours, plural, joinHtml, startHtml,
} from './spec.js';
import * as store from './store.js';
import { runTour, endTour, tourActive } from './tips.js';
import { segment } from './segment.js';
import { TEMPLATES, tplById, layoutFor, clampTf, cropRect, layoutSvg } from './compose.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const LEGACY_KEY = 'nitkografiya.project.v2';
const LINE_W = 1;         // толщина нити на предпросмотре (в пикселях расчёта)
const THREAD_CHOICES = [
  { k: 0, label: 'Чёрная нитка' }, { k: 2, label: '2 цвета' }, { k: 3, label: '3 цвета' },
  { k: 4, label: '4 цвета' }, { k: 5, label: '5 цветов' },
];
const IS_IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const IS_TOUCH = matchMedia('(pointer:coarse)').matches;
const IS_STANDALONE = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const calcRes = () => (IS_TOUCH ? 420 : RES);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/* ───────────── состояние проекта ───────────── */
const defaults = () => ({
  id: uid(), name: 'Новый проект', named: false, created: Date.now(),
  cfg: { shape: 'circle', w: 50, ratio: 1, N: 0 },
  tf: { ox: 0, oy: 0, zoom: 1, rot: 0, flip: false },
  adj: { b: 0, c: 1, g: 1, sh: 1.2, sat: 1.15, inv: false },
  calc: { k: 4, spool: 100 }, boards: { auto: true, cols: 1, rows: 1 },
  imgData: null, result: null, step: 0, paper: 'A4', labels: true,
  view: 'canvas', group: null, voice: false, follow: IS_TOUCH, bg: { on: false, sens: 0.5 }, focus: null, stats: { sec: 0, done: 0 },
});
const state = defaults();
let img = null, subj = null;
function resetState(obj) {
  for (const k of Object.keys(state)) delete state[k];
  Object.assign(state, defaults(), obj || {});
  if (state.cfg.shape === 'custom' && !(state.cfg.pts && state.cfg.pts.length > 7)) state.cfg = { ...state.cfg, shape: 'circle', pts: undefined, sig: undefined };
  state.cfg.N = defaultN(state.cfg);
  if (state.result && (!state.result.threads || !state.result.cfg)) state.result = null;
  planCache = null;
}

function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('on');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('on'), ms);
}

/* ───────────── хранение проектов ───────────── */
let thumb = null, thumbDirty = true;
function makeThumb() {
  try {
    const c = document.createElement('canvas');
    if (state.result) {
      drawResult(c, geomFor(state.result.cfg), state.result, { q: 1, outBg: '#000', alpha: Math.min(0.5, state.result.alpha * 3) });
    } else if (img) {
      const t = makeTarget(200);
      c.width = t.w; c.height = t.h; c.getContext('2d').putImageData(t.view, 0, 0);
    } else return null;
    const s = Math.min(1, 180 / Math.max(c.width, c.height)), o = document.createElement('canvas');
    o.width = Math.round(c.width * s); o.height = Math.round(c.height * s);
    const x = o.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, o.width, o.height);
    x.drawImage(c, 0, 0, o.width, o.height);
    return o.toDataURL('image/jpeg', 0.72);
  } catch (_) { return null; }
}
async function persist() {
  if (!state.imgData && !state.result) return; // пустые проекты не храним
  if (thumbDirty) { thumb = makeThumb(); thumbDirty = false; }
  const r = state.result, g = r ? geomFor(r.cfg) : geom();
  const meta = {
    id: state.id, name: state.name, updated: Date.now(), thumb,
    title: `${shapeTitle(state.cfg)} ${g.W.toFixed(0)}${g.W === g.H ? '' : '×' + g.H.toFixed(0)} см`,
    step: state.step, total: r ? totalLines(r) : 0, colors: r ? r.threads.length : 0, hasResult: !!r,
    g: state.group || null,
  };
  try { await store.putProject({ id: state.id, state: JSON.parse(JSON.stringify(state)) }, meta); store.setLastId(state.id); }
  catch (e) { console.warn('save failed', e); }
}
function save(markThumb = true) {
  if (markThumb) thumbDirty = true;
  clearTimeout(save.t);
  save.t = setTimeout(persist, 500);
  updateHeader();
}
function flush() { clearTimeout(save.t); return persist(); }
addEventListener('pagehide', () => { clearTimeout(save.t); persist(); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { clearTimeout(save.t); persist(); } else wakeLock(state.view === 'build' && !$('#stand').hidden);
});

function updateHeader() { $('#projName').textContent = state.name || 'Новый проект'; }

async function openProject(id) {
  const rec = await store.getProject(id);
  if (!rec || !rec.state) { toast('Проект не найден'); renderProjects(); return; }
  resetState(rec.state);
  state.id = id;
  img = null; subj = null;
  if (state.imgData) { try { await setImage(state.imgData); } catch (_) { img = null; } }
  thumb = null; thumbDirty = true;
  const total = state.result ? totalLines(state.result) : 0;
  let v = VIEWS.includes(state.view) ? state.view : 'canvas';
  if (state.result && state.step > 0 && state.step < total) v = 'build';
  else if (v === 'build') v = state.result ? 'prep' : 'canvas';
  store.setLastId(id);
  show(v);
}
function newProject() {
  resetState({});
  img = null; subj = null; thumb = null; thumbDirty = true;
  show('canvas');
}

const fmtDate = (t) => new Date(t).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
async function renderProjects() {
  const list = await store.listMeta();
  const box = $('#projList');
  $('#projHead').hidden = !list.length;
  if (!list.length) {
    box.innerHTML = '';
  } else {
    const gmap = new Map();
    list.forEach((m) => { if (m.g) { if (!gmap.has(m.g.id)) gmap.set(m.g.id, []); gmap.get(m.g.id).push(m); } });
    gmap.forEach((a) => a.sort((x, y) => x.g.i - y.g.i));
    const doneG = new Set();
    box.innerHTML = list.map((m) => {
      if (m.g) {
        if (doneG.has(m.g.id)) return '';
        doneG.add(m.g.id);
        return groupCard(gmap.get(m.g.id));
      }
      const pct = m.total ? Math.round((m.step / m.total) * 100) : 0;
      const info = m.hasResult
        ? `${m.total} нитей · ${m.colors} ${plural(m.colors, 'цвет', 'цвета', 'цветов')}`
        : 'ещё не рассчитан';
      const prog = m.hasResult ? (m.step >= m.total ? 'сборка завершена' : m.step > 0 ? `собрано ${pct}%` : 'сборка не начата') : '';
      return `<div class="pcard" data-id="${m.id}">
        <button class="popen" data-act="open">
          <span class="pthumb">${m.thumb ? `<img src="${m.thumb}" alt="">` : ''}</span>
          <span class="pinfo"><b>${esc(m.name)}</b><small>${esc(m.title || '')} · ${info}</small><small>${prog ? prog + ' · ' : ''}${fmtDate(m.updated)}</small>
          ${m.hasResult ? `<i class="pbar"><u style="width:${pct}%"></u></i>` : ''}</span>
        </button>
        <div class="pact"><button data-act="rename" title="Переименовать" aria-label="Переименовать"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20l4-1 11-11-3-3L5 16z"/></svg></button><button data-act="dup" title="Копия" aria-label="Копия"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg></button><button data-act="exp" title="Сохранить в файл" aria-label="Сохранить в файл"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7.5 11L12 15.5 16.5 11M5 20h14"/></svg></button><button data-act="del" title="Удалить" aria-label="Удалить"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/></svg></button></div>
      </div>`;
    }).join('');
  }
  $('#projStore').textContent = list.length ? `Проекты хранятся на этом устройстве (${store.storageKind()}). Чтобы перенести на другое устройство, откройте проект там и загрузите то же фото.` : '';
}

function groupStats(ms) {
  const calc = ms.filter((m) => m.hasResult), tot = calc.reduce((a, m) => a + m.total, 0), done = calc.reduce((a, m) => a + Math.min(m.step, m.total), 0);
  return { calc: calc.length, pct: tot ? Math.round((done / tot) * 100) : 0, tot };
}
function groupCard(ms) {
  const g = ms[0].g, t = tplById(g.tpl), L = layoutFor(t, g.W), gs = groupStats(ms);
  const thumbs = [], ids = [];
  L.panels.forEach((_, i) => { const m = ms.find((x) => x.g.i === i); thumbs[i] = m && m.thumb; ids[i] = m ? m.id : ''; });
  const line = `${gs.calc} из ${ms.length} рассчитано${gs.calc && gs.pct ? ` · собрано ${gs.pct}%` : ''}`;
  const sv = (d) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  return `<div class="pcard gcard" data-gid="${g.id}">
    <div class="gprev">${layoutSvg(L, { imgs: thumbs, nums: false, ids })}</div>
    <div class="gbody"><span class="pinfo"><b>${esc(g.name)}</b><small>${esc(t.name)} · ${ms.length} ${plural(ms.length, 'панель', 'панели', 'панелей')} · ${L.W.toFixed(0)}×${L.H.toFixed(0)} см</small><small>${line}</small>${gs.calc ? `<i class="pbar"><u style="width:${gs.pct}%"></u></i>` : ''}</span>
    <div class="pact"><button data-gact="info" title="Схема и размеры" aria-label="Схема и размеры">${sv('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8v.01"/>')}</button><button data-gact="rename" title="Переименовать" aria-label="Переименовать">${sv('<path d="M4 20l4-1 11-11-3-3L5 16z"/>')}</button><button data-gact="del" title="Удалить всё" aria-label="Удалить всю композицию">${sv('<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>')}</button></div></div>
  </div>`;
}
async function groupMetas(gid) { return (await store.listMeta()).filter((m) => m.g && m.g.id === gid).sort((a, b) => a.g.i - b.g.i); }
async function groupSheet(gid) {
  const ms = await groupMetas(gid); if (!ms.length) return;
  const g = ms[0].g, t = tplById(g.tpl), L = layoutFor(t, g.W), thumbs = [];
  L.panels.forEach((_, i) => { const m = ms.find((x) => x.g.i === i); thumbs[i] = m && m.thumb; });
  const rows = ms.map((m) => {
    const p = L.panels[m.g.i], st = m.hasResult ? (m.step >= m.total ? 'сборка завершена' : m.step > 0 ? `собрано ${Math.round((m.step / m.total) * 100)}%` : 'рассчитана') : 'не рассчитана';
    return `<button class="grow" data-gopen="${m.id}"><b>${m.g.i + 1}</b><span>${p.wc} × ${p.hc} см<small>${st}</small></span><em>›</em></button>`;
  }).join('');
  openSheet(g.name, `<div class="gplan">${layoutSvg(L, { imgs: thumbs, labels: true })}</div>
    <p class="hint note">Вся композиция ${L.W.toFixed(0)} × ${L.H.toFixed(0)} см${L.gap ? `, зазор между панелями ${L.gap} см` : ''}. Центры панелей вешайте по схеме: размеры подписаны под панелями, номера совпадают с проектами.</p>
    <div class="glist">${rows}</div>`);
}
function initProjects() {
  $('#btnNewProject').addEventListener('click', newProject);
  $('#btnQuick').addEventListener('click', () => $('#fileQuick').click());
  $('#fileQuick').addEventListener('change', (e) => { quickStart(e.target.files[0]); e.target.value = ''; });
  initComp();
  $('#btnImport').addEventListener('click', () => $('#fileImport').click());
  $('#fileImport').addEventListener('change', (e) => { if (e.target.files[0]) importProject(e.target.files[0]); e.target.value = ''; });
  $('#exampleBox').hidden = false;
  $('#exampleBox').innerHTML = `<button id="btnExample"><img src="example/thumb.jpg" alt=""><span><b>Пример: портрет</b><small>Готовый проект: чёрная нитка, 50 × 75 см, 8000 нитей. Откройте и посмотрите, как всё устроено.</small></span><em>›</em></button>`;
  $('#btnExample').addEventListener('click', openExample);
  $('#btnHome').addEventListener('click', goHome);
  $('#btnTips').addEventListener('click', () => tipsFor(document.body.classList.contains('v-projects') ? 'projects' : state.view, true));
  $('#projName').addEventListener('click', renameCurrent);
  $('#sheetBody').addEventListener('click', (e) => { const b = e.target.closest('[data-gopen]'); if (b) { closeSheet(); openProject(b.dataset.gopen); } });
  $('#projList').addEventListener('click', async (e) => {
    const lp = e.target.closest('.lp[data-id]');
    if (lp && lp.dataset.id) { openProject(lp.dataset.id); return; }
    const ga = e.target.closest('button[data-gact]');
    if (ga) {
      const gid = ga.closest('.gcard').dataset.gid, ms = await groupMetas(gid);
      if (ga.dataset.gact === 'info') groupSheet(gid);
      if (ga.dataset.gact === 'rename' && ms.length) {
        const n = prompt('Название композиции', ms[0].g.name);
        if (n && n.trim()) {
          const nm = n.trim().slice(0, 40);
          for (const m of ms) {
            const rec = await store.getProject(m.id); if (!rec) continue;
            rec.state.group = { ...rec.state.group, name: nm }; rec.state.name = `${nm} · ${m.g.i + 1}/${m.g.n}`;
            await store.putProject(rec, { ...m, name: rec.state.name, g: rec.state.group });
          }
          renderProjects();
        }
      }
      if (ga.dataset.gact === 'del' && confirm(`Удалить всю композицию (панелей: ${ms.length})? Это нельзя отменить.`)) {
        for (const m of ms) { await store.deleteProject(m.id); if (state.id === m.id) { resetState({}); img = null; } }
        renderProjects();
      }
      return;
    }
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const id = b.closest('.pcard').dataset.id, act = b.dataset.act;
    if (act === 'open') openProject(id);
    if (act === 'exp') exportProject(id);
    if (act === 'rename') {
      const rec = await store.getProject(id); if (!rec) return;
      const n = prompt('Название проекта', rec.state.name || '');
      if (n && n.trim()) {
        rec.state.name = n.trim().slice(0, 60); rec.state.named = true;
        const meta = (await store.listMeta()).find((m) => m.id === id);
        await store.putProject(rec, { ...meta, name: rec.state.name }); renderProjects();
      }
    }
    if (act === 'dup') {
      const rec = await store.getProject(id); const meta = (await store.listMeta()).find((m) => m.id === id);
      if (!rec || !meta) return;
      const nid = uid(); rec.id = nid; rec.state.id = nid; rec.state.name = (rec.state.name || 'Проект') + ' (копия)';
      await store.putProject(rec, { ...meta, id: nid, name: rec.state.name, updated: Date.now() });
      renderProjects(); toast('Копия создана');
    }
    if (act === 'del') {
      if (!confirm('Удалить проект целиком? Это нельзя отменить.')) return;
      await store.deleteProject(id);
      if (state.id === id) { resetState({}); img = null; }
      renderProjects();
    }
  });
  // установка
  const box = $('#installBox');
  if (!IS_STANDALONE) {
    if (IS_IOS) { box.hidden = false; $('#installText').textContent = 'На iPhone и iPad: в Safari нажмите «Поделиться» и выберите «На экран Домой». Приложение откроется без адресной строки и будет работать без интернета.'; }
    let dp = null;
    addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault(); dp = e; box.hidden = false;
      $('#installText').textContent = 'Приложение можно установить на устройство. Оно будет работать без интернета.';
      $('#btnInstall').hidden = false;
    });
    $('#btnInstall').addEventListener('click', async () => { if (!dp) return; dp.prompt(); await dp.userChoice; dp = null; box.hidden = true; });
  }
}
async function openExample() {
  try {
    const r = await fetch('example/example.json');
    if (!r.ok) throw new Error('http ' + r.status);
    const ex = await r.json();
    resetState(ex);
    state.id = uid(); state.created = Date.now(); state.step = 0;
    img = null; subj = null; thumb = null; thumbDirty = true;
    if (state.imgData) await setImage(state.imgData);
    await persist();
    show('calc');
  } catch (e) { console.warn(e); toast('Не удалось открыть пример'); }
}
function safeName(n) { return (n || 'project').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 40) || 'project'; }
async function exportProject(id) {
  const rec = await store.getProject(id);
  if (!rec || !rec.state) return toast('Проект не найден');
  const blob = new Blob([JSON.stringify({ app: 'nitkografiya', v: 1, state: rec.state })], { type: 'application/json' });
  await download(blob, safeName(rec.state.name) + '.nitko.json');
}
async function importProject(file) {
  try {
    const obj = JSON.parse(await file.text());
    const st = obj && obj.app === 'nitkografiya' ? obj.state : obj;
    if (!st || !st.cfg || !(st.imgData || st.result)) throw new Error('format');
    resetState(st);
    state.id = uid(); state.created = Date.now();
    img = null; subj = null; thumb = null; thumbDirty = true;
    if (state.imgData) await setImage(state.imgData);
    await persist();
    toast('Проект открыт из файла');
    show(state.result && state.step > 0 ? 'build' : state.result ? 'calc' : 'image');
  } catch (e) { toast('Это не файл проекта Ниткографии'); }
}

/* быстрый старт: фото, размер и нитки, остальное приложение делает само */
let quickFile = null, quickUrl = null;
const QW = [30, 40, 50, 60, 80];
function quickSheet(file, aspect) {
  const q = { shape: 'circle', w: 50, k: 0, bg: 0 };
  quickUrl = URL.createObjectURL(file);
  const chip = (grp, v, label, on) => `<button data-q="${grp}" data-v="${v}" class="${on ? 'on' : ''}">${label}</button>`;
  openSheet('Быстрый старт', `
    <div class="qrow"><img class="qthumb" src="${quickUrl}" alt=""><p class="hint tight">Выберите форму, размер и нитки. Кадр, шаг гвоздей, цвета и расчёт приложение сделает само.</p></div>
    <div class="mrow"><label>Форма</label><div class="chips" id="qShape">${chip('shape', 'circle', 'Круг', true)}${chip('shape', 'square', 'Прямоугольник')}${chip('shape', 'heart', 'Сердце')}</div></div>
    <div class="mrow"><label>Ширина, см</label><div class="chips" id="qW">${QW.map((w) => chip('w', w, w, w === 50)).join('')}</div></div>
    <div class="mrow"><label>Фон</label><div class="chips" id="qBg">${chip('bg', 0, 'Оставить', true)}${chip('bg', 1, 'Убрать')}</div></div>
    <div class="mrow"><label>Нитки</label><div class="chips" id="qK">${chip('k', 0, 'Чёрная', true)}${chip('k', 3, '3 цвета')}${chip('k', 4, '4 цвета')}</div></div>
    <button id="qGo" class="primary wide">Создать картину</button>`);
  $('#sheetBody').onclick = async (e) => {
    const b = e.target.closest('[data-q]');
    if (b) {
      q[b.dataset.q] = b.dataset.q === 'shape' ? b.dataset.v : +b.dataset.v;
      $$(`[data-q="${b.dataset.q}"]`).forEach((x) => x.classList.toggle('on', x === b));
      return;
    }
    if (!e.target.closest('#qGo')) return;
    closeSheet(); $('#sheetBody').onclick = null;
    const ratios = [0.67, 0.75, 1, 1.25, 1.5];
    const ratio = q.shape === 'square' ? ratios.reduce((a, r) => (Math.abs(r - aspect) < Math.abs(a - aspect) ? r : a), 1) : 1;
    newProject();
    state.cfg = { shape: q.shape, w: q.w, ratio, N: 0 };
    state.cfg.N = defaultN(state.cfg);
    state.calc.k = q.k;
    await loadFile(file);
    if (q.bg) { state.bg = { on: true, sens: 0.5, strokes: [] }; if (!bgMaskFor()) { state.bg.on = false; toast('Фон не удалось отделить, оставил как есть'); } }
    if (subj && !subj.whole && (subj.y1 - subj.y0) / (subj.x1 - subj.x0) > 2.1) autoFrame('portrait', true);
    show('calc');
    runCalc();
  };
}
async function quickStart(file) {
  if (!file) return;
  try {
    const bm = await createImageBitmap(file);
    const aspect = bm.height / bm.width; bm.close && bm.close();
    quickSheet(file, aspect);
  } catch (_) { toast('Не удалось открыть изображение'); }
}
/* ───────────── композиции из панелей ───────────── */
const comp = { step: 'tpl', tpl: null, W: 0, mode: 'one', img: null, tf: { zoom: 1, ox: 0, oy: 0 }, imgs: [], name: '' };
const loadImg = (file) => new Promise((res, rej) => {
  const u = URL.createObjectURL(file), im = new Image();
  im.onload = () => { res(im); };
  im.onerror = () => { URL.revokeObjectURL(u); rej(new Error('img')); };
  im.src = u;
});
function compOpen() {
  Object.assign(comp, { step: 'tpl', tpl: null, img: null, imgs: [], tf: { zoom: 1, ox: 0, oy: 0 }, name: '' });
  $('#comp').hidden = false; compRender();
}
const compLayout = () => layoutFor(comp.tpl, comp.W);
const compReady = () => comp.mode === 'one' ? !!comp.img : comp.tpl.panels.every((_, i) => comp.imgs[i]);
function compRender() {
  const body = $('#compBody'), ok = $('#compOk');
  if (comp.step === 'tpl') {
    $('#compTitle').textContent = 'Композиция из панелей'; ok.hidden = true;
    body.innerHTML = `<p class="hint">Выберите, как будут висеть панели. Каждая панель делается как обычный проект: свой холст, свои гвозди, своя нитка. Одно фото можно «разрезать» на все панели, а в галерее у каждой панели своё фото.</p>
      <div class="tplgrid">${TEMPLATES.map((t) => `<button data-tpl="${t.id}"><span class="tsvg">${layoutSvg(layoutFor(t, t.widths[1]), { nums: false })}</span><b>${t.name}</b><small>${t.note} · ${t.panels.length} ${plural(t.panels.length, 'панель', 'панели', 'панелей')}</small></button>`).join('')}</div>`;
    return;
  }
  const t = comp.tpl, L = compLayout();
  $('#compTitle').textContent = t.name; ok.hidden = false; ok.disabled = !compReady();
  const multi = t.panels.length > 1;
  body.innerHTML = `
    <div class="field"><span>Ширина всей композиции, см</span></div>
    <div class="chips" id="compW">${t.widths.map((w) => `<button data-w="${w}" class="${w === comp.W ? 'on' : ''}" aria-pressed="${w === comp.W}">${w}</button>`).join('')}</div>
    <p class="hint note" id="compInfo"></p>
    ${multi ? `<div class="field"><span>Фото</span></div>
      <div class="chips" id="compMode"><button data-m="one" class="${comp.mode === 'one' ? 'on' : ''}">Одно на все панели</button><button data-m="each" class="${comp.mode === 'each' ? 'on' : ''}">Своё для каждой</button></div>` : ''}
    <div id="compPhoto"></div>
    <label class="field"><span>Название</span><input id="compName" type="text" maxlength="40" value="${esc(comp.name || t.name)}"></label>
    <input id="compFile" type="file" accept="image/*" hidden>
    <input id="compFiles" type="file" accept="image/*" multiple hidden>`;
  compInfo(); compPhoto();
}
function compInfo() {
  const L = compLayout(), t = comp.tpl, sizes = [...new Set(L.panels.map((p) => `${p.wc} × ${p.hc}`))].join(', ');
  $('#compInfo').textContent = `Вся композиция ${L.W.toFixed(0)} × ${L.H.toFixed(0)} см. Панели: ${sizes} см${L.gap ? `, зазор между ними ${L.gap} см` : ''}. Всего ${t.panels.length} ${plural(t.panels.length, 'проект', 'проекта', 'проектов')}.`;
}
function compPhoto() {
  const box = $('#compPhoto'), L = compLayout();
  if (comp.mode === 'one') {
    box.innerHTML = `<button id="compPick" class="ghost wide">${comp.img ? 'Заменить фото' : 'Выбрать фото'}</button>
      <div class="compstage" id="compStage" ${comp.img ? '' : 'hidden'}><canvas id="compCanvas" aria-label="Фото в раскладке панелей: двигайте пальцем, масштаб — двумя пальцами или ползунком"></canvas></div>
      ${comp.img ? '<label class="cutsize"><span>Масштаб</span><input id="compZoom" type="range" min="1" max="3" step="0.01" value="' + comp.tf.zoom + '"></label><p class="hint note">Тёмным закрыто то, что не попадёт на панели. Двигайте фото, чтобы нужное оказалось внутри панелей.</p>' : '<p class="hint note">Фото разрежется по панелям так, как они висят на стене, поэтому картина продолжается через зазоры.</p>'}`;
    if (comp.img) { compDraw(); }
  } else {
    box.innerHTML = `<button id="compMulti" class="ghost wide">Выбрать фото сразу (по порядку панелей)</button>
      <div class="slots">${L.panels.map((p, i) => `<button class="slot" data-slot="${i}" style="aspect-ratio:${p.w}/${p.h}">${comp.imgs[i] ? `<img src="${comp.imgs[i].src}" alt="">` : `<span>${i + 1}</span>`}<small>${p.wc}×${p.hc}</small></button>`).join('')}</div>
      <p class="hint note">Нажмите на панель, чтобы выбрать для неё фото. Фото подрежется по центру под размер панели, потом его можно сдвинуть в редакторе картинки.</p>`;
  }
  $('#compOk').disabled = !compReady();
}
function compDraw() {
  const cv = $('#compCanvas'); if (!cv || !comp.img) return;
  const L = compLayout(), im = comp.img, iw = im.naturalWidth, ih = im.naturalHeight;
  comp.tf = clampTf(L, iw, ih, comp.tf);
  const st = $('#compStage'), cw = Math.max(120, st.clientWidth || 300), asp = L.W / L.H;
  const w = Math.min(cw, Math.max(120, innerHeight * 0.42) * asp), h = w / asp, dpr = Math.min(2, devicePixelRatio || 1);
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); cv.style.width = w + 'px'; cv.style.height = h + 'px';
  const x = cv.getContext('2d'), pc = cv.width / L.W, k = Math.max(L.W / iw, L.H / ih) * comp.tf.zoom;
  x.fillStyle = '#000'; x.fillRect(0, 0, cv.width, cv.height);
  x.drawImage(im, (L.W / 2 + comp.tf.ox - (iw * k) / 2) * pc, (L.H / 2 + comp.tf.oy - (ih * k) / 2) * pc, iw * k * pc, ih * k * pc);
  x.save(); x.beginPath(); x.rect(0, 0, cv.width, cv.height);
  L.panels.forEach((p) => x.rect(p.x * pc, p.y * pc, p.w * pc, p.h * pc));
  x.fillStyle = 'rgba(0,0,0,.7)'; x.fill('evenodd'); x.restore();
  x.strokeStyle = 'rgba(255,255,255,.9)'; x.lineWidth = Math.max(1.5, dpr * 1.5); x.font = `700 ${Math.round(cv.width * 0.05)}px system-ui,sans-serif`; x.fillStyle = 'rgba(255,255,255,.85)';
  L.panels.forEach((p, i) => { x.strokeRect(p.x * pc, p.y * pc, p.w * pc, p.h * pc); x.fillText(String(i + 1), p.x * pc + 6, p.y * pc + Math.round(cv.width * 0.06)); });
}
async function compSetPhoto(file, slot) {
  try {
    const im = await loadImg(file);
    if (slot == null) { comp.img = im; comp.tf = { zoom: 1, ox: 0, oy: 0 }; } else comp.imgs[slot] = im;
    compPhoto();
  } catch (_) { toast('Не удалось открыть изображение'); }
}
async function compMulti(files) {
  const n = comp.tpl.panels.length;
  for (let i = 0; i < Math.min(n, files.length); i++) { try { comp.imgs[i] = await loadImg(files[i]); } catch (_) { /* пропускаем битый файл */ } }
  if (files.length > n) toast(`Взял первые ${n} фото из ${files.length}`);
  compPhoto();
}
function coverCrop(im, ratio) {
  const iw = im.naturalWidth, ih = im.naturalHeight; let sw = iw, sh = iw * ratio;
  if (sh > ih) { sh = ih; sw = ih / ratio; }
  return { sx: (iw - sw) / 2, sy: (ih - sh) / 2, sw, sh };
}
async function compCreate() {
  if (!compReady()) return;
  const t = comp.tpl, L = compLayout(), n = t.panels.length, gname = ($('#compName').value || t.name).trim().slice(0, 40) || t.name, gid = uid();
  $('#compOk').disabled = true; $('#compOk').textContent = 'Создаю…';
  try {
    for (let i = 0; i < n; i++) {
      const p = L.panels[i], im = comp.mode === 'one' ? comp.img : comp.imgs[i];
      let r = comp.mode === 'one' ? cropRect(L, im.naturalWidth, im.naturalHeight, comp.tf, p) : coverCrop(im, p.ratio);
      r = { sx: Math.max(0, r.sx), sy: Math.max(0, r.sy), sw: Math.min(im.naturalWidth - Math.max(0, r.sx), r.sw), sh: Math.min(im.naturalHeight - Math.max(0, r.sy), r.sh) };
      const sc = Math.min(1, MAXIMG / Math.max(r.sw, r.sh)), c = document.createElement('canvas');
      c.width = Math.max(8, Math.round(r.sw * sc)); c.height = Math.max(8, Math.round(r.sh * sc));
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = 'high';
      x.drawImage(im, r.sx, r.sy, r.sw, r.sh, 0, 0, c.width, c.height);
      const ts = Math.min(1, 180 / Math.max(c.width, c.height)), tc = document.createElement('canvas');
      tc.width = Math.round(c.width * ts); tc.height = Math.round(c.height * ts); tc.getContext('2d').drawImage(c, 0, 0, tc.width, tc.height);
      const id = uid(), cfg = { shape: 'square', w: p.wc, ratio: p.ratio, N: 0 };
      cfg.N = defaultN(cfg);
      const group = { id: gid, name: gname, tpl: t.id, W: L.W, i, n };
      const st = { ...defaults(), id, name: `${gname} · ${i + 1}/${n}`, named: true, created: Date.now(), cfg, imgData: c.toDataURL('image/jpeg', 0.9), view: 'image', group };
      const meta = { id, name: st.name, updated: Date.now() - i, thumb: tc.toDataURL('image/jpeg', 0.72), title: `${shapeTitle(cfg)} ${p.wc}×${p.hc} см`, step: 0, total: 0, colors: 0, hasResult: false, g: group };
      await store.putProject({ id, state: st }, meta);
    }
    $('#comp').hidden = true;
    await renderProjects(); toast(`Создано панелей: ${n}`);
    document.querySelector(`.gcard[data-gid="${gid}"]`)?.scrollIntoView({ block: 'center' });
  } catch (e) { console.error(e); toast('Не получилось создать композицию'); }
  $('#compOk').textContent = 'Создать'; $('#compOk').disabled = false;
}
function initComp() {
  $('#btnComp').addEventListener('click', compOpen);
  $('#compBack').addEventListener('click', () => { if (comp.step === 'set') { comp.step = 'tpl'; compRender(); } else $('#comp').hidden = true; });
  $('#compOk').addEventListener('click', compCreate);
  const body = $('#compBody');
  body.addEventListener('click', (e) => {
    const tp = e.target.closest('[data-tpl]');
    if (tp) { comp.tpl = tplById(tp.dataset.tpl); comp.W = comp.tpl.widths[1]; comp.mode = comp.tpl.mode; comp.step = 'set'; comp.img = null; comp.imgs = []; comp.name = ''; compRender(); return; }
    const w = e.target.closest('#compW button'); if (w) { comp.name = $('#compName').value; comp.W = +w.dataset.w; compRender(); return; }
    const m = e.target.closest('#compMode button'); if (m) { comp.name = $('#compName').value; comp.mode = m.dataset.m; compRender(); return; }
    if (e.target.closest('#compPick')) $('#compFile').click();
    if (e.target.closest('#compMulti')) $('#compFiles').click();
    const sl = e.target.closest('[data-slot]'); if (sl) { comp.slot = +sl.dataset.slot; $('#compFile').dataset.slot = sl.dataset.slot; $('#compFile').click(); }
  });
  body.addEventListener('change', (e) => {
    if (e.target.id === 'compFile') { const f = e.target.files[0], s = e.target.dataset.slot; e.target.value = ''; delete e.target.dataset.slot; if (f) compSetPhoto(f, s === undefined ? null : +s); }
    if (e.target.id === 'compFiles') { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) compMulti(fs); }
  });
  body.addEventListener('input', (e) => { if (e.target.id === 'compZoom') { comp.tf.zoom = +e.target.value; compDraw(); } });
  // перетаскивание и щипок по фото
  const ptr = new Map(); let pinch = 0;
  body.addEventListener('pointerdown', (e) => { const cv = e.target.closest('#compCanvas'); if (!cv) return; cv.setPointerCapture(e.pointerId); ptr.set(e.pointerId, [e.clientX, e.clientY]); pinch = 0; });
  body.addEventListener('pointermove', (e) => {
    if (!ptr.has(e.pointerId) || !comp.img) return;
    const cv = $('#compCanvas'), L = compLayout(), prev = ptr.get(e.pointerId), pcm = L.W / cv.getBoundingClientRect().width;
    ptr.set(e.pointerId, [e.clientX, e.clientY]);
    if (ptr.size === 1) { comp.tf.ox += (e.clientX - prev[0]) * pcm; comp.tf.oy += (e.clientY - prev[1]) * pcm; }
    else if (ptr.size === 2) { const [a, b] = [...ptr.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) comp.tf.zoom = Math.min(3, Math.max(1, comp.tf.zoom * (d / pinch))); pinch = d; const z = $('#compZoom'); if (z) z.value = comp.tf.zoom; }
    compDraw();
  });
  const end = (e) => { ptr.delete(e.pointerId); pinch = 0; };
  body.addEventListener('pointerup', end); body.addEventListener('pointercancel', end);
  body.addEventListener('wheel', (e) => { if (!e.target.closest('#compCanvas') || !comp.img) return; e.preventDefault(); comp.tf.zoom = Math.min(3, Math.max(1, comp.tf.zoom * (e.deltaY < 0 ? 1.06 : 0.94))); const z = $('#compZoom'); if (z) z.value = comp.tf.zoom; compDraw(); }, { passive: false });
  window.addEventListener('resize', () => { if (!$('#comp').hidden && comp.step === 'set' && comp.mode === 'one') compDraw(); });
}

async function goHome() {
  await flush();
  show('projects');
}
function renameCurrent() {
  const n = prompt('Название проекта', state.name || '');
  if (n && n.trim()) { state.name = n.trim().slice(0, 60); state.named = true; save(false); }
}

/* ───────────── геометрия (кэш) ───────────── */
const gcache = new Map();
function geomFor(cfg) {
  const key = `${cfg.shape}|${cfg.w}|${cfg.ratio}|${cfg.N}|${cfg.sig || ''}`;
  if (!gcache.has(key)) {
    if (gcache.size > 8) gcache.delete(gcache.keys().next().value);
    gcache.set(key, buildGeometry(cfg));
  }
  return gcache.get(key);
}
const geom = () => geomFor(state.cfg);
const sameCfg = (a, b) => a && b && a.shape === b.shape && a.w === b.w && a.ratio === b.ratio && a.N === b.N && (a.sig || '') === (b.sig || '');
const isMono = () => state.calc.k === 0;

/* ───────────── навигация ───────────── */
const VIEWS = ['canvas', 'image', 'calc', 'prep', 'stencil', 'build'];
let calcBusy = false;
const TIPS = {
  projects: [
    { sel: '#btnQuick', text: '<b>Быстрый старт.</b> Выберите фото: приложение само подберёт холст, кадрирование и нитки и сразу посчитает.' },
    { sel: '#btnNewProject', text: '<b>Новый проект</b> с полной настройкой: форма холста, размер, цвета ниток.' },
    { sel: '#exampleBox', text: '<b>Пример.</b> Готовый проект: посмотрите, как выглядят расчёт, подготовка и сборка.' },
    { sel: '#btnComp', text: '<b>Композиция.</b> Триптих, лесенка, галерея и другие наборы панелей: каждая панель получает свой холст и свою нитку, а одно фото можно разрезать на все.' },
    { sel: '#btnImport', text: '<b>Открыть файл проекта</b>, сохранённый раньше или присланный с другого устройства.' },
  ],
  canvas: [
    { sel: '#shapeGrid', text: '<b>Форма холста.</b> Нитки натягиваются между гвоздями по контуру этой формы.' },
    { sel: '#chipsW', text: '<b>Ширина в сантиметрах.</b> Чем больше холст, тем больше гвоздей и нитей, тем точнее картина.' },
    { sel: '#shapeGrid button[data-shape=custom]', text: '<b>Свой контур.</b> Нарисуйте любую форму пальцем или загрузите SVG: звезда, силуэт, буква, ваш логотип.' },
    { sel: '#nInfo', text: '<b>Гвозди.</b> Их число и шаг приложение считает само под ваш размер. Шаг важен для разметки.' },
    { sel: '#canvasPreview', text: '<b>Схема холста</b> с секторами A, B, C, D. Нумерация гвоздей начинается с нуля.' },
  ],
  image: [
    { sel: '#btnPick', text: '<b>Выберите фото.</b> Лучше всего подходят контрастные снимки с чётким лицом или предметом.' },
    { sel: '#edCanvas', text: '<b>Кадрирование.</b> Двигайте фото пальцем, масштаб меняйте двумя пальцами. Контур показывает границу холста.' },
    { sel: '#btnFramePortrait', text: '<b>Портрет.</b> Автоматически берёт крупным планом лицо.' },
    { sel: '#btnBg', text: '<b>Убрать фон.</b> Фон станет белым, и нитки на него не пойдут.' },
    { sel: '#btnCut', text: '<b>Уточнить пальцем.</b> Откроется окно: зелёным отметьте, что оставить, красным, что убрать. Мазки можно делать грубо, границу приложение найдёт само.' },
    { sel: '#btnBrush', text: '<b>Важная зона.</b> Закрасьте пальцем глаза и лицо: там нитки лягут плотнее.' },
    { sel: '#sZoom', text: '<b>Масштаб</b> точнее, чем жест: подвиньте, чтобы убрать лишнее по краям.' },
  ],
  calc: [
    { sel: '#chipsThreads', text: '<b>Нитки.</b> Одна чёрная нить или 3–4 цвета. С цветами нужно больше времени и метров.' },
    { sel: '#chipsDens', text: '<b>Плотность.</b> «Авто» подходит почти всегда. Гуще: темнее и детальнее, но больше ниток и времени. Реже: быстрее и светлее. Приложение само не даёт выйти за разумные пределы.' },
    { sel: '#chipsBase', text: '<b>Основа.</b> Цвет доски под нитками. «Авто» подберёт лучший, можно сравнить разные.' },
    { sel: '#btnCalc', text: '<b>Рассчитать.</b> Для большого холста с цветом расчёт может занять до минуты.' },
    { sel: '#prevRow', text: '<b>Как проявляется картина.</b> Двигайте ползунок или нажмите ▶: видно, как нитки складываются в изображение.' },
    { sel: '#btnCompare', text: '<b>Сравнить с оригиналом.</b> Переключает результат и исходное фото.' },
    { sel: '#calcStats', text: '<b>Итоги.</b> Число нитей, метры ниток и время сборки посчитаны автоматически.' },
  ],
  prep: [
    { sel: '#prepBuy', text: '<b>Что купить.</b> Список составлен именно для вашей картины, вместе с метражом каждого цвета.' },
    { sel: '#prepSteps', text: '<b>Подготовка холста</b> по порядку: основа, краска, гвозди, нитки.' },
    { sel: '#prepJoin', text: '<b>Соединение ниток.</b> Если нитка кончилась, её соединяют у гвоздя, а не посреди картины.' },
  ],
  stencil: [
    { sel: '#paperSeg', text: '<b>Размер листа.</b> Для большого холста трафарет печатается на нескольких листах.' },
    { sel: '#btnStencilPdf', text: '<b>Скачайте PDF и печатайте в масштабе 100 %.</b> Каждый лист проверяется линейкой 10 см.' },
    { sel: '#sheetsPrinted', text: '<b>Отмечайте напечатанные листы.</b> Они закрасятся на схеме.' },
    { sel: '#stencilMap', text: '<b>Схема листов.</b> Рамки — листы, точки — гвозди. Листы совмещаются по крестикам.' },
  ],
  build: [
    { sel: '#standBoard', text: '<b>Стенд.</b> Жирная линия — текущая нить. Двумя пальцами увеличивайте, одним двигайте.' },
    { sel: '.stmove', text: '<b>Шаг.</b> Слева гвоздь, откуда нитка идёт, справа — куда. Натянули — нажмите стрелку вправо.' },
    { sel: '#btnPrev', text: '<b>Шаг назад.</b> Если ошиблись, вернитесь на одну нить.' },
    { sel: '#zTo', text: '<b>К гвоздю.</b> Приближает картину к нужному гвоздю: удобно на большом холсте.' },
    { sel: '.tempo', text: '<b>Автоматический такт.</b> Нажмите ▶, и шаги будут сменяться сами. Кнопка «с» настраивает секунды на шаг, голос и сигнал.' },
    { sel: '#btnLost', text: '<b>Нитка порвалась?</b> Укажите гвоздь, и приложение покажет, откуда и куда она шла.' },
    { sel: '#btnMore', text: '<b>Меню.</b> Время и темп, отметки шагов, переход к шагу, сохранение проекта.' },
  ],
};
function tipsFor(name, force) {
  if (tourActive() || (!force && (calcBusy || !$('#sheet').hidden))) return;
  const st = TIPS[name]; if (st) runTour('v-' + name, st, force);
}
const VIEW_NAMES = { image: 'картинка', calc: 'расчёт', prep: 'подготовка', stencil: 'трафареты', build: 'сборка' };
function updateFab(name) {
  const i = VIEWS.indexOf(name), f = $('#fabNext');
  const nx = i >= 0 && i < VIEWS.length - 1 ? VIEWS[i + 1] : null;
  f.hidden = !nx || name === 'build';
  if (nx) { f.dataset.go = nx; f.title = 'Дальше: ' + VIEW_NAMES[nx]; f.setAttribute('aria-label', f.title); }
}
// страница не «резинится» за края: нельзя оттянуть выше верха и ниже низа
document.addEventListener('touchstart', (e) => { _ty = e.touches.length === 1 ? e.touches[0].clientY : null; }, { passive: true });
document.addEventListener('touchmove', (e) => {
  if (_ty == null || e.touches.length !== 1 || e.defaultPrevented) return;
  const dy = e.touches[0].clientY - _ty;
  for (let el = e.target; el && el !== document.body; el = el.parentElement) {
    if (el.tagName === 'INPUT' && el.type === 'range') return;
    const o = getComputedStyle(el).overflowY;
    if ((o === 'auto' || o === 'scroll') && el.scrollHeight > el.clientHeight + 1) {
      if ((dy > 0 && el.scrollTop <= 0) || (dy < 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 1)) { if (e.cancelable) e.preventDefault(); }
      return;
    }
  }
  const se = document.scrollingElement, top = se.scrollTop <= 0, bot = se.scrollTop + innerHeight >= se.scrollHeight - 1;
  if (((dy > 0 && top) || (dy < 0 && bot)) && e.cancelable) e.preventDefault();
}, { passive: false });
let _ty = null;
function show(name) {
  if (name === 'build' && !state.result) { toast('Сначала рассчитайте нитки'); name = 'calc'; }
  const home = name === 'projects', stand = name === 'build';
  if (!home) state.view = name;
  document.body.classList.toggle('v-projects', home);
  document.body.classList.toggle('in-stand', stand);
  $$('.view').forEach((v) => v.classList.toggle('on', v.id === 'v-' + name));
  $$('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.view === name));
  $('#stand').hidden = !stand;
  updateFab(name);
  if (!stand) closeCatch(true);
  window.scrollTo({ top: 0 });
  updateHeader();
  if (home) renderProjects();
  if (name === 'canvas') updateCanvasView();
  if (name === 'image') updateImageView();
  if (name === 'calc') updateCalcView();
  if (name === 'prep') updatePrepView();
  if (name === 'stencil') updateStencilView();
  if (stand) updateBuildView(true);
  wakeLock(stand || calcBusy);
  if (!home) save(false);
  if (!stand && autoOn) autoStop();
  endTour(); setTimeout(() => { if ((state.view === name || home) && !document.hidden) tipsFor(name); }, 600);
}
$('#nav').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) show(b.dataset.view); });
document.addEventListener('click', (e) => { const b = e.target.closest('[data-go]'); if (b) show(b.dataset.go); });

let lock = null;
async function wakeLock(on) {
  try {
    if (on && 'wakeLock' in navigator && !lock) {
      lock = await navigator.wakeLock.request('screen');
      lock.addEventListener('release', () => { lock = null; });
    } else if (!on && lock) { await lock.release(); lock = null; }
  } catch (_) { /* не критично */ }
}

/* ───────────── 1. холст ───────────── */
function shapeIcon(shape) {
  if (shape === 'custom') return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 17c2-8 5-11 8-9s2 8 5 7 3-6 3-9" stroke-dasharray="0.1 3.2"/><path d="M15.5 4.5l4 4L9 19l-5 1 1-5z"/></svg>';
  const o = outline({ shape, w: 10, ratio: 1, N: 48 });
  const pts = [];
  o.chains.forEach((ch, i) => ch.forEach((p, j) => { if (i === 0 || j > 0) pts.push(p); }));
  const m = Math.max(o.W, o.H) * 0.58;
  const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(2) + ' ' + p[1].toFixed(2)).join('') + 'Z';
  return `<svg viewBox="${-m} ${-m} ${2 * m} ${2 * m}" fill="none" stroke="currentColor" stroke-width="${m * 0.09}" stroke-linejoin="round"><path d="${d}"/></svg>`;
}

function buildShapeGrid() {
  $('#shapeGrid').innerHTML = Object.entries(SHAPES)
    .map(([k, s]) => `<button data-shape="${k}" aria-label="${s.name}">${shapeIcon(k)}<span>${s.name}</span></button>`).join('');
  $('#chipsW').innerHTML = [20, 30, 40, 50, 60, 80, 100].map((v) => `<button data-w="${v}">${v}</button>`).join('');
  $('#chipsRatio').innerHTML = [0.5, 0.67, 0.75, 1, 1.25, 1.5, 2].map((v) => `<button data-r="${v}">${v}</button>`).join('');
}

/** Число гвоздей всегда считается автоматически по стандартному шагу. */
function applyCfg(patch) {
  const next = { ...state.cfg, ...patch };
  next.w = clamp(Number(next.w) || state.cfg.w, 10, 200);
  next.ratio = clamp(Number(next.ratio) || state.cfg.ratio, 0.2, 7);
  next.N = defaultN(next);
  state.cfg = next;
  save();
  updateCanvasView();
}

const BOARD_CHOICES = [[1, 1], [2, 1], [1, 2], [2, 2], [3, 1], [1, 3], [3, 2], [2, 3], [3, 3]];
const boardsFor = (g) => boardsOf(g, state.boards, BOARD_MARGIN_CM);
function boardsText(bd) {
  return bd.multi
    ? `Основа ${bd.BW.toFixed(0)} × ${bd.BH.toFixed(0)} см собирается из ${bd.count} досок ${bd.cols} × ${bd.rows} по ${bd.bw.toFixed(0)} × ${bd.bh.toFixed(0)} см. Трафареты и список досок будут для каждой доски отдельно.`
    : `Основа ${bd.BW.toFixed(0)} × ${bd.BH.toFixed(0)} см: одна доска или лист фанеры.`;
}
function canvasSvg(g) {
  const m = Math.max(g.W, g.H), pad = m * 0.16;
  const vb = `${-g.W / 2 - pad} ${-g.H / 2 - pad} ${g.W + 2 * pad} ${g.H + 2 * pad}`;
  const pts = g.poly.map((p) => p[0].toFixed(2) + ',' + p[1].toFixed(2)).join(' ');
  const nr = Math.min(m * 0.006, g.pitch * 0.16), q = g.N / 4;
  let dots = '';
  g.nails.forEach((n, i) => {
    dots += `<circle cx="${n.x.toFixed(2)}" cy="${n.y.toFixed(2)}" r="${(i % q === 0 ? nr * 2.2 : nr).toFixed(2)}" fill="#fff"/>`;
  });
  const n0 = g.nails[0];
  const zero = `<text x="${(n0.x + n0.nx * m * 0.035).toFixed(2)}" y="${(n0.y + n0.ny * m * 0.035).toFixed(2)}" font-size="${(m * 0.032).toFixed(2)}" text-anchor="middle" dominant-baseline="central" fill="#8d8d8d" font-family="system-ui,sans-serif">0</text>`;
  const letters = sectorMarks(g, m * 0.075).map((s) =>
    `<text x="${s.x.toFixed(2)}" y="${s.y.toFixed(2)}" font-size="${(m * 0.07).toFixed(2)}" font-weight="700" text-anchor="middle" dominant-baseline="central" fill="#fff" font-family="system-ui,sans-serif">${s.letter}</text>`).join('');
  const bd = boardsFor(g); let seams = '';
  if (bd.multi) {
    seams += `<rect x="${-bd.BW / 2}" y="${-bd.BH / 2}" width="${bd.BW}" height="${bd.BH}" fill="none" stroke="#6a6a70" stroke-width="1" vector-effect="non-scaling-stroke"/>`;
    for (let i = 1; i < bd.cols; i++) seams += `<line x1="${-bd.BW / 2 + i * bd.bw}" y1="${-bd.BH / 2}" x2="${-bd.BW / 2 + i * bd.bw}" y2="${bd.BH / 2}" stroke="#ffd60a" stroke-width="1.3" stroke-dasharray="6 5" vector-effect="non-scaling-stroke"/>`;
    for (let j = 1; j < bd.rows; j++) seams += `<line x1="${-bd.BW / 2}" y1="${-bd.BH / 2 + j * bd.bh}" x2="${bd.BW / 2}" y2="${-bd.BH / 2 + j * bd.bh}" stroke="#ffd60a" stroke-width="1.3" stroke-dasharray="6 5" vector-effect="non-scaling-stroke"/>`;
    bd.list.forEach((b) => { seams += `<text x="${(b.x0 + b.w / 2).toFixed(1)}" y="${(b.y0 + b.h / 2).toFixed(1)}" font-size="${(m * 0.06).toFixed(1)}" fill="#ffd60a" fill-opacity=".55" text-anchor="middle" dominant-baseline="central" font-family="system-ui,sans-serif">Д${b.n}</text>`; });
  }
  const vb2 = bd.multi ? `${-bd.BW / 2 - pad * 0.4} ${-bd.BH / 2 - pad * 0.4} ${bd.BW + pad * 0.8} ${bd.BH + pad * 0.8}` : vb;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb2}">${seams}<polygon points="${pts}" fill="#161616" fill-opacity="${bd.multi ? 0.6 : 1}" stroke="#555" stroke-width="1" vector-effect="non-scaling-stroke"/>${dots}${zero}${letters}</svg>`;
}

function updateCanvasView() {
  const c = state.cfg, sp = SHAPES[c.shape];
  $$('#shapeGrid button').forEach((b) => b.classList.toggle('on', b.dataset.shape === c.shape));
  $$('#chipsW button').forEach((b) => b.classList.toggle('on', +b.dataset.w === c.w));
  $$('#chipsRatio button').forEach((b) => b.classList.toggle('on', Math.abs(+b.dataset.r - c.ratio) < 0.005));
  if (document.activeElement !== $('#inW')) $('#inW').value = c.w;
  $('#rowRatio').hidden = !sp.ratio;
  if (document.activeElement !== $('#inRatio')) $('#inRatio').value = c.ratio;
  const g = geom();
  $('#nInfo').textContent = `Шаг гвоздей подбирается под ваш холст: ${(g.pitch * 10).toFixed(1)} мм, всего ${c.N} гвоздей, по ${c.N / 4} в секторе. Нужны ${NAIL.text}.`;
  $('#canvasPreview').innerHTML = canvasSvg(g);
  const bds = boardsFor(g), sel = state.boards.auto ? 'auto' : `${state.boards.cols}x${state.boards.rows}`;
  $$('#chipsBoards button').forEach((b) => b.classList.toggle('on', b.dataset.b === sel));
  $('#boardsInfo').textContent = boardsText(bds);
  $('#canvasInfo').textContent = `${shapeTitle(c)} ${g.W.toFixed(1)} × ${g.H.toFixed(1)} см · периметр ${g.perimeter.toFixed(0)} см · гвоздь A0 — ${sp.start}`;
}

/* — свой контур: рисунок пальцем или SVG — */
const dr = { pts: [], down: false, res: null };
function drDraw() {
  const cv = $('#drCanvas'), x = cv.getContext('2d'), W = cv.width;
  x.clearRect(0, 0, W, W);
  x.strokeStyle = 'rgba(255,255,255,.07)'; x.lineWidth = 2;
  for (let i = 1; i < 4; i++) { x.beginPath(); x.moveTo((W * i) / 4, 0); x.lineTo((W * i) / 4, W); x.moveTo(0, (W * i) / 4); x.lineTo(W, (W * i) / 4); x.stroke(); }
  const path = (P, close) => { x.beginPath(); P.forEach((p, i) => (i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]))); if (close) x.closePath(); };
  if (dr.res) {
    const s = W * 0.8;
    path(dr.res.pts.map((p) => [W / 2 + p[0] * s, W / 2 + p[1] * s]), true);
    x.fillStyle = 'rgba(255,255,255,.08)'; x.fill();
    x.strokeStyle = '#fff'; x.lineWidth = 4; x.lineJoin = 'round'; x.stroke();
    const t = dr.res.pts[0]; x.fillStyle = '#fff'; x.beginPath(); x.arc(W / 2 + t[0] * s, W / 2 + t[1] * s, 8, 0, 7); x.fill();
  } else if (dr.pts.length) {
    path(dr.pts, false); x.strokeStyle = 'rgba(255,255,255,.9)'; x.lineWidth = 4; x.lineCap = 'round'; x.lineJoin = 'round'; x.stroke();
  }
}
function drFinish(raw) {
  const r = normalizePts(raw);
  dr.res = r; $('#drOk').disabled = !r;
  $('#drHint').textContent = r ? 'Контур готов. Точка вверху — гвоздь A0. Не нравится — сотрите и нарисуйте заново.' : 'Контур слишком маленький или плоский. Нарисуйте крупнее.';
  drDraw();
}
function svgToPts(text) {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const els = [...doc.querySelectorAll('path,polygon,polyline,circle,ellipse,rect')];
  if (!els.length) return null;
  const holder = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  holder.setAttribute('style', 'position:absolute;width:0;height:0;visibility:hidden');
  document.body.appendChild(holder);
  try {
    let best = null, bl = 0;
    for (const e of els) {
      const c = document.importNode(e, true); holder.appendChild(c);
      let L = 0; try { L = c.getTotalLength(); } catch (_) { L = 0; }
      if (L > bl) { bl = L; best = c; }
    }
    if (!best || bl <= 0) return null;
    const n = 600, out = [];
    for (let i = 0; i < n; i++) { const p = best.getPointAtLength((bl * i) / n); out.push([p.x, p.y]); }
    return out;
  } finally { holder.remove(); }
}
function openDrawer() {
  dr.pts = []; dr.res = state.cfg.shape === 'custom' && state.cfg.pts ? { pts: state.cfg.pts, sig: state.cfg.sig } : null;
  $('#drOk').disabled = !dr.res; $('#drawer').hidden = false; drDraw();
}
function initDrawer() {
  const cv = $('#drCanvas');
  const pos = (e) => { const r = cv.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * cv.width, ((e.clientY - r.top) / r.height) * cv.height]; };
  cv.addEventListener('pointerdown', (e) => { e.preventDefault(); cv.setPointerCapture(e.pointerId); dr.down = true; dr.res = null; $('#drOk').disabled = true; dr.pts = [pos(e)]; drDraw(); });
  cv.addEventListener('pointermove', (e) => { if (!dr.down) return; dr.pts.push(pos(e)); drDraw(); });
  const up = () => { if (!dr.down) return; dr.down = false; drFinish(dr.pts); };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  $('#drClear').addEventListener('click', () => { dr.pts = []; dr.res = null; $('#drOk').disabled = true; $('#drHint').textContent = 'Нарисуйте контур одним движением пальца или мыши. Линия замкнётся и сгладится сама.'; drDraw(); });
  $('#drClose').addEventListener('click', () => { $('#drawer').hidden = true; });
  $('#drSvg').addEventListener('click', () => $('#drFile').click());
  $('#drFile').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try { const raw = svgToPts(await f.text()); if (!raw) throw new Error(); dr.pts = []; drFinish(raw); }
    catch (_) { toast('В файле не нашлось подходящего контура. Нужен SVG с path, polygon, circle или rect.'); }
  });
  $('#drOk').addEventListener('click', () => {
    if (!dr.res) return;
    $('#drawer').hidden = true;
    applyCfg({ shape: 'custom', ratio: 1, pts: dr.res.pts, sig: dr.res.sig });
  });
}
function initCanvasView() {
  initDrawer();
  buildShapeGrid();
  $('#chipsBoards').innerHTML = `<button data-b="auto">Авто</button>` + BOARD_CHOICES.map(([c, r]) => `<button data-b="${c}x${r}">${c === 1 && r === 1 ? '1 доска' : c + ' × ' + r}</button>`).join('');
  $('#chipsBoards').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    state.boards = b.dataset.b === 'auto' ? { auto: true, cols: 1, rows: 1 } : { auto: false, cols: +b.dataset.b.split('x')[0], rows: +b.dataset.b.split('x')[1] };
    save(); updateCanvasView();
  });
  $('#shapeGrid').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.shape === 'custom') { openDrawer(); return; }
    applyCfg({ shape: b.dataset.shape, ratio: SHAPES[b.dataset.shape].ratio ? state.cfg.ratio : 1, pts: undefined, sig: undefined });
  });
  $('#chipsW').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) applyCfg({ w: +b.dataset.w }); });
  $('#chipsRatio').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) applyCfg({ ratio: +b.dataset.r }); });
  $('#inW').addEventListener('input', (e) => { const v = parseFloat(e.target.value); if (v >= 10 && v <= 200) applyCfg({ w: v }); });
  $('#inW').addEventListener('change', () => updateCanvasView());
  $('#inRatio').addEventListener('input', (e) => { const v = parseFloat(e.target.value); if (v >= 0.2 && v <= 7) applyCfg({ ratio: v }); });
  $('#inRatio').addEventListener('change', () => updateCanvasView());
}

/* ───────────── 2. картинка ───────────── */
/* ───────────── 2. картинка ───────────── */
const MAXIMG = 1400;

/** Грубо находит предмет на фото: всё, что заметно отличается от цвета краёв кадра. */
function detectSubject(im) {
  const iw = im.naturalWidth, ih = im.naturalHeight, s = 96 / Math.max(iw, ih);
  const w = Math.max(8, Math.round(iw * s)), h = Math.max(8, Math.round(ih * s));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(im, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data;
  const med = (arr) => arr.sort((a, b) => a - b)[arr.length >> 1];
  const br = [], bg = [], bb = [];
  const edge = (px, py) => { const i = (py * w + px) * 4; br.push(d[i]); bg.push(d[i + 1]); bb.push(d[i + 2]); };
  for (let i = 0; i < w; i++) { edge(i, 0); edge(i, 1); edge(i, h - 1); edge(i, h - 2); }
  for (let j = 0; j < h; j++) { edge(0, j); edge(1, j); edge(w - 1, j); edge(w - 2, j); }
  const all = [[], [], []];
  for (let i = 0; i < w * h; i += 3) { all[0].push(d[i * 4]); all[1].push(d[i * 4 + 1]); all[2].push(d[i * 4 + 2]); }
  const whole = { x0: 0, y0: 0, x1: iw, y1: ih, whole: true };
  const first = (arr, th) => { for (let i = 0; i < arr.length; i++) if (arr[i] >= th) return i; return 0; };
  const last = (arr, th) => { for (let i = arr.length - 1; i >= 0; i--) if (arr[i] >= th) return i; return arr.length - 1; };
  // фон — цвет рамки кадра или самый частый цвет на всём снимке (если вокруг предмета ореол)
  for (const [R, G, B] of [[med(br), med(bg), med(bb)], [med(all[0]), med(all[1]), med(all[2])]]) {
    const mk = new Uint8Array(w * h); let cnt = 0;
    for (let i = 0; i < w * h; i++) {
      const df = (Math.abs(d[i * 4] - R) + Math.abs(d[i * 4 + 1] - G) + Math.abs(d[i * 4 + 2] - B)) / 765;
      if (df > 0.16) { mk[i] = 1; cnt++; }
    }
    if (cnt > w * h * 0.8 || cnt < w * h * 0.02) continue;
    const col = new Uint16Array(w), row = new Uint16Array(h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (mk[j * w + i]) { col[i]++; row[j]++; }
    const tc = Math.max(2, h * 0.04), tr = Math.max(2, w * 0.04);
    const x0 = first(col, tc), x1 = last(col, tc) + 1, y0 = first(row, tr), y1 = last(row, tr) + 1;
    if ((x1 - x0) * (y1 - y0) > w * h * 0.8 || x1 - x0 < 4 || y1 - y0 < 4) continue;
    return { x0: x0 / s, y0: y0 / s, x1: Math.min(iw, x1 / s), y1: Math.min(ih, y1 / s), whole: false };
  }
  return whole;
}

async function setImage(dataURL) {
  const im = new Image();
  im.src = dataURL;
  await im.decode();
  img = im;
  try { subj = detectSubject(im); } catch (_) { subj = null; }
}

async function loadFile(file) {
  if (!file) return;
  try {
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.src = url;
    await im.decode();
    const m = Math.max(im.naturalWidth, im.naturalHeight), s = Math.min(1, MAXIMG / m);
    const c = document.createElement('canvas');
    c.width = Math.round(im.naturalWidth * s); c.height = Math.round(im.naturalHeight * s);
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.imageSmoothingQuality = 'high';
    x.drawImage(im, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url);
    state.imgData = c.toDataURL('image/jpeg', 0.9);
    await setImage(state.imgData);
    state.tf = { ox: 0, oy: 0, zoom: 1, rot: 0, flip: false };
    state.adj = { b: 0, c: 1, g: 1, sh: 1.2, sat: 1.15, inv: false };
    state.result = null; state.step = 0; planCache = null; state.focus = null; state.bg = { on: false, sens: 0.5, strokes: [] }; state.stats = { sec: 0, done: 0 }; state.marks = []; state.printed = {};
    if (!state.named) {
      const stem = (file.name || '').replace(/\.[^.]+$/, '').trim();
      if (stem && !/^(image|img|photo|IMG_?\d*)$/i.test(stem)) state.name = stem.slice(0, 40);
    }
    // сразу подбираем кадр: если предмет вытянут, берём его целиком
    autoFrame('all', true);
    save();
    updateImageView();
  } catch (err) {
    toast('Не удалось открыть изображение. Попробуйте JPG или PNG.');
  }
}

/** Кадр под холст: 'all' — весь предмет, 'portrait' — верхняя часть (лицо и плечи) крупно. */
function autoFrame(mode, silent) {
  if (!img) return;
  const g = geom(), sj = subj || { x0: 0, y0: 0, x1: img.naturalWidth, y1: img.naturalHeight };
  const iw = img.naturalWidth, ih = img.naturalHeight;
  let { x0, y0, x1, y1 } = sj;
  const bw = x1 - x0, bh = y1 - y0, aspect = bh / bw;
  if (mode === 'portrait') {
    const part = aspect > 2.1 ? 0.3 : aspect > 1.35 ? 0.46 : 1;
    y1 = y0 + bh * part;
  }
  if (sj.whole !== false && mode === 'all') { // предмет не найден: фото заполняет холст целиком
    state.tf = { ox: 0, oy: 0, zoom: 1, rot: 0, flip: false };
    if (!silent) { save(); updateImageView(); }
    return;
  }
  const rw = x1 - x0, rh = y1 - y0, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const rect = /square/.test(state.cfg.shape) || (state.cfg.shape === 'circle' && false);
  let s;
  if (rect) s = Math.min(g.W / rw, g.H / rh) * 0.98;
  else s = (Math.min(g.W, g.H) / Math.hypot(rw, rh)) * (state.cfg.shape === 'heart' ? 0.85 : 1.08);
  const s0 = Math.max(g.W / iw, g.H / ih);
  const zoom = clamp(s / s0, 1, 10); // не меньше 1: фото всегда закрывает холст без белых полос
  s = s0 * zoom;
  const mx = Math.max(0, (iw * s - g.W) / 2), my = Math.max(0, (ih * s - g.H) / 2);
  state.tf = { ox: clamp(-(cx - iw / 2) * s, -mx, mx), oy: clamp(-(cy - ih / 2) * s, -my, my), zoom, rot: 0, flip: false };
  if (!silent) { save(); updateImageView(); }
}

/* ───── убирание фона: цвет фона берём по краям кадра, затем отсекаем всё, что на него похоже ───── */
let bgCache = { key: null, mask: null, cover: 0 };
function bgGrid(im) {
  const iw = im.naturalWidth, ih = im.naturalHeight, sc = Math.min(1, 150 / Math.max(iw, ih));
  return { w: Math.max(16, Math.round(iw * sc)), h: Math.max(16, Math.round(ih * sc)) };
}
/** Мазки (в клетках сетки сегментации) -> карта 1/2 */
function seedsFrom(strokes, w, h) {
  if (!strokes || !strokes.length) return null;
  const s = new Uint8Array(w * h);
  for (const st of strokes) {
    const r = Math.max(1, st.r), r2 = r * r, v = st.t === 'k' ? 1 : 2;
    const pts = st.p, put = (cx, cy) => {
      for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(h - 1, Math.ceil(cy + r)); y++)
        for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(w - 1, Math.ceil(cx + r)); x++)
          if ((x - cx) ** 2 + (y - cy) ** 2 <= r2) s[y * w + x] = v;
    };
    for (let i = 0; i < pts.length; i += 2) {
      put(pts[i], pts[i + 1]);
      if (i >= 2) { const dx = pts[i] - pts[i - 2], dy = pts[i + 1] - pts[i - 1], n = Math.ceil(Math.hypot(dx, dy)); for (let k = 1; k < n; k++) put(pts[i - 2] + (dx * k) / n, pts[i - 1] + (dy * k) / n); }
    }
  }
  return s;
}
function segmentBg(im, sens, strokes) {
  const { w, h } = bgGrid(im);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(im, 0, 0, w, h);
  const r = segment(x.getImageData(0, 0, w, h).data, w, h, sens, seedsFrom(strokes, w, h));
  const out = document.createElement('canvas'); out.width = w; out.height = h;
  const ox = out.getContext('2d'), id = ox.createImageData(w, h);
  for (let p = 0; p < w * h; p++) id.data[p * 4 + 3] = Math.round(r.mask[p] * 255);
  ox.putImageData(id, 0, 0);
  return { mask: out, cover: r.cover };
}
/* — окно «Вырезка фона»: мазки «оставить» и «убрать», границу ищет сегментация — */
const cut = { tool: 'k', strokes: [], cur: null, base: null, mask: null, timer: 0, W: 0, H: 0, s: 1, grid: null };
function cutRender() {
  const cv = $('#cutCanvas'), x = cv.getContext('2d');
  x.clearRect(0, 0, cv.width, cv.height);
  x.drawImage(img, 0, 0, cv.width, cv.height);
  if (cut.mask) {
    const m = cut.mask, o = document.createElement('canvas'); o.width = m.w; o.height = m.h;
    const ox = o.getContext('2d'), id = ox.createImageData(m.w, m.h);
    for (let p = 0; p < m.w * m.h; p++) { id.data[p * 4] = 20; id.data[p * 4 + 1] = 20; id.data[p * 4 + 2] = 28; id.data[p * 4 + 3] = Math.round((1 - m.v[p]) * 215); }
    ox.putImageData(id, 0, 0); x.imageSmoothingQuality = 'high'; x.drawImage(o, 0, 0, cv.width, cv.height);
  }
  const k = cv.width / cut.grid.w;
  x.lineCap = 'round'; x.lineJoin = 'round';
  for (const st of (cut.cur ? [cut.cur] : [])) { // готовые мазки не показываем: видно только результат
    x.strokeStyle = st.t === 'k' ? 'rgba(60,220,110,.55)' : 'rgba(255,70,80,.55)';
    x.lineWidth = Math.max(2, st.r * 2 * k); x.beginPath();
    for (let i = 0; i < st.p.length; i += 2) (i ? x.lineTo(st.p[i] * k, st.p[i + 1] * k) : x.moveTo(st.p[i] * k, st.p[i + 1] * k));
    if (st.p.length === 2) x.lineTo(st.p[0] * k + 0.1, st.p[1] * k);
    x.stroke();
  }
}
function cutRecalc() {
  clearTimeout(cut.timer);
  $('#cutBusy').hidden = false;
  cut.timer = setTimeout(() => {
    const r = segmentBg(img, state.bg.sens, cut.strokes), m = r.mask.getContext('2d').getImageData(0, 0, r.mask.width, r.mask.height).data;
    const v = new Float32Array(r.mask.width * r.mask.height); for (let p = 0; p < v.length; p++) v[p] = m[p * 4 + 3] / 255;
    cut.mask = { w: r.mask.width, h: r.mask.height, v, cover: r.cover };
    $('#cutBusy').hidden = true; cutRender();
    $('#cutHint').textContent = r.cover < 0.03 || r.cover > 0.97 ? 'Пока не получилось отделить: отметьте зелёным предмет, красным фон.' : 'Оставлено ' + Math.round(r.cover * 100) + ' % кадра. Затемнённое уйдёт. Проведите зелёным по тому, что нужно оставить, красным по лишнему: мазок исчезнет, останется результат.';
  }, 120);
}
function cutLayout() {
  const st = $('#cutStage'), g = cut.grid, sc = Math.min(st.clientWidth / img.naturalWidth, st.clientHeight / img.naturalHeight);
  const cv = $('#cutCanvas');
  cv.width = Math.max(50, Math.round(img.naturalWidth * sc * devicePixelRatio)); cv.height = Math.max(50, Math.round(img.naturalHeight * sc * devicePixelRatio));
  cv.style.width = img.naturalWidth * sc + 'px'; cv.style.height = img.naturalHeight * sc + 'px';
  cut.s = g.w / (img.naturalWidth * sc); // клеток сетки на один css-пиксель
  cutRender();
}
function openCutter() {
  if (!img) return;
  cut.grid = bgGrid(img); cut.strokes = JSON.parse(JSON.stringify((state.bg && state.bg.strokes) || [])); cut.mask = null; cut.cur = null;
  $('#cutter').hidden = false; cutLayout(); cutRecalc();
}
function initCutter() {
  const cv = $('#cutCanvas');
  const setTool = (t) => { cut.tool = t; $('#cutKeep').classList.toggle('on', t === 'k'); $('#cutDrop').classList.toggle('on', t === 'd'); $('#cutKeep').setAttribute('aria-pressed', t === 'k'); $('#cutDrop').setAttribute('aria-pressed', t === 'd'); };
  $('#cutKeep').addEventListener('click', () => setTool('k')); $('#cutDrop').addEventListener('click', () => setTool('d'));
  const pos = (e) => { const r = cv.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * cut.grid.w, ((e.clientY - r.top) / r.height) * cut.grid.h]; };
  const radius = () => (+$('#cutSize').value / 2) * cut.s;
  cv.addEventListener('pointerdown', (e) => { e.preventDefault(); cv.setPointerCapture(e.pointerId); const p = pos(e); cut.cur = { t: cut.tool, r: radius(), p: [p[0], p[1]] }; cutRender(); });
  cv.addEventListener('pointermove', (e) => { if (!cut.cur) return; const p = pos(e), q = cut.cur.p; if (Math.hypot(p[0] - q[q.length - 2], p[1] - q[q.length - 1]) < 0.4) return; q.push(p[0], p[1]); cutRender(); });
  const up = () => {
    if (!cut.cur) return;
    cut.cur.p = cut.cur.p.map((v) => Math.round(v * 10) / 10); cut.cur.r = Math.round(cut.cur.r * 10) / 10;
    cut.strokes.push(cut.cur); cut.cur = null; cutRender(); cutRecalc();
  };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  $('#cutUndo').addEventListener('click', () => { cut.strokes.pop(); cutRender(); cutRecalc(); });
  $('#cutClear').addEventListener('click', () => { cut.strokes = []; cutRender(); cutRecalc(); });
  $('#cutClose').addEventListener('click', () => { clearTimeout(cut.timer); $('#cutter').hidden = true; });
  $('#cutOk').addEventListener('click', () => {
    clearTimeout(cut.timer); $('#cutter').hidden = true;
    state.bg = { ...state.bg, on: true, strokes: cut.strokes }; save(); updateImageView();
    if (!bgMaskFor()) toast('Фон не удалось отделить. Попробуйте отметить предмет и фон мазками.');
  });
  window.addEventListener('resize', () => { if (!$('#cutter').hidden) cutLayout(); });
}
function bgMaskFor() {
  const b = state.bg;
  if (!b || !b.on || !img) return null;
  const key = `${state.imgData ? state.imgData.length : 0}|${b.sens}|${JSON.stringify(b.strokes || [])}`;
  if (bgCache.key !== key) { const r = segmentBg(img, b.sens, b.strokes); bgCache = { key, mask: r.mask, cover: r.cover }; }
  return bgCache.cover > 0.03 && bgCache.cover < 0.97 ? bgCache.mask : null;
}

/* ───── выделение важной зоны (глаза, лицо): сетка в долях холста ───── */
const FW = 80;
let focusCache = { key: null, arr: null, w: 0, h: 0 };
function focusArr() {
  const f = state.focus;
  if (!f || !f.b64) return null;
  if (focusCache.key !== f.b64) {
    const bin = atob(f.b64), a = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    focusCache = { key: f.b64, arr: a, w: f.w, h: f.h };
  }
  return focusCache;
}
function focusStore(arr, w, h) {
  let any = false, bin = '';
  for (let i = 0; i < arr.length; i++) { if (arr[i]) any = true; bin += String.fromCharCode(arr[i]); }
  state.focus = any ? { w, h, b64: btoa(bin) } : null;
  focusCache.key = null;
}
function focusPaint(fx, fy, arr, w, h) {
  const cx = fx * (w - 1), cy = fy * (h - 1), R = 4.5;
  for (let y = Math.max(0, Math.floor(cy - R)); y <= Math.min(h - 1, Math.ceil(cy + R)); y++) {
    for (let x = Math.max(0, Math.floor(cx - R)); x <= Math.min(w - 1, Math.ceil(cx + R)); x++) {
      const d = Math.hypot(x - cx, y - cy) / R;
      if (d <= 1) arr[y * w + x] = Math.max(arr[y * w + x], Math.round(255 * (1 - d * d * 0.7)));
    }
  }
}
function focusSample(f, u, v) { // билинейно, u,v в 0..1
  const x = u * (f.w - 1), y = v * (f.h - 1), x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(f.w - 1, x0 + 1), y1 = Math.min(f.h - 1, y0 + 1);
  const tx = x - x0, ty = y - y0, a = f.arr;
  return ((a[y0 * f.w + x0] * (1 - tx) + a[y0 * f.w + x1] * tx) * (1 - ty) + (a[y1 * f.w + x0] * (1 - tx) + a[y1 * f.w + x1] * tx) * ty) / 255;
}

function boxBlur(src, w, h, rad) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let acc = 0;
    for (let x = -rad; x <= rad; x++) acc += src[y * w + clamp(x, 0, w - 1)];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = acc / (2 * rad + 1);
      acc += src[y * w + Math.min(w - 1, x + rad + 1)] - src[y * w + Math.max(0, x - rad)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -rad; y <= rad; y++) acc += tmp[clamp(y, 0, h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / (2 * rad + 1);
      acc += tmp[Math.min(h - 1, y + rad + 1) * w + x] - tmp[Math.max(0, y - rad) * w + x];
    }
  }
  return out;
}
/** Три прохода коробчатого размытия дают почти гауссиану с радиусом sigma. */
function gauss(src, w, h, sigma) {
  const r = Math.max(1, Math.round(sigma));
  return boxBlur(boxBlur(boxBlur(src, w, h, r), w, h, r), w, h, r);
}

/**
 * Целевая картинка внутри холста.
 * T — цвета (r,g,b в 0..1), которые должны получиться; wgt — веса пикселей (контуры важнее заливки);
 * view — для показа в редакторе.
 * Нитки пересекаются везде, поэтому «белое» никогда не бывает совсем белым, а чёрное совсем чёрным:
 * тона сжимаются в достижимый диапазон, а локальная нормализация выделяет глаза, губы, контуры.
 */
function makeTarget(R, monoMode = isMono()) {
  const g = geom();
  const k = (R - 1) / Math.max(g.W, g.H);
  const w = Math.floor(g.W * k) + 1, h = Math.floor(g.H * k) + 1;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.fillStyle = '#000'; x.fillRect(0, 0, w, h);
  x.fillStyle = '#fff'; x.beginPath();
  g.poly.forEach((p, i) => {
    const X = (p[0] + g.W / 2) * k, Y = (p[1] + g.H / 2) * k;
    if (i) x.lineTo(X, Y); else x.moveTo(X, Y);
  });
  x.closePath(); x.fill();
  const md = x.getImageData(0, 0, w, h).data;
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) mask[i] = md[i * 4] > 127 ? 1 : 0;

  x.fillStyle = '#fff'; x.fillRect(0, 0, w, h);
  if (img) {
    const { ox, oy, zoom, rot, flip } = state.tf;
    const iw = img.naturalWidth, ih = img.naturalHeight;
    const sw = rot % 180 ? ih : iw, sh = rot % 180 ? iw : ih;
    const s = Math.max(g.W / sw, g.H / sh) * zoom;
    x.save();
    x.imageSmoothingQuality = 'high';
    x.translate((ox + g.W / 2) * k, (oy + g.H / 2) * k);
    x.scale(flip ? -1 : 1, 1);
    x.rotate((rot * Math.PI) / 180);
    x.scale(s * k, s * k);
    x.drawImage(img, -iw / 2, -ih / 2);
    x.restore();
  }
  const id = x.getImageData(0, 0, w, h);
  const d = id.data, P = w * h;
  let subjA = null;
  const bgm = bgMaskFor();
  if (bgm) {
    const c2 = document.createElement('canvas'); c2.width = w; c2.height = h;
    const x2 = c2.getContext('2d', { willReadFrequently: true });
    const { ox, oy, zoom, rot, flip } = state.tf, iw = img.naturalWidth, ih = img.naturalHeight;
    const sw = rot % 180 ? ih : iw, sh = rot % 180 ? iw : ih, s = Math.max(g.W / sw, g.H / sh) * zoom;
    x2.imageSmoothingQuality = 'high';
    x2.translate((ox + g.W / 2) * k, (oy + g.H / 2) * k); x2.scale(flip ? -1 : 1, 1); x2.rotate((rot * Math.PI) / 180); x2.scale(s * k, s * k);
    x2.drawImage(bgm, -iw / 2, -ih / 2, iw, ih);
    const a = x2.getImageData(0, 0, w, h).data; subjA = new Float32Array(P);
    for (let i = 0; i < P; i++) subjA[i] = a[i * 4 + 3] / 255;
  }

  const A = state.adj, sh = A.sh == null ? 1.2 : A.sh, sat = A.sat == null ? 1.15 : A.sat;
  const gray = new Uint8Array(P), adj = new Float32Array(P * 3), l = new Float32Array(P);
  for (let i = 0; i < P; i++) {
    gray[i] = Math.round(0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]);
    for (let ch = 0; ch < 3; ch++) {
      let v = d[i * 4 + ch] / 255;
      if (A.inv) v = 1 - v;
      v = clamp((v - 0.5) * A.c + 0.5 + A.b, 0, 1);
      if (subjA) v = v * subjA[i] + (1 - subjA[i]); // фон становится белым: нитки там не нужны
      adj[3 * i + ch] = Math.pow(v, 1 / A.g);
    }
    l[i] = 0.299 * adj[3 * i] + 0.587 * adj[3 * i + 1] + 0.114 * adj[3 * i + 2];
  }
  // локальная нормализация: в каждом месте растягиваем контраст относительно окрестности
  const beta = clamp((0.55 * sh) / 1.2, 0, 0.9);
  let lt = l;
  if (beta > 0) {
    const sg = (18 * R) / 500, m = gauss(l, w, h, sg), dv = new Float32Array(P);
    for (let i = 0; i < P; i++) { const dd = l[i] - m[i]; dv[i] = dd * dd; }
    const v2 = gauss(dv, w, h, sg);
    lt = new Float32Array(P);
    for (let i = 0; i < P; i++) {
      const sd = Math.sqrt(Math.max(0, v2[i]));
      const ln = clamp(0.5 + (0.28 * (l[i] - m[i])) / (sd + 0.04), 0, 1);
      const a = clamp(sd / 0.07, 0, 1); // ровные места (фон) не трогаем, чтобы фон остался светлым
      lt[i] = clamp(l[i] + a * (ln - l[i]) * beta * 1.1, 0, 1);
    }
  }
  const TLO = 0.06, TSPAN = 0.82;
  const l2 = new Float32Array(P);
  for (let i = 0; i < P; i++) l2[i] = TLO + TSPAN * lt[i];
  // веса: границы и мелкие детали важнее ровных заливок
  const wgt = new Float32Array(P);
  if (sh > 0) {
    const bl = gauss(l2, w, h, (4 * R) / 500);
    for (let i = 0; i < P; i++) wgt[i] = 1 + 3 * clamp(Math.abs(l2[i] - bl[i]) / 0.08, 0, 1);
  } else wgt.fill(1);
  const fz = focusArr();
  if (fz) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const f = focusSample(fz, x / (w - 1), y / (h - 1));
      if (f > 0.01) wgt[y * w + x] *= 1 + 2.4 * f;
    }
  }

  const lo = hexToRgb(MONO.black).map((v) => v / 255), hi = hexToRgb(MONO.white).map((v) => v / 255);
  const T = new Float32Array(P * 3), col = [0, 0, 0];
  for (let i = 0; i < P; i++) {
    if (monoMode) {
      for (let ch = 0; ch < 3; ch++) T[3 * i + ch] = lo[ch] + (hi[ch] - lo[ch]) * l2[i];
      const p = (lt[i] * 255) | 0;
      d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = p;
    } else {
      const shift = lt[i] - l[i];
      for (let ch = 0; ch < 3; ch++) col[ch] = clamp(adj[3 * i + ch] + shift, 0, 1);
      const lc = 0.299 * col[0] + 0.587 * col[1] + 0.114 * col[2];
      for (let ch = 0; ch < 3; ch++) {
        col[ch] = clamp(lc + (col[ch] - lc) * sat, 0, 1);
        d[i * 4 + ch] = Math.round(col[ch] * 255);
        T[3 * i + ch] = TLO + TSPAN * col[ch];
      }
    }
    if (!mask[i]) d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = 22;
    d[i * 4 + 3] = 255;
  }
  return { g, k, w, h, T, mask, gray, wgt, view: id };
}

let edRaf = 0, edK = 1, brushOn = false;
function renderEditor() {
  if (!img) return;
  const t = makeTarget(IS_TOUCH ? 320 : 440);
  edK = t.k;
  const cv = $('#edCanvas');
  cv.width = t.w; cv.height = t.h;
  const x = cv.getContext('2d');
  x.putImageData(t.view, 0, 0);
  x.beginPath();
  t.g.poly.forEach((p, i) => {
    const X = (p[0] + t.g.W / 2) * t.k, Y = (p[1] + t.g.H / 2) * t.k;
    if (i) x.lineTo(X, Y); else x.moveTo(X, Y);
  });
  x.closePath();
  x.strokeStyle = 'rgba(255,255,255,.8)'; x.lineWidth = 1.5; x.stroke();
  const fz = focusArr();
  if (fz && (brushOn || true)) {
    const oc = document.createElement('canvas'); oc.width = fz.w; oc.height = fz.h;
    const ox = oc.getContext('2d'), id = ox.createImageData(fz.w, fz.h);
    for (let i = 0; i < fz.arr.length; i++) { id.data[i * 4] = 110; id.data[i * 4 + 1] = 170; id.data[i * 4 + 2] = 255; id.data[i * 4 + 3] = Math.round(fz.arr[i] * 0.42); }
    ox.putImageData(id, 0, 0);
    x.imageSmoothingEnabled = true; x.drawImage(oc, 0, 0, cv.width, cv.height);
  }
  x.fillStyle = '#fff';
  t.g.nails.forEach((n) => { x.beginPath(); x.arc((n.x + t.g.W / 2) * t.k, (n.y + t.g.H / 2) * t.k, 1.4, 0, 7); x.fill(); });
}
function scheduleEditor() {
  if (edRaf) return;
  edRaf = requestAnimationFrame(() => { edRaf = 0; renderEditor(); });
}

function updateImageView() {
  const has = !!img;
  $('#imgEmpty').hidden = has;
  $('#imgEditor').hidden = !has;
  if (!has) return;
  const { tf, adj } = state;
  $('#sZoom').value = tf.zoom; $('#oZoom').textContent = tf.zoom.toFixed(2) + '×';
  $('#sBright').value = adj.b; $('#oBright').textContent = (adj.b >= 0 ? '+' : '') + adj.b.toFixed(2);
  $('#sContrast').value = adj.c; $('#oContrast').textContent = adj.c.toFixed(2);
  $('#sSharp').value = adj.sh; $('#oSharp').textContent = adj.sh.toFixed(2);
  $('#sSat').value = adj.sat; $('#oSat').textContent = adj.sat.toFixed(2);
  $('#rowSat').hidden = isMono();
  $('#sGamma').value = adj.g; $('#oGamma').textContent = adj.g.toFixed(2);
  updateFrameHint();
  $('#btnBrushClear').hidden = !state.focus;
  const bgOn = !!(state.bg && state.bg.on);
  $('#btnBg').classList.toggle('on', bgOn); $('#rowBg').hidden = !bgOn;
  if (bgOn) { $('#sBg').value = state.bg.sens; $('#oBg').textContent = state.bg.sens.toFixed(2); }
  $('#btnInv').classList.toggle('on', adj.inv);
  renderEditor();
}

function updateFrameHint() {
  const el = $('#frameHint'); el.hidden = true;
  if (!img || !subj || subj.whole || state.tf.rot) return;
  const g = geom(), iw = img.naturalWidth, ih = img.naturalHeight;
  const s = Math.max(g.W / iw, g.H / ih) * state.tf.zoom;
  const bw = subj.x1 - subj.x0, bh = subj.y1 - subj.y0, aspect = bh / bw, visH = g.H / s;
  if (aspect > 2.2 && bw < img.naturalWidth * 0.7 && visH > bh * 0.6) {
    el.textContent = 'Фигура видна во весь рост: лицо получится из нескольких гвоздей. Нажмите «Авто-кадр: портрет», так картина будет узнаваемой.';
    el.hidden = false;
  } else if (aspect > 1.45 && /^(circle|square)$/.test(state.cfg.shape) && state.cfg.ratio === 1 && visH > bh * 0.8) {
    el.textContent = 'Предмет вытянутый вверх. На шаге «Холст» выберите прямоугольник или овал с пропорцией около ' + Math.min(2, aspect).toFixed(1).replace('.', ',') + ', тогда он займёт холст полностью.';
    el.hidden = false;
  }
}

function clientToCm(cx, cy) {
  const cv = $('#edCanvas'), r = cv.getBoundingClientRect(), g = geom();
  return {
    x: ((cx - r.left) / r.width) * cv.width / edK - g.W / 2,
    y: ((cy - r.top) / r.height) * cv.height / edK - g.H / 2,
  };
}
function zoomAt(cx, cy, f) {
  const tf = state.tf, nz = clamp(tf.zoom * f, 0.3, 10), f2 = nz / tf.zoom;
  const p = clientToCm(cx, cy);
  tf.ox = p.x - (p.x - tf.ox) * f2;
  tf.oy = p.y - (p.y - tf.oy) * f2;
  tf.zoom = nz;
}

function initImageView() {
  const file = $('#file');
  $('#btnPick').addEventListener('click', () => file.click());
  $('#btnChange').addEventListener('click', () => file.click());
  file.addEventListener('change', () => { loadFile(file.files[0]); file.value = ''; });
  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach((ev) => document.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => document.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  document.addEventListener('drop', (e) => {
    const f = e.dataTransfer && e.dataTransfer.files[0];
    if (f) { show('image'); loadFile(f); }
  });

  const bind = (id, fn) => $(id).addEventListener('input', (e) => { fn(parseFloat(e.target.value)); save(); updateImageView(); });
  bind('#sZoom', (v) => {
    const cx = $('#edCanvas').getBoundingClientRect();
    zoomAt(cx.left + cx.width / 2, cx.top + cx.height / 2, v / state.tf.zoom);
  });
  bind('#sBright', (v) => { state.adj.b = v; });
  bind('#sContrast', (v) => { state.adj.c = v; });
  bind('#sGamma', (v) => { state.adj.g = v; });
  bind('#sSharp', (v) => { state.adj.sh = v; });
  bind('#sSat', (v) => { state.adj.sat = v; });
  $('#btnFramePortrait').addEventListener('click', () => autoFrame('portrait'));
  $('#btnFrameAll').addEventListener('click', () => autoFrame('all'));
  $('#btnInv').addEventListener('click', () => { state.adj.inv = !state.adj.inv; save(); updateImageView(); });
  $('#btnRot').addEventListener('click', () => { state.tf = { ...state.tf, rot: (state.tf.rot + 90) % 360, ox: 0, oy: 0, zoom: 1 }; save(); updateImageView(); });
  $('#btnFlip').addEventListener('click', () => { state.tf.flip = !state.tf.flip; save(); updateImageView(); });
  $('#btnAuto').addEventListener('click', () => {
    const t = makeTarget(240);
    const hist = new Uint32Array(256); let n = 0;
    for (let i = 0; i < t.gray.length; i++) if (t.mask[i]) { hist[state.adj.inv ? 255 - t.gray[i] : t.gray[i]]++; n++; }
    let acc = 0, lo = 0, hi = 255;
    for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= n * 0.02) { lo = i; break; } }
    acc = 0;
    for (let i = 255; i >= 0; i--) { acc += hist[i]; if (acc >= n * 0.02) { hi = i; break; } }
    lo /= 255; hi /= 255;
    if (hi - lo < 0.05) return toast('Картинка почти одноцветная — авто-контраст не поможет');
    const c = clamp(1 / (hi - lo), 0.3, 4);
    state.adj.c = c;
    state.adj.b = clamp(-0.5 - (lo - 0.5) * c, -1, 1);
    state.adj.g = 1;
    save(); updateImageView();
  });

  // жесты на холсте
  const ed = $('#edCanvas'), pts = new Map();
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const paintAt = (e) => {
    const r = ed.getBoundingClientRect(), g = geom(), fh = Math.max(8, Math.round(FW * g.H / g.W));
    let fz = focusArr();
    const arr = fz && fz.w === FW && fz.h === fh ? Uint8Array.from(fz.arr) : new Uint8Array(FW * fh);
    focusPaint(clamp((e.clientX - r.left) / r.width, 0, 1), clamp((e.clientY - r.top) / r.height, 0, 1), arr, FW, fh);
    focusStore(arr, FW, fh);
    $('#btnBrushClear').hidden = false;
    scheduleEditor();
  };
  ed.addEventListener('pointerdown', (e) => { ed.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (brushOn) paintAt(e); });
  $('#btnBg').addEventListener('click', () => {
    state.bg = { ...(state.bg || { sens: 0.5 }), on: !(state.bg && state.bg.on) };
    save(); updateImageView();
    if (state.bg.on && !bgMaskFor()) toast('Фон не удалось отделить. Попробуйте изменить чувствительность.');
  });
  initCutter();
  $('#btnCut').addEventListener('click', openCutter);
  $('#sBg').addEventListener('input', (e) => { state.bg.sens = parseFloat(e.target.value); save(); updateImageView(); });
  $('#btnBrush').addEventListener('click', () => {
    brushOn = !brushOn; $('#btnBrush').classList.toggle('on', brushOn); $('#brushHint').hidden = !brushOn;
  });
  $('#btnBrushClear').addEventListener('click', () => { state.focus = null; focusCache.key = null; $('#btnBrushClear').hidden = true; save(); scheduleEditor(); });
  const end = (e) => { pts.delete(e.pointerId); save(); };
  ed.addEventListener('pointerup', end);
  ed.addEventListener('pointercancel', end);
  ed.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    const prev = pts.get(e.pointerId), cur = { x: e.clientX, y: e.clientY };
    const r = ed.getBoundingClientRect();
    const cmPerCss = ed.width / r.width / edK;
    if (brushOn && pts.size === 1) { paintAt(e); return; }
    if (pts.size === 1) {
      state.tf.ox += (cur.x - prev.x) * cmPerCss;
      state.tf.oy += (cur.y - prev.y) * cmPerCss;
    } else if (pts.size === 2) {
      const before = [...pts.values()];
      const d0 = dist(before[0], before[1]);
      const m0 = { x: (before[0].x + before[1].x) / 2, y: (before[0].y + before[1].y) / 2 };
      pts.set(e.pointerId, cur);
      const after = [...pts.values()];
      const d1 = dist(after[0], after[1]);
      const m1 = { x: (after[0].x + after[1].x) / 2, y: (after[0].y + after[1].y) / 2 };
      state.tf.ox += (m1.x - m0.x) * cmPerCss;
      state.tf.oy += (m1.y - m0.y) * cmPerCss;
      if (d0 > 0) zoomAt(m1.x, m1.y, d1 / d0);
      $('#sZoom').value = state.tf.zoom; $('#oZoom').textContent = state.tf.zoom.toFixed(2) + '×';
      scheduleEditor();
      return;
    }
    pts.set(e.pointerId, cur);
    scheduleEditor();
  });
  ed.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015));
    $('#sZoom').value = state.tf.zoom; $('#oZoom').textContent = state.tf.zoom.toFixed(2) + '×';
    scheduleEditor(); save();
  }, { passive: false });
}
/* ───────────── 3. расчёт ───────────── */
/** Рисует результат: основа цвета base и нитки в порядке сборки (первые upto нитей). */
function drawResult(cv, g, res, o = {}) {
  const q = o.q || 2, pad = (o.pad || 0) * q, alpha = o.alpha == null ? res.alpha : o.alpha;
  const k = ((res.res || RES) - 1) / Math.max(g.W, g.H);
  const w = Math.floor(g.W * k) + 1, h = Math.floor(g.H * k) + 1;
  cv.width = w * q + 2 * pad; cv.height = h * q + 2 * pad;
  const x = cv.getContext('2d');
  x.fillStyle = o.outBg || '#161616'; x.fillRect(0, 0, cv.width, cv.height);
  x.fillStyle = res.base; x.beginPath();
  g.poly.forEach((p, i) => {
    const X = (p[0] + g.W / 2) * k * q + pad, Y = (p[1] + g.H / 2) * k * q + pad;
    if (i) x.lineTo(X, Y); else x.moveTo(X, Y);
  });
  x.closePath(); x.fill();
  const px = (n) => (g.nails[n].x + g.W / 2) * k * q + pad, py = (n) => (g.nails[n].y + g.H / 2) * k * q + pad;
  x.lineCap = 'round';
  x.lineWidth = q * (o.lineW || LINE_W);
  let left = o.upto == null ? Infinity : o.upto;
  for (const th of res.threads) {
    const [r, gg, b] = hexToRgb(th.hex);
    x.strokeStyle = `rgba(${r},${gg},${b},${alpha})`;
    for (let i = 0; i < th.seq.length - 1; i++) {
      if (left-- <= 0) return { k, q, px, py };
      x.beginPath(); x.moveTo(px(th.seq[i]), py(th.seq[i])); x.lineTo(px(th.seq[i + 1]), py(th.seq[i + 1])); x.stroke();
    }
  }
  return { k, q, px, py };
}

const totalLines = (res) => res.threads.reduce((s, t) => s + t.seq.length - 1, 0);
const resultFresh = () => state.result && sameCfg(state.result.cfg, state.cfg);

let prevKeep = false, prevTimer = 0;
function prevDraw() {
  const r = state.result; if (!r) return;
  const lines = totalLines(r), f = $('#sPrev').value / 1000;
  drawResult($('#resCanvas'), geomFor(r.cfg), r, f < 1 ? { upto: Math.round(lines * f) } : {});
  $('#oPrev').textContent = Math.round(f * 100) + '%';
}
function initPreview() {
  $('#sPrev').addEventListener('input', () => { clearInterval(prevTimer); prevTimer = 0; prevDraw(); });
  $('#btnPlay').addEventListener('click', () => {
    if (prevTimer) { clearInterval(prevTimer); prevTimer = 0; return; }
    const sl = $('#sPrev'); if (+sl.value >= 1000) sl.value = 0;
    prevTimer = setInterval(() => {
      sl.value = Math.min(1000, +sl.value + 12); prevDraw();
      if (+sl.value >= 1000) { clearInterval(prevTimer); prevTimer = 0; }
    }, 60);
  });
}
const BASE_CHOICES = [{ id: 'auto', label: 'Авто' }, { id: 'white', label: 'Белая' }, { id: 'cream', label: 'Молочная' }, { id: 'beige', label: 'Бежевая' }, { id: 'gray', label: 'Серая' }, { id: 'black', label: 'Чёрная' }];
function updateCalcView() {
  $('#chipsThreads').innerHTML = THREAD_CHOICES
    .map((c) => `<button data-k="${c.k}" class="${c.k === state.calc.k ? 'on' : ''}">${c.label}</button>`).join('');
  const bsel = state.calc.base || 'auto';
  $('#chipsBase').innerHTML = BASE_CHOICES.map((c) => `<button data-b="${c.id}" class="${c.id === bsel ? 'on' : ''}">${c.label}</button>`).join('');
  const dsel = state.calc.dens || 1;
  $('#chipsDens').innerHTML = DENSITY.map((c) => `<button data-d="${c.id}" class="${c.id === dsel ? 'on' : ''}">${c.label}</button>`).join('');
  { const g = geom(), pr = autoParams(g, isMono() ? 1 : state.calc.k, calcRes(), dsel);
    $('#densInfo').textContent = `До ${pr.maxLines} нитей, в среднем по ${Math.round(pr.perNail)} ниток на каждый гвоздь.` + (pr.perNail > 60 ? ' Много: гвозди могут не вместить нитки, берите гвозди подлиннее.' : ''); }
  const colorMode = !isMono();
  $('#baseRow').hidden = $('#chipsBase').hidden = !colorMode;
  const r = state.result, fresh = resultFresh();
  $('#btnSavePng').disabled = !r;
  $('#btnCompare').disabled = !(fresh && img);
  $('#btnCompare').title = $('#srcCanvas').hidden ? 'Показать исходник' : 'Показать нитки';
  $('#btnCompare').classList.toggle('on', !$('#srcCanvas').hidden);
  const pal = $('#palette');
  if (r) {
    const g = geomFor(r.cfg);
    const lines = totalLines(r);
    const pr = $('#prevRow'); pr.hidden = !fresh;
    if (!prevKeep) $('#sPrev').value = 1000;
    prevKeep = false;
    const frac = $('#sPrev').value / 1000;
    drawResult($('#resCanvas'), g, r, frac < 1 ? { upto: Math.round(lines * frac) } : {});
    $('#oPrev').textContent = Math.round(frac * 100) + '%';
    let meters = 0;
    r.threads.forEach((t) => { meters += threadStats(g, t, state.calc.spool).meters; });
    $('#calcStats').innerHTML =
      `<div><small>Нитей</small><b>${lines}</b></div>` +
      `<div><small>Нитки нужно</small><b>≈ ${Math.round(meters)} м</b></div>` +
      `<div><small>Гвоздей</small><b>${r.cfg.N}</b></div>` +
      `<div><small>Сборка</small><b>${fmtHours(lines)}</b></div>`;
    pal.innerHTML =
      `<div class="sw"><i style="background:${r.base}"></i><div>Основа: ${r.baseName}<small>нитки этого цвета не нужны, покрасьте основу</small></div></div>` +
      r.threads.map((t) => {
        const st = threadStats(g, t, state.calc.spool);
        return `<div class="sw"><i style="background:${t.hex}"></i><div>${t.name}<small>${st.lines} ${plural(st.lines, 'нить', 'нити', 'нитей')}</small></div><em>${Math.round(st.meters)} м</em></div>`;
      }).join('');
    $('#calcStatus').textContent = fresh ? 'Готово. Дальше: подготовка основы и покупки по списку.'
      : 'Этот результат посчитан для другого холста. Нажмите «Рассчитать» ещё раз.';
  } else {
    drawResult($('#resCanvas'), geom(), { base: MONO.white, threads: [], alpha: 0.1 });
    $('#calcStats').innerHTML = ''; pal.innerHTML = '';
    $('#calcStatus').textContent = img ? 'Нажмите «Рассчитать». Для большого холста с цветами расчёт займёт до минуты.' : 'Сначала выберите изображение на шаге 2.';
  }
}

let worker = null;
function runCalc() {
  $('#sPrev').value = 1000;
  if (!img) { toast('Сначала выберите изображение'); show('image'); return; }
  if (state.result && state.step > 0 && !confirm('Сборка уже начата. Новый расчёт заменит текущую схему и сбросит шаги. Продолжить?')) return;
  const g = geom(), mono = isMono();
  const RC = calcRes(), t = makeTarget(RC, mono);
  // палитра: чёрная нитка на белой основе или автоподбор из реальных цветов
  let base, threads;
  if (mono) {
    base = { hex: MONO.white, name: 'Белый' };
    threads = [{ hex: MONO.black, name: 'Чёрный' }];
  } else {
    const step = Math.max(1, Math.floor(t.mask.length / 5000)), smp = [];
    for (let i = 0; i < t.mask.length; i += step) if (t.mask[i]) smp.push(t.T[3 * i], t.T[3 * i + 1], t.T[3 * i + 2]);
    const pk = pickPalette(Float32Array.from(smp), state.calc.k, state.calc.base || 'auto');
    base = pk.base; threads = pk.threads;
  }
  const prm = autoParams(g, threads.length, RC, state.calc.dens || 1);
  const N = g.N, nx = new Float32Array(N), ny = new Float32Array(N);
  g.nails.forEach((n, i) => { nx[i] = (n.x + g.W / 2) * t.k; ny[i] = (n.y + g.H / 2) * t.k; });
  const pal = new Float32Array(threads.length * 3);
  threads.forEach((c, i) => hexToRgb(c.hex).forEach((v, j) => { pal[3 * i + j] = v / 255; }));
  const baseRgb = Float32Array.from(hexToRgb(base.hex).map((v) => v / 255));
  const cfg = { ...state.cfg };
  const mk = (seqs) => ({
    cfg, res: RC, k: state.calc.k, base: base.hex, baseName: base.name, alpha: prm.alpha,
    threads: threads.map((c, i) => ({ hex: c.hex, name: c.name, seq: Array.from(seqs[i]) })),
  });

  if (worker) worker.terminate();
  worker = new Worker('js/worker.js');
  calcBusy = true; wakeLock(true);
  $('#btnCalc').hidden = true; $('#btnCancel').hidden = false; $('#bar').hidden = false;
  $('#barFill').style.width = '0%';
  $('#calcStatus').textContent = 'Считаю…';
  $('#srcCanvas').hidden = true; $('#resCanvas').hidden = false;
  let raf = 0;
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.type === 'progress') {
      $('#barFill').style.width = Math.round((m.n / m.total) * 100) + '%';
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; drawResult($('#resCanvas'), g, mk(m.seqs)); });
    } else if (m.type === 'done') {
      const res = mk(m.seqs);
      res.threads = res.threads.filter((th) => th.seq.length > 1);
      if (!res.threads.length) { toast('Не получилось: попробуйте изменить яркость и контраст'); stopCalc(); return; }
      state.result = res; state.step = 0;
      save();
      worker.terminate(); worker = null; calcBusy = false; wakeLock(false);
      $('#btnCalc').hidden = false; $('#btnCancel').hidden = true; $('#bar').hidden = true;
      updateCalcView();
      toast('Расчёт готов');
    }
  };
  worker.onerror = () => { toast('Ошибка расчёта'); stopCalc(); };
  worker.postMessage({
    T: t.T, mask: t.mask, w: t.w, h: t.h, N, nx, ny, pal, base: baseRgb,
    alpha: prm.alpha, maxLines: prm.maxLines, minGap: prm.minGap, lenPow: 0.5,
    weight: t.wgt, gMinK: 0.03, noWasm: !!window.__noWasm,
  }, [t.T.buffer, t.mask.buffer, t.wgt.buffer]);
}
function stopCalc() {
  calcBusy = false; wakeLock(false);
  if (worker) { worker.terminate(); worker = null; }
  $('#btnCalc').hidden = false; $('#btnCancel').hidden = true; $('#bar').hidden = true;
  updateCalcView();
}

async function download(blob, name) {
  // iPhone и iPad: системное меню «Сохранить в Файлы» надёжнее ссылки со скачиванием
  if (IS_IOS && navigator.canShare) {
    try {
      const f = new File([blob], name, { type: blob.type });
      if (navigator.canShare({ files: [f] })) { await navigator.share({ files: [f], title: name }); return; }
    } catch (e) { if (e && e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

function initCalcView() {
  $('#chipsThreads').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    state.calc.k = +b.dataset.k; save(); updateCalcView();
  });
  $('#chipsBase').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    state.calc.base = b.dataset.b; save(); updateCalcView();
  });
  $('#chipsDens').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    state.calc.dens = +b.dataset.d; save(); updateCalcView();
  });
  $('#btnCalc').addEventListener('click', runCalc);
  $('#btnCancel').addEventListener('click', stopCalc);
  $('#btnCompare').addEventListener('click', () => {
    const src = $('#srcCanvas'), res = $('#resCanvas');
    if (src.hidden) {
      const t = makeTarget(state.result.res || RES, state.result && state.result.k === 0);
      src.width = t.w; src.height = t.h;
      src.getContext('2d').putImageData(t.view, 0, 0);
      src.hidden = false; res.hidden = true;
    } else { src.hidden = true; res.hidden = false; }
    updateCalcView();
  });
  $('#btnSavePng').addEventListener('click', () => {
    const r = state.result; if (!r) return;
    const cv = document.createElement('canvas');
    drawResult(cv, geomFor(r.cfg), r, { q: 3, outBg: '#fff' });
    cv.toBlob((b) => download(b, 'nitkografiya.png'), 'image/png');
  });
}

/* ───────────── 4. подготовка ───────────── */
const dot = (hex) => `<span class="dot" style="background:${hex}"></span>`;
const roundUp = (v, s = 1) => Math.ceil(v / s) * s;

function updatePrepView() {
  const r = state.result;
  $('#prepEmpty').hidden = !!r;
  $('#prepMain').hidden = !r;
  if (!r) return;
  const g = geomFor(r.cfg), spool = state.calc.spool, N = r.cfg.N;
  const stats = r.threads.map((t) => threadStats(g, t, spool));
  const meters = stats.reduce((s, x) => s + x.meters, 0);
  const lines = totalLines(r);
  const joins = stats.reduce((s, x) => s + x.spools - 1, 0);
  const bw = roundUp(g.W + 2 * BOARD_MARGIN_CM), bh = roundUp(g.H + 2 * BOARD_MARGIN_CM);
  const nailsBuy = roundUp(N * 1.05 + 5, 10);
  const bdp = boardsFor(g);
  const darkBase = lum255(r.base) < 90;
  const order = r.threads.map((t, i) => `${i + 1}. ${dot(t.hex)}${t.name}`).join(' &nbsp; ');

  $('#prepIntro').innerHTML =
    `<h2>Ваш проект</h2>
     <p>${shapeTitle(r.cfg)} ${g.W.toFixed(0)} × ${g.H.toFixed(0)} см · ${N} гвоздей · ${lines} ${plural(lines, 'нить', 'нити', 'нитей')} · ${r.threads.length} ${plural(r.threads.length, 'цвет нитки', 'цвета ниток', 'цветов ниток')} на основе цвета «${r.baseName}» ${dot(r.base)} · сборка ${fmtHours(lines)}.</p>
     <p class="hint">Всё ниже посчитано именно для вашей картины. Если упаковка ниток у вас другая, выберите длину катушки или мотка: так приложение пересчитает число катушек и места, где нитки нужно соединять.</p>
     <div class="field"><span>Длина одной катушки или мотка, м</span></div>
     <div id="chipsSpool" class="chips">${SPOOLS.map((v) => `<button data-spool="${v}" class="${v === spool ? 'on' : ''}">${v}</button>`).join('')}</div>`;

  $('#prepBuy').innerHTML =
    `<h2>Что купить</h2><table class="buy">
      ${bdp.multi
        ? `<tr><td>Основа из ${bdp.count} ${plural(bdp.count, 'доски', 'досок', 'досок')}<span class="sub">фанера, МДФ или доска толщиной от 12 мм, ${bdp.cols} × ${bdp.rows}, каждая ${bdp.bw.toFixed(0)} × ${bdp.bh.toFixed(0)} см</span></td><td>${bdp.count} шт.</td></tr>
           <tr><td>Для соединения досок<span class="sub">бруски или металлические пластины, шурупы</span></td><td>≈ ${(bdp.cols - 1) * bdp.rows + (bdp.rows - 1) * bdp.cols} ${plural((bdp.cols - 1) * bdp.rows + (bdp.rows - 1) * bdp.cols, 'шов', 'шва', 'швов')}</td></tr>`
        : `<tr><td>Основа<span class="sub">фанера, МДФ или доска толщиной от 12 мм</span></td><td>${bw} × ${bh} см</td></tr>`}
      <tr><td>${dot(r.base)}Краска цвета «${r.baseName}»<span class="sub">матовая акриловая, 2 слоя (или бумага/ткань такого цвета)</span></td><td>1 баночка</td></tr>
      <tr><td>Гвозди<span class="sub">${NAIL.text}</span></td><td>≈ ${nailsBuy} шт.</td></tr>
      ${r.threads.map((t, i) => `<tr><td>${dot(t.hex)}Нитки «${t.name}» <small>${t.hex.toUpperCase()}</small><span class="sub">${stats[i].lines} ${plural(stats[i].lines, 'нить', 'нити', 'нитей')}, ${stats[i].spools} × ${spool} м</span></td><td>${Math.ceil(stats[i].meters)} м</td></tr>`).join('')}
      <tr><td><b>Всего ниток</b><span class="sub">с запасом на обмотку гвоздей и узлы</span></td><td><b>${Math.ceil(meters)} м</b></td></tr>
      <tr><td>Инструменты<span class="sub">лёгкий молоток, ножницы, клей ПВА, малярный скотч, линейка</span></td><td></td></tr>
    </table>`;

  $('#prepSteps').innerHTML =
    `<h2>Подготовка холста</h2><ol class="prepsteps">
      <li><b>Подготовьте основу</b><span>Размер ${bw} × ${bh} см: холст ${g.W.toFixed(0)} × ${g.H.toFixed(0)} см и по ${BOARD_MARGIN_CM} см поля. Углы основы можно оставить прямыми, форма задаётся гвоздями. Толщина от 12 мм: гвоздь входит на 8–10 мм.</span></li>
      ${bdp.multi ? `<li><b>Соберите основу из досок</b><span>${bdp.list.map((b) => `Д${b.n} (ряд ${b.j + 1}, столбец ${b.i + 1}): ${b.w.toFixed(0)} × ${b.h.toFixed(0)} см, гвоздей ${b.nails.length}`).join('; ')}. Гвозди удобно разметить и забить на каждой доске отдельно по её трафарету, затем уложите доски лицом вверх, плотно сдвиньте и скрепите с обратной стороны брусками или пластинами по швам. Поверхность в местах стыков должна быть ровной, зазор минимальный. Краской основу покрывайте после сборки, чтобы шов не был виден.</span></li>` : ''}
      <li><b>Покрасьте основу в цвет «${r.baseName}»</b><span>Два тонких слоя матовой краски, между слоями и в конце дайте высохнуть (обычно 2–4 часа). Этот цвет занимает больше всего места на вашей картинке, поэтому нитки этого цвета не нужны.${darkBase ? ' Основа тёмная: берите именно матовую краску, блики будут видны сквозь нитки.' : ''}</span></li>
      <li><b>Разметьте и забейте ${N} гвоздей</b><span>На шаге «Трафареты» распечатайте листы и закрепите их на сухой основе. Забивайте каждый гвоздь на 8–10 мм, над основой должно остаться около 15 мм. Удобно использовать брусок-ограничитель такой высоты. Потом снимите бумагу.</span></li>
      <li><b>Подготовьте нитки</b><span>Каждый цвет смотайте отдельно и подпишите. Порядок работы: ${order}. Светлые цвета идут первыми, тёмные последними, поэтому контуры получаются чётче.</span></li>
      <li><b>Начните сборку</b><span>Каждая нитка начинается на гвозде A0. На шаге «Сборка» приложение подскажет, когда сменить цвет и где соединить кончившуюся нитку.</span></li>
    </ol>`;

  const ca = r.threads[0].hex, cb = (r.threads[1] || r.threads[0]).hex;
  $('#prepJoin').innerHTML =
    `<h2>Если нитка кончится</h2>
     <p>Приложение заранее считает, на каком гвозде закончится каждая катушка, и предупреждает за 12 шагов. Нитку всегда нужно соединять <b>у гвоздя</b>, а не посреди картины: узел прячется у основы под последующими нитками. ${joins ? `На вашей картине будет ${joins} ${plural(joins, 'соединение', 'соединения', 'соединений')}.` : `С катушками по ${spool} м соединений не будет: каждого цвета хватает одной катушки.`}</p>
     ${joinHtml(ca, cb)}`;
}

function initPrepView() {
  $('#prepIntro').addEventListener('click', (e) => {
    const b = e.target.closest('[data-spool]'); if (!b) return;
    state.calc.spool = +b.dataset.spool; save(); updatePrepView();
  });
}

/* ───────────── 5. трафареты ───────────── */
function stepRows(res, g, spool) {
  const rows = [], N = res.cfg.N, plans = planSpools(g, res.threads, spool);
  let n = 0;
  res.threads.forEach((t, ti) => {
    const st = threadStats(g, t, spool);
    rows.push({ kind: 'head', text: `Нитка ${ti + 1}/${res.threads.length}: ${t.name}, ${Math.ceil(st.meters)} м, старт ${nailLabel(t.seq[0], N)}` });
    plans[ti].forEach((sg, si) => {
      if (si > 0) rows.push({ kind: 'note', text: `Соедините новую нитку на ${nailLabel(t.seq[sg.from], N)}` });
      for (let i = sg.from; i < sg.to; i++) { n++; rows.push({ kind: 'step', n, a: nailLabel(t.seq[i], N), b: nailLabel(t.seq[i + 1], N) }); }
    });
  });
  return rows;
}

const PADMM = 20; // поле вокруг доски на трафарете, мм (как в stencil.js)
let stBoard = 0;
const printKey = (multi, b, num) => (multi ? `${b}-${num}` : String(num));
function updateStencilView() {
  const g = geom();
  const bd = boardsFor(g), multi = bd.multi;
  const withNails = bd.list.filter((b) => b.nails.length);
  if (stBoard >= withNails.length) stBoard = 0;
  const cur = multi ? withNails[stBoard] : null;
  const plan = stencilPlan(g, state.paper, cur);
  $('#boardSeg').hidden = !multi;
  $('#boardSeg').innerHTML = multi ? withNails.map((b, i) => `<button data-i="${i}" class="${i === stBoard ? 'on' : ''}" aria-pressed="${i === stBoard}">Доска ${b.n}</button>`).join('') : '';
  $$('input[name=paper]').forEach((r) => { r.checked = r.value === state.paper; });
  $('#chkLabels').checked = state.labels;
  const marks = sectorMarks(g, 0.9);
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${plan.gw} ${plan.gh}">`;
  svg += `<defs><clipPath id="cpb"><rect x="0" y="0" width="${plan.gw}" height="${plan.gh}"/></clipPath></defs><g clip-path="url(#cpb)">`;
  if (cur) svg += `<rect x="${PADMM}" y="${PADMM}" width="${cur.w * 10}" height="${cur.h * 10}" fill="none" stroke="#ffd60a" stroke-width="1.3" stroke-dasharray="6 5" vector-effect="non-scaling-stroke"/>`;
  svg += `<polygon points="${g.poly.map((p) => plan.toG(p[0], p[1]).map((v) => v.toFixed(1)).join(',')).join(' ')}" fill="#161616" stroke="#fff" stroke-width="1" vector-effect="non-scaling-stroke"/>`;
  (cur ? cur.nails.map((k) => g.nails[k]) : g.nails).forEach((n) => { const [x, y] = plan.toG(n.x, n.y); svg += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${Math.min(2.2, g.pitch * 10 * 0.18).toFixed(2)}" fill="#fff"/>`; });
  plan.tiles.forEach((t) => {
    svg += `<rect x="${t.x0}" y="${t.y0}" width="${plan.cw}" height="${plan.ch}" fill="${t.has ? 'rgba(255,255,255,.04)' : 'none'}" stroke="${t.has ? '#fff' : '#444'}" stroke-width="1" stroke-dasharray="${t.has ? '' : '6 5'}" vector-effect="non-scaling-stroke"/>`;
    if (t.has && (state.printed || {})[printKey(multi, cur && cur.n, t.num)]) svg += `<rect x="${t.x0}" y="${t.y0}" width="${plan.cw}" height="${plan.ch}" fill="rgba(90,200,120,.16)"/>`;
    if (t.has) svg += `<text x="${t.x0 + 8}" y="${t.y0 + 8}" font-size="${Math.max(10, plan.gw * 0.045)}" fill="#fff" font-weight="700" dominant-baseline="hanging" font-family="system-ui,sans-serif">${t.num}</text>`;
  });
  svg += '</g>';
  marks.forEach((s) => {
    const [x, y] = plan.toG(s.x, s.y);
    if (x < 0 || y < 0 || x > plan.gw || y > plan.gh) return;
    svg += `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${plan.gw * 0.05}" font-weight="700" fill="#8d8d8d" text-anchor="middle" dominant-baseline="central" font-family="system-ui,sans-serif">${s.letter}</text>`;
  });
  svg += '</svg>';
  $('#stencilMap').innerHTML = svg;
  const used = plan.tiles.filter((t) => t.has).length;
  const pr = state.printed || {};
  $('#sheetsPrinted').innerHTML = plan.tiles.filter((t) => t.has).map((t) => { const k = printKey(multi, cur && cur.n, t.num); return `<button data-n="${k}" class="${pr[k] ? 'on' : ''}" aria-pressed="${!!pr[k]}">${pr[k] ? '✓ ' : ''}Лист ${t.num}</button>`; }).join('');
  $('#sheetsBox').hidden = used < 2;
  $('#stencilInfo').textContent = multi
    ? `Доска ${cur.n} из ${bd.count}: ${cur.w.toFixed(0)} × ${cur.h.toFixed(0)} см, гвоздей ${cur.nails.length} · листов ${state.paper}: ${used} (сетка ${plan.nx} × ${plan.ny}). Всего по всем доскам листов: ${withNails.reduce((a, b) => a + stencilPlan(g, state.paper, b).count, 0)}`
    : `Холст ${g.W.toFixed(1)} × ${g.H.toFixed(1)} см · листов ${state.paper}: ${used} (сетка ${plan.nx} × ${plan.ny}, пустые листы не печатаются)`;
  const warn = $('#stencilWarn'), r = state.result;
  if (r && !sameCfg(r.cfg, state.cfg)) {
    warn.hidden = false;
    warn.textContent = 'Холст изменился после расчёта: трафарет будет для нового холста, а схема нитки — для старого. Пересчитайте нитки, чтобы они совпали.';
  } else warn.hidden = true;
  $('#btnStepsPdf').disabled = !r;
}

function initStencilView() {
  $('#boardSeg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; stBoard = +b.dataset.i; updateStencilView(); });
  $('#sheetsPrinted').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-n]'); if (!b) return;
    const pr = state.printed || (state.printed = {}); pr[b.dataset.n] = !pr[b.dataset.n];
    save(false); updateStencilView();
  });
  $$('input[name=paper]').forEach((r) => r.addEventListener('change', () => { state.paper = r.value; save(); updateStencilView(); }));
  $('#chkLabels').addEventListener('change', (e) => { state.labels = e.target.checked; save(); });
  const busy = (btn, on, label) => { btn.disabled = on; btn.dataset.l = btn.dataset.l || btn.textContent; btn.textContent = on ? label : btn.dataset.l; };
  $('#btnStencilPdf').addEventListener('click', async (e) => {
    const b = e.currentTarget; busy(b, true, 'Готовлю PDF…');
    try { download(await buildStencilPdf(geom(), { paper: state.paper, labels: state.labels, boards: state.boards, margin: BOARD_MARGIN_CM }), `nitkografiya-trafarety-${state.paper}.pdf`); }
    catch (err) { console.error(err); toast('Не получилось собрать PDF'); }
    busy(b, false);
  });
  $('#btnStepsPdf').addEventListener('click', async (e) => {
    const b = e.currentTarget; if (!state.result) return; busy(b, true, 'Готовлю PDF…');
    await makeStepsPdf();
    busy(b, false);
  });
}
async function makeStepsPdf() {
  try {
    const r = state.result, g = geomFor(r.cfg);
    await download(await buildStepsPdf(g, stepRows(r, g, state.calc.spool), `${shapeTitle(r.cfg)} ${g.W.toFixed(0)}×${g.H.toFixed(0)} см · ${r.cfg.N} гвоздей · ${totalLines(r)} нитей`), 'nitkografiya-shagi.pdf');
  } catch (err) { console.error(err); toast('Не получилось собрать PDF'); }
}

/* ───────────── 6. сборка: отдельное полноэкранное окно ───────────── */
const SPOKEN = { A: 'А', B: 'Бэ', C: 'Цэ', D: 'Дэ' };
function speak(label) {
  if (!state.voice || !('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(`${SPOKEN[label[0]]} ${label.slice(1)}`);
  u.lang = 'ru-RU'; u.rate = autoOn && autoSec() <= 4 ? 1.25 : 0.95;
  speechSynthesis.cancel(); speechSynthesis.speak(u);
}

let planCache = null;
/** План сборки: где начинается каждая нитка и каждая катушка. */
function buildPlan() {
  const r = state.result, spool = state.calc.spool;
  if (planCache && planCache.r === r && planCache.spool === spool) return planCache;
  const g = geomFor(r.cfg), segs = planSpools(g, r.threads, spool), off = [];
  let total = 0;
  r.threads.forEach((t) => { off.push(total); total += t.seq.length - 1; });
  off.push(total);
  planCache = { r, spool, g, segs, off, total, flat: flatten(r) };
  return planCache;
}
function locate(p, s) {
  let th = 0;
  while (th < p.off.length - 2 && s >= p.off[th + 1]) th++;
  const i = s - p.off[th], sg = p.segs[th];
  let si = 0;
  while (si < sg.length - 1 && i >= sg[si + 1].from) si++;
  return { th, i, si, seg: sg[si] };
}

/** Короткая подсказка под шагом. fig — какую схему показать по кнопке. */
function noteInfo(p, s) {
  const r = state.result, N = r.cfg.N, L = (th, i) => nailLabel(r.threads[th].seq[i], N);
  if (s >= p.total) {
    const last = r.threads.length - 1;
    return { strong: true, title: 'Картина готова!', text: `Закончите нитку на ${L(last, r.threads[last].seq.length - 1)}: 2–3 оборота у основы, двойной узел, капля клея.` };
  }
  const here = locate(p, s), t = r.threads[here.th];
  if (here.i === 0) {
    let text = `Привяжите нитку к ${L(here.th, 0)}.`;
    if (here.th > 0) {
      const pt = r.threads[here.th - 1];
      text = `Прошлую («${pt.name}») закончите на ${L(here.th - 1, pt.seq.length - 1)}: 2–3 оборота, узел, клей. Новую привяжите к ${L(here.th, 0)}.`;
    }
    return { strong: true, title: `${dot(t.hex)}Нитка «${t.name}»: начало`, text, fig: 'start', hex: t.hex };
  }
  if (here.i === here.seg.from) {
    return { strong: true, title: `${dot(t.hex)}Соедините новую нитку на ${L(here.th, here.i)}`, text: 'Нитка кончилась. Соединяйте у гвоздя, у основы, а не посреди картины.', fig: 'join', hex: t.hex };
  }
  const left = here.seg.to - here.i;
  if (left <= 12) {
    const isEnd = here.si === p.segs[here.th].length - 1;
    if (!isEnd) return { strong: false, title: 'Нитка скоро кончится', text: `Через ${left} ${plural(left, 'шаг', 'шага', 'шагов')}, на ${L(here.th, here.seg.to)}, соедините новую катушку. Подготовьте её.`, fig: 'join', hex: t.hex };
    const nxt = r.threads[here.th + 1];
    if (nxt) return { strong: false, title: `Цвет «${t.name}» заканчивается`, text: `Через ${left} ${plural(left, 'шаг', 'шага', 'шагов')} берите «${nxt.name}» ${dot(nxt.hex)}.` };
  }
  return null;
}

/* — холст сборки: масштаб и сдвиг — */
const zv = { z: 1, tx: 0, ty: 0, fs: 1, cw: 0, ch: 0, bw: 0, bh: 0 };
const PADPX = 60, QB = 3;
let geo = null; // координаты гвоздей на холсте сборки
function zApply() {
  const s = zv.fs * zv.z;
  const sw = zv.cw * s, sh = zv.ch * s;
  zv.tx = sw <= zv.bw ? (zv.bw - sw) / 2 : clamp(zv.tx, zv.bw - sw, 0);
  zv.ty = sh <= zv.bh ? (zv.bh - sh) / 2 : clamp(zv.ty, zv.bh - sh, 0);
  const tr = `translate(${zv.tx}px,${zv.ty}px) scale(${s})`;
  $('#buildCanvas').style.transform = tr; $('#buildOver').style.transform = tr;
  scheduleOverlay();
}
function zFit() {
  const box = $('#zoomBox'), cv = $('#buildCanvas');
  zv.bw = box.clientWidth; zv.bh = box.clientHeight; zv.cw = cv.width; zv.ch = cv.height;
  if (!zv.cw || !zv.bw) return;
  for (const c of [cv, $('#buildOver')]) { c.style.width = zv.cw + 'px'; c.style.height = zv.ch + 'px'; }
  zv.fs = Math.min(zv.bw / zv.cw, zv.bh / zv.ch); zv.z = 1;
  zApply();
}
function zAt(bx, by, nz) { // bx,by — точка в координатах окна
  const s0 = zv.fs * zv.z, cx = (bx - zv.tx) / s0, cy = (by - zv.ty) / s0;
  zv.z = clamp(nz, 1, 10);
  const s1 = zv.fs * zv.z;
  zv.tx = bx - cx * s1; zv.ty = by - cy * s1;
  zApply();
}
function zFocus(cx, cy, z) { // точка в пикселях холста — в центр окна
  zv.z = clamp(z, 1, 10);
  const s = zv.fs * zv.z;
  zv.tx = zv.bw / 2 - cx * s; zv.ty = zv.bh / 2 - cy * s;
  zApply();
}
const nailXY = (i) => geo ? [geo.px(i), geo.py(i)] : [0, 0];

let ovRaf = 0;
function scheduleOverlay() { if (!ovRaf) ovRaf = requestAnimationFrame(() => { ovRaf = 0; drawOverlay(); }); }

function arrowHead(x, ax, ay, bx, by, size) {
  const a = Math.atan2(by - ay, bx - ax);
  x.beginPath(); x.moveTo(bx, by);
  x.lineTo(bx - size * Math.cos(a - 0.4), by - size * Math.sin(a - 0.4));
  x.lineTo(bx - size * Math.cos(a + 0.4), by - size * Math.sin(a + 0.4)); x.closePath(); x.fill();
}
function drawLabel(x, i, text, sc, col) {
  const g = geo.g, nl = g.nails[i], fs = sc * 13, off = sc * 30;
  const tx = nailXY(i)[0] + nl.nx * off, ty = nailXY(i)[1] + nl.ny * off;
  x.font = `700 ${fs}px system-ui, sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle';
  const w = x.measureText(text).width;
  x.fillStyle = '#000'; x.fillRect(tx - w / 2 - sc * 4, ty - fs * 0.75, w + sc * 8, fs * 1.5);
  x.strokeStyle = col || '#fff'; x.lineWidth = sc * 1.2; x.strokeRect(tx - w / 2 - sc * 4, ty - fs * 0.75, w + sc * 8, fs * 1.5);
  x.fillStyle = '#fff'; x.fillText(text, tx, ty);
}
function badge(x, px, py, n, sc, col) {
  x.beginPath(); x.arc(px, py, sc * 11, 0, 7); x.fillStyle = '#000'; x.fill();
  x.lineWidth = sc * 2; x.strokeStyle = col; x.stroke();
  x.font = `700 ${sc * 13}px system-ui, sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillStyle = '#fff'; x.fillText(String(n), px, py + sc * 0.5);
}

function drawOverlay() {
  const cv = $('#buildOver'), r = state.result;
  if (!r || !geo) return;
  const x = cv.getContext('2d');
  x.clearRect(0, 0, cv.width, cv.height);
  const sc = 1 / (zv.fs * zv.z), N = r.cfg.N, p = buildPlan();
  x.lineCap = 'round';
  if (catching && catchSt.nail != null) {
    const nl = catchSt.nail, [nx0, ny0] = nailXY(nl);
    catchSt.list.forEach((v, idx) => {
      const sel = idx === catchSt.sel, col = r.threads[v.th].hex, lw = sel ? 4 : 1.6;
      x.globalAlpha = sel ? 1 : 0.4;
      const line = (a, b, dash) => {
        const [ax, ay] = nailXY(a), [bx, by] = nailXY(b);
        x.setLineDash(dash ? [sc * 9, sc * 7] : []);
        x.strokeStyle = '#000'; x.lineWidth = sc * (lw + 2.6); x.beginPath(); x.moveTo(ax, ay); x.lineTo(bx, by); x.stroke();
        x.strokeStyle = col; x.lineWidth = sc * lw; x.beginPath(); x.moveTo(ax, ay); x.lineTo(bx, by); x.stroke();
        x.setLineDash([]);
        x.fillStyle = col; arrowHead(x, ax, ay, bx - (bx - ax) * 0, by - (by - ay) * 0, sc * (sel ? 16 : 11));
      };
      if (v.prev != null) line(v.prev, nl, true);
      if (v.next != null) line(nl, v.next, false);
      if (v.next != null) {
        const [bx, by] = nailXY(v.next);
        badge(x, nx0 + (bx - nx0) * 0.22, ny0 + (by - ny0) * 0.22, idx + 1, sc * (sel ? 1.15 : 0.9), col);
      }
      x.globalAlpha = 1;
    });
    const v = catchSt.list[catchSt.sel];
    if (v) {
      if (v.prev != null) drawLabel(x, v.prev, nailLabel(v.prev, N), sc);
      if (v.next != null) drawLabel(x, v.next, nailLabel(v.next, N), sc);
    }
    x.beginPath(); x.arc(nx0, ny0, sc * 13, 0, 7); x.strokeStyle = '#fff'; x.lineWidth = sc * 3; x.stroke();
    drawLabel(x, nl, nailLabel(nl, N), sc, '#fff');
    return;
  }
  const s = state.step;
  if (s >= p.total) return;
  const here = locate(p, s), t = r.threads[here.th];
  const a = t.seq[here.i], b = t.seq[here.i + 1], [ax, ay] = nailXY(a), [bx, by] = nailXY(b);
  const [cr, cg, cb] = hexToRgb(t.hex);
  x.strokeStyle = '#000'; x.lineWidth = sc * 6.2; x.beginPath(); x.moveTo(ax, ay); x.lineTo(bx, by); x.stroke();
  x.strokeStyle = `rgb(${cr},${cg},${cb})`; x.lineWidth = sc * 3.2; x.beginPath(); x.moveTo(ax, ay); x.lineTo(bx, by); x.stroke();
  x.fillStyle = '#fff'; arrowHead(x, ax, ay, bx, by, sc * 15);
  for (const [i, lab] of [[a, 'от'], [b, 'к']]) {
    const [px, py] = nailXY(i);
    x.beginPath(); x.arc(px, py, sc * (lab === 'к' ? 9 : 7), 0, 7); x.fillStyle = lab === 'к' ? '#fff' : '#000'; x.fill();
    x.lineWidth = sc * 2.5; x.strokeStyle = lab === 'к' ? '#000' : '#fff'; x.stroke();
    drawLabel(x, i, nailLabel(i, N));
  }
}

function updateBuildView(refit) {
  const r = state.result; if (!r) return;
  const p = buildPlan(), g = p.g, N = r.cfg.N, n = p.total;
  state.step = clamp(state.step, 0, n);
  const s = state.step, done = s >= n;
  const here = done ? null : locate(p, s);
  const label = (th, i) => nailLabel(r.threads[th].seq[i], N);

  $('#stTitle').textContent = done ? 'Готово!' : `Шаг ${s + 1} из ${n}`;
  $('#stProg').style.width = (n ? (s / n) * 100 : 0) + '%';
  if (done) {
    $('#stSub').textContent = 'все нитки натянуты'; $('#stThread').textContent = '';
    $('#stDot').style.background = 'transparent';
  } else {
    const t = r.threads[here.th], left = here.seg.to - here.i;
    $('#stDot').style.background = t.hex;
    $('#stThread').textContent = `«${t.name}»` + (r.threads.length > 1 ? ` · ${here.th + 1}/${r.threads.length}` : '');
    $('#stSub').textContent = `катушка ${here.si + 1}/${p.segs[here.th].length} · ещё ${left} ${plural(left, 'шаг', 'шага', 'шагов')}`;
  }
  if (done) { $('#bigFrom').textContent = label(r.threads.length - 1, r.threads[r.threads.length - 1].seq.length - 1); $('#bigTo').textContent = '—'; }
  else { $('#bigFrom').textContent = label(here.th, here.i); $('#bigTo').textContent = label(here.th, here.i + 1); }
  $('#btnPrev').disabled = s === 0;
  $('#btnNext').disabled = done;

  const note = noteInfo(p, s), nb = $('#buildNote');
  nb.hidden = !note;
  if (note) {
    nb.className = 'snote' + (note.strong ? '' : ' soft');
    nb.innerHTML = `<div><b>${note.title}</b><span>${note.text}</span></div>` +
      (note.fig ? `<button class="sm ghost" data-fig="${note.fig}" data-hex="${note.hex}">Схема</button>` : '');
  }

  // картинка: всё, что уже натянуто, в цветах ниток
  const cv = $('#buildCanvas'), ov = $('#buildOver');
  const out = drawResult(cv, g, r, { alpha: Math.min(0.5, r.alpha * 3), upto: s, lineW: 1, pad: PADPX, q: QB });
  const x = cv.getContext('2d');
  x.fillStyle = 'rgba(0,0,0,.6)';
  g.nails.forEach((nl, i) => { x.beginPath(); x.arc(out.px(i), out.py(i), QB * 1.2, 0, 7); x.fill(); });
  geo = { g, px: out.px, py: out.py };
  const resized = ov.width !== cv.width || ov.height !== cv.height;
  if (resized) { ov.width = cv.width; ov.height = cv.height; }
  if (refit || resized || zv.cw !== cv.width) zFit();
  else scheduleOverlay();
  if (state.follow && zv.z > 1.05 && !done && !catching) {
    const a = r.threads[here.th].seq[here.i], b = r.threads[here.th].seq[here.i + 1];
    const [ax, ay] = nailXY(a), [bx, by] = nailXY(b);
    zFocus((ax + bx) / 2, (ay + by) / 2, zv.z);
  }
}

/* — время и статистика сборки — */
let lastAct = 0, lastTick = Date.now(), lastBreak = 0, lastSave = 0;
const fmtDur = (s) => { const m = Math.round(s / 60); return m >= 60 ? `${Math.floor(m / 60)} ч ${m % 60} мин` : `${m} мин`; };
function actNow() { lastAct = Date.now(); }
function statsTick() {
  const now = Date.now(), dt = (now - lastTick) / 1000; lastTick = now;
  if (!state.result || document.hidden || !$('#stand') || $('#stand').hidden || !document.body.classList.contains('in-stand')) return;
  if ((now - lastAct > 90000 && !autoOn) || dt > 5) return;
  const st = state.stats || (state.stats = { sec: 0, done: 0 });
  st.sec += dt; lastBreak += dt;
  if (now - lastSave > 30000) { lastSave = now; save(false); }
  if (lastBreak > 45 * 60) { lastBreak = 0; toast('Вы работаете уже давно. Сделайте перерыв, разомните руки и глаза.'); }
}
function statsHtml() {
  const st = state.stats || { sec: 0, done: 0 }, p = buildPlan();
  let t = `<div class="stats"><div><small>Время сборки</small><b>${fmtDur(st.sec)}</b></div><div><small>Сделано</small><b>${state.step} из ${p.total}</b></div>`;
  if (st.sec > 120 && st.done >= 10) {
    const rate = st.done / (st.sec / 3600);
    t += `<div><small>Темп</small><b>${Math.round(rate)} нитей/час</b></div><div><small>Осталось</small><b>≈ ${fmtDur(((p.total - state.step) / rate) * 3600)}</b></div>`;
  }
  return t + '</div>';
}
['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach((ev) => window.addEventListener(ev, actNow, { passive: true }));
setInterval(statsTick, 1000);

/* — автоматический такт: сам переходит к следующему шагу через заданное время — */
let autoOn = false, autoEl = 0, autoTimer = 0, autoLast = 0;
const AUTO_MIN = 2, AUTO_MAX = 30;
const autoSec = () => clamp((state.auto && state.auto.sec) || 6, AUTO_MIN, AUTO_MAX);
function autoBlocked() { return !$('#sheet').hidden || catching || tourActive() || document.hidden || $('#stand').hidden; }
function autoUi() {
  const b = $('#btnTempo');
  b.classList.toggle('on', autoOn);
  b.innerHTML = autoOn
    ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/></svg>'
    : '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l10-6.5z"/></svg>';
  $('#tempoVal').textContent = autoSec() + ' с';
  $('.tempo').classList.toggle('run', autoOn);
  if (!autoOn) $('.tempo').style.removeProperty('--p');
}
function autoStop(msg) {
  if (autoTimer) clearInterval(autoTimer); autoTimer = 0; autoOn = false; autoEl = 0; autoUi();
  if (msg) toast(msg);
}
function autoStart() {
  const p = buildPlan(); if (!state.result || state.step >= p.total) { toast('Сборка уже закончена'); return; }
  autoOn = true; autoEl = 0; autoLast = performance.now(); autoUi();
  if (!autoTimer) autoTimer = setInterval(autoTick, 100);
  if (state.auto && state.auto.say !== false && !state.voice) { /* голос включается отдельно в настройках такта */ }
}
function autoTick() {
  const now = performance.now(), dt = now - autoLast; autoLast = now;
  if (!autoOn) return;
  if (autoBlocked() || dt > 1500) return;
  autoEl += dt;
  const sec = autoSec();
  $('.tempo').style.setProperty('--p', Math.min(1, autoEl / (sec * 1000)).toFixed(3));
  if (autoEl >= sec * 1000) {
    autoEl = 0;
    const p = buildPlan();
    if (state.step + 1 >= p.total) { setStep(p.total); autoStop('Все нитки натянуты'); return; }
    if (state.auto && state.auto.tick) beep();
    setStep(state.step + 1);
  }
}
let audioCtx = null;
function beep() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.frequency.value = 880; g.gain.value = 0.06; o.connect(g); g.connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + 0.05);
  } catch (_) { /* без звука */ }
}
function openTempo() {
  const a = state.auto || (state.auto = { sec: 6, tick: false }), v = autoSec();
  openSheet('Такт сборки', `
    <p class="hint">Приложение само переходит к следующему шагу через заданное время. Подберите такт под себя: за это время нужно взять нитку, обвести гвоздь и дойти до следующего.</p>
    <div class="mrow"><label for="tSec">Секунд на шаг: <b id="tSecV">${v}</b></label><input id="tSec" type="range" min="${AUTO_MIN}" max="${AUTO_MAX}" step="1" value="${v}"></div>
    <div class="chips" id="tChips">${[3, 5, 8, 12, 20].map((x) => `<button data-sec="${x}" class="${x === v ? 'on' : ''}">${x} с</button>`).join('')}</div>
    <label class="check"><input type="checkbox" id="tVoice" ${state.voice ? 'checked' : ''}><span>Голос: называть следующий гвоздь на каждом шаге</span></label>
    <label class="check"><input type="checkbox" id="tTick" ${a.tick ? 'checked' : ''}><span>Короткий сигнал при каждом переходе</span></label>
    <p class="hint">Такт ставится на паузу, пока открыто меню или «Поймать нитку», и когда приложение свёрнуто. Кнопка шага вручную начинает отсчёт заново. Если не успеваете, поставьте паузу кнопкой рядом.</p>
    <div class="mrow"><button class="primary" data-act="tempoGo">${autoOn ? 'Продолжить' : 'Запустить'}</button></div>`);
}
function setTempoSec(v) {
  const a = state.auto || (state.auto = { sec: 6, tick: false });
  a.sec = clamp(+v, AUTO_MIN, AUTO_MAX); save(false); autoUi();
  const t = $('#tSecV'); if (t) t.textContent = a.sec;
  $$('#tChips button').forEach((b) => b.classList.toggle('on', +b.dataset.sec === a.sec));
}

function setStep(v, say = true) {
  const r = state.result; if (!r) return;
  autoEl = 0;
  const p = buildPlan();
  const prevStep = state.step; actNow();
  if (v === prevStep + 1 && state.stats) state.stats.done++;
  state.step = clamp(v, 0, p.total);
  save(false); updateBuildView();
  if (say && state.step < p.total) { const h = locate(p, state.step); speak(nailLabel(r.threads[h.th].seq[h.i + 1], r.cfg.N)); }
}

/* — шторки — */
let sheetFrom = null;
function openSheet(title, html) {
  if ($('#sheet').hidden) sheetFrom = document.activeElement;
  $('#sheetTitle').textContent = title; $('#sheetBody').innerHTML = html; $('#sheet').hidden = false;
  const f = $('#sheetBody').querySelector('button, input, select') || $('#sheetClose');
  setTimeout(() => f && f.focus({ preventScroll: true }), 30);
}
const closeSheet = () => {
  $('#sheet').hidden = true;
  if (sheetFrom && document.contains(sheetFrom)) { try { sheetFrom.focus({ preventScroll: true }); } catch (_) { /* элемент пропал */ } }
  sheetFrom = null;
};
/* Интерфейс не масштабируется щипком и двойным касанием; рабочие холсты обрабатывают жесты сами */
['gesturestart', 'gesturechange', 'gestureend'].forEach((ev) => document.addEventListener(ev, (e) => e.preventDefault(), { passive: false }));
document.addEventListener('wheel', (e) => { if (e.ctrlKey && !e.target.closest('canvas, #zoomBox')) e.preventDefault(); }, { passive: false });
let lastTap = 0;
document.addEventListener('touchend', (e) => {
  const now = Date.now();
  if (now - lastTap < 320 && !e.target.closest('canvas, #zoomBox, input, textarea')) e.preventDefault();
  lastTap = now;
}, { passive: false });
/* Esc закрывает окна; кнопки-переключатели сообщают своё состояние экранным дикторам */
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || tourActive()) return;
  if (!$('#drawer').hidden) $('#drawer').hidden = true;
  else if (!$('#catch').hidden) $('#catchClose').click();
  else if (!$('#sheet').hidden) closeSheet();
});
function syncPressed() {
  $$('.chips button, .seg button, #shapeGrid button, .seg4 button, .ib').forEach((b) => {
    if (b.classList.contains('on') || b.hasAttribute('aria-pressed') || b.closest('.chips, .seg, #shapeGrid, .seg4') || b.id === 'btnBg' || b.id === 'btnBrush') b.setAttribute('aria-pressed', b.classList.contains('on') ? 'true' : 'false');
  });
}
new MutationObserver(() => { clearTimeout(syncPressed.t); syncPressed.t = setTimeout(syncPressed, 60); })
  .observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });

function marksHtml() {
  const m = (state.marks || []).slice().sort((a, b) => a - b);
  return `<div class="mrow"><button class="ghost" data-act="mark">⚑ Отметить шаг ${state.step + 1} (проверить позже)</button></div>` +
    (m.length ? `<div class="mrow"><label>Отмеченные шаги</label><div class="chips">${m.map((x) => `<button data-act="gomark" data-s="${x}">${x + 1}</button>`).join('')}</div><small class="hint">Нажмите, чтобы вернуться. Долгое нажатие снимает отметку.</small></div>` : '');
}
function openMenu() {
  const r = state.result, p = buildPlan();
  openSheet('Меню сборки', statsHtml() + marksHtml() + `
    <div class="mrow"><label for="mStep">Перейти к шагу</label><div class="row tight"><input id="mStep" type="number" inputmode="numeric" min="1" max="${p.total}" value="${Math.min(p.total, state.step + 1)}"><button class="ghost" data-act="jump">Перейти</button></div></div>
    <div class="mrow two"><button class="ghost" data-act="back10">−10 шагов</button><button class="ghost" data-act="fwd10">+10 шагов</button></div>
    <label class="check"><input type="checkbox" id="mFollow" ${state.follow ? 'checked' : ''}><span>Следить за гвоздём при увеличении</span></label>
    <label class="check"><input type="checkbox" id="mVoice" ${state.voice ? 'checked' : ''}><span>Голос: называть следующий гвоздь</span></label>
    <div class="mrow two"><button class="ghost" data-act="figjoin">Как соединять нитки</button><button class="ghost" data-act="prep">Список покупок</button></div>
    <div class="mrow"><button class="ghost" data-act="export">Сохранить проект в файл</button></div>
    <div class="mrow two"><button class="ghost" data-act="stencil">Трафареты</button><button class="ghost" data-act="steps">Список шагов (PDF)</button></div>
    <div class="mrow"><button class="ghost" data-act="tips">Подсказки по экрану</button></div>
    <div class="mrow"><button class="ghost warnbtn" data-act="reset">Сбросить прогресс</button></div>`);
}
$('#sheetClose').addEventListener('click', closeSheet);
$('#sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') closeSheet(); });
$('#sheetBody').addEventListener('input', (e) => { if (e.target.id === 'tSec') { setTempoSec(e.target.value); const s = $('#tSec'); if (s) s.value = autoSec(); } });
$('#sheetBody').addEventListener('change', (e) => {
  if (e.target.id === 'tVoice') { state.voice = e.target.checked; save(false); }
  if (e.target.id === 'tTick') { (state.auto || (state.auto = { sec: 6 })).tick = e.target.checked; save(false); if (e.target.checked) beep(); }
  if (e.target.id === 'mFollow') { state.follow = e.target.checked; save(false); }
  if (e.target.id === 'mVoice') { state.voice = e.target.checked; save(false); if (state.voice) setStep(state.step); }
});
$('#sheetBody').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const a = b.dataset.act, r = state.result;
  if (a === 'mark') {
    const m = state.marks || (state.marks = []);
    if (!m.includes(state.step)) m.push(state.step);
    save(false); toast(`Шаг ${state.step + 1} отмечен`); openMenu(); return;
  }
  if (a === 'gomark') { setStep(+b.dataset.s, false); closeSheet(); return; }
  if (a === 'tempoGo') { closeSheet(); autoStart(); return; }
  if (a === 'tips') { closeSheet(); setTimeout(() => tipsFor('build', true), 150); return; }
  if (a === 'jump') { const v = parseInt($('#mStep').value, 10); if (v >= 1) { setStep(v - 1, false); closeSheet(); } }
  if (a === 'back10') { setStep(state.step - 10, false); closeSheet(); }
  if (a === 'fwd10') { setStep(state.step + 10, false); closeSheet(); }
  if (a === 'figjoin') { const h = r.threads[Math.min(r.threads.length - 1, locate(buildPlan(), Math.min(state.step, buildPlan().total - 1)).th)].hex; openSheet('Как соединять нитки', joinHtml(h, h)); }
  if (a === 'export') { await flush(); exportProject(state.id); }
  if (a === 'prep') { closeSheet(); show('prep'); }
  if (a === 'stencil') { closeSheet(); show('stencil'); }
  if (a === 'steps') { b.disabled = true; await makeStepsPdf(); b.disabled = false; }
  if (a === 'reset' && confirm('Сбросить прогресс сборки на первый шаг?')) { setStep(0, false); closeSheet(); }
});
{ let lp = 0;
  $('#sheetBody').addEventListener('pointerdown', (e) => {
    const b = e.target.closest('[data-act="gomark"]'); if (!b) return;
    clearTimeout(lp); lp = setTimeout(() => {
      state.marks = (state.marks || []).filter((x) => x !== +b.dataset.s); b.dataset.act = 'x'; b.remove(); save(false); toast('Отметка снята');
    }, 700);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => $('#sheetBody').addEventListener(ev, () => clearTimeout(lp)));
}
$('#buildNote').addEventListener('click', (e) => {
  const b = e.target.closest('[data-fig]'); if (!b) return;
  const h = b.dataset.hex;
  openSheet(b.dataset.fig === 'join' ? 'Как соединять нитки' : 'Как привязать нитку', b.dataset.fig === 'join' ? joinHtml(h, h) : startHtml(h));
});

/* — «Поймать нитку»: нитка порвалась, не помню, где остановился — */
let catching = false;
const catchSt = { nail: null, th: -1, sel: 0, list: [], pick: false, sector: 0 };
function visitsOf(nail) {
  const r = state.result, p = buildPlan(), out = [];
  r.threads.forEach((t, th) => {
    for (let i = 0; i < t.seq.length; i++) if (t.seq[i] === nail) {
      out.push({
        th, i, prev: i > 0 ? t.seq[i - 1] : null, next: i < t.seq.length - 1 ? t.seq[i + 1] : null,
        arr: i > 0 ? p.off[th] + i - 1 : null, leave: i < t.seq.length - 1 ? p.off[th] + i : null,
      });
    }
  });
  return out.sort((a, b) => (a.leave ?? 1e9) - (b.leave ?? 1e9));
}
function dirText(a, b, N) {
  const d = (b - a + N) % N, cw = d <= N / 2, k = cw ? d : N - d;
  if (k > N * 0.4) return `через картину, почти напротив (${k} гв.)`;
  return `${cw ? 'по часовой' : 'против часовой'}, на ${k} ${plural(k, 'гвоздь', 'гвоздя', 'гвоздей')}`;
}
function openCatch() {
  const r = state.result, p = buildPlan(), N = r.cfg.N, q = N / 4;
  catching = true; catchSt.pick = false;
  if (catchSt.nail == null || true) {
    const cur = state.step < p.total ? locate(p, state.step) : null;
    catchSt.nail = cur ? r.threads[cur.th].seq[cur.i] : r.threads[r.threads.length - 1].seq.at(-1);
  }
  catchSt.th = -1;
  catchSt.sector = Math.floor(catchSt.nail / q);
  $('#catchSectors').innerHTML = ['A', 'B', 'C', 'D'].map((l, i) => `<button data-sec="${i}">${l}</button>`).join('');
  $('#catchNum').max = q - 1;
  $('#catchThreads').innerHTML = r.threads.length > 1
    ? `<button data-th="-1" class="on">Все цвета</button>` + r.threads.map((t, i) => `<button data-th="${i}">${dot(t.hex)}${esc(t.name)}</button>`).join('') : '';
  $('#catch').hidden = false; $('#stand').classList.add('catching');
  catchRender(true);
  layoutCatch();
}
function layoutCatch() {
  const h = ($('#catch').hidden || matchMedia('(min-width: 900px)').matches) ? 0 : $('#catch .sheetbox').offsetHeight;
  $('#standBoard').style.paddingBottom = h + 'px';
  requestAnimationFrame(() => { zFit(); });
}
function closeCatch(silent) {
  if (!catching) return;
  catching = false; catchSt.pick = false;
  $('#catch').hidden = true; $('#stand').classList.remove('catching');
  $('#catchPickMsg').hidden = true;
  $('#standBoard').style.paddingBottom = '';
  if (!silent) { zFit(); updateBuildView(); }
}
function catchRender(focus) {
  const r = state.result, p = buildPlan(), N = r.cfg.N, q = N / 4, nail = catchSt.nail;
  $$('#catchSectors button').forEach((b) => b.classList.toggle('on', +b.dataset.sec === catchSt.sector));
  $$('#catchThreads button').forEach((b) => b.classList.toggle('on', +b.dataset.th === catchSt.th));
  if (document.activeElement !== $('#catchNum')) $('#catchNum').value = nail % q;
  let list = visitsOf(nail);
  if (catchSt.th >= 0) list = list.filter((v) => v.th === catchSt.th);
  catchSt.list = list;
  const s = state.step;
  if (!list.some((_, i) => i === catchSt.sel)) catchSt.sel = 0;
  const cur = list.findIndex((v) => v.leave === s);
  if (focus && cur >= 0) catchSt.sel = cur;
  const lab = (i) => nailLabel(i, N);
  let html = `<p class="hint tight">Гвоздь <b>${lab(nail)}</b>: нитка проходит ${list.length ? `${list.length} ${plural(list.length, 'раз', 'раза', 'раз')}` : 'ни разу'}. Пунктир — откуда пришла, сплошная — куда уходит.</p>`;
  const v = list[catchSt.sel];
  if (v) {
    if (v.leave == null) html += '<p class="hint">Это конец нитки. Здесь продолжать нечего.</p>';
    else {
      const back = s - v.leave;
      html += `<button class="primary wide" data-resume="${catchSt.sel}">Продолжить отсюда: шаг ${v.leave + 1}${v.leave === s ? ' (вы уже здесь)' : ''}</button>`;
      if (back > 0) html += `<p class="hint">Вернёмся на ${back} ${plural(back, 'шаг', 'шага', 'шагов')}: нитки, протянутые после этого места, распустите до гвоздя ${lab(nail)}.</p>`;
      if (back < 0) html += `<p class="hint">Перейдём вперёд на ${-back} ${plural(-back, 'шаг', 'шага', 'шагов')}: вы протянули больше, чем отмечено.</p>`;
    }
  }
  html += '<div class="vlist">' + list.map((v, i) => {
    const t = r.threads[v.th];
    const st = v.leave == null ? 'конец нитки' : v.leave < s ? 'уже натянуто' : v.leave === s ? 'сейчас здесь' : 'ещё впереди';
    const from = v.prev != null ? `пришла с <b>${lab(v.prev)}</b>` : 'начало нитки';
    const to = v.next != null ? `уходит на <b>${lab(v.next)}</b>, ${dirText(nail, v.next, N)}` : 'дальше нитки нет';
    const steps = `шаг ${v.arr != null ? v.arr + 1 : '—'} → ${v.leave != null ? v.leave + 1 : '—'}`;
    return `<button class="visit${i === catchSt.sel ? ' on' : ''}" data-v="${i}"><i style="background:${t.hex}">${i + 1}</i><span><em>${st}</em> ${steps}<br>${from}, ${to}</span></button>`;
  }).join('') + '</div>';
  $('#catchRes').innerHTML = html;
  drawOverlay();
  if (v && v.next != null && catching) {
    // показываем всю картину, если выбранный вариант вне видимой области
  }
  if (!$('#catch').hidden) layoutCatch();
}
function catchSetNail(i) {
  catchSt.nail = i; catchSt.sector = Math.floor(i / (state.result.cfg.N / 4)); catchSt.sel = 0;
  catchRender(true);
}
function catchFromInputs() {
  const q = state.result.cfg.N / 4, num = parseInt($('#catchNum').value, 10);
  if (!(num >= 0 && num < q)) return;
  catchSt.nail = catchSt.sector * q + num; catchSt.sel = 0; catchRender(true);
}
function initCatch() {
  $('#btnLost').addEventListener('click', openCatch);
  $('#catchClose').addEventListener('click', () => closeCatch());
  $('#catchSectors').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    catchSt.sector = +b.dataset.sec; catchFromInputs(); catchRender();
  });
  $('#catchNum').addEventListener('input', catchFromInputs);
  $('#catchThreads').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    catchSt.th = +b.dataset.th; catchSt.sel = 0; catchRender();
  });
  $('#catchPick').addEventListener('click', () => {
    catchSt.pick = true; $('#catchPickMsg').hidden = false;
    $('#catchBody').hidden = true; layoutCatch();
  });
  const endPick = () => { catchSt.pick = false; $('#catchPickMsg').hidden = true; $('#catchBody').hidden = false; layoutCatch(); };
  $('#catchPickCancel').addEventListener('click', endPick);
  $('#catchRes').addEventListener('click', (e) => {
    const v = e.target.closest('.visit');
    if (v) { catchSt.sel = +v.dataset.v; catchRender(); return; }
    const rs = e.target.closest('[data-resume]');
    if (rs) {
      const vis = catchSt.list[+rs.dataset.resume];
      closeCatch(true); setStep(vis.leave, false);
      $('#zFit').click();
      toast(`Продолжаем с шага ${vis.leave + 1}`);
    }
  });
  window.__catchTap = (nail) => { catchSetNail(nail); endPick(); };
}

/* — жесты на холсте сборки — */
function initStandGestures() {
  const box = $('#zoomBox'), pts = new Map();
  let moved = 0, start = null;
  const rel = (e) => { const r = box.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  box.addEventListener('pointerdown', (e) => {
    box.setPointerCapture(e.pointerId); pts.set(e.pointerId, rel(e));
    if (pts.size === 1) { moved = 0; start = rel(e); }
  });
  box.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    const prev = pts.get(e.pointerId), cur = rel(e);
    if (pts.size === 1) {
      zv.tx += cur.x - prev.x; zv.ty += cur.y - prev.y;
      moved += Math.abs(cur.x - prev.x) + Math.abs(cur.y - prev.y);
      pts.set(e.pointerId, cur);
      if (moved > 6) zApply();
    } else if (pts.size === 2) {
      const before = [...pts.values()];
      const d0 = Math.hypot(before[0].x - before[1].x, before[0].y - before[1].y);
      const m0 = { x: (before[0].x + before[1].x) / 2, y: (before[0].y + before[1].y) / 2 };
      pts.set(e.pointerId, cur);
      const a = [...pts.values()];
      const d1 = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y);
      const m1 = { x: (a[0].x + a[1].x) / 2, y: (a[0].y + a[1].y) / 2 };
      moved = 99;
      zv.tx += m1.x - m0.x; zv.ty += m1.y - m0.y;
      if (d0 > 0) zAt(m1.x, m1.y, zv.z * (d1 / d0));
    }
  });
  const up = (e) => {
    const wasOne = pts.size === 1;
    pts.delete(e.pointerId);
    if (wasOne && moved <= 6 && catching && catchSt.pick && start) {
      const s = zv.fs * zv.z, cx = (start.x - zv.tx) / s, cy = (start.y - zv.ty) / s;
      let best = -1, bd = 1e9;
      const N = state.result.cfg.N;
      for (let i = 0; i < N; i++) { const [px, py] = nailXY(i), dd = Math.hypot(px - cx, py - cy); if (dd < bd) { bd = dd; best = i; } }
      if (best >= 0 && bd * s < 34) window.__catchTap(best);
      else toast('Коснитесь точнее: ближе к нужному гвоздю');
    }
  };
  box.addEventListener('pointerup', up);
  box.addEventListener('pointercancel', (e) => pts.delete(e.pointerId));
  box.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = box.getBoundingClientRect();
    zAt(e.clientX - r.left, e.clientY - r.top, zv.z * Math.exp(-e.deltaY * 0.0018));
  }, { passive: false });
  box.addEventListener('dblclick', (e) => {
    const r = box.getBoundingClientRect();
    if (zv.z > 1.2) zFit(); else zAt(e.clientX - r.left, e.clientY - r.top, 3);
  });
  $('#zFit').addEventListener('click', zFit);
  const toNail = (which) => {
    const r = state.result, p = buildPlan(); if (state.step >= p.total) return;
    const h = locate(p, state.step), t = r.threads[h.th];
    const [px, py] = nailXY(t.seq[h.i + (which === 'to' ? 1 : 0)]);
    zFocus(px, py, Math.max(zv.z, 3.2));
  };
  $('#zFrom').addEventListener('click', () => toNail('from'));
  $('#zTo').addEventListener('click', () => toNail('to'));
  addEventListener('resize', () => { if (!$('#stand').hidden) { layoutCatch(); zFit(); } });
}

function initBuildView() {
  $('#btnNext').addEventListener('click', () => setStep(state.step + 1));
  $('#btnPrev').addEventListener('click', () => setStep(state.step - 1));
  $('#stHome').addEventListener('click', goHome);
  $('#btnMore').addEventListener('click', openMenu);
  initPreview();
  $('#btnTempo').addEventListener('click', () => (autoOn ? autoStop() : autoStart()));
  $('#btnTempoSet').addEventListener('click', openTempo);
  $('#tempoVal').textContent = autoSec() + ' с';
  $('#sheetBody').addEventListener('click', (e) => { const b = e.target.closest('#tChips button'); if (b) { setTempoSec(b.dataset.sec); const s = $('#tSec'); if (s) s.value = autoSec(); } });
  initCatch(); initStandGestures();
  document.addEventListener('keydown', (e) => {
    if ($('#stand').hidden || !$('#sheet').hidden || catching || /INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
    if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'Enter' || e.key === 'PageDown') { e.preventDefault(); setStep(state.step + 1); }
    if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); setStep(state.step - 1); }
  });
}

/* ───────────── запуск ───────────── */
async function migrateLegacy() {
  try {
    const raw = localStorage.getItem(LEGACY_KEY); if (!raw) return;
    const s = JSON.parse(raw);
    if (s && (s.imgData || s.result)) {
      const id = uid(); s.id = id; s.name = 'Мой проект'; s.named = true; s.created = Date.now();
      resetState(s); state.id = id;
      if (state.imgData) { try { await setImage(state.imgData); } catch (_) { img = null; } }
      await persist();
      resetState({}); img = null; subj = null;
    }
    localStorage.removeItem(LEGACY_KEY);
  } catch (_) { /* повреждено */ }
}

async function init() {
  resetState({});
  initProjects(); initCanvasView(); initImageView(); initCalcView(); initPrepView(); initStencilView(); initBuildView();
  store.persistStorage();
  await migrateLegacy();
  show('projects');
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  window.__nitko = { state, geom, drawResult, geomFor, makeTarget, runCalc, show, buildPlan, openProject, newProject, setImage, autoFrame, loadFile, persist, openCatch, setStep };
}
init();
