import { db, account, openLibrary, libraryOf } from './db.js';
import { readDetails, openFlow, openPdf, shrink, BookError } from './formats.js';
import { FlowView } from './flowview.js';
import { PdfView } from './pdfview.js';
import { Notes } from './notes.js';
import { packLibrary, unpackLibrary, applyState, safeAnno, CLOTH } from './backup.js';
import { trackReading, keepTime, calendar } from './tracker.js';
import { sync, connect, forget, signedIn, canSignIn, loadGoogle } from './sync.js';
import { linked, link, unlink, share } from './link.js';

// ---------- helpers ----------
const $ = s => document.querySelector(s);
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k === 'value' || k === 'checked') e[k] = v;
    else if (k === 'style' && typeof v === 'object') for (const [p, x] of Object.entries(v)) e.style.setProperty(p, x);
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter(x => x != null && x !== false));
  return e;
}
const ICONS = {
  back: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7', list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01', search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM16 16l4 4',
  two: 'M3 5h8v14H3zM13 5h8v14h-8z', mark: 'M7 4h10v16l-5-4-5 4z', book: 'M6 3h11a2 2 0 012 2v14a2 2 0 01-2 2H6zM6 3v18M10 8h5M10 12h5M3.5 7H6M3.5 12H6M3.5 17H6', box: 'M4 8V5a1 1 0 011-1h3M16 4h3a1 1 0 011 1v3M20 16v3a1 1 0 01-1 1h-3M8 20H5a1 1 0 01-1-1v-3M9 12h6M12 9v6',
  sticky: 'M5 4h14v10l-6 6H5zM19 14h-6v6', more: 'M5 12h.01M12 12h.01M19 12h.01', trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13', close: 'M6 6l12 12M18 6L6 18',
  pop: 'M13 5h6v6M19 5l-8 8M11 6H6a1 1 0 00-1 1v11a1 1 0 001 1h11a1 1 0 001-1v-5', dock: 'M4 5h16v14H4zM14 5v14', save: 'M12 4v11M7 11l5 5 5-5M5 20h14', plus: 'M12 5v14M5 12h14',
  sun: 'M12 8a4 4 0 100 8 4 4 0 000-8zM12 3v1.5M12 19.5V21M3 12h1.5M19.5 12H21M5.6 5.6l1 1M17.4 17.4l1 1M18.4 5.6l-1 1M6.6 17.4l-1 1', warm: 'M12 3s6 5.5 6 11a6 6 0 01-12 0c0-2 1-4 2.5-5 0 2 1 3 2 3 1.500-2 1.500-6 1.500-9z',
};
function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS(s.namespaceURI, 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'i'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', ICONS[name]);
  if (name === 'more' || name === 'list') p.setAttribute('stroke-width', name === 'more' ? 2.6 : 1.8);
  s.append(p); return s;
}
const ib = (name, label, onclick, cls = '') => h('button', { class: 'ib ' + cls, 'aria-label': label, title: label, onclick }, icon(name));
const wait = (fn, ms) => { let t; const f = (...a) => { clearTimeout(t); t = setTimeout(() => { t = null; fn(...a); }, ms); }; f.now = (...a) => { if (t) { clearTimeout(t); t = null; fn(...a); } }; return f; };
const typing = () => /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) && document.activeElement.type !== 'range';
const slug = s => s.replace(/[\\/:*?"<>|]+/g, '').trim().slice(0, 80) || 'Book';

function toast(text, action, fn, ms = 5000) {
  const t = h('div', { class: 'toast' }, h('span', {}, text), (Array.isArray(action) ? action : action ? [[action, fn]] : []).map(([label, run]) => h('button', { onclick: () => { t.remove(); run(); } }, label)));
  $('#toasts').append(t); if (ms) setTimeout(() => t.remove(), ms); return t;
}
function ask(title, body, buttons, onclose) {
  const d = h('dialog', { onclose: () => { d.remove(); onclose?.(); } }, h('h2', {}, title), body, h('div', { class: 'row' }, buttons.map(([label, cls, fn]) => h('button', { class: 'btn ' + cls, onclick: () => { fn?.(); d.close(); } }, label))));
  document.body.append(d); d.showModal(); return d;
}
function download(name, data, type) {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type })), a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
}
let closeMenu = null, menuBtn = null;
function popMenu(btn, kids, cls = '') { // btn: the button it belongs to, or a { x, y } point
  const same = btn instanceof Element && menuBtn === btn; closeMenu?.(); if (same) return null;
  const m = h('div', { class: 'menu ' + cls, role: 'menu' }, kids), r = btn instanceof Element ? btn.getBoundingClientRect() : new DOMRect(btn.x, btn.y, 0, 0);
  (cur ? $('#reader') : document.body).append(m);
  m.style.left = Math.max(8, Math.min(r.width ? r.right - m.offsetWidth : r.left, innerWidth - m.offsetWidth - 8)) + 'px';
  m.style.top = Math.max(8, r.bottom + m.offsetHeight + 8 > innerHeight ? r.top - m.offsetHeight - 4 : r.bottom + 4) + 'px';
  const out = e => { if (!m.contains(e.target) && !(btn instanceof Element && btn.contains(e.target))) closeMenu?.(); };
  addEventListener('pointerdown', out, true); m.tabIndex = -1; m.focus({ preventScroll: true }); menuBtn = btn;
  closeMenu = () => { m.remove(); removeEventListener('pointerdown', out, true); closeMenu = menuBtn = null; };
  return m;
}
const menu = (btn, items) => popMenu(btn, items.map(([label, fn, cls]) => h('button', { class: cls || '', role: 'menuitem', onclick: () => { closeMenu(); fn(); } }, label)));

// ---------- settings ----------
const THEMES = {
  white: ['White', '#ffffff', '#1d1d1f'],
  paper: ['Paper', '#f7f4ed', '#2b2a27'],
  sepia: ['Sepia', '#e9dfcd', '#5c3d24'],
  news: ['Newsprint', '#e3e2de', '#262626'],
  sage: ['Sage', '#dfe5da', '#28332a'],
  mist: ['Mist', '#e2e8ed', '#212c35'],
  slate: ['Slate', '#363b42', '#dde1e6'],
  dusk: ['Dusk', '#252937', '#cfd4e2'],
  night: ['Night', '#000000', '#b9b9bd'],
};
const FONTS = {
  book: ['Book’s own', 'Literata, Georgia, serif'], literata: ['Literata', 'Literata, serif'], georgia: ['Georgia', 'Georgia, serif'],
  palatino: ['Palatino', '"Palatino Linotype", Palatino, "Book Antiqua", serif'], sans: ['Clean sans', 'var(--ui)'], atkinson: ['Atkinson', 'Atkinson, sans-serif'],
  dyslexic: ['OpenDyslexic', 'OpenDyslexic, sans-serif'], mono: ['Typewriter', '"Courier New", Courier, monospace'],
};
const COLORS = { yellow: 'Yellow', green: 'Green', blue: 'Blue', pink: 'Pink', purple: 'Purple', line: 'Red line' };
const opts = {
  theme: 'white', customBg: '#f3ead8', customFg: '#2b2b2b', brightness: 100, warmth: 0, font: 'book', size: 19, lh: 1.6, margin: 2, just: false, heavy: false,
  mode: 'pages', spread: 'auto', zoom: 1, color: 'yellow', notebook: false, float: false, fx: null, fy: 80, sort: 'opened', pdfTwo: false, nbW: 368, fw: 350, fh: 560,
};
try { Object.assign(opts, JSON.parse(localStorage.reader || '{}')); } catch { /* start fresh */ }
const saveOpts = () => { localStorage.reader = JSON.stringify(opts); };
const lum = hex => { const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255); return .2126 * r ** 2.2 + .7152 * g ** 2.2 + .0722 * b ** 2.2; };
const themeColors = () => opts.theme === 'custom' ? [opts.customBg, opts.customFg] : (THEMES[opts.theme] || THEMES.white).slice(1);
function paint() {
  const r = $('#reader'), [bg, fg] = themeColors(), dark = lum(bg) < .2;
  r.style.setProperty('--bg', bg); r.style.setProperty('--fg', fg); r.style.colorScheme = dark ? 'dark' : 'light'; r.toggleAttribute('data-dark', dark);
  // PDF pages take the theme's ink too, as long as that can't disturb the paper colour. White leaves them as printed.
  const ch = x => [1, 3, 5].map(i => parseInt(x.slice(i, i + 2), 16)), B = ch(bg); r.toggleAttribute('data-ink', opts.theme !== 'white' && ch(fg).every((v, i) => dark ? v >= B[i] : v <= B[i]));
  r.style.setProperty('--font', FONTS[opts.font][1]); r.style.setProperty('--lh', opts.lh); r.style.setProperty('--weight', opts.heavy ? 600 : 400); r.style.setProperty('--hyphens', opts.just ? 'auto' : 'manual');
  const b = r.querySelector('.book'); if (b) { b.classList.toggle('faced', opts.font !== 'book'); b.classList.toggle('just', opts.just); b.classList.toggle('heavy', opts.heavy); }
  const dim = $('#dim'), warm = $('#warm'); if (dim) { dim.style.opacity = (100 - opts.brightness) / 100 * .85; warm.style.opacity = opts.warmth / 100 * .5; }
}

