// Sign in with Google, and keep the library in a "Reader" folder in that person's own Google Drive.
// Drive holds each book file, each chosen cover, and one library.json with everything else. Every device joins its own
// copy with that file and writes the result back, newest change first, so the order devices sync in does not matter.
import { GOOGLE_CLIENT_ID } from './config.js';
import { db, account } from './db.js';
import { readDetails } from './formats.js';
import { safeAnno, bookState, mergeState, applyState } from './backup.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.file', API = 'https://www.googleapis.com/drive/v3/', UP = 'https://www.googleapis.com/upload/drive/v3/files', FOLDER = 'application/vnd.google-apps.folder';
export class SyncError extends Error { constructor(message, code) { super(message); this.code = code; } }
export const canSignIn = () => !!GOOGLE_CLIENT_ID;

// ---------- Google sign-in ----------
// Google gives a web page access for an hour at a time. After that, one click renews it.
let token = null; try { token = JSON.parse(localStorage['reader.token'] || 'null'); } catch { /* sign in again */ }
export const signedIn = () => !!token && token.until > Date.now() + 30e3;
let gis;
export const loadGoogle = () => gis ??= new Promise((ok, no) => {
  const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client';
  s.onload = ok; s.onerror = () => { gis = null; s.remove(); no(new SyncError('Google couldn’t be reached. Check your connection.', 'offline')); };
  document.head.append(s);
});
export async function connect(expect) {
  await loadGoogle();
  const r = await new Promise((ok, no) => window.google.accounts.oauth2.initTokenClient({
    client_id: GOOGLE_CLIENT_ID, scope: SCOPE, prompt: expect ? '' : 'select_account', ...(expect?.email ? { login_hint: expect.email } : {}),
    callback: x => x.error ? no(new SyncError('Sign-in wasn’t finished.', 'cancelled')) : ok(x),
    error_callback: e => no(new SyncError(e.type === 'popup_failed_to_open' ? 'The browser blocked Google’s window. Allow pop-ups for this page, then try again.' : 'Sign-in wasn’t finished.', 'cancelled')),
  }).requestAccessToken());
  if (!String(r.scope).split(' ').includes(SCOPE)) throw new SyncError('Reader needs the Google Drive permission to keep your books. Try again and leave that box ticked.', 'scope');
  const before = token; token = { key: r.access_token, until: Date.now() + r.expires_in * 1000 };
  const { user } = await (await api(API + 'about?fields=user(displayName,emailAddress,permissionId)')).json();
  if (expect && user.permissionId !== expect.id) { token = before; throw new SyncError(`That’s a different account. Choose ${expect.email || expect.name}, or sign out first.`, 'other'); }
  localStorage['reader.token'] = JSON.stringify(token);
  return { id: user.permissionId, name: user.displayName || user.emailAddress || 'Reader', email: user.emailAddress || '' };
}
export const forget = () => { token = null; localStorage.removeItem('reader.token'); };

// ---------- Google Drive ----------
async function api(url, { method = 'GET', body, headers = {} } = {}) {
  for (let i = 0; ; i++) {
    if (!token) throw new SyncError('Sign in to Google again to sync.', 'expired');
    let r; try { r = await fetch(url, { method, body, headers: { ...headers, Authorization: 'Bearer ' + token.key } }); } catch { throw new SyncError('Google Drive couldn’t be reached.', 'offline'); }
    if (r.ok) return r;
    if (r.status === 401) { forget(); continue; }
    const j = await r.json().catch(() => null), why = j?.error?.errors?.[0]?.reason || '';
    // Creating isn't repeated after a server error, since the first try may have worked.
    if (i < 5 && (r.status === 429 || /rateLimit/i.test(why) || (r.status >= 500 && method !== 'POST'))) { await new Promise(ok => setTimeout(ok, 600 * 2 ** i)); continue; }
    throw new SyncError(why === 'storageQuotaExceeded' ? 'Your Google Drive is full, so not everything could be saved there.' : j?.error?.message || `Google Drive answered ${r.status}.`, 'drive');
  }
}
async function list(q) {
  const out = []; let page;
  do { const j = await (await api(API + 'files?' + new URLSearchParams({ q, pageSize: 1000, orderBy: 'createdTime', fields: 'nextPageToken,files(id,modifiedTime,appProperties)', ...(page ? { pageToken: page } : {}) }))).json(); out.push(...j.files); page = j.nextPageToken; } while (page);
  return out;
}
const json = { 'Content-Type': 'application/json; charset=UTF-8' };
async function upload(id, meta, blob) {
  const method = id ? 'PATCH' : 'POST', url = t => `${UP}${id ? '/' + id : ''}?uploadType=${t}&fields=id,modifiedTime,appProperties`, type = blob.type || 'application/octet-stream';
  if (blob.size > 5e6) {
    const to = (await api(url('resumable'), { method, body: JSON.stringify(meta), headers: { ...json, 'X-Upload-Content-Type': type } })).headers.get('Location');
    if (to) return (await api(to, { method: 'PUT', body: blob })).json();
  }
  const b = 'reader' + crypto.randomUUID();
  return (await api(url('multipart'), { method, headers: { 'Content-Type': `multipart/related; boundary=${b}` }, body: new Blob([`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: ${type}\r\n\r\n`, blob, `\r\n--${b}--`]) })).json();
}
const content = f => api(`${API}files/${f.id}?alt=media`), trash = f => api(`${API}files/${f.id}`, { method: 'PATCH', body: '{"trashed":true}', headers: json });
let folder;
const home = () => folder ??= (async () => {
  const [f] = await list(`appProperties has { key='reader' and value='folder' } and trashed=false`);
  return (f || await (await api(API + 'files?fields=id', { method: 'POST', headers: json, body: JSON.stringify({ name: 'Reader', mimeType: FOLDER, appProperties: { reader: 'folder' } }) })).json()).id;
})().catch(e => { folder = null; throw e; });

