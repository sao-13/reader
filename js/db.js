// Everything lives in this browser's IndexedDB: book details, the files, and annotations.
// Each Google account has a library of its own, next to the one used while signed out.
const parse = s => { try { return JSON.parse(s); } catch { return null; } };
export const account = parse(localStorage['reader.account'] || 'null');
export const libraryOf = acct => acct ? `reader-${acct.id}` : 'reader';

const connect = (name, setup) => {
  let p;
  const open = () => p ??= new Promise((ok, no) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => setup(r.result);
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); p = null; }; ok(r.result); };
    r.onerror = () => no(r.error);
  });
  return async (stores, mode, fn) => {
    const tx = (await open()).transaction(stores, mode);
    return new Promise((ok, no) => {
      const req = fn(tx);
      tx.oncomplete = () => ok(req?.result);
      tx.onerror = tx.onabort = () => no(tx.error);
    });
  };
};
const larger = (into, from) => { for (const [k, v] of Object.entries(from || {})) if (Number.isFinite(v) && v > (into[k] || 0)) into[k] = v; return into; };
// Used to tell this browser's reading time apart from other devices'.
const device = () => localStorage['reader.device'] ||= 'd' + Math.random().toString(36).slice(2, 10);
export const dayKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function openLibrary(name) {
  const run = connect(name, d => {
    d.createObjectStore('books', { keyPath: 'id' });
    d.createObjectStore('files');
    d.createObjectStore('annos', { keyPath: 'id' }).createIndex('book', 'bookId');
  });
  // Reading time, and when things were deleted, sit in a database of their own so the library itself never needs converting.
  const log = connect(name + '-log', d => d.createObjectStore('kv'));
  const get = key => log('kv', 'readonly', t => t.objectStore('kv').get(key));
  const update = (key, fn) => log('kv', 'readwrite', t => { const s = t.objectStore('kv'), r = s.get(key); r.onsuccess = () => s.put(fn(r.result), key); });
  const gone = async () => ({ books: {}, annos: {}, ...await get('gone') });
  const drop = (kind, id, when = Date.now()) => update('gone', g => { g = { books: {}, annos: {}, ...g }; larger(g[kind], { [id]: when }); return g; });
  const changed = () => { localStorage[`changed:${name}`] = Date.now(); };
  const put = a => run('annos', 'readwrite', t => t.objectStore('annos').put(a));
  const self = {
    name, get, update, gone,
    books: () => run('books', 'readonly', t => t.objectStore('books').getAll()),
    book: id => run('books', 'readonly', t => t.objectStore('books').get(id)),
    putBook: b => { changed(); return run('books', 'readwrite', t => t.objectStore('books').put(b)); },
    async addBook(b, file) {
      const g = (await gone()).books[b.id]; if (g >= b.added) b.added = Math.max(Date.now(), g + 1); // added again after being removed
      await self.addRaw(b, file); changed();
    },
    addRaw: (b, file) => run(['books', 'files'], 'readwrite', t => { t.objectStore('files').put(file, b.id); t.objectStore('books').put(b); }),
    file: id => run('files', 'readonly', t => t.objectStore('files').get(id)),
    // Annotations are kept when a book is removed, so importing it again brings them back.
    async removeBook(id) { await self.removeRaw(id); await drop('books', id); changed(); },
    removeRaw: id => run(['books', 'files'], 'readwrite', t => { t.objectStore('books').delete(id); t.objectStore('files').delete(id); }),
    // Changes a stored book in one step, so nothing written meanwhile is lost.
    patchBook: (id, fn) => run('books', 'readwrite', t => { const s = t.objectStore('books'), r = s.get(id); r.onsuccess = () => { if (r.result) { fn(r.result); s.put(r.result); } }; }),
    annos: id => run('annos', 'readonly', t => id ? t.objectStore('annos').index('book').getAll(id) : t.objectStore('annos').getAll()),
    async putAnno(a) { // written first, since the page may be closing
      changed(); await put(a);
      const g = (await gone()).annos[a.id]; if (g >= (a.updated || 0)) { a.updated = g + 1; await put(a); } // brought back with Undo
    },
    async putAnnos(list) {
      const g = (await gone()).annos; for (const a of list) if (g[a.id] >= (a.updated || 0)) a.updated = g[a.id] + 1;
      await run('annos', 'readwrite', t => { for (const a of list) t.objectStore('annos').put(a); }); changed();
    },
    async removeAnno(id) { await run('annos', 'readwrite', t => t.objectStore('annos').delete(id)); await drop('annos', id); changed(); },
    // For syncing: takes in newer notes and drops the ones deleted elsewhere.
    mergeAnnos: (list, dead) => run('annos', 'readwrite', t => {
      const s = t.objectStore('annos');
      for (const a of list) { const r = s.get(a.id); r.onsuccess = () => { if (!r.result || (r.result.updated || 0) < a.updated) s.put(a); }; }
      for (const [id, when] of dead) { const r = s.get(id); r.onsuccess = () => { if (r.result && (r.result.updated || 0) <= when) s.delete(id); }; }
    }),
    mergeGone: g => update('gone', mine => ({ books: larger({ ...mine?.books }, g.books), annos: larger({ ...mine?.annos }, g.annos) })),
    // Seconds read, per day and per device. They only grow, so two copies are joined by keeping the larger of each.
    days: async () => await get('days') || {},
    addTime: sec => { changed(); return update('days', d => { d ||= {}; const k = dayKey(new Date()), dev = device(); d[k] ||= {}; d[k][dev] = Math.round(((d[k][dev] || 0) + sec) * 10) / 10; return d; }); },
    mergeDays: days => update('days', d => { d ||= {}; for (const [k, v] of Object.entries(days || {})) if (/^\d{4}-\d\d-\d\d$/.test(k) && v && typeof v === 'object') d[k] = larger(d[k] || {}, v); return d; }),
    unsynced: () => Number(localStorage[`changed:${name}`] || 0) >= Number(localStorage[`synced:${name}`] || 0),
    synced: when => { localStorage[`synced:${name}`] = when; },
    syncedAt: () => Number(localStorage[`synced:${name}`] || 0),
  };
  return self;
}
export function deleteLibrary(name) {
  for (const n of [name, name + '-log']) indexedDB.deleteDatabase(n);
  localStorage.removeItem(`changed:${name}`); localStorage.removeItem(`synced:${name}`);
}
// Signing out clears that account's books from this browser. It happens here, before anything has them open.
for (const n of parse(localStorage['reader.wipe'] || '[]') || []) deleteLibrary(n);
localStorage.removeItem('reader.wipe');
export const db = openLibrary(libraryOf(account));