// ---------- library ----------
let books = [], coverUrls = [], libTab = 'books', filter = 'all', query = '';
// How far along a book is: its furthest bookmark, or the page last read if it has none.
const prog = new Map(), isDone = b => b.finished ?? prog.get(b.id) >= .995;
function markPct(b, a) {
  if (a.pct) return Math.min(1, a.pct);
  if (b.kind === 'pdf') return Math.min(1, (a.page || 1) / (b.pages || 1));
  const { s, a: off } = a.anchor, sum = l => l.reduce((x, y) => x + y, 0);
  return b.comic ? (s + 1) / b.lens.length : Math.min(1, (sum(b.lens.slice(0, s)) + off) / (sum(b.lens) || 1));
}
function progress(b, annos) { const m = annos.filter(a => a.bookId === b.id && a.type === 'bookmark').map(a => markPct(b, a)); return m.length ? Math.max(...m) : b.pct || 0; }
function cover(b) {
  const pic = b.art || (!b.cloth && b.cover); // a picture or colour you chose wins over the book's own cover
  if (pic) { const u = URL.createObjectURL(pic); coverUrls.push(u); return h('span', { class: 'cover' + (b.art ? ' art' : '') }, h('img', { src: u, alt: '' })); }
  const n = [...b.title].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  return h('span', { class: 'cover made', style: { background: b.cloth || CLOTH[n % CLOTH.length] } }, h('div', {}, h('b', {}, b.title), h('span', {}, b.author)));
}
function progressBar(b) {
  const p = b.finished ? 1 : prog.get(b.id), n = p >= .995 ? 100 : p > 0 ? Math.max(1, Math.min(99, Math.round(p * 100))) : 0;
  return h('div', { class: 'bk-prog', role: 'progressbar', 'aria-label': 'Progress', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': n }, h('i', {}, h('b', { style: { width: n + '%' } })), h('span', {}, n + '%'));
}
const said = a => /^(bookmark|page)$/.test(a.type) || (a.type === 'note' && !a.quote && !a.thumb) ? h('span') : h('span', { class: 'quote' }, a.thumb ? h('img', { src: a.thumb, alt: a.quote || 'Boxed part of the page' }) : h('span', {}, a.quote || (a.type === 'sticky' ? 'Sticky note' : 'Boxed part of the page')));

async function showLibrary() {
  document.title = 'Reader';
  await keepTime(); const [list, annos] = await Promise.all([db.books(), db.annos()]), cal = libTab === 'books' && list.length ? await calendar(h) : null; books = list;
  prog.clear(); for (const b of books) prog.set(b.id, progress(b, annos));
  coverUrls.forEach(u => URL.revokeObjectURL(u)); coverUrls = [];
  const root = $('#library'), input = h('input', { type: 'file', multiple: true, hidden: true, id: 'pick', accept: '.pdf,.epub,.mobi,.azw,.azw3,.prc,.fb2,.cbz,.zip,.txt,.md,.html,.htm,.xhtml,.json,.reader', onchange: e => { addFiles([...e.target.files]); e.target.value = ''; } });
  const body = h('div');
  const tab = (id, label) => h('button', { 'aria-pressed': String(libTab === id), onclick: () => { libTab = id; query = ''; showLibrary(); } }, label);
  root.replaceChildren(input,
    h('header', { class: 'lib-head' }, h('h1', {}, 'Library'),
      books.length > 0 && h('div', { class: 'tabs' }, tab('books', 'Books'), tab('notes', 'Notes')),
      (libTab === 'notes' ? annos.length > 0 : many()) && h('label', { class: 'field' }, icon('search'), h('input', { type: 'search', placeholder: libTab === 'books' ? 'Search books' : 'Search notes', 'aria-label': libTab === 'books' ? 'Search books' : 'Search notes', value: query, oninput: e => { query = e.target.value; fill(); } })),
      h('div', { class: 'acts' }, (books.length > 0 || annos.length > 0) && h('button', { class: 'btn', onclick: e => menu(e.currentTarget, [['Everything: books, covers and notes', exportLibrary], ['All my notes, to read', () => exportAll(annos)], ['Backup of my notes, to import later', () => annos.length ? backup() : toast('You have no notes to back up yet.')]]) }, 'Export'),
        h('button', { class: 'btn main', onclick: () => input.click() }, 'Import'), accountButton())),
    ...(cal ? [cal] : []), body);
  const fill = () => body.replaceChildren(...(libTab === 'notes' ? allNotes(annos) : shelf(annos, input)));
  fill();
}
// Search, filters and sorting only appear once there are enough books to need them.
const many = () => books.length > 6;
function shelf(annos, input) {
  if (!books.length) return [h('div', { class: 'empty' }, h('h2', {}, 'Drag your books here'), h('p', {}, 'PDF, EPUB and most other book files work.'))];
  if (!many()) { query = ''; filter = 'all'; }
  const q = query.trim().toLowerCase(), by = { opened: (a, b) => (b.opened || b.added) - (a.opened || a.added), title: (a, b) => a.title.localeCompare(b.title), author: (a, b) => a.author.localeCompare(b.author), added: (a, b) => b.added - a.added };
  const show = books.filter(b => (!q || (b.title + ' ' + b.author).toLowerCase().includes(q)) && (filter === 'all' || (filter === 'done' ? isDone(b) : b.opened && !isDone(b)))).sort(by[opts.sort]);
  const out = [];
  const f = (id, label) => h('button', { 'aria-pressed': String(filter === id), onclick: () => { filter = id; showLibrary(); } }, label);
  if (many()) out.push(h('div', { class: 'shelf-bar' }, h('div', { class: 'tabs' }, f('all', 'All'), f('reading', 'Reading'), f('done', 'Finished')),
    h('select', { 'aria-label': 'Sort books', onchange: e => { opts.sort = e.target.value; saveOpts(); showLibrary(); } }, [['opened', 'Recent'], ['title', 'Title'], ['author', 'Author'], ['added', 'Date added']].map(([v, l]) => h('option', { value: v, selected: opts.sort === v }, l)))));
  out.push(show.length ? h('div', { class: 'grid' }, show.map(b => h('article', { class: 'bk' }, h('a', { href: '#read/' + b.id, 'aria-label': [b.title, b.author].filter(Boolean).join(', '), title: b.title }, cover(b)),
    h('div', { class: 'bk-meta' }, h('div', { class: 'bk-title' }, b.title, progressBar(b)), ib('more', `Options for ${b.title}`, e => menu(e.currentTarget, [
      [isDone(b) ? 'Mark as still reading' : 'Mark as finished', async () => { b.finished = !isDone(b); b.edited = Date.now(); await db.putBook(b); showLibrary(); }],
      ['Change cover', () => changeCover(b)], ['Edit title and author', () => editBook(b)], ['Export book file', async () => download(b.file, await db.file(b.id))], ['Export notes', async () => { saveNotes(b, (await db.annos(b.id)).sort(inOrder)); }], ['Remove', () => removeBook(b), 'danger']]), 'small')))))
    : h('p', { class: 'none' }, q ? `No books match “${query.trim()}”.` : filter === 'done' ? 'Books you finish show up here.' : 'Books you’ve started show up here.'));
  return out;
}
function allNotes(annos) {
  const q = query.trim().toLowerCase(), out = [];
  for (const b of [...books].sort((a, b) => b.opened - a.opened)) {
    const mine = annos.filter(a => a.bookId === b.id && a.type !== 'bookmark' && (!q || `${a.quote} ${a.note} ${b.title}`.toLowerCase().includes(q))).sort(inOrder);
    if (mine.length) out.push(h('h2', {}, b.title), h('div', { class: 'cards' }, mine.map(a => h('button', { class: `card t-${a.type} c-${a.color}`, onclick: () => { location.hash = `#read/${b.id}/${a.id}`; } }, said(a), a.note && h('p', { class: 'said' }, a.note)))));
  }
  return [h('div', { class: 'all-notes' }, out.length ? out : h('p', { class: 'none' }, q ? `No notes match “${query.trim()}”.` : 'What you write and highlight in your books shows up here.'))];
}
function editBook(b) {
  const t = h('input', { value: b.title }), a = h('input', { value: b.author });
  ask('Edit details', h('div', {}, h('label', {}, 'Title', t), h('label', {}, 'Author', a)), [['Cancel', ''], ['Save', 'main', async () => { b.title = t.value.trim() || b.title; b.author = a.value.trim(); b.edited = Date.now(); await db.putBook(b); showLibrary(); }]]);
}
function changeCover(b) {
  const now = { art: b.art || null, cloth: b.cloth || null }, view = h('div', { class: 'cv-now' }), row = h('div', { class: 'cv-cloth' }), back = h('button', { class: 'word', onclick: () => set({ art: null, cloth: null }) }, 'Use the original'), oops = h('p', { role: 'alert', hidden: true }, 'That picture couldn’t be opened. Try a JPG or PNG.');
  const set = patch => {
    Object.assign(now, patch); oops.hidden = true; view.replaceChildren(cover({ ...b, ...now })); back.hidden = !now.art && !now.cloth;
    row.replaceChildren(...CLOTH.map((c, i) => h('button', { class: 'sw', style: { '--c': c }, 'aria-label': `Plain colour ${i + 1}`, title: 'Plain colour', 'aria-pressed': String(now.cloth === c), onclick: () => set({ art: null, cloth: c }) })));
  };
  const pick = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async e => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return; const u = URL.createObjectURL(file);
    try { set({ art: await shrink(u), cloth: null }); } catch { oops.hidden = false; } finally { URL.revokeObjectURL(u); }
  } });
  set({});
  ask('Change cover', h('div', { class: 'cv' }, view, h('div', {}, pick, h('button', { class: 'btn', onclick: () => pick.click() }, 'Choose a picture'), row, back, oops)),
    [['Cancel', ''], ['Save', 'main', async () => { Object.assign(b, now, { edited: Date.now() }); await db.putBook(b); showLibrary(); }]]);
}
function removeBook(b) {
  ask(`Remove “${b.title}”?`, h('p', {}, 'The book leaves this library. Your notes are kept, and come back if you add the same file again.'), [['Cancel', ''], ['Remove', 'danger', async () => { await db.removeBook(b.id); showLibrary(); }]]);
}
// Offered after a book lands in the library: read it now, or save a copy of the file.
const bookActions = b => [['Open', () => { location.hash = '#read/' + b.id; }], ['Download', async () => download(b.file, await db.file(b.id))]];
async function addFiles(files) {
  if (!files.length) return;
  navigator.storage?.persist?.();
  let added = 0, last = null;
  for (const f of files) {
    const t = toast(`Importing ${f.name}…`, null, null, 0);
    try {
      if (/\.json$/i.test(f.name)) { await restore(f); t.remove(); continue; }
      const lib = await unpackLibrary(f); if (lib) { await restoreLibrary(lib, t); t.remove(); continue; }
      const meta = await readDetails(f), old = await db.book(meta.id);
      if (old) toast(`“${old.title}” is already in your library.`, bookActions(old), null, 15000);
      else { await db.addBook(meta, new Blob([f], { type: f.type })); added++; last = meta; }
    } catch (e) {
      if (!(e instanceof BookError)) console.error(e);
      toast(`${f.name}: ${e instanceof BookError ? e.message : e?.name === 'QuotaExceededError' ? 'There isn’t enough space in this browser to add it.' : 'This book couldn’t be read. The file may be damaged.'}`, null, null, 9000);
    }
    t.remove();
  }
  if (added && !cur) { libTab = 'books'; filter = 'all'; await showLibrary(); }
  if (added === 1) toast(`“${last.title}” is saved in your library.`, bookActions(last), null, 15000);
  else if (added) toast(`${added} books are saved in your library.`);
}
async function backup() {
  const annos = await db.annos();
  download(`Reader notes ${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ app: 'reader', version: 1, books: books.map(({ id, title, author }) => ({ id, title, author })), annos }, null, 1), 'application/json');
  toast(`Backed up ${annos.length} ${annos.length === 1 ? 'note' : 'notes'}`);
}
// Backups come back through the same Import button as books.
async function restore(file) {
  let data; try { data = JSON.parse(await file.text()); } catch { /* handled below */ }
  if (data?.app !== 'reader' || !Array.isArray(data.annos)) throw new BookError('This isn’t a Reader backup.');
  const n = await mergeAnnos(data.annos); toast(`Restored ${count(n, 'note')}`); if (!cur) showLibrary();
}
const count = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;
// Adds what is missing. Where both sides have the same note, the one written last stays.
async function mergeAnnos(list) {
  const have = new Map((await db.annos()).map(a => [a.id, a.updated || 0]));
  const good = list.map(safeAnno).filter(a => a && !(have.get(a.id) >= a.updated));
  await db.putAnnos(good); return good.length;
}
async function exportLibrary() {
  const file = await packLibrary(await db.books(), db.file, await db.annos(), await db.days());
  download(`Reader library ${new Date().toISOString().slice(0, 10)}.reader`, file);
  toast('Your library is in your downloads. To bring it in somewhere else, open Reader there and choose Import.', null, null, 10000);
}
async function restoreLibrary({ books: list, annos, days }, t) {
  if (cur) { closeBook(); location.hash = ''; }
  if (days) await db.mergeDays(days);
  const notes = await mergeAnnos(annos), failed = []; let added = 0, full = false;
  for (const [i, m] of list.entries()) {
    t.firstChild.textContent = `Importing ${m.title || m.name}… ${i + 1} of ${list.length}`;
    try {
      const old = await db.book(m.id), b = old || await readDetails(new File([m.file], m.name, { type: m.file.type }));
      if (b.id !== m.id) throw new BookError('damaged');
      applyState(b, m, m.art && new Blob([await m.art.arrayBuffer()], { type: 'image/jpeg' }), m.edited >= (b.edited || 0));
      if (old) await db.putBook(b);
      else { b.added = m.added || b.added; await db.addBook(b, new Blob([m.file], { type: m.file.type })); added++; }
    } catch (e) { console.error(e); failed.push(m.title || m.name); if (e?.name === 'QuotaExceededError') { full = true; break; } }
  }
  libTab = 'books'; filter = 'all'; query = ''; await showLibrary();
  const got = [added && count(added, 'book'), notes && count(notes, 'note')].filter(Boolean).join(' and ');
  if (full) toast(`There isn’t enough space in this browser for every book. Imported ${got || 'nothing new'}.`, null, null, 15000);
  else { toast(got ? `Imported ${got}.` : failed.length ? 'Nothing new was imported.' : 'Your library is up to date.', null, null, 8000); if (failed.length) toast(`Couldn’t import: ${failed.join(', ')}`, null, null, 15000); }
}

// ---------- account ----------
let syncing = '', trouble = '', lastSync = 0, stale = false;
const accountButton = () => account
  ? h('button', { id: 'account', class: 'who' + (signedIn() ? '' : ' off'), 'aria-label': `Account: ${account.email || account.name}`, title: signedIn() ? account.email || account.name : 'Sign in again to sync', onclick: e => accountMenu(e.currentTarget) }, [...account.name][0].toUpperCase())
  : canSignIn() && h('button', { class: 'btn', onclick: signUp }, 'Sign up'); // hidden until js/config.js has a client ID
const ago = t => { const m = Math.floor((Date.now() - t) / 60e3); return !t ? 'Not synced yet' : m < 1 ? 'Synced just now' : m < 60 ? `Synced ${m} min ago` : m < 1440 ? `Synced ${count(Math.floor(m / 60), 'hour')} ago` : `Synced ${count(Math.floor(m / 1440), 'day')} ago`; };
function accountMenu(btn) {
  const item = (label, fn) => h('button', { role: 'menuitem', onclick: () => { closeMenu(); fn(); } }, label);
  popMenu(btn, [h('p', { class: 'who-is' }, h('b', {}, account.name), account.email !== account.name && h('span', {}, account.email), h('span', { id: 'sync-note' }, syncNote())),
    signedIn() ? item('Sync now', () => runSync(true)) : item('Sign in again to sync', signInAgain), item('Sign out', signOut)]);
}
const syncNote = () => syncing || trouble || (signedIn() ? ago(db.syncedAt()) : 'Sync is paused until you sign in again. Your changes are kept here.');
const showSync = () => { const n = $('#sync-note'), b = $('#account'); if (n) n.textContent = syncNote(); b?.classList.toggle('off', !signedIn()); b?.classList.toggle('busy', !!syncing); };
const choose = (title, text, no, yes) => new Promise(ok => ask(title, h('div', {}, [text].flat().map(t => h('p', {}, t))), [[no, '', () => ok(false)], [yes, 'main', () => ok(true)]], () => ok(false)));
async function signUp() {
  loadGoogle().catch(() => {}); // ready by the time the button is pressed, so the browser allows Google's window
  if (!await choose('Sign up with Google', ['Your books, notes and reading record are kept with your Google account, so they’re there on any device you sign in on.', 'They go in a “Reader” folder in your own Google Drive. Reader can’t see your other files.'], 'Not now', 'Continue with Google')) return;
  let t = null;
  try {
    const who = await connect(), to = openLibrary(libraryOf(who)), copied = `copied:${who.id}`, done = new Set(await db.get(copied) || []), fresh = (await db.books()).filter(b => !done.has(b.id));
    if (fresh.length && await choose(`Add ${fresh.length === 1 ? 'the book' : `the ${fresh.length} books`} on this device?`, 'They’re copied to your account with their notes and covers. The ones here stay, and come back when you sign out.', 'Leave them out', 'Add to my account')) {
      t = toast('Adding your books…', null, null, 0); navigator.storage?.persist?.();
      for (const [i, b] of fresh.entries()) {
        t.firstChild.textContent = `Adding ${b.title}… ${i + 1} of ${fresh.length}`;
        const file = await db.file(b.id); if (file && !await to.book(b.id)) await to.addBook(b, new Blob([await file.arrayBuffer()], { type: file.type }));
      }
      const have = new Map((await to.annos()).map(a => [a.id, a.updated || 0]));
      await to.putAnnos((await db.annos()).filter(a => !(have.get(a.id) >= (a.updated || 0)))); await to.mergeDays(await db.days());
      await db.update(copied, () => [...done, ...fresh.map(b => b.id)]);
    }
    localStorage['reader.account'] = JSON.stringify(who); location.reload();
  } catch (e) {
    t?.remove(); forget(); if (e.code !== 'cancelled') console.error(e);
    toast(e?.name === 'QuotaExceededError' ? 'There isn’t enough space in this browser to copy your books.' : e.message, null, null, 9000);
  }
}
async function signInAgain() { try { await connect(account); await runSync(true); } catch (e) { toast(e.message, null, null, 9000); } showSync(); }
async function signOut() {
  await keepTime(); if (signedIn()) await runSync();
  const safe = !db.unsynced();
  ask('Sign out?', h('p', {}, safe ? 'Your books and notes stay in your account. They’re cleared from this browser until you sign in again.' : 'Some changes haven’t reached your account yet. If you sign out now, they’re lost.'), [['Cancel', ''], [safe ? 'Sign out' : 'Sign out and lose them', safe ? 'main' : 'danger', () => {
    forget(); localStorage['reader.wipe'] = JSON.stringify([db.name]); localStorage.removeItem('reader.account'); location.hash = ''; location.reload();
  }]]);
}
async function runSync(asked) {
  if (!account || (!asked && (!signedIn() || !navigator.onLine))) return;
  lastSync = Date.now(); syncing = 'Syncing…'; showSync();
  try {
    const problems = await sync({ isOpen: id => cur?.meta.id === id, progress: s => { syncing = s; showSync(); }, changed: synced }); trouble = problems?.[0] || '';
    if (asked) toast(trouble || 'Everything is synced.');
  } catch (e) { trouble = e.code === 'expired' ? '' : e.message; if (!e.code) console.error(e); if (asked) toast(e.message, null, null, 9000); }
  syncing = ''; showSync();
}
// Something arrived from another device: show it, without disturbing what you are doing.
async function synced(ids) {
  if (!cur) { stale = !!closeMenu || !!document.querySelector('dialog[open]') || typing(); if (!stale) await showLibrary(); return; }
  if (!ids.has(cur.meta.id) || !cur.view) return;
  const mine = cur, stored = await db.annos(cur.meta.id); if (cur !== mine) return;
  const old = new Map(mine.annos.map(a => [a.id, a])), writing = mine.ui.book?.contains(document.activeElement) || pop?.sticky || mine.notes?.active;
  if (writing) return; // it is saved, and shows the next time the book is opened
  mine.annos = stored.filter(a => a.type !== 'page').map(a => { const o = old.get(a.id); return o ? (a.updated || 0) > (o.updated || 0) ? Object.assign(o, a) : o : a; }).sort(inOrder);
  const page = stored.find(a => a.type === 'page'); if (page && page.updated > mine.page.updated) { Object.assign(mine.page, page); if (mine.ui.write) mine.ui.write.value = page.note; }
  mine.view.setAnnos(mine.annos); mine.notes.render(); renderNotebook(); moved();
}
setInterval(() => { if (stale) synced(new Set()); const t = Date.now() - lastSync; if (!document.hidden && t > (db.unsynced() ? 90e3 : 300e3)) runSync(); }, 15e3);
document.addEventListener('visibilitychange', () => { if (document.hidden ? db.unsynced() : Date.now() - lastSync > 30e3) runSync(); });
addEventListener('online', () => runSync());
addEventListener('storage', e => { if (e.key === 'reader.account') { location.hash = ''; location.reload(); } }); // signed in or out in another tab

// ---------- reader ----------
let cur = null, opening = 0;
async function openBook(id, annoId) {
  if (cur?.meta.id === id) { const a = cur.annos.find(x => x.id === annoId); if (a) showAnno(a); return; }
  closeBook(); $('#toasts').replaceChildren(); const ticket = ++opening;
  const meta = await db.book(id), file = meta && await db.file(id);
  if (ticket !== opening) return;
  if (!file) { toast('That book isn’t in your library any more.'); location.hash = ''; return; }
  $('#library').hidden = true; const root = $('#reader'); root.hidden = false; document.title = meta.title;
  const ui = {};
  ui.stage = h('section', { class: 'stage', 'aria-label': 'Book' }, ui.loading = h('div', { class: 'loading' }, 'Opening…'));
  ui.range = h('input', { type: 'range', min: 0, max: 1000, 'aria-label': 'Place in book', oninput: e => e.target.style.setProperty('--v', e.target.value / 10 + '%'), onchange: e => { const v = e.target.value / 1000; e.target.blur(); remember(); cur?.view.seek(v); } });
  root.replaceChildren(
    h('header', { class: 'top' },
      h('div', {}, ib('back', 'Back to library', () => { location.hash = libTab === 'notes' ? '#notes' : ''; }), ui.list = ib('list', 'Contents and search', () => drawer(ui.drawer ? null : 'toc'))),
      h('div', { class: 'where' }, h('b', {}, meta.title)),
      h('div', {}, ui.note = ib('sticky', 'Add a note anywhere', () => tool(cur.tool ? null : 'note')), ui.look = h('button', { class: 'ib', 'aria-label': 'Light, colours and text', title: 'Light, colours and text', onclick: look, style: { 'font-weight': 600 } }, 'Aa'),
        ui.two = ib('two', 'Two pages side by side', twoPages, 'two'), ui.mark = ib('mark', 'Bookmarks', marksMenu), ui.nb = ib('book', 'Notebook', () => notebook(!opts.notebook)))),
    ui.stage, h('footer', { class: 'bottom' }, ui.range, ui.place = h('span', { id: 'place' })),
    h('div', { id: 'warm' }), h('div', { id: 'dim' }));
  const blank = a => a.type === 'note' && a.solid && !a.to && !a.note?.trim(), all = await db.annos(id), annos = all.filter(a => !blank(a) && a.type !== 'page'); if (ticket !== opening) return;
  all.filter(blank).forEach(a => db.removeAnno(a.id)); // notes left empty when the page was closed
  cur = { meta, ui, page: all.find(a => a.type === 'page') || { id: 'page-' + id, bookId: id, type: 'page', color: 'yellow', anchor: {}, pos: -1, quote: '', note: '', created: Date.now(), updated: 0 }, annos: annos.sort(inOrder), view: null, tool: null, filter: { type: 'all', color: null } };
  paint();
  const on = { move: moved, draw: () => { cur?.notes?.render(); syncTwo(); }, toc: () => { if (ui.drawer) drawer(ui.tab); }, jump: go => { remember(); go(); } };
  try {
    let view;
    if (meta.kind === 'pdf') { view = new PdfView({ host: ui.stage, pdf: await openPdf(await file.arrayBuffer()), meta, settings: { ...opts }, on }); if (ticket === opening) await view.init(); }
    else view = new FlowView({ host: ui.stage, book: await openFlow(file, meta.file), meta, settings: { ...opts }, on });
    if (ticket !== opening) { view.destroy(); return; }
    cur.view = view; ui.loading.remove(); cur.notes = noteLayer(view, ui.stage); paint(); syncTwo(); view.setAnnos(cur.annos);
    ui.stage.append(h('button', { class: 'turn l', 'aria-label': 'Previous page', onclick: () => cur.view.prev() }, icon('back')), h('button', { class: 'turn r', 'aria-label': 'Next page', onclick: () => cur.view.next() }, icon('next')));
    await view.goto(meta.loc || {}); if (ticket !== opening) return;
    meta.opened = Date.now(); db.putBook(meta); stageEvents(ui.stage);
    if (opts.notebook && innerWidth > 760) notebook(true); else opts.notebook = false;
    const a = cur.annos.find(x => x.id === annoId); if (a) showAnno(a); else if (annoId === cur.page.id) { notebook(true); cur.ui.write.focus(); }
  } catch (e) {
    console.error(e); if (ticket !== opening) return;
    ui.loading.replaceChildren(h('div', { class: 'none' }, h('p', {}, e instanceof BookError ? e.message : 'This book couldn’t be opened.'), h('button', { class: 'btn', onclick: () => { location.hash = ''; } }, 'Back to library')));
  }
}
const isTwo = () => !!(cur?.view && (cur.view.two || cur.view.n === 2));
function syncTwo() { const b = cur?.ui.two; if (!b) return; b.hidden = !!cur.meta.comic || cur.view?.pages?.length === 1; b.classList.toggle('on', isTwo()); b.setAttribute('aria-pressed', String(isTwo())); }
function twoPages() {
  if (!cur?.view) return; const on = !isTwo(); closePop();
  if (cur.meta.kind === 'pdf') { opts.pdfTwo = on; if (on) opts.zoom = Math.min(1, opts.zoom); } // zoomed-in pages would push the second one off screen
  else { opts.spread = on ? 'two' : 'one'; if (on) opts.mode = 'pages'; }
  saveOpts(); cur.view.apply({ ...opts }); moved(); syncTwo(); if (on && !isTwo()) toast('There isn’t room for two pages. Make the notebook narrower.');
}
function closeBook() {
  opening++; if (!cur) return;
  flushNote.now(); savePage.now(); savePlace.now(); closePop(); if (cur.notes?.active) cur.notes.leave(); cur.notes?.destroy(); cur.view?.destroy(); cur = null; $('#reader').hidden = true; $('#reader').replaceChildren();
}
const savePlace = wait(() => { if (cur?.view) db.putBook(cur.meta); }, 500);
function moved() {
  if (!cur?.view) return;
  const w = cur.view.where(), { ui, meta } = cur; cur.w = w;
  meta.loc = w.loc; meta.pct = w.pct; meta.at = Date.now(); savePlace();
  ui.place.textContent = meta.kind === 'pdf' ? w.label.replace(/^Page /, '') : Math.round(w.pct * 100) + '%';
  if (document.activeElement !== ui.range) { ui.range.value = w.pct * 1000; ui.range.style.setProperty('--v', w.pct * 100 + '%'); }
  const marked = !!markHere(); 
  ui.stage.querySelector('.ribbon')?.toggleAttribute('hidden', !marked); if (marked && !ui.stage.querySelector('.ribbon')) ui.stage.append(h('div', { class: 'ribbon' }));
  if (pop?.sticky !== true) closePop(); if (meta.kind !== 'pdf') cur.notes?.render(); syncNotebook();
}
function remember() {
  const loc = cur.w?.loc; if (!loc) return;
  cur.backToast?.remove(); cur.backToast = toast('Jumped to a new place', 'Go back', () => cur?.view.goto(loc), 7000);
}

// ---------- popovers ----------
let pop = null;
function closePop() { if (!pop) return; const p = pop; pop = null; p.el.remove(); p.done?.(); }
function openPop(el, rect, extra = {}) {
  closePop(); pop = { el, ...extra }; $('#reader').append(el);
  const w = el.offsetWidth, ht = el.offsetHeight, touch = extra.below;
  let y = rect.top - ht - 10; if (touch || y < 8) y = rect.bottom + 12; if (y + ht > innerHeight - 8) y = Math.max(8, rect.top - ht - 10 < 8 ? innerHeight - ht - 8 : rect.top - ht - 10);
  el.style.left = Math.max(8, Math.min(rect.left + rect.width / 2 - w / 2, innerWidth - w - 8)) + 'px'; el.style.top = y + 'px';
}
const swatches = (on, fn, cls = '') => Object.entries(COLORS).map(([c, name]) => h('button', { class: `sw c-${c} ${cls}`, 'aria-label': name, title: name, 'aria-pressed': String(on === c), onclick: () => fn(c) }));

const copyText = m => { navigator.clipboard.writeText(m.quote).then(() => toast('Copied', null, null, 1500)); closePop(); };
function selectionMenu(e) {
  if (!cur?.view || cur.tool || e.target.closest('.nc, textarea, input')) return;
  const sel = getSelection(), m = cur.view.fromSelection(sel); e.preventDefault(); closePop();
  if (!m) { const [x, y] = cur.notes.local(e.clientX, e.clientY); menu({ x: e.clientX, y: e.clientY }, [['Add note here', () => addNote({ x, y })], [markHere() ? 'Remove bookmark from this page' : 'Bookmark this page', toggleBookmark]]); return; }
  const mark = focus => { sel.removeAllRanges(); addAnno({ ...m, type: 'highlight', color: opts.color }, focus); };
  menu({ x: e.clientX, y: e.clientY }, [['Bookmark', () => bookmarkText(m)], ['Highlight', () => mark(false)], ['Add note', () => noteFor(m)], ['Copy', () => copyText(m)]]);
}
function selectionPop() {
  if (closeMenu) return;
  const sel = getSelection(), m = cur?.view && !cur.tool && cur.view.fromSelection(sel);
  if (!m) { if (pop?.sel) closePop(); return; }
  const rects = sel.getRangeAt(0).getClientRects(), host = cur.ui.stage.getBoundingClientRect(), seen = [...rects].filter(r => r.width > 1 && r.height < 200 && r.bottom > host.top && r.top < host.bottom && r.right > host.left && r.left < host.right);
  const r = seen.length ? new DOMRect(Math.min(...seen.map(x => x.left)), Math.min(...seen.map(x => x.top)), 0, 0) : host;
  if (seen.length) { r.width = Math.max(...seen.map(x => x.right)) - r.left; r.height = Math.max(...seen.map(x => x.bottom)) - r.top; }
  const make = (color, focus) => { opts.color = color; saveOpts(); sel.removeAllRanges(); closePop(); addAnno({ ...m, type: 'highlight', color }, focus); };
  const el = h('div', { class: 'pop picker', role: 'toolbar', 'aria-label': 'Highlight', onpointerdown: e => e.preventDefault() }, swatches(null, c => make(c)), h('span', { class: 'sep' }),
    h('button', { class: 'word', onclick: () => noteFor(m) }, 'Note'), h('button', { class: 'word', onclick: () => bookmarkText(m) }, 'Bookmark'), h('button', { class: 'word', onclick: () => copyText(m) }, 'Copy'));
  openPop(el, r, { sel: true, make, below: matchMedia('(pointer: coarse)').matches });
}
const flushNote = wait(() => { const a = cur?.editing; if (a) { a.updated = Date.now(); db.putAnno(a); } }, 350);
function setNote(a, text) {
  if (cur.editing !== a) flushNote.now();
  const had = !!a.note; a.note = text; cur.editing = a; flushNote(); if (had !== !!text) cur.view.setAnnos(cur.annos); else if (a.type === 'note') cur.notes.render();
  syncDesk(a);
  const t = cardOf(a.id)?.querySelector('textarea'); if (t && t !== document.activeElement) { t.value = text; fit(t); }
}
function notePop(a, focus) {
  const rect = cur.view.screenRect(a.id); if (!rect) return;
  const t = h('textarea', { placeholder: 'Add a note', 'aria-label': 'Note', value: a.note || '', oninput: e => setNote(a, e.target.value) });
  const el = h('div', { class: `pop note-pop c-${a.color}` }, h('div', { class: 'picker' }, swatches(a.color, c => { recolor(a, c); el.className = `pop note-pop c-${c}`; el.querySelectorAll('.sw').forEach(s => s.setAttribute('aria-pressed', String(s.classList.contains('c-' + c)))); }), ib('trash', 'Delete', () => removeAnno(a), 'small')), t);
  openPop(el, rect, { sticky: true, done: () => flushNote.now() }); if (focus) t.focus({ preventScroll: true });
}

// ---------- marks ----------
async function addAnno(m, focus) {
  if (!cur) return;
  const a = { id: crypto.randomUUID(), bookId: cur.meta.id, note: '', quote: '', color: 'yellow', created: Date.now(), updated: Date.now(), ...m };
  cur.annos.push(a); cur.annos.sort(inOrder); await db.putAnno(a); if (!cur) return;
  cur.view.setAnnos(cur.annos); if (a.type === 'bookmark') { moved(); if (cur.ui.drawer) drawer(cur.ui.tab); return a; }
  if (a.type === 'note') { renderNotebook(a.id); return a; }
  cur.view.pulse(a.id);
  if (cardsOpen()) { const f = cur.filter; if (f.type !== 'all' || f.color) cur.filter = { type: 'all', color: null }; renderNotebook(a.id); activate(a, focus || a.type === 'highlight'); } else notePop(a, focus);
  return a;
}
function recolor(a, c) { a.color = c; a.updated = Date.now(); opts.color = c; saveOpts(); db.putAnno(a); cur.view.setAnnos(cur.annos); renderNotebook(); }
async function removeAnno(a, quiet) {
  closePop(); flushNote.now(); if (cur.editing === a) cur.editing = null; desk.get(a.id)?.win.close();
  cur.annos = cur.annos.filter(x => x !== a); cur.view.setAnnos(cur.annos); renderNotebook(); moved(); if (cur.ui.drawer) drawer(cur.ui.tab);
  await db.removeAnno(a.id); if (quiet) return;
  toast(a.type === 'bookmark' ? 'Bookmark removed' : 'Note deleted', 'Undo', async () => {
    await db.putAnno(a); if (cur?.meta.id !== a.bookId) return;
    cur.annos.push(a); cur.annos.sort(inOrder); cur.view.setAnnos(cur.annos); renderNotebook(); moved(); if (cur.ui.drawer) drawer(cur.ui.tab);
  });
}
async function reveal(a) {
  if (a.type !== 'note') return cur.view.reveal(a);
  const r = a.anchor.parts?.[0]; if (r || !cur.notes.shown(a.id)) await cur.view.goto(r ? { p: r.p, y: Math.max(0, r.r[0][1] - .12) } : { s: a.anchor.s, off: a.anchor.a }, true);
  cur.notes.pulse(a.id);
}
async function showAnno(a) { await reveal(a); if (cardsOpen()) activate(a); else if (!/^(bookmark|note)$/.test(a.type)) notePop(a); }

function markHere() {
  const { view, w } = cur; if (!w) return null;
  return cur.annos.find(a => {
    if (a.type !== 'bookmark' || a.text) return false;
    if (cur.meta.kind === 'pdf') return a.anchor.parts[0].p === w.page;
    if (a.anchor.s !== view.s) return false;
    const r = view.spot(a.anchor.a); if (!r) return view.page === 0;
    return view.paged ? view.pageOf(r) === view.page : r.y + r.h + view.mover.offsetTop > view.vp.scrollTop && r.y + view.mover.offsetTop < view.vp.scrollTop + view.vp.clientHeight * .9;
  });
}
function pageMark() { // a mark for "this page" rather than a particular word
  const { view, w } = cur;
  if (cur.meta.kind === 'pdf') return { ...view.mark(w.page, 0, { parts: [{ p: w.page, r: [[.04, w.page === w.loc.p ? Math.min(.95, w.loc.y + .03) : .03, 0, 0]] }] }, ''), chapter: w.chapter };
  const off = view.topOffset(); return { ...view.mark(off, off + 1), quote: view.textOf(off, off + 90) };
}
function toggleBookmark() {
  const b = cur?.view && markHere(); if (b) return removeAnno(b);
  const m = pageMark(); if (cur.meta.kind === 'pdf') m.quote = `Page ${cur.w.page + 1}`; else m.quote = m.quote.replace(/\s\S*$/, '') || cur.w.label;
  if (cur.meta.kind !== 'pdf') m.pct = cur.w.pct;
  addAnno({ ...m, type: 'bookmark' });
}

const bookmarks = () => cur.annos.filter(a => a.type === 'bookmark');
async function bookmarkText(m) {
  getSelection().removeAllRanges(); closePop();
  const a = await addAnno({ ...m, type: 'bookmark', text: true }); if (!a || !cur) return;
  cur.view.pulse(a.id); toast(`Saved as bookmark ${bookmarks().indexOf(a) + 1}`, null, null, 2500);
}
// The ribbon button: every bookmark, numbered in book order.
function marksMenu() {
  if (!cur?.view) return; closePop();
  const list = bookmarks(), go = a => { closeMenu(); remember(); reveal(a); };
  popMenu(cur.ui.mark, [h('button', { role: 'menuitem', onclick: () => { closeMenu(); toggleBookmark(); } }, markHere() ? 'Remove bookmark from this page' : 'Bookmark this page'),
    ...list.map((a, i) => h('div', { class: 'bm' }, h('button', { role: 'menuitem', onclick: () => go(a) }, h('b', {}, i + 1), h('span', {}, a.quote || 'Bookmark')), ib('close', `Remove bookmark ${i + 1}`, () => { closeMenu(); removeAnno(a); }, 'small'))),
    !list.length && h('p', { class: 'none' }, 'To save an exact spot, select the text and right-click it.')].filter(Boolean), 'marks');
}

// ---------- notes ----------
const noteColor = () => opts.color === 'line' ? 'yellow' : opts.color;
// What a note is about: the text its line points to, or whatever a see-through box is drawn around.
function about(a) { const from = a.to || (!a.solid && a.under) || {}; a.quote = from.quote || ''; a.thumb = from.thumb || null; }
function noteLayer(view, stage) {
  const keep = a => { a.updated = Date.now(); db.putAnno(a); };
  return new Notes(view, stage, { h, icon, colors: Object.entries(COLORS).filter(([c]) => c !== 'line'), list: () => cur?.annos || [], edit: setNote,
    save: a => { cur.annos.sort(inOrder); keep(a); renderNotebook(); },
    style: (a, patch) => { Object.assign(a, patch); if (patch.color) opts.color = a.color; saveOpts(); about(a); keep(a); syncDesk(a); cur.notes.render(); renderNotebook(); },
    remove: removeAnno, desk: deskNote });
}
// A note in its own little window, to leave anywhere on the desktop. Chrome keeps one such window
// above other programs; any further notes open as ordinary small windows.
const desk = new Map();
async function deskNote(a) {
  const open = desk.get(a.id); if (open && !open.win.closed) { open.win.focus(); return; }
  const size = { width: 280, height: 220 }, pip = window.documentPictureInPicture; let win = null;
  if (pip && !pip.window) try { win = await pip.requestWindow(size); } catch { /* use an ordinary window */ }
  win ??= window.open('', 'note-' + a.id, `popup,width=${size.width},height=${size.height},left=${screenX + 60 + desk.size * 30},top=${screenY + 120 + desk.size * 30}`);
  if (!win) { toast('Chrome blocked the window. Allow pop-ups for this page, then try again.', null, null, 9000); return; }
  const d = win.document, late = wait(() => db.putAnno(a), 350);
  const t = h('textarea', { placeholder: 'Type here', 'aria-label': 'Note', spellcheck: 'false', value: a.note || '', oninput: e => {
    const live = cur?.annos.find(x => x.id === a.id); if (live) setNote(live, e.target.value); else { a.note = e.target.value; a.updated = Date.now(); late(); } } });
  d.title = cur?.meta.title || 'Note'; d.head.replaceChildren(h('meta', { name: 'color-scheme', content: 'light' }), h('link', { rel: 'stylesheet', href: new URL('styles.css', location.href).href })); d.title = cur?.meta.title || 'Note';
  d.body.className = `desk c-${a.color}`; d.body.replaceChildren(t); t.focus();
  win.addEventListener('pagehide', () => { late.now(); if (desk.get(a.id)?.win === win) desk.delete(a.id); });
  desk.set(a.id, { win, t });
}
function syncDesk(a) { const o = desk.get(a.id); if (!o) return; o.win.document.body.className = `desk c-${a.color}`; if (!o.win.document.hasFocus() && o.t.value !== a.note) o.t.value = a.note; }
addEventListener('pagehide', () => desk.forEach(o => o.win.close()));
async function addNote({ x, y, w = 220, h: ht = 76 }, extra = {}, focus = true) {
  const b = cur.view.noteBounds(); w = Math.min(w, b.w - 12); x = Math.max(6, Math.min(x, b.w - w - 6));
  const a = { id: crypto.randomUUID(), ...cur.view.noteAnchor({ x, y, w, h: ht }), type: 'note', color: noteColor(), solid: true, to: null, ...extra }; about(a);
  const saved = addAnno(a); cur.notes.render(); if (focus) cur.notes.focus(a.id); return saved; // type straight away, saving follows
}
// A note about selected text: beside it if there is room, otherwise just under it, with the line already drawn.
function noteFor(m) {
  getSelection().removeAllRanges(); closePop();
  const to = cur.view.noteLink(m), rs = cur.view.noteTargetRects(to), r = rs[0] || { x: 40, y: 40, w: 0, h: 0 }, last = rs.at(-1) || r, b = cur.view.noteBounds();
  const pdf = cur.meta.kind === 'pdf', d = pdf && cur.view.pages[to.p].div, right = pdf ? Math.max(...cur.view.pages.filter(p => p.div.offsetTop === d.offsetTop).map(p => p.div.offsetLeft + p.div.offsetWidth)) : cur.view.mover.offsetLeft + cur.view.width, room = b.w - right - 24;
  addNote(room >= 150 ? { x: right + 12, y: r.y - 8, w: Math.min(220, room) } : { x: last.x, y: last.y + last.h + 26 }, { to });
}
function tool(kind) {
  const { ui } = cur, stop = () => { ui.draw?.remove(); ui.hint?.remove(); ui.draw = ui.hint = null; ui.note.classList.remove('on'); cur.tool = null; };
  if (cur.tool) stop(); if (!kind || !cur.view) return;
  closePop(); getSelection().removeAllRanges(); cur.tool = kind; ui.note.classList.add('on');
  let x0, y0, b = null;
  const rect = e => new DOMRect(Math.min(x0, e.clientX), Math.min(y0, e.clientY), Math.abs(e.clientX - x0), Math.abs(e.clientY - y0));
  ui.draw = h('div', { class: 'draw',
    onpointerdown: e => { e.preventDefault(); x0 = e.clientX; y0 = e.clientY; ui.draw.setPointerCapture(e.pointerId); ui.draw.append(b = h('div', { class: 'bx c-' + noteColor() })); b.hidden = true; },
    onpointermove: e => { if (!b) return; const r = rect(e), s = ui.stage.getBoundingClientRect(); b.hidden = r.width < 8 && r.height < 8; b.style.cssText = `left:${r.x - s.x}px;top:${r.y - s.y}px;width:${r.width}px;height:${r.height}px`; },
    onpointerup: e => {
      const r = rect(e), [x, y] = cur.notes.local(r.x, r.y); ui.draw.style.display = 'none';
      const drawn = r.width > 24 && r.height > 16, found = drawn && cur.view.fromBox(r); stop();
      addNote(drawn ? { x, y, w: r.width, h: r.height } : { x, y }, found ? { under: { quote: found.quote, thumb: found.thumb || null } } : {});
    },
    onwheel: e => { if (cur.view.vp.matches('.pdf, .scrolls')) cur.view.vp.scrollBy(0, e.deltaY); } });
  ui.hint = h('div', { class: 'hint' }, 'Click anywhere, or drag a box, then type', h('button', { onclick: stop }, 'Cancel'));
  ui.stage.append(ui.draw, ui.hint);
}

// ---------- page events ----------
function stageEvents(stage) {
  let down = null, wheel = 0, lock = 0;
  stage.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, t: Date.now(), touch: e.pointerType !== 'mouse', had: !!pop }; if (pop && !pop.el.contains(e.target)) closePop(); if (cur.ui.drawer && !cur.ui.drawer.contains(e.target)) drawer(null); });
  stage.addEventListener('pointerup', e => {
    if (!down?.touch || cur.tool || e.target.closest?.('.nc') || !cur.view.paged) return;
    const dx = e.clientX - down.x, dy = e.clientY - down.y;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.6 && Date.now() - down.t < 600 && getSelection().isCollapsed) { down.swiped = true; dx < 0 ? cur.view.next() : cur.view.prev(); }
  });
  stage.addEventListener('contextmenu', selectionMenu);
  stage.addEventListener('click', e => {
    if (e.target.closest('button, .draw, .hint, .nc') || down?.swiped) return;
    const a = e.target.closest('a[href]'); if (a) { e.preventDefault(); cur.view.link(a); return; }
    if (!getSelection().isCollapsed) return;
    const id = cur.view.hit(e.clientX, e.clientY), anno = cur.annos.find(x => x.id === id);
    if (anno) { if (cardsOpen()) { cur.view.pulse(id); activate(anno); } else notePop(anno); return; }
    if (!cur.view.paged || down?.had) return;
    const m = cur.view.vp.getBoundingClientRect(), side = (m.width - cur.view.width) / 2, edge = Math.max(side - 6, down?.touch ? m.width * .2 : 0);
    if (e.clientX < m.left + edge) cur.view.prev(); else if (e.clientX > m.right - edge) cur.view.next();
  });
  stage.addEventListener('mousemove', e => { if (cur?.view && !e.buttons) cur.view.vp.style.cursor = cur.view.hit(e.clientX, e.clientY) ? 'pointer' : ''; });
  stage.addEventListener('wheel', e => {
    if (!cur.view.paged || e.ctrlKey) return;
    const now = Date.now(); if (now - lock < 420) { lock = Math.max(lock, now - 260); return; }
    wheel += e.deltaY || e.deltaX; if (Math.abs(wheel) < 40) return;
    wheel > 0 ? cur.view.next() : cur.view.prev(); wheel = 0; lock = now;
  }, { passive: true });
}
let pressed = false;
addEventListener('pointerdown', () => { pressed = true; }, true);
const checkSel = wait(() => { if (!pressed && cur?.view && !typing()) selectionPop(); }, 180);
for (const t of ['pointerup', 'pointercancel']) addEventListener(t, () => { pressed = false; checkSel(); }, true);
document.addEventListener('selectionchange', () => { if (cur?.view) checkSel(); });
addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (closeMenu) closeMenu(); else if (cur?.tool) tool(null); else if (pop) closePop(); else if (cur?.ui.drawer) drawer(null); else if (typing()) document.activeElement.blur(); return; }
  if (!cur?.view || typing() || document.querySelector('dialog[open]')) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); drawer('find'); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const onButton = document.activeElement?.closest('button, a, input, .nb .cards'), k = e.key.toLowerCase();
  const act = { arrowright: () => cur.view.next(), arrowleft: () => cur.view.prev(), pagedown: () => cur.view.next(), pageup: () => cur.view.prev(), ' ': () => e.shiftKey ? cur.view.prev() : cur.view.next(), b: toggleBookmark, n: () => notebook(!opts.notebook), s: () => tool('note'), d: () => tool('note'), h: () => { selectionPop(); pop?.make?.(opts.color); } };
  if (!act[k] || (k === ' ' && onButton) || (k.startsWith('arrow') && document.activeElement === cur.ui.range)) return;
  e.preventDefault(); act[k]();
});

// ---------- light, colours and text ----------
function look() {
  if (pop?.look) { closePop(); return; }
  const pdf = cur.meta.kind === 'pdf', el = h('div', { class: 'pop look', role: 'dialog', 'aria-label': 'Light, colours and text' });
  const set = (patch, layout) => { Object.assign(opts, patch); saveOpts(); paint(); if (layout) { cur.view.apply({ ...opts }); moved(); } };
  const slider = (name, label, key, min) => h('label', { class: 'line', title: label }, icon(name), h('input', { type: 'range', min, max: 100, value: opts[key], 'aria-label': label, style: { '--v': (opts[key] - min) / (100 - min) * 100 + '%' }, oninput: e => { e.target.style.setProperty('--v', (e.target.value - min) / (100 - min) * 100 + '%'); set({ [key]: +e.target.value }); } }), h('span', { style: { width: '84px' } }, label));
  const step = (label, show, less, more, word) => h('div', { class: 'line' }, h('span', {}, label), h('div', { class: 'step' }, h('button', { 'aria-label': `Less ${word}`, onclick: () => { less(); draw(); } }, '−'), h('output', {}, show), h('button', { 'aria-label': `More ${word}`, onclick: () => { more(); draw(); } }, '+')));
  const choice = (label, pairs, on, fn) => h('div', { class: 'line' }, h('span', {}, label), h('div', { class: 'seg' }, pairs.map(([v, t]) => h('button', { 'aria-pressed': String(v === on), onclick: () => { fn(v); draw(); } }, t))));
  const flip = (label, key) => h('label', { class: 'line' }, h('span', {}, label), h('input', { type: 'checkbox', class: 'switch', role: 'switch', checked: opts[key], onchange: e => set({ [key]: e.target.checked }, true) }));
  const tile = (id, name, bg, fg) => h('button', { 'aria-pressed': String(opts.theme === id), onclick: () => { set({ theme: id }); draw(); } }, h('i', { style: { background: bg, color: fg } }, 'Aa'), name);
  const clamp = (v, a, b) => Math.round(Math.max(a, Math.min(b, v)) * 100) / 100;
  const draw = () => {
    const top = el.scrollTop;
    el.replaceChildren(
      h('div', { style: { display: 'grid', gap: '8px' } }, slider('sun', 'Brightness', 'brightness', 20), slider('warm', 'Warmth', 'warmth', 0)),
      h('div', {}, h('div', { class: 'themes' }, Object.entries(THEMES).map(([id, t]) => tile(id, ...t)), tile('custom', 'My own', opts.customBg, opts.customFg)),
        opts.theme === 'custom' && h('div', { class: 'line', style: { 'margin-top': '12px' } }, [['Background', 'customBg'], ['Text', 'customFg']].map(([l, k]) => h('label', { class: 'pick' }, h('input', { type: 'color', value: opts[k], oninput: e => set({ [k]: e.target.value }) }), l)))),
      ...(pdf ? [step('Zoom', Math.round(opts.zoom * 100) + '%', () => set({ zoom: clamp(opts.zoom - .1, .5, 3) }, true), () => set({ zoom: clamp(opts.zoom + .1, .5, 3) }, true), 'zoom'), h('small', {}, 'PDF pages are fixed, so their font and spacing can’t change. Colours and zoom still work.')] : cur.meta.comic ? [] : [
        step('Text size', opts.size, () => set({ size: clamp(opts.size - 1, 12, 40) }, true), () => set({ size: clamp(opts.size + 1, 12, 40) }, true), 'text size'),
        h('div', {}, h('h3', {}, 'Font'), h('div', { class: 'fonts' }, Object.entries(FONTS).map(([id, [name, css]]) => h('button', { 'aria-pressed': String(opts.font === id), style: { 'font-family': id === 'book' ? 'inherit' : css }, onclick: () => { set({ font: id }, true); document.fonts.ready.then(() => cur?.view?.apply({ ...opts })); draw(); } }, name)))),
        step('Line spacing', opts.lh.toFixed(1), () => set({ lh: clamp(opts.lh - .1, 1.2, 2.4) }, true), () => set({ lh: clamp(opts.lh + .1, 1.2, 2.4) }, true), 'line spacing'),
        step('Margins', opts.margin + 1, () => set({ margin: clamp(opts.margin - 1, 0, 4) }, true), () => set({ margin: clamp(opts.margin + 1, 0, 4) }, true), 'margin'),
        choice('Move by', [['pages', 'Pages'], ['scroll', 'Scroll']], opts.mode, v => set({ mode: v }, true)),
        flip('Straight right edge', 'just'), flip('Bold text', 'heavy')].filter(Boolean)));
    el.scrollTop = top;
  };
  draw(); openPop(el, cur.ui.look.getBoundingClientRect(), { look: true, sticky: true, below: true });
}

// ---------- contents, bookmarks, search ----------
function drawer(tab) {
  const { ui, view, meta } = cur; ui.drawer?.remove(); ui.drawer = null; ui.list.classList.toggle('on', !!tab); cur.find = (cur.find || 0) + 1;
  if (view?.annos.some(a => a.id === 'find') && !tab) view.setAnnos(cur.annos);
  if (!tab || !view) return; ui.tab = tab; closePop();
  const list = h('div', { class: 'list' }), narrow = () => { if (innerWidth < 1000) drawer(null); };
  ui.drawer = h('aside', { class: 'drawer', 'aria-label': 'Contents and search' }, h('div', { class: 'seg' }, [['toc', 'Contents'], ['find', 'Search']].map(([id, l]) => h('button', { 'aria-pressed': String(id === tab), onclick: () => drawer(id) }, l))));
  if (tab === 'toc') {
    const toc = meta.kind === 'pdf' ? view.toc : meta.toc || [], now = view.where().chapter, at = toc.findLastIndex(t => t.label === now);
    list.append(...(toc.length ? toc.map((t, i) => h('button', { 'aria-current': String(i === at), style: { 'padding-left': 10 + t.level * 16 + 'px' }, onclick: () => { remember(); view.goto(t); narrow(); } }, h('span', {}, t.label), t.p != null && h('small', {}, t.p + 1))) : [h('p', { class: 'none' }, 'This book has no table of contents.')]));
  } else {
    const run = wait(async q => {
      const ticket = ++cur.find, mine = cur; list.replaceChildren(); if (q.trim().length < 2) return;
      let n = 0;
      for await (const r of view.search(q)) {
        if (cur !== mine || cur.find !== ticket) return;
        if (++n > 200) { list.append(h('p', { class: 'none' }, 'Showing the first 200 matches.')); return; }
        list.append(h('button', { onclick: () => { remember(); if (r.mark) view.setAnnos([...cur.annos, r.mark]); r.go(); } }, h('span', {}, r.before, h('mark', {}, r.hit), r.after, r.chapter && h('small', {}, r.chapter))));
      }
      if (!n && cur === mine && cur.find === ticket) list.append(h('p', { class: 'none' }, `Nothing found for “${q.trim()}”.`));
    }, 250);
    const i = h('input', { type: 'search', placeholder: 'Search this book', 'aria-label': 'Search this book', oninput: e => run(e.target.value) });
    ui.drawer.append(h('label', { class: 'field' }, icon('search'), i)); setTimeout(() => i.focus());
  }
  ui.drawer.append(list); $('#reader').append(ui.drawer); list.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'center' });
}

// ---------- notebook ----------
function notebook(on) {
  if (!cur?.view) return;
  const { ui } = cur; opts.notebook = on; saveOpts(); closePop(); ui.book?.remove(); ui.book = null; ui.nb.classList.toggle('on', on); ui.nb.setAttribute('aria-expanded', String(on)); if (!on) { cur.view.apply({ ...opts }); return; }
  const head = h('header', {}, h('h2', {}, 'Notebook'), ib('save', 'Save notebook as a file', exportNotes, 'small'), ib(opts.float ? 'dock' : 'pop', opts.float ? 'Attach to the side' : 'Pop out', () => { opts.float = !opts.float; notebook(true); }, 'small dock'), ib('close', 'Close notebook', () => notebook(false), 'small'));
  // One page: each highlight with room to write under it, then open space to write anything else.
  ui.write = h('textarea', { class: 'write', 'aria-label': 'Notebook', value: cur.page.note, oninput: e => { cur.page.note = e.target.value; savePage(); fit(e.target); } });
  ui.filters = h('div', { class: 'filters' }); ui.cards = h('div', { class: 'cards' });
  let wide = 0; new ResizeObserver(([e]) => { const w = Math.round(e.contentRect.width); if (w !== wide) { wide = w; e.target.querySelectorAll('textarea').forEach(fit); } }).observe(ui.cards);
  ui.book = h('aside', { class: 'nb' + (opts.float ? ' float' : ''), 'aria-label': 'Notebook' }, head, ui.filters, ui.cards);
  if (!opts.float) { // pull the edge to share the space between book and notebook
    const size = w => { opts.nbW = Math.round(Math.max(260, Math.min(w, innerWidth - 340))); ui.book.style.width = opts.nbW + 'px'; if (ui.book.isConnected) { cur.notes.render(); ui.cards.querySelectorAll('textarea').forEach(fit); } }; size(opts.nbW);
    const edge = h('div', { class: 'nb-edge', role: 'separator', tabindex: 0, 'aria-orientation': 'vertical', 'aria-label': 'Notebook width', title: 'Drag to resize',
      onpointerdown: e => { e.preventDefault(); edge.setPointerCapture(e.pointerId); edge.classList.add('on'); }, onpointermove: e => { if (edge.classList.contains('on')) size(innerWidth - e.clientX); },
      onpointerup: () => { edge.classList.remove('on'); saveOpts(); }, onkeydown: e => { const d = { ArrowLeft: 24, ArrowRight: -24 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); size(opts.nbW + d); saveOpts(); } } });
    ui.book.append(edge);
  } else { ui.book.style.width = opts.fw + 'px'; ui.book.style.height = opts.fh + 'px'; const b = ui.book; b.addEventListener('pointerup', () => { opts.fw = b.offsetWidth; opts.fh = b.offsetHeight; saveOpts(); }); }
  if (opts.float) {
    const put = (x, y) => { opts.fx = Math.max(0, Math.min(x, innerWidth - 120)); opts.fy = Math.max(0, Math.min(y, innerHeight - 60)); ui.book.style.left = opts.fx + 'px'; ui.book.style.top = opts.fy + 'px'; };
    put(opts.fx ?? innerWidth - 380, opts.fy); let d = null;
    head.addEventListener('pointerdown', e => { if (e.target.closest('button')) return; const r = ui.book.getBoundingClientRect(); d = { x: e.clientX - r.x, y: e.clientY - r.y }; head.setPointerCapture(e.pointerId); });
    head.addEventListener('pointermove', e => { if (d) put(e.clientX - d.x, e.clientY - d.y); }); head.addEventListener('pointerup', () => { d = null; saveOpts(); });
  }
  $('#reader').append(ui.book); cur.view.apply({ ...opts }); renderNotebook();
}
// Book order: down the page, then left to right on the same line, then oldest first.
const inOrder = (a, b) => Math.round(a.pos * 200) - Math.round(b.pos * 200) || (a.anchor?.parts?.[0]?.r[0]?.[0] ?? 0) - (b.anchor?.parts?.[0]?.r[0]?.[0] ?? 0) || a.created - b.created;
const cardsOpen = () => opts.notebook;
const savePage = wait(() => { const p = cur?.page; if (!p) return; p.updated = Date.now(); if (p.note.trim()) db.putAnno(p); else db.removeAnno(p.id); }, 350);
const fit = t => { const box = t.closest('.cards'), top = box?.scrollTop; t.style.flex = 'none'; t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; t.style.flex = ''; if (box) box.scrollTop = top; };
function renderNotebook(fresh) {
  const { ui, filter: f } = cur; if (!ui.book || !ui.cards) return;
  const all = cur.annos.filter(a => a.type !== 'bookmark'); if (all.length < 7) Object.assign(f, { type: 'all', color: null });
  const show = all.filter(a => (f.type === 'all' || (a.type === 'highlight') === (f.type === 'highlight')) && (!f.color || a.color === f.color)), top = ui.cards.scrollTop;
  const pick = p => { Object.assign(f, p); renderNotebook(); };
  ui.filters.replaceChildren(...[['all', 'All'], ['highlight', 'Highlights'], ['note', 'Notes']].map(([v, l]) => h('button', { class: 'word', 'aria-pressed': String(f.type === v), onclick: () => pick({ type: v }) }, l)),
    ...(all.length ? [h('button', { class: `sw tiny c-${f.color || 'yellow'}`, title: 'Show one colour', 'aria-label': 'Show one colour', 'aria-pressed': String(!!f.color), style: { 'margin-left': 'auto' }, onclick: e => menu(e.currentTarget, [['All colours', () => pick({ color: null })], ...Object.entries(COLORS).filter(([c]) => all.some(a => a.color === c)).map(([c, n]) => [n, () => pick({ color: c })])]) })] : []));
  ui.filters.hidden = all.length < 7; let group = null; const out = [];
  for (const a of show) {
    const g = a.chapter || (a.page ? `Page ${a.page}` : ''); if (g && g !== group) out.push(h('h3', {}, g)); group = g;
    const quote = said(a), go = h('button', { class: 'quote', title: 'Show in book', onclick: () => { reveal(a); activate(a); } }, ...(quote.childNodes.length ? quote.childNodes : ['Show on page']));
    out.push(h('article', { class: `card t-${a.type} c-${a.color}` + (a.id === fresh ? ' fresh' : ''), 'data-id': a.id }, go,
      h('textarea', { placeholder: 'Write about this', 'aria-label': 'Note', rows: 1, value: a.note || '', oninput: e => { setNote(a, e.target.value); fit(e.target); }, onfocus: () => activate(a, false, true), onblur: () => flushNote.now() }),
      h('footer', {}, h('span', {}, a.page && a.chapter ? `Page ${a.page}` : ''), h('div', { class: 'tools' }, swatches(a.color, c => recolor(a, c), 'tiny').filter((_, i) => a.type !== 'note' || i < 5), ib('trash', 'Delete', () => removeAnno(a), 'small')))));
  }
  ui.write.placeholder = all.length ? 'Write anything' : 'Click and write';
  ui.cards.replaceChildren(...(out.length || !all.length ? out : [h('p', { class: 'none' }, 'Nothing here with that filter.')]), ui.write);
  ui.cards.querySelectorAll('textarea').forEach(fit); ui.cards.scrollTop = top; cur.hereKey = null; syncNotebook(!!fresh);
}
const cardOf = id => cur?.ui.cards?.querySelector(`[data-id="${CSS.escape(id)}"]`);
function scrollCard(c) { const box = cur.ui.cards, y = c.offsetTop, t = box.scrollTop; if (y < t + 40 || y + c.offsetHeight > t + box.clientHeight) box.scrollTo({ top: y - 44, behavior: 'smooth' }); }
function activate(a, focus, quiet) {
  let c = cardOf(a.id); if (!c && cur.ui.cards) { cur.filter = { type: 'all', color: null }; renderNotebook(); c = cardOf(a.id); } if (!c) return;
  cur.ui.cards.querySelectorAll('.active').forEach(x => x.classList.remove('active')); c.classList.add('active'); if (!quiet) { scrollCard(c); c.classList.remove('flash'); void c.offsetWidth; c.classList.add('flash'); }
  if (focus) c.querySelector('textarea').focus({ preventScroll: true });
}
// As pages turn, the notebook follows: notes on the visible page are tinted and scrolled to.
function syncNotebook(still) {
  if (!cur?.ui.book || !cur.ui.cards || !cur.view) return;
  const ids = new Set([...cur.view.inView(), ...cur.notes?.ids() || []]), key = [...ids].sort().join(); if (key === cur.hereKey) return; cur.hereKey = key;
  let first = null; for (const c of cur.ui.cards.querySelectorAll('.card')) { const here = ids.has(c.dataset.id); c.classList.toggle('here', here); if (here) first ??= c; }
  if (first && !still && !cur.ui.book.contains(document.activeElement) && !cur.ui.book.matches(':hover')) scrollCard(first);
}
const exportNotes = () => saveNotes(cur.meta, cur.page.note.trim() ? [cur.page, ...cur.annos] : cur.annos);
function saveNotes(meta, annos) {
  if (!annos.length) { toast('This book has no notes yet.'); return; }
  download(`${slug(meta.title)} notes.md`, asText(meta, annos), 'text/markdown'); toast('Notes saved to your downloads');
}
function exportAll(annos) {
  const parts = books.map(b => [b, annos.filter(a => a.bookId === b.id).sort(inOrder)]).filter(([, a]) => a.length);
  if (!parts.length) { toast('The books in your library have no notes yet.'); return; }
  download('My reading notes.md', parts.map(([b, a]) => asText(b, a)).join('\n'), 'text/markdown'); toast('Notes saved to your downloads');
}
function asText(meta, annos) {
  const out = [`# ${meta.title}`, '']; if (meta.author) out.push(meta.author, ''); let group = null;
  for (const a of annos.filter(x => x.type !== 'bookmark')) {
    if (a.chapter && a.chapter !== group) { out.push(`## ${a.chapter}`, ''); group = a.chapter; }
    const q = a.quote || (a.thumb ? '[Boxed picture]' : ''); if (q) out.push(...q.split('\n').map(l => '> ' + l), '');
    if (a.note) out.push(a.note, ''); if (a.page) out.push(`Page ${a.page}`, '');
  }
  const marks = annos.filter(a => a.type === 'bookmark'); if (marks.length) out.push('## Bookmarks', '', ...marks.map(a => `- ${a.quote}${a.chapter ? ` (${a.chapter})` : ''}`), '');
  return out.join('\n');
}

// ---------- Tracker ----------
// Tracker opens Reader at #tracker to ask for this.
async function trackerLink() {
  if (linked()) return void ask('Connected to Tracker', h('p', {}, 'Your reading progress goes to the Tracker app on this computer.'), [['Disconnect', '', () => { unlink(); toast('Disconnected from Tracker.'); }], ['Keep connected', 'main']]);
  if (!await choose('Connect to Tracker?', ['Your book titles, progress and reading time go to the Tracker app on this computer, and nowhere else. Your books and notes stay here.', 'If the browser asks to reach apps on this device, choose Allow.'], 'Not now', 'Connect')) return;
  try { await link(); toast('Connected. Your progress now shows up in Tracker.', null, null, 9000); }
  catch (e) { console.error(e); toast('Tracker couldn’t be reached. Check that it’s open and that this page may reach apps on this device, then try again.', null, null, 12000); }
}
setInterval(share, 15e3);
document.addEventListener('visibilitychange', () => setTimeout(share, 700)); // after the last page is saved

// ---------- start ----------
let dragDepth = 0; const hasFiles = e => [...e.dataTransfer?.types || []].includes('Files');
addEventListener('dragenter', e => { if (hasFiles(e)) { dragDepth++; $('#drop').hidden = false; } });
addEventListener('dragleave', e => { if (hasFiles(e) && --dragDepth <= 0) { dragDepth = 0; $('#drop').hidden = true; } });
addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
// A dropped web link would make the browser leave this page, so stop that and say what to do instead.
const hasLink = e => !hasFiles(e) && [...e.dataTransfer?.types || []].includes('text/uri-list');
addEventListener('dragover', e => { if (hasLink(e)) e.preventDefault(); });
addEventListener('drop', e => { if (!hasLink(e)) return; e.preventDefault(); if (!e.dataTransfer.getData('text/uri-list').startsWith(location.origin)) toast('That’s a link, not a file. Download it first, then drag the downloaded file here.', null, null, 9000); });
addEventListener('drop', e => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth = 0; $('#drop').hidden = true; addFiles([...e.dataTransfer.files]); });
const flush = () => { keepTime(); if (cur) { flushNote.now(); savePage.now(); savePlace.now(); } };
addEventListener('pagehide', flush); document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
async function route() {
  closeMenu?.(); const m = location.hash.match(/^#read\/([0-9a-f]{64})(?:\/([\w-]+))?$/);
  if (m) return openBook(m[1], m[2]);
  if (location.hash === '#notes') libTab = 'notes'; else libTab = 'books';
  const asked = location.hash === '#tracker'; if (asked) history.replaceState(null, '', location.pathname);
  const left = !!cur; closeBook(); $('#library').hidden = false; await showLibrary(); if (left) runSync(); if (asked) trackerLink();
}
addEventListener('hashchange', route);
trackReading(() => !!cur?.view);
route().then(() => { runSync(); share(); }, e => { console.error(e); $('#library').replaceChildren(h('p', { class: 'none' }, 'The library couldn’t be opened. If this is a private window, open Reader in a normal one.')); });
