// Lays out one chapter at a time as pages (CSS columns) or as a scroll.
// A place in the book is { s: chapter index, off: character offset }, which survives
// any change of font, size or window, so marks always stay on their words.
const BLOCKS = 'p,div,li,h1,h2,h3,h4,h5,h6,blockquote,pre,td,th,dt,dd,figcaption,section,article';

const el = (cls, tag = 'div') => Object.assign(document.createElement(tag), { className: cls });
const MARGINS = [46, 41, 36, 31, 26]; // line length in ems, narrowest margin first

export class FlowView {
  constructor({ host, book, meta, settings, on }) {
    Object.assign(this, { host, book, meta, settings, on, s: -1, page: 0, pages: 1, annos: [], drawn: new Map(), token: 0 });
    this.total = meta.lens.reduce((a, b) => a + b, 0);
    this.vp = el('vp'); this.mover = el('mover'); this.overlay = el('overlay'); this.flow = el('book', 'article');
    this.sheet = document.createElement('style');
    this.mover.append(this.overlay, this.flow); this.vp.append(this.sheet, this.mover);
    this.nextBtn = el('next-chapter', 'button'); this.nextBtn.textContent = 'Next chapter';
    this.nextBtn.onclick = () => this.next();
    host.append(this.vp);
    this.ro = new ResizeObserver(() => { clearTimeout(this.rt); this.rt = setTimeout(() => this.relayout(), 80); });
    this.ro.observe(host);
    this.vp.addEventListener('scroll', () => {
      if (this.paged) { this.vp.scrollLeft = this.vp.scrollTop = 0; return; }
      cancelAnimationFrame(this.sf); this.sf = requestAnimationFrame(() => { this.keep = null; this.on.move(); });
    });
  }
  get paged() { return this.settings.mode !== 'scroll'; }
  destroy() { this.token++; this.ro.disconnect(); clearTimeout(this.rt); this.vp.remove(); this.book.destroy(); }

  // ---------- loading and layout ----------
  async show(s) {
    if (s === this.s) return true;
    const token = ++this.token, { node, css } = await this.book.sections[s].load();
    if (token !== this.token) return false;
    this.s = s; this.sheet.textContent = css; this.flow.replaceChildren(node); this.drawn.clear(); this.overlay.replaceChildren();
    this.mover.style.transition = 'none';
    this.index();
    const imgs = [...this.flow.querySelectorAll('img')];
    for (const i of imgs) i.addEventListener('load', () => { clearTimeout(this.rt); this.rt = setTimeout(() => this.relayout(), 60); }, { once: true });
    await Promise.race([Promise.all([document.fonts.ready, ...imgs.map(i => i.decode().catch(() => {}))]), new Promise(r => setTimeout(r, 1500))]);
    if (token !== this.token) return false;
    this.layout();
    return true;
  }
  index() {
    this.nodes = []; this.starts = new Map(); let at = 0;
    const w = document.createTreeWalker(this.flow, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) { this.nodes.push({ n, at }); this.starts.set(n, at); at += n.data.length; }
    this.len = at;
  }
  layout() {
    const { settings: o, flow, host } = this, W = host.clientWidth, H = host.clientHeight; if (!W || !H) return;
    const fs = o.size, small = W < 700, side = small ? 26 : 64, max = Math.min(MARGINS[o.margin] * fs, 1100), comic = this.meta.comic;
    this.n = this.paged && !comic && o.spread !== 'one' && W >= (o.spread === 'two' ? 480 : 860) ? 2 : 1;
    this.gap = this.n === 2 ? W < 860 ? 56 : 88 : 96;
    const pad = comic ? 12 : small ? 22 : 40;
    const width = comic ? W - 24 : Math.min(W - side * 2, this.n * max + (this.n - 1) * this.gap);
    this.col = Math.floor((width - (this.n - 1) * this.gap) / this.n); this.width = this.n * this.col + (this.n - 1) * this.gap;
    this.stride = this.width + this.gap;
    this.vp.classList.toggle('scrolls', !this.paged); this.vp.classList.toggle('comic', !!comic);
    const h = H - pad * 2, trim = this.paged ? Math.max(0, (W - this.width) / 2 - 44) : 0;
    this.vp.style.clipPath = trim ? `inset(0 ${trim}px)` : ''; // keeps the neighbouring pages out of sight
    this.vp.style.setProperty('--fs', fs + 'px'); this.vp.style.setProperty('--page-h', h + 'px');
    this.mover.style.cssText = `width:${this.width}px;margin:${pad}px auto;transition:none`;
    Object.assign(flow.style, this.paged
      ? { height: h + 'px', columnWidth: this.col + 'px', columnGap: this.gap + 'px', width: this.width + 'px' }
      : { height: '', columnWidth: '', columnGap: '', width: this.width + 'px' });
    if (this.paged) this.nextBtn.remove();
    else { this.mover.append(this.nextBtn); this.nextBtn.hidden = this.s >= this.book.sections.length - 1; }
    const cols = Math.max(1, Math.round((flow.scrollWidth + this.gap) / (this.col + this.gap)));
    this.pages = this.paged ? Math.max(1, Math.ceil(cols / this.n)) : 1;
    this.page = Math.min(this.page, this.pages - 1);
    this.place(); this.draw();
  }
  relayout() {
    if (this.s < 0) return;
    const keep = this.keep ?? this.topOffset();
    this.layout(); this.toOffset(keep); this.keep = keep; this.on.move();
  }
  apply(settings) { const keep = this.s < 0 ? 0 : this.keep ?? this.topOffset(); this.settings = settings; this.keep = keep; this.relayout(); }
  place(animate) {
    if (!this.paged) { this.mover.style.transform = ''; return; }
    this.mover.style.transition = animate ? '' : 'none';
    this.mover.style.transform = `translate3d(${-this.page * this.stride}px,0,0)`;
  }

