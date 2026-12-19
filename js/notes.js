// Notes you can put anywhere, on the paper or beside it, with an optional line to a piece of text.
// The view decides where a note belongs in the book; this file draws the cards and handles the mouse.
const MIN_W = 140, MIN_H = 44, NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
const clamp = (v, a, b) => Math.max(a, Math.min(v, Math.max(a, b)));

export class Notes {
  // api: h, icon, colors, list(), edit(a, text), save(a), style(a, patch), desk(a), remove(a, quiet)
  constructor(view, stage, api) {
    Object.assign(this, { view, stage, api, cards: new Map(), active: null });
    this.layer = api.h('div', { class: 'notes' }); this.lines = svg('svg', { class: 'note-lines' }); this.layer.append(this.lines);
    this.outside = e => { if (this.active && !this.linking && !e.target.closest?.(`[data-note="${this.active}"]`)) this.leave(); };
    addEventListener('pointerdown', this.outside, true);
  }
  destroy() { removeEventListener('pointerdown', this.outside, true); this.linking?.(); this.layer.remove(); }
  local(x, y) { const r = this.layer.getBoundingClientRect(); return [x - r.left, y - r.top]; }
  get(id) { return this.api.list().find(a => a.id === id); }
  shown(id) { return this.cards.has(id) && !this.cards.get(id).el.hidden; }
  ids() { return [...this.cards.keys()].filter(id => this.shown(id)); }

  // ---------- drawing ----------
  render() {
    const home = this.view.noteHome(); if (this.layer.parentNode !== home) home.append(this.layer);
    const list = this.api.list().filter(a => a.type === 'note'), ids = new Set(list.map(a => a.id));
    for (const [id, c] of this.cards) if (!ids.has(id)) { c.el.remove(); c.line.remove(); this.cards.delete(id); if (this.active === id) this.active = null; }
    for (const a of list) {
      const place = this.view.notePlace(a), had = this.cards.get(a.id);
      if (!place) { if (had) { had.el.hidden = true; had.line.replaceChildren(); } continue; }
      const c = had || this.build(a); c.el.hidden = false;
      c.el.className = `nc c-${a.color} ${a.solid ? 'solid' : 'clear'}${a.min ? ' min' : this.active === a.id ? ' active' : ''}${c.el.classList.contains('pulse') ? ' pulse' : ''}`;
      if (document.activeElement !== c.text && c.text.value !== (a.note || '')) c.text.value = a.note || '';
      c.brief.textContent = (a.note || '').trim().split('\n')[0] || 'Note'; c.min = !!a.min;
      c.look.textContent = a.solid ? 'Make clear' : 'Make solid'; c.point.textContent = a.to ? 'Remove line' : 'Point to text';
      c.bar.querySelectorAll('.sw').forEach(s => s.setAttribute('aria-pressed', String(s.classList.contains('c-' + a.color))));
      if (!c.busy) this.put(c, place);
      this.line(a, c);
    }
  }
  put(c, { x, y, w, h }) { // keeps the whole card on screen, whatever size the window is
    const b = this.view.noteBounds(); c.full = { w, h }; w = c.min ? Math.min(160, b.w - 12) : clamp(w, MIN_W, b.w - 12);
    c.el.style.width = w + 'px'; if (!c.min) { c.text.style.height = '0'; c.text.style.height = Math.max(h - 22, c.text.scrollHeight, 22) + 'px'; }
    const ht = c.el.offsetHeight; x = clamp(x, 6, b.w - w - 6); y = clamp(y, 6, b.h - ht - 6);
    c.el.style.left = x + 'px'; c.el.style.top = y + 'px'; c.box = { x, y, w, h: ht };
    const bw = c.bar.offsetWidth; c.bar.style.left = Math.min(0, b.w - 8 - x - bw) + 'px'; c.bar.classList.toggle('below', y < 50);
  }
  line(a, c, to) {
    const rects = to ? [to] : a.to ? this.view.noteTargetRects(a.to) : []; c.line.replaceChildren(); c.line.setAttribute('class', 'c-' + a.color);
    if (!rects.length) return;
    const { x, y, w, h } = c.box, cx = x + w / 2, cy = y + h / 2; let best = null;
    for (const r of rects) { // shortest way between the card and the text
      const tx = clamp(cx, r.x, r.x + r.w), ty = clamp(cy, r.y, r.y + r.h), sx = clamp(tx, x, x + w), sy = clamp(ty, y, y + h), d = Math.hypot(tx - sx, ty - sy);
      if (!best || d < best.d) best = { tx, ty, sx, sy, d };
    }
    if (!to) for (const r of rects) if (r.w > 1) c.line.append(svg('rect', { x: r.x - 1, y: r.y, width: r.w + 2, height: r.h, rx: 3 }));
    if (best.d > 3) c.line.append(svg('path', { d: `M${best.sx} ${best.sy}L${best.tx} ${best.ty}` }), svg('circle', { cx: best.tx, cy: best.ty, r: 4 }));
  }
  build(a) {
    const { h, icon, colors } = this.api, id = a.id, now = () => this.get(id), c = {};
    c.text = h('textarea', { placeholder: 'Type here', 'aria-label': 'Note', rows: 1, spellcheck: 'false', oninput: e => { this.api.edit(now(), e.target.value); }, onfocus: () => this.enter(id) });
    c.look = h('button', { class: 'word', onclick: () => this.api.style(now(), { solid: !now().solid }) });
    c.point = h('button', { class: 'word', onclick: e => { const n = now(); if (n.to) this.api.style(n, { to: null }); else this.link(n, c, e, true); } });
    c.bar = h('div', { class: 'nc-bar', onpointerdown: e => e.preventDefault() }, colors.map(([k, name]) => h('button', { class: `sw tiny c-${k}`, 'aria-label': name, title: name, onclick: () => this.api.style(now(), { color: k }) })),
      c.look, c.point, h('button', { class: 'ib small', 'aria-label': 'Put on the desktop', title: 'Put on the desktop', onclick: () => this.api.desk(now()) }, icon('pop')), h('button', { class: 'ib small', 'aria-label': 'Delete note', title: 'Delete note', onclick: () => this.api.remove(now()) }, icon('trash')));
    c.knob = h('button', { class: 'nc-link', 'aria-label': 'Drag to the text this note is about', title: 'Drag to the text this note is about', onpointerdown: e => { e.preventDefault(); e.stopPropagation(); this.link(now(), c, e); } });
    c.grip = h('div', { class: 'nc-size', onpointerdown: e => this.drag(e, now(), c, true) });
    c.brief = h('div', { class: 'nc-brief' });
    c.fold = h('button', { class: 'nc-fold', 'aria-label': 'Minimise note', title: 'Minimise', onpointerdown: e => { e.preventDefault(); e.stopPropagation(); }, onclick: () => { this.active = null; c.text.blur(); this.api.style(now(), { min: true }); } });
    c.el = h('div', { class: 'nc', 'data-note': id, onpointerdown: e => { if (e.button === 0 && !e.target.closest('.nc-bar, .nc-link, .nc-size, .nc-fold') && !(this.active === id && e.target === c.text)) this.drag(e, now(), c); },
      onmousedown: e => { if (!(this.active === id && e.target === c.text)) e.preventDefault(); } }, c.text, c.brief, c.fold, c.bar, c.knob, c.grip);
    c.line = svg('g'); this.lines.append(c.line); this.layer.append(c.el); this.cards.set(id, c); return c;
  }

