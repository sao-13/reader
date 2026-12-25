// One file that holds the whole library, for moving it to another browser or keeping it safe.
// Layout: a line "READERLIB1 <n>", n bytes of JSON, then every book file and chosen cover one after another.
// Books are copied straight from storage and sliced back out, so a big library never has to fit in memory.
import { BookError } from './formats.js';

const text = v => typeof v === 'string' ? v : '', num = v => Number.isFinite(v) && v > 0 ? v : 0;

// ---------- one book's details, the way they are exported and synced ----------
const DETAILS = ['title', 'author', 'finished', 'cloth', 'art', 'edited'], PLACE = ['opened', 'at', 'pct', 'loc'], read = m => Math.max(num(m.at), num(m.opened));
export const CLOTH = ['#7a2e2e', '#24485e', '#33573f', '#6a4a7c', '#8a5a1f', '#2f3a5f', '#7c3a58', '#3f5a5a'];
const place = l => { const loc = {}; for (const k of ['p', 'y', 's', 'off']) if (Number.isFinite(l?.[k])) loc[k] = l[k]; return loc; };
export const bookState = ({ file, size, title, author, added, opened, at, pct, loc, finished, edited, cloth, art }) => JSON.parse(JSON.stringify({ file, size, title, author, added, opened, at, pct, loc, finished, edited: edited || 0, cloth: cloth || null, art: !!art }));
// The latest cover, title and finished mark win, and so does the place read last.
export function mergeState(a, b) {
  const o = { ...a, added: Math.max(num(a.added), num(b.added)) }, take = keys => { for (const k of keys) if (b[k] === undefined) delete o[k]; else o[k] = b[k]; };
  if (num(b.edited) > num(a.edited)) take(DETAILS); if (read(b) > read(a)) take(PLACE); return o;
}
// Puts such details on a stored book, checking each one. art is the picture itself.
export function applyState(b, m, art, take = num(m.edited) > (b.edited || 0)) {
  if (take) Object.assign(b, { title: text(m.title) || b.title, author: text(m.author), finished: typeof m.finished === 'boolean' ? m.finished : undefined, art: art || null, cloth: CLOTH.includes(m.cloth) ? m.cloth : null, edited: num(m.edited) });
  if (read(m) > read(b)) Object.assign(b, { opened: num(m.opened), at: num(m.at), pct: Math.min(1, num(m.pct)), loc: place(m.loc) });
}
// A note from outside, or null if it isn't one.
export const safeAnno = a => a && typeof a.id === 'string' && typeof a.bookId === 'string' && a.anchor && /^(yellow|green|blue|pink|purple|line)$/.test(a.color) && /^(highlight|box|sticky|bookmark|note|page)$/.test(a.type)
  ? { ...a, updated: num(a.updated), quote: String(a.quote || ''), note: String(a.note || ''), thumb: /^data:image\/jpeg;base64,/.test(a.thumb) ? a.thumb : null, under: null } : null;

export async function packLibrary(books, fileOf, annos, days) {
  const list = [], parts = [];
  for (const b of books) {
    const file = await fileOf(b.id); if (!file) continue;
    const { id, title, author, added, opened, at, pct, loc, finished, edited, cloth } = b;
    list.push({ id, file: b.file, type: file.type, size: file.size, art: b.art?.size || 0, title, author, added, opened, at, pct, loc, finished, edited, cloth });
    parts.push(file); if (b.art) parts.push(b.art);
  }
  const json = new Blob([JSON.stringify({ app: 'reader', version: 2, books: list, annos, days })]);
  return new Blob([`READERLIB1 ${json.size}\n`, json, ...parts], { type: 'application/octet-stream' });
}

// Gives back { books, annos }, or null when the file is something else. Nothing in it is trusted to be well formed.
export async function unpackLibrary(file) {
  const head = (await file.slice(0, 40).text()).match(/^READERLIB1 (\d+)\n/); if (!head) return null;
  const broken = () => new BookError('This library file is incomplete. Export it again and try the new one.');
  let at = head[0].length + Number(head[1]), data;
  try { data = JSON.parse(await file.slice(head[0].length, at).text()); } catch { throw broken(); }
  if (!Array.isArray(data?.books) || !Array.isArray(data.annos)) throw broken();
  const take = (n, type) => { const from = at; at += n; if (at > file.size) throw broken(); return file.slice(from, at, type); };
  const books = data.books.map(b => {
    const file = take(num(b.size), text(b.type)), art = num(b.art) ? take(num(b.art), 'image/jpeg') : null;
    return { id: text(b.id), name: text(b.file), file, title: text(b.title), author: text(b.author), added: num(b.added), opened: num(b.opened), at: num(b.at), pct: Math.min(1, num(b.pct)), loc: place(b.loc), finished: typeof b.finished === 'boolean' ? b.finished : undefined, edited: num(b.edited), cloth: text(b.cloth), art };
  });
  return { books, annos: data.annos, days: data.days };
}
