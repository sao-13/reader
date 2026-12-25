// Counts the time a book is open in front of you, and draws the last year of it as a calendar of squares.
import { db, dayKey } from './db.js';

const TICK = 5000, IDLE = 3 * 60e3;
let seen = Date.now(), last = Date.now(), held = 0;
for (const t of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll']) addEventListener(t, () => { seen = Date.now(); }, { capture: true, passive: true });
export const keepTime = () => { if (held < 1) return; const s = held; held = 0; return db.addTime(s).catch(e => { held += s; console.warn('Reading time not saved', e); }); };
export function trackReading(isOpen) {
  setInterval(() => {
    const now = Date.now(), gap = Math.min(now - last, TICK * 2); last = now; // capped, so a laptop waking up doesn't add hours
    if (isOpen() && !document.hidden && document.hasFocus() && now - seen < IDLE) held += gap / 1000;
    if (held >= 15) keepTime();
  }, TICK);
}

const spell = s => { const m = Math.round(s / 60); return !s ? 'No reading' : m < 1 ? 'Under a minute' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; };
const level = s => !s ? 0 : s < 600 ? 1 : s < 1800 ? 2 : s < 3600 ? 3 : 4;
export async function calendar(h) {
  const log = await db.days(), read = d => Object.values(log[dayKey(d)] || {}).reduce((a, b) => a + b, 0);
  const now = new Date(), at = i => new Date(now.getFullYear(), now.getMonth(), now.getDate() + i), first = -(52 * 7 + now.getDay());
  const grid = h('div', { class: 'cal-grid', tabindex: 0, role: 'img' }), tip = h('div', { class: 'cal-tip', role: 'status', hidden: true }), cells = [], months = [];
  let total = 0, days = 0, month = -1;
  for (let i = first; i <= 0; i++) {
    const d = at(i), col = Math.floor((i - first) / 7) + 1, s = read(d); if (s) { total += s; days++; }
    if (!d.getDay() && d.getMonth() !== month) { month = d.getMonth(); months.push([col, d.toLocaleDateString(undefined, { month: 'short' })]); }
    const c = h('i', { class: 'l' + level(s), style: { 'grid-area': `${d.getDay() + 2} / ${col}` } }); cells.push([c, d, s]); grid.append(c);
  }
  // A month label needs three columns to itself.
  months.forEach(([col, name], i) => { if (col < 52 && !(months[i + 1]?.[0] - col < 3)) grid.append(h('span', { style: { 'grid-area': `1 / ${col} / auto / span 3` } }, name)); });
  let streak = 0; for (let i = read(now) ? 0 : -1; read(at(i)); i--) streak++;
  const sum = total ? `${spell(total)} on ${days} ${days === 1 ? 'day' : 'days'} in the last year` : 'Open a book and today’s square starts to fill in';
  grid.setAttribute('aria-label', `Reading calendar. ${sum}. Use the arrow keys to go through the days.`);
  let on = -1;
  const show = i => {
    cells[on]?.[0].classList.remove('on'); on = i; tip.hidden = i < 0; if (i < 0) return;
    const [c, d, s] = cells[i], r = c.getBoundingClientRect(); c.classList.add('on');
    tip.textContent = `${spell(s)}, ${d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })}`;
    tip.style.left = Math.max(8, Math.min(r.left + r.width / 2 - tip.offsetWidth / 2, innerWidth - tip.offsetWidth - 8)) + 'px'; tip.style.top = r.top - tip.offsetHeight - 6 + 'px';
  };
  for (const t of ['pointerover', 'click']) grid.addEventListener(t, e => show(cells.findIndex(([c]) => c === e.target)));
  for (const t of ['pointerleave', 'blur']) grid.addEventListener(t, () => show(-1));
  grid.addEventListener('keydown', e => {
    const step = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 }[e.key]; if (!step) return; e.preventDefault();
    const i = on < 0 ? cells.length - 1 : Math.max(0, Math.min(cells.length - 1, on + step)); cells[i][0].scrollIntoView({ block: 'nearest', inline: 'nearest' }); show(i);
  });
  const box = h('div', { class: 'cal-scroll', onscroll: () => show(-1) }, grid); requestAnimationFrame(() => { box.scrollLeft = box.scrollWidth; });
  return h('section', { class: 'cal', 'aria-label': 'Reading' }, box,
    h('div', { class: 'cal-foot' }, h('span', {}, sum), streak > 1 && h('span', {}, `${streak} days in a row`),
      h('span', { class: 'cal-key', title: 'Under 10 min, 10 to 30 min, 30 to 60 min, an hour or more' }, 'Less', [0, 1, 2, 3, 4].map(l => h('i', { class: 'l' + l })), 'More')), tip);
}