  // ---------- typing ----------
  focus(id) { const c = this.cards.get(id); if (!c) return; this.enter(id); c.text.focus({ preventScroll: true }); c.text.setSelectionRange(c.text.value.length, c.text.value.length); }
  enter(id) { if (this.active === id) return; if (this.active) this.leave(); this.active = id; this.render(); }
  leave() {
    const a = this.get(this.active), c = this.cards.get(this.active); this.active = null; c?.text.blur();
    if (a && a.solid && !a.to && !a.note?.trim()) this.api.remove(a, true); else this.render(); // an empty note was a change of mind
  }
  pulse(id) { const e = this.cards.get(id)?.el; if (!e) return; e.classList.remove('pulse'); void e.offsetWidth; e.classList.add('pulse'); }

  // ---------- moving and resizing ----------
  drag(e, a, c, size) {
    e.preventDefault(); e.stopPropagation();
    const x0 = e.clientX, y0 = e.clientY, b = { ...c.box }, full = { ...c.full }; let moved = false;
    c.el.setPointerCapture(e.pointerId);
    const move = ev => {
      const dx = ev.clientX - x0, dy = ev.clientY - y0; if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = c.busy = true; this.put(c, size ? { ...b, w: b.w + dx, h: Math.max(MIN_H, b.h + dy) } : { ...(c.min ? full : b), x: b.x + dx, y: b.y + dy }); this.line(a, c);
    };
    const up = () => {
      c.el.removeEventListener('pointermove', move); c.el.removeEventListener('pointerup', up); c.el.removeEventListener('pointercancel', up); c.busy = false;
      if (moved) { Object.assign(a, this.view.noteAnchor({ ...c.box, w: c.min ? c.full.w : c.box.w, h: c.min ? c.full.h : c.box.h })); this.api.save(a); this.render(); }
      else if (!size) { if (a.min) this.api.style(a, { min: false }); this.focus(a.id); }
    };
    c.el.addEventListener('pointermove', move); c.el.addEventListener('pointerup', up); c.el.addEventListener('pointercancel', up);
  }

  // ---------- the line to the text: drag it, or click once and then click the text ----------
  link(a, c, e, picked = false) {
    this.linking?.(); const x0 = e.clientX, y0 = e.clientY; this.stage.classList.add('linking');
    const at = ev => { const [x, y] = this.local(ev.clientX, ev.clientY); return { x, y, w: 0, h: 0 }; };
    const move = ev => this.line(a, c, at(ev));
    const stop = () => { for (const [t, f] of [['pointermove', move], ['pointerup', up], ['pointerdown', down], ['keydown', key]]) removeEventListener(t, f, true); this.stage.classList.remove('linking'); this.linking = null; this.render(); };
    const done = ev => {
      const to = this.view.noteTarget(ev.clientX, ev.clientY); stop(); if (to) this.api.style(a, { to });
      const eat = x => { x.stopPropagation(); x.preventDefault(); }; addEventListener('click', eat, { capture: true, once: true }); setTimeout(() => removeEventListener('click', eat, true), 300);
      this.focus(a.id);
    };
    const up = ev => { if (!picked && Math.hypot(ev.clientX - x0, ev.clientY - y0) > 6) done(ev); else picked = true; };
    const down = ev => { if (!picked) return; ev.preventDefault(); ev.stopPropagation(); done(ev); };
    const key = ev => { if (ev.key === 'Escape') { ev.stopPropagation(); ev.preventDefault(); stop(); } };
    for (const [t, f] of [['pointermove', move], ['pointerup', up], ['pointerdown', down], ['keydown', key]]) addEventListener(t, f, true);
    this.linking = stop;
  }
}
