// One file that holds the whole library, for moving it to another browser or keeping it safe.
// Layout: a line "READERLIB1 <n>", n bytes of JSON, then every book file and chosen cover one after another.
// Books are copied straight from storage and sliced back out, so a big library never has to fit in memory.
import { BookError } from './formats.js';

const text = v => typeof v === 'string' ? v : '', num = v => Number.isFinite(v) && v > 0 ? v : 0;

export async function packLibrary(books, fileOf, annos) {
  const list = [], parts = [];
  for (const b of books) {
    const file = await fileOf(b.id); if (!file) continue;
    const { id, title, author, added, opened, pct, loc, finished, edited, cloth } = b;
    list.push({ id, file: b.file, type: file.type, size: file.size, art: b.art?.size || 0, title, author, added, opened, pct, loc, finished, edited, cloth });
    parts.push(file); if (b.art) parts.push(b.art);
  }
  const json = new Blob([JSON.stringify({ app: 'reader', version: 2, books: list, annos })]);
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
    const file = take(num(b.size), text(b.type)), art = num(b.art) ? take(num(b.art), 'image/jpeg') : null, loc = {};
    for (const k of ['p', 'y', 's', 'off']) if (Number.isFinite(b.loc?.[k])) loc[k] = b.loc[k];
    return { id: text(b.id), name: text(b.file), file, title: text(b.title), author: text(b.author), added: num(b.added), opened: num(b.opened), pct: Math.min(1, num(b.pct)), loc, finished: typeof b.finished === 'boolean' ? b.finished : undefined, edited: num(b.edited), cloth: text(b.cloth), art };
  });
  return { books, annos: data.annos };
}