// ---------- joining two copies ----------
const obj = v => v && typeof v === 'object' && !Array.isArray(v) ? v : {};
const most = (a, b) => { const o = { ...a }; for (const [k, v] of Object.entries(obj(b))) if (Number.isFinite(v) && v > (o[k] || 0)) o[k] = v; return o; };
const alive = (gone, id, when) => !(gone[id] >= (when || 0));
function join(a, b) {
  const gone = { books: most(a.gone.books, obj(b.gone).books), annos: most(a.gone.annos, obj(b.gone).annos) }, books = {}, annos = {}, days = { ...a.days };
  for (const set of [a.books, obj(b.books)]) for (const [id, m] of Object.entries(set)) if (/^[0-9a-f]{64}$/.test(id)) books[id] = books[id] ? mergeState(books[id], m) : m;
  for (const set of [a.annos, obj(b.annos)]) for (const [id, x] of Object.entries(set)) if (!annos[id] || (annos[id].updated || 0) < (x.updated || 0)) annos[id] = x;
  for (const [k, v] of Object.entries(obj(b.days))) days[k] = most(days[k], v);
  for (const id in books) if (!alive(gone.books, id, books[id].added)) delete books[id];
  for (const id in annos) if (!alive(gone.annos, id, annos[id].updated)) delete annos[id];
  return { app: 'reader', v: 1, gone, books, annos, days };
}
const nothing = () => ({ gone: { books: {}, annos: {} }, books: {}, annos: {}, days: {} });
const same = v => JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([p], [q]) => p < q ? -1 : 1)) : x);
async function mine() {
  const [books, annos, gone, days] = await Promise.all([db.books(), db.annos(), db.gone(), db.days()]);
  return { gone, days, books: Object.fromEntries(books.map(b => [b.id, bookState(b)])), annos: Object.fromEntries(annos.map(({ under, ...a }) => [a.id, a])) };
}
const seen = new Map(); // library.json as last read, so it is only downloaded when it changed
async function readIndex(f) {
  if (seen.get(f.id)?.at !== f.modifiedTime) {
    let data; try { data = await (await content(f)).json(); } catch (e) { if (e instanceof SyncError) throw e; }
    if (data?.app !== 'reader') throw new SyncError('The library file in your Google Drive couldn’t be read.', 'drive');
    if (data.v > 1) throw new SyncError('Refresh this page to get the newest version of Reader.', 'drive');
    seen.set(f.id, { at: f.modifiedTime, data });
  }
  return seen.get(f.id).data;
}