  // ---------- offsets and rectangles ----------
  find(off) {
    let lo = 0, hi = this.nodes.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (this.nodes[m].at <= off) lo = m; else hi = m - 1; }
    return lo;
  }
  offsetOf(node, o) {
    if (this.starts.has(node)) return this.starts.get(node) + o;
    const r = document.createRange(); r.setStart(this.flow, 0); r.setEnd(node, o); return r.toString().length;
  }
  // Rectangles of a stretch of text, relative to the moving page strip.
  rects(a, b) {
    const base = this.mover.getBoundingClientRect(), out = [], r = document.createRange();
    for (let i = this.find(a); i < this.nodes.length && this.nodes[i].at < b; i++) {
      const { n, at } = this.nodes[i]; if (!n.data.trim()) continue;
      r.setStart(n, Math.max(0, a - at)); r.setEnd(n, Math.min(n.data.length, b - at));
      for (const c of r.getClientRects()) {
        if (c.width < .5) continue;
        const x = c.left - base.left, y = c.top - base.top, p = out.at(-1);
        if (p && Math.abs(p.y - y) < 3 && Math.abs(p.h - c.height) < 4 && x >= p.x - 1 && x - (p.x + p.w) < 3) p.w = Math.max(p.w, x + c.width - p.x);
        else out.push({ x, y, w: c.width, h: c.height });
      }
    }
    return out;
  }
  spot(off) { // where a character sits; skips over blanks that have no box
    for (let o = Math.max(0, off), i = 0; o < this.len && i < 400; o++, i++) { const r = this.rects(o, o + 1)[0]; if (r) return r; }
    return null;
  }
  pageOf(r) { return Math.max(0, Math.min(this.pages - 1, Math.floor((r.x + 2) / this.stride))); }
  topOffset() {
    if (!this.len) return 0;
    const before = o => {
      const r = this.spot(o); if (!r) return false;
      return this.paged ? this.pageOf(r) < this.page : r.y + r.h + this.mover.offsetTop <= this.vp.scrollTop + 4;
    };
    let lo = 0, hi = this.len;
    while (lo < hi) { const m = (lo + hi) >> 1; if (before(m)) lo = m + 1; else hi = m; }
    return Math.min(lo, this.len - 1);
  }
  toOffset(off, animate) {
    const r = off > 0 ? this.spot(off) : null;
    if (this.paged) { this.page = r ? this.pageOf(r) : off > 0 ? this.pages - 1 : 0; this.place(animate); }
    else this.vp.scrollTo({ top: r ? Math.max(0, r.y + this.mover.offsetTop - 24) : off > 0 ? this.vp.scrollHeight : 0, behavior: animate ? 'smooth' : 'instant' });
  }

  // ---------- moving around ----------
  async goto(loc, animate) {
    const s = Math.max(0, Math.min(loc?.s ?? 0, this.book.sections.length - 1)), same = s === this.s;
    if (!await this.show(s)) return;
    let off = loc?.off ?? 0;
    if (loc?.end) off = this.len;
    if (loc?.id) {
      const t = this.flow.querySelector(`[data-id="${CSS.escape(loc.id)}"]`);
      if (t) {
        const r = t.getClientRects()[0], b = this.mover.getBoundingClientRect();
        off = this.offsetOf(t, 0);
        if (r && this.paged) { this.page = this.pageOf({ x: r.left - b.left }); this.keep = null; this.place(same && animate); return this.on.move(); }
      }
    }
    if (loc?.end && this.paged) { this.page = this.pages - 1; this.place(); } else this.toOffset(off, same && animate);
    this.keep = loc?.end ? null : off; this.on.move();
  }
  next() {
    if (this.paged && this.page < this.pages - 1) { this.page++; this.keep = null; this.place(true); this.on.move(); return; }
    if (!this.paged && this.vp.scrollTop + this.vp.clientHeight < this.vp.scrollHeight - 4) { this.vp.scrollBy({ top: this.vp.clientHeight * .88, behavior: 'smooth' }); return; }
    if (this.s < this.book.sections.length - 1) this.goto({ s: this.s + 1 });
  }
  prev() {
    if (this.paged && this.page > 0) { this.page--; this.keep = null; this.place(true); this.on.move(); return; }
    if (!this.paged && this.vp.scrollTop > 4) { this.vp.scrollBy({ top: -this.vp.clientHeight * .88, behavior: 'smooth' }); return; }
    if (this.s > 0) this.goto({ s: this.s - 1, end: true });
  }
  seek(pct) {
    let left = pct * this.total, s = 0;
    while (s < this.meta.lens.length - 1 && left >= this.meta.lens[s]) left -= this.meta.lens[s++];
    return this.goto({ s, off: Math.floor(Math.min(left, this.meta.lens[s] - 1)) });
  }
  where() {
    const off = this.keep ?? this.topOffset(), before = this.meta.lens.slice(0, this.s).reduce((a, b) => a + b, 0), max = this.vp.scrollHeight - this.vp.clientHeight;
    const last = this.s === this.book.sections.length - 1 && (this.paged ? this.page >= this.pages - 1 : this.vp.scrollTop >= max - 4);
    const label = this.meta.comic ? `Page ${this.s + 1} of ${this.book.sections.length}`
      : this.paged ? `Page ${this.page + 1} of ${this.pages} in this chapter` : `${Math.round(100 * (max > 0 ? Math.min(1, this.vp.scrollTop / max) : 1))}% of this chapter`;
    return { loc: { s: this.s, off }, pct: last ? 1 : Math.min(.999, (before + off) / this.total), label, chapter: this.chapter(this.s, off), pos: this.s * 1e8 + off };
  }
  chapter(s, off = 0) {
    let best = '';
    for (const t of this.meta.toc || []) {
      if (t.s > s) break;
      if (t.s === s && (t.off ?? this.idOffset(s, t.id)) > off) continue;
      best = t.label;
    }
    return best;
  }
  idOffset(s, id) {
    if (!id || s !== this.s) return 0;
    const t = this.flow.querySelector(`[data-id="${CSS.escape(id)}"]`); return t ? this.offsetOf(t, 0) : 0;
  }

  // ---------- creating marks ----------
  textOf(a, b) {
    let out = '', last = null;
    for (let i = this.find(a); i < this.nodes.length && this.nodes[i].at < b; i++) {
      const { n, at } = this.nodes[i], block = n.parentElement.closest(BLOCKS);
      if (last && block !== last) out += '\n'; last = block;
      out += n.data.slice(Math.max(0, a - at), b - at);
    }
    return out.replace(/[ \t\r\f\u00a0]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
  }
  mark(a, b, extra) { return { anchor: { s: this.s, a, b, ...extra }, quote: this.textOf(a, b), pos: this.s * 1e8 + a, chapter: this.chapter(this.s, a) }; }
  fromSelection(sel) {
    if (!sel.rangeCount || sel.isCollapsed) return null;
    const r = sel.getRangeAt(0); if (!r.intersectsNode(this.flow) || !this.vp.contains(r.commonAncestorContainer)) return null;
    let a = this.flow.contains(r.startContainer) ? this.offsetOf(r.startContainer, r.startOffset) : 0;
    let b = this.flow.contains(r.endContainer) ? this.offsetOf(r.endContainer, r.endOffset) : this.len;
    const text = this.nodes.map(x => x.n.data).join('').slice(a, b);
    a += text.length - text.trimStart().length; b -= text.length - text.trimEnd().length;
    const all = this.nodes.map(x => x.n.data).join(''), word = /[\p{L}\p{N}\p{M}]/u, latin = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}]/u;
    if (b > a && latin.test(all[a])) while (a > 0 && word.test(all[a - 1])) a--; // round out to whole words
    if (b > a && latin.test(all[b - 1])) while (b < all.length && word.test(all[b])) b++;
    return b > a ? this.mark(a, b) : null;
  }
  fromPoint(x, y) {
    const p = document.caretPositionFromPoint ? document.caretPositionFromPoint(x, y) : document.caretRangeFromPoint?.(x, y);
    const node = p && (p.offsetNode ?? p.startContainer);
    let off = node && this.flow.contains(node) ? this.offsetOf(node, p.offset ?? p.startOffset) : this.topOffset();
    off = Math.min(off, Math.max(0, this.len - 1));
    const n = this.nodes[this.find(off)], img = this.flow.querySelectorAll('img').length && document.elementsFromPoint(x, y).find(e => e.localName === 'img' && this.flow.contains(e));
    if (img) { const r = img.getBoundingClientRect(); return { ...this.mark(off, off, { img: this.imgs().indexOf(img), r: [(x - r.left) / r.width, (y - r.top) / r.height, 0, 0] }), quote: '' }; }
    if (!n) return this.mark(0, 0);
    const block = n.n.parentElement.closest(BLOCKS) || n.n.parentElement, quote = block.textContent.trim().replace(/\s+/g, ' ');
    return { ...this.mark(off, off + 1), quote: quote.length > 140 ? quote.slice(0, 140).replace(/\s\S*$/, '') + '…' : quote };
  }
  imgs() { return [...this.flow.querySelectorAll('img')]; }
  // A drawn box holds on to what is inside it: part of a picture, or a run of words.
  fromBox(box) {
    const hit = (r, b) => Math.max(0, Math.min(r.right, b.right) - Math.max(r.left, b.left)) * Math.max(0, Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top));
    for (const [i, img] of this.imgs().entries()) {
      const r = img.getBoundingClientRect(), o = hit(r, box);
      if (o < box.width * box.height * .5) continue;
      const x = Math.max(0, (box.left - r.left) / r.width), y = Math.max(0, (box.top - r.top) / r.height);
      const w = Math.min(1, (box.right - r.left) / r.width) - x, h = Math.min(1, (box.bottom - r.top) / r.height) - y, off = Math.min(this.offsetOf(img, 0), Math.max(0, this.len - 1));
      return { ...this.mark(off, off, { img: i, r: [x, y, w, h] }), quote: '', thumb: crop(img, img.naturalWidth, img.naturalHeight, [x, y, w, h]) };
    }
    let a = Infinity, b = -1; const r = document.createRange();
    for (const { n, at } of this.nodes) {
      if (!n.data.trim()) continue;
      r.selectNodeContents(n); if (!hit(r.getBoundingClientRect(), box)) continue;
      for (const m of n.data.matchAll(/\S+/g)) {
        r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
        const c = r.getBoundingClientRect(), cx = c.left + c.width / 2, cy = c.top + c.height / 2;
        if (cx > box.left && cx < box.right && cy > box.top && cy < box.bottom) { a = Math.min(a, at + m.index); b = Math.max(b, at + m.index + m[0].length); }
      }
    }
    return b > a ? this.mark(a, b) : null;
  }

  // ---------- notes placed anywhere ----------
  // A note remembers the paragraph nearest to it, its height from there and how far across the window it sits.
  noteHome() { return this.paged ? this.host : this.vp; }
  noteBounds() { return { w: this.vp.clientWidth, h: this.paged ? this.host.clientHeight : Math.max(this.host.clientHeight, this.mover.offsetTop + this.mover.offsetHeight) }; }
  toLayer(r) { return { x: r.x + this.mover.offsetLeft - (this.paged ? this.page * this.stride : 0), y: r.y + this.mover.offsetTop, w: r.w, h: r.h }; }
  notePlace({ anchor: n }) {
    if (n.s !== this.s) return null;
    const r = this.len ? this.spot(n.a) : null; if (r && this.paged && this.pageOf(r) !== this.page) return null;
    return { x: n.fx * this.host.clientWidth, y: (r ? this.toLayer(r).y : 0) + n.dy, w: n.w, h: n.h };
  }
  noteAnchor({ x, y, w, h }) {
    let best = null;
    for (const { n, at } of this.nodes) {
      if (!n.data.trim()) continue; const off = at + n.data.search(/\S/), r = this.spot(off); if (!r || (this.paged && this.pageOf(r) !== this.page)) continue;
      const l = this.toLayer(r), d = Math.abs(l.y - y) + Math.max(0, l.x - x - w, x - l.x - this.col) * .3; if (!best || d < best.d) best = { d, off, y: l.y };
    }
    if (!best) { const off = this.topOffset(), r = this.len ? this.spot(off) : null; best = { off, y: r ? this.toLayer(r).y : 0 }; }
    const m = this.mark(best.off, best.off + 1);
    return { anchor: { s: this.s, a: best.off, b: best.off + 1, fx: x / this.host.clientWidth, dy: y - best.y, w, h }, pos: m.pos, chapter: m.chapter };
  }
  noteTarget(x, y) {
    const b = this.mover.getBoundingClientRect(), img = document.elementsFromPoint(x, y).find(e => e.localName === 'img' && this.flow.contains(e));
    if (img) { const r = img.getBoundingClientRect(); return { img: this.imgs().indexOf(img), r: [(x - r.left) / r.width, (y - r.top) / r.height], quote: '' }; }
    const p = document.caretPositionFromPoint ? document.caretPositionFromPoint(x, y) : document.caretRangeFromPoint?.(x, y), node = p && (p.offsetNode ?? p.startContainer);
    if (!node || node.nodeType !== 3 || !this.flow.contains(node)) return null;
    const t = node.data, word = /[\p{L}\p{N}\p{M}'’-]/u; let i = p.offset ?? p.startOffset, j;
    if (!word.test(t[i] || ' ') && i > 0) i--; if (!word.test(t[i] || ' ')) return null;
    for (j = i; j < t.length && word.test(t[j]) && j - i < 40;) j++; while (i > 0 && word.test(t[i - 1]) && j - i < 60) i--;
    const at = this.starts.get(node), near = this.rects(at + i, at + j).some(r => x - b.left > r.x - 30 && x - b.left < r.x + r.w + 30 && y - b.top > r.y - 14 && y - b.top < r.y + r.h + 14);
    return near ? { a: at + i, b: at + j, quote: this.around(node) } : null;
  }
  around(node) { const q = (node.parentElement.closest(BLOCKS) || node.parentElement).textContent.trim().replace(/\s+/g, ' '); return q.length > 140 ? q.slice(0, 140).replace(/\s\S*$/, '') + '…' : q; }
  noteTargetRects(to) {
    if (to.img != null) {
      const img = this.imgs()[to.img]; if (!img) return []; const i = img.getBoundingClientRect(), b = this.mover.getBoundingClientRect(), r = { x: i.left - b.left + to.r[0] * i.width, y: i.top - b.top + to.r[1] * i.height, w: 0, h: 0 };
      return this.paged && this.pageOf(r) !== this.page ? [] : [this.toLayer(r)];
    }
    return this.rects(to.a, to.b).filter(r => !this.paged || this.pageOf(r) === this.page).map(r => this.toLayer(r));
  }
  noteLink(m) { return { a: m.anchor.a, b: m.anchor.b, quote: m.quote }; }

  // ---------- drawing marks ----------
  setAnnos(list) { this.annos = list; if (this.s >= 0) this.draw(); }
  draw() {
    this.overlay.replaceChildren(); this.drawn.clear();
    for (const a of this.annos) {
      if (a.anchor?.s !== this.s || a.type === 'note' || (a.type === 'bookmark' && !a.text)) continue;
      const box = { rects: [], pins: [], els: [] }, add = (cls, r) => {
        const d = el(`${cls} c-${a.color}`); d.style.cssText = `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px`;
        this.overlay.append(d); box.els.push(d); return d;
      };
      const margin = r => (this.paged ? Math.floor((r.x + 2) / (this.col + this.gap)) * (this.col + this.gap) : 0);
      let first;
      if (a.anchor.img != null) {
        const img = this.imgs()[a.anchor.img]; if (!img) continue;
        const i = img.getBoundingClientRect(), b = this.mover.getBoundingClientRect(), [x, y, w, h] = a.anchor.r;
        first = { x: i.left - b.left + x * i.width, y: i.top - b.top + y * i.height, w: w * i.width, h: h * i.height };
        if (a.type === 'box') { add('bx', first); box.rects.push(first); }
        else { const p = { x: first.x - 11, y: first.y - 11, w: 22, h: 22 }; add('pin', p); box.pins.push(p); }
      } else {
        const rects = a.type === 'sticky' ? [this.spot(a.anchor.a)].filter(Boolean) : this.rects(a.anchor.a, a.anchor.b);
        if (!rects.length) continue; first = rects[0];
        if (a.type === 'bookmark') for (const r of rects) add(r === first ? 'mk first' : 'mk', r);
        if (a.type === 'highlight') for (const r of rects) { add('hl', r); box.rects.push(r); }
        if (a.type === 'box') {
          const groups = new Map();
          for (const r of rects) { const k = this.paged ? Math.floor((r.x + 2) / (this.col + this.gap)) : 0, g = groups.get(k);
            if (g) { const x2 = Math.max(g.x + g.w, r.x + r.w), y2 = Math.max(g.y + g.h, r.y + r.h); g.x = Math.min(g.x, r.x); g.y = Math.min(g.y, r.y); g.w = x2 - g.x; g.h = y2 - g.y; } else groups.set(k, { ...r }); }
          for (const g of groups.values()) { const r = { x: g.x - 7, y: g.y - 5, w: g.w + 14, h: g.h + 10 }; add('bx', r); box.rects.push(r); }
        }
        if (a.type === 'sticky' || a.note) {
          const big = a.type === 'sticky', size = big ? 20 : 11, p = { x: margin(first) - size - (big ? 4 : 10), y: first.y + (first.h - size) / 2, w: size, h: size };
          add(big ? 'pin' : 'dot', p); box.pins.push(p);
        }
      }
      box.first = first; this.drawn.set(a.id, box);
    }
    this.on.draw?.();
  }
  hit(x, y) {
    const b = this.mover.getBoundingClientRect(), px = x - b.left, py = y - b.top, at = (r, m) => px >= r.x - m && px <= r.x + r.w + m && py >= r.y - m && py <= r.y + r.h + m;
    const order = [...this.drawn].reverse(), type = id => this.annos.find(a => a.id === id)?.type;
    return (order.find(([, d]) => d.pins.some(r => at(r, 5))) || order.find(([id, d]) => type(id) === 'highlight' && d.rects.some(r => at(r, 1))) || order.find(([, d]) => d.rects.some(r => at(r, 0))))?.[0] || null;
  }
  screenRect(id) {
    const f = this.drawn.get(id)?.first, b = this.mover.getBoundingClientRect(); return f && new DOMRect(b.left + f.x, b.top + f.y, f.w, f.h);
  }
  inView() {
    const ids = new Set();
    for (const [id, d] of this.drawn) if ([...d.rects, ...d.pins, d.first].some(r => this.paged ? Math.floor((r.x + r.w / 2 + this.gap / 2) / this.stride) === this.page
      : r.y + r.h + this.mover.offsetTop > this.vp.scrollTop && r.y + this.mover.offsetTop < this.vp.scrollTop + this.vp.clientHeight)) ids.add(id);
    return ids;
  }
  async reveal(a) {
    if (!(a.anchor.s === this.s && this.inView().has(a.id))) {
      await this.goto({ s: a.anchor.s, off: a.anchor.a }, true);
      if (a.anchor.img != null && this.paged && this.drawn.get(a.id)) { this.page = this.pageOf(this.drawn.get(a.id).first); this.keep = null; this.place(); this.on.move(); }
    }
    this.pulse(a.id);
  }
  pulse(id) { for (const e of this.drawn.get(id)?.els || []) { e.classList.remove('pulse'); void e.offsetWidth; e.classList.add('pulse'); } }

  async link(a) {
    const href = a.getAttribute('href') || a.getAttribute('xlink:href') || '';
    if (/^(https?|mailto):/i.test(href)) { window.open(href, '_blank', 'noopener,noreferrer'); return; }
    const to = await this.book.resolve(href, this.s); if (to) this.on.jump(() => this.goto(to));
  }
  async *search(q) {
    this.texts ??= [];
    for (let s = 0; s < this.book.sections.length; s++) {
      const { t, cuts } = this.texts[s] ??= joined((await this.book.sections[s].load()).node);
      const show = (a, b) => [a, ...cuts.filter(c => c > a && c < b), b].map((c, i, l) => i ? t.slice(l[i - 1], c) : '').slice(1).join(' ');
      for (const m of matches(t, q)) yield { ...m, before: show(Math.max(0, m.a - 50), m.a).replace(/^\S*\s/, '') + (cuts.includes(m.a) ? ' ' : ''), after: show(m.b, Math.min(t.length, m.b + 70)).replace(/\s\S*$/, ''), chapter: this.chapter(s, m.a), go: () => this.reveal({ id: 'find', anchor: { s, a: m.a, b: m.b } }), mark: { id: 'find', type: 'highlight', color: 'find', anchor: { s, a: m.a, b: m.b } } };
    }
  }
}

// A chapter's text, and the offsets where one paragraph ends and the next begins.
function joined(node) {
  const w = document.createTreeWalker(node, NodeFilter.SHOW_TEXT), cuts = []; let t = '', last = null;
  for (let n; (n = w.nextNode());) { const b = n.parentElement.closest(BLOCKS); if (last && b !== last) cuts.push(t.length); last = b; t += n.data; }
  return { t, cuts };
}

export function* matches(text, q) {
  const re = new RegExp(q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'), 'gi');
  for (const m of text.matchAll(re)) {
    const a = m.index, b = a + m[0].length;
    yield { a, b, before: text.slice(Math.max(0, a - 50), a).replace(/^\S*\s/, ''), hit: m[0], after: text.slice(b, b + 70).replace(/\s\S*$/, '') };
  }
}
export function crop(src, W, H, [x, y, w, h]) {
  try {
    const sw = Math.max(1, w * W), sh = Math.max(1, h * H), k = Math.min(1, 640 / sw), c = document.createElement('canvas');
    c.width = Math.max(1, sw * k); c.height = Math.max(1, sh * k);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(src, x * W, y * H, sw, sh, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', .82);
  } catch { return null; }
}
