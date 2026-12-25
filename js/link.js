// Passes reading progress to Tracker, a separate app on the same computer. Off until you connect it.
// Only titles, authors, places and reading time go, and only to this computer. Never books or notes.
import { db } from './db.js';

const TRACKER = 'http://localhost:4190/reader-link', KEY = 'reader.link';
export const linked = () => localStorage[KEY] === 'on';
export const unlink = () => localStorage.removeItem(KEY);
export async function link() { await send(); localStorage[KEY] = 'on'; }

const changedAt = () => Number(localStorage[`changed:${db.name}`] || 0);
let sent = -1, retry = 0, busy = false;
async function send() {
  const now = Date.now(), [books, days] = await Promise.all([db.books(), db.days()]);
  const list = books.map(({ id, title, author, type, kind, pages, added, opened, at, pct, finished }) => ({ id, title, author, type, kind, pages, added, opened, at, pct, finished }));
  const r = await fetch(TRACKER, { method: 'POST', body: JSON.stringify({ app: 'reader', books: list, days }) });
  if (!r.ok) throw new Error(`Tracker answered ${r.status}`);
  sent = now;
}
// Sends when something changed. If Tracker isn't running, it tries again a minute later.
export async function share() {
  if (!linked() || busy || changedAt() < sent || Date.now() < retry) return;
  busy = true; try { await send(); } catch { retry = Date.now() + 60e3; } busy = false;
}
