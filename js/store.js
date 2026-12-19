// Хранилище проектов: IndexedDB (большие данные: фото и схема нитки), запасной вариант — localStorage.
// Два «ящика»: p — полный проект, m — лёгкая карточка для списка.

const DB = 'nitkografiya', VER = 1;
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    try {
      if (!window.indexedDB) throw new Error('IndexedDB недоступна');
      const r = indexedDB.open(DB, VER);
      r.onupgradeneeded = () => {
        r.result.createObjectStore('p', { keyPath: 'id' });
        r.result.createObjectStore('m', { keyPath: 'id' });
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.onblocked = () => reject(new Error('blocked'));
    } catch (e) { reject(e); }
  });
  dbp.catch(() => { /* ниже сработает запасной вариант */ });
  return dbp;
}

async function run(stores, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    let out;
    try { out = fn(...stores.map((s) => tx.objectStore(s))); } catch (e) { reject(e); return; }
    tx.oncomplete = () => resolve(out && 'result' in out ? out.result : out);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('abort'));
  });
}

/* ───── запасной вариант: localStorage ───── */
const LS = {
  get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (_) { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (_) { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch (_) { /* ок */ } },
  keys(prefix) { const out = []; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(prefix)) out.push(k); } } catch (_) { /* ок */ } return out; },
};
let useLS = false;
async function guard(fnIdb, fnLs) {
  if (useLS) return fnLs();
  try { return await fnIdb(); } catch (e) { useLS = true; return fnLs(); }
}

export function storageKind() { return useLS ? 'localStorage' : 'IndexedDB'; }

export async function putProject(rec, meta) {
  return guard(
    () => run(['p', 'm'], 'readwrite', (p, m) => { p.put(rec); m.put(meta); }),
    () => {
      const ok = LS.set('nitko.p.' + rec.id, rec);
      if (!ok) LS.set('nitko.p.' + rec.id, { ...rec, state: { ...rec.state, imgData: null } });
      LS.set('nitko.m.' + meta.id, meta);
    });
}

export async function getProject(id) {
  return guard(
    () => run(['p'], 'readonly', (p) => p.get(id)),
    () => LS.get('nitko.p.' + id));
}

export async function listMeta() {
  const arr = await guard(
    () => run(['m'], 'readonly', (m) => m.getAll()),
    () => LS.keys('nitko.m.').map((k) => LS.get(k)).filter(Boolean));
  return (arr || []).sort((a, b) => b.updated - a.updated);
}

export async function deleteProject(id) {
  return guard(
    () => run(['p', 'm'], 'readwrite', (p, m) => { p.delete(id); m.delete(id); }),
    () => { LS.del('nitko.p.' + id); LS.del('nitko.m.' + id); });
}

export const lastId = () => { try { return localStorage.getItem('nitko.last'); } catch (_) { return null; } };
export const setLastId = (id) => { try { localStorage.setItem('nitko.last', id); } catch (_) { /* ок */ } };

/** Просим браузер не удалять данные при нехватке места (важно для iPhone и Android). */
export async function persistStorage() {
  try { if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist(); } catch (_) { /* ок */ }
  return false;
}