// ---------- syncing ----------
// hooks: isOpen(bookId), progress(text), changed(bookIds or null)
let running = null;
export const sync = hooks => running ??= (navigator.locks ? navigator.locks.request('reader-sync', { ifAvailable: true }, lock => lock ? work(hooks) : null) : work(hooks)).finally(() => { running = null; });
async function work({ isOpen, progress, changed }) {
  if (!account) return;
  if (!signedIn()) { forget(); throw new SyncError('Sign in to Google again to sync.', 'expired'); }
  const start = Date.now(), dir = await home(), files = await list(`'${dir}' in parents and trashed=false`), kind = k => files.filter(f => f.appProperties?.reader === k);
  const indexes = kind('index'), bookFile = new Map(kind('book').map(f => [f.appProperties.id, f])), artFile = id => kind('art').findLast(f => f.appProperties.id === id);
  let remote = nothing(); for (const f of indexes) remote = join(remote, await readIndex(f));
  const local = await mine(), all = join(local, remote), touched = new Set(), problems = [];
  // Bring in what other devices did.
  await db.mergeGone(all.gone); await db.mergeDays(all.days);
  if (same(all.days) !== same(local.days)) touched.add('');
  const news = Object.values(all.annos).filter(a => (local.annos[a.id]?.updated ?? -1) < (a.updated || 0)).map(safeAnno).filter(Boolean), dead = Object.keys(local.annos).filter(id => !all.annos[id]);
  if (news.length || dead.length) { await db.mergeAnnos(news, dead.map(id => [id, all.gone.annos[id]])); for (const a of [...news, ...dead.map(id => local.annos[id])]) touched.add(a.bookId); }
  for (const id in local.books) if (!all.books[id] && !isOpen(id)) { await db.removeRaw(id); touched.add(id); }
  const fetching = Object.keys(all.books).filter(id => !local.books[id] && bookFile.has(id));
  const picture = async (id, m) => { if (!m.art) return null; const f = artFile(id); if (f?.appProperties.v !== String(m.edited)) return undefined; return new Blob([await (await content(f)).arrayBuffer()], { type: 'image/jpeg' }); };
  for (const id in all.books) {
    const m = all.books[id], have = local.books[id];
    try {
      if (!have && bookFile.has(id)) {
        progress(`Getting book ${fetching.indexOf(id) + 1} of ${fetching.length}`);
        const file = new File([await (await content(bookFile.get(id))).blob()], String(m.file || 'Book'), { type: String(m.type || '') }), b = await readDetails(file);
        if (b.id !== id) throw new Error('The file in Drive is not the book it should be');
        const art = await picture(id, m); applyState(b, art === undefined ? { ...m, edited: 0 } : m, art, true); b.added = m.added || b.added;
        await db.addRaw(b, new Blob([await file.arrayBuffer()], { type: file.type })); touched.add(id);
      } else if (have && !isOpen(id) && same(m) !== same(have)) {
        const art = m.edited > (have.edited || 0) ? await picture(id, m) : null; if (art === undefined) continue; // its cover is still on the way
        await db.patchBook(id, b => applyState(b, m, art)); touched.add(id);
      }
    } catch (e) { if (e instanceof SyncError && e.code !== 'drive') throw e; if (e?.name === 'QuotaExceededError') problems.push('There isn’t enough space in this browser for every book.'); else { console.error(e); problems.push(`“${m.title || 'A book'}” couldn’t be downloaded.`); } }
  }
  if (touched.size) changed(touched);
  // Send what this device has. Files go first, so the list never promises a book that isn't there.
  const missing = Object.keys(local.books).filter(id => all.books[id] && !bookFile.has(id)); let n = 0;
  for (const id of missing) { progress(`Saving book ${++n} of ${missing.length}`); const m = all.books[id], blob = await db.file(id); if (blob) await upload(null, { name: m.file || 'Book', parents: [dir], appProperties: { reader: 'book', id } }, blob); }
  for (const b of await db.books()) {
    const v = String(b.edited || 0), f = artFile(b.id); if (!b.art || f?.appProperties.v === v || all.books[b.id]?.edited > (b.edited || 0)) continue;
    await upload(f?.id, { name: `Cover of ${b.title}.jpg`, ...(f ? {} : { parents: [dir] }), appProperties: { reader: 'art', id: b.id, v } }, b.art);
  }
  for (const f of files) { const p = f.appProperties; if (/^(book|art)$/.test(p?.reader) && all.gone.books[p.id] && !all.books[p.id]) await trash(f); }
  const next = join(await mine(), remote); // read again, in case something was written meanwhile
  if (!indexes.length || indexes.length > 1 || same(next) !== same(remote)) {
    const f = await upload(indexes[0]?.id, { name: 'library.json', ...(indexes.length ? {} : { parents: [dir] }), appProperties: { reader: 'index' } }, new Blob([JSON.stringify(next)], { type: 'application/json' }));
    seen.set(f.id, { at: f.modifiedTime, data: next }); for (const extra of indexes.slice(1)) await trash(extra);
  }
  db.synced(start); return problems;
}
