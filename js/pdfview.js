// Shows a PDF as a continuous scroll. Marks are stored as fractions of the page, so they
// stay put at any zoom. Only pages near the screen are kept in memory.
import { TextLayer } from '../vendor/pdfjs/pdf.min.mjs';
import { crop, matches } from './flowview.js';

const el = (cls, tag = 'div') => Object.assign(document.createElement(tag), { className: cls });

export class PdfView {
  constructor({ host, pdf, meta, settings, on }) {
    Object.assign(this, { host, pdf, meta, settings, on, annos: [], drawn: new Map(), pages: [], toc: [], alive: true });
    this.vp = el('vp pdf'); host.append(this.vp);
    this.ro = new ResizeObserver(() => { clearTimeout(this.rt); this.rt = setTimeout(() => this.layout(), 80); });
    this.vp.addEventListener('scroll', () => { cancelAnimationFrame(this.sf); this.sf = requestAnimationFrame(() => this.on.move()); });
    this.vp.addEventListener('pointerdown', e => e.target.closest('.textLayer')?.classList.add('selecting'));
    this.up = () => this.vp.querySelectorAll('.selecting').forEach(x => x.classList.remove('selecting'));
    addEventListener('pointerup', this.up);
  }
  async init() {
    const list = await Promise.all(Array.from({ length: this.pdf.numPages }, (_, i) => this.pdf.getPage(i + 1)));
    this.io = new IntersectionObserver(es => { for (const e of es) { const p = this.pages[e.target.dataset.p]; p.near = e.isIntersecting; if (p.near) this.render(p); else this.clear(p); } }, { root: this.vp, rootMargin: '120% 0px' });
    for (const [i, page] of list.entries()) {
      const v = page.getViewport({ scale: 1 }), div = el('pg'); div.dataset.p = i;
      this.pages.push({ i, page, w: v.width, h: v.height, div, ov: el('overlay') });
      div.append(this.pages[i].ov); this.vp.append(div);
    }
    this.maxW = Math.max(...this.pages.map(p => p.w));
    this.layout(); this.pages.forEach(p => this.io.observe(p.div)); this.ro.observe(this.host);
    this.outline().catch(() => {});
  }
  async outline() {
    const walk = async (items, level) => {
      for (const it of items || []) {
        const p = await this.destPage(it.dest); if (p != null) this.toc.push({ label: it.title.trim(), level, p });
        await walk(it.items, level + 1);
      }
    };
    await walk(await this.pdf.getOutline(), 0); this.on.toc(); this.on.move();
  }
  async destPage(dest) {
    try { const d = typeof dest === 'string' ? await this.pdf.getDestination(dest) : dest; return d ? typeof d[0] === 'number' ? d[0] : await this.pdf.getPageIndex(d[0]) : null; } catch { return null; }
  }
  destroy() { this.alive = false; clearTimeout(this.rt); this.io?.disconnect(); this.ro.disconnect(); removeEventListener('pointerup', this.up); this.pages.forEach(p => this.clear(p)); this.vp.remove(); this.pdf.loadingTask.destroy(); }

  layout() {
    const W = this.host.clientWidth; if (!W || !this.pages.length) return;
    const two = !!this.settings.pdfTwo && innerWidth >= 700 && this.pages.length > 1, room = W - (W < 700 ? 16 : 72);
    const scale = Math.min(two ? (room - 12) / 2 : room, 900) / this.maxW * this.settings.zoom;
    if (Math.abs(scale - this.scale) < 1e-4 && two === this.two) return this.on.draw?.();
    const keep = this.scale ? this.where().loc : null; this.scale = scale; this.two = two; this.vp.classList.toggle('two', two);
    for (const p of this.pages) { p.div.style.width = p.w * scale + 'px'; p.div.style.height = p.h * scale + 'px'; this.clear(p); }
    if (keep) this.goto(keep);
    this.pages.forEach(p => p.near && this.render(p)); this.draw();
  }
  apply(settings) { this.settings = settings; this.layout(); }
  clear(p) { p.job?.cancel(); p.job = null; p.done = false; p.tl?.cancel(); p.canvas?.remove(); p.text?.remove(); p.links?.remove(); p.canvas = p.text = p.links = p.tl = null; }
  async render(p) {
    if (p.canvas || !this.alive) return;
    const scale = this.scale, v = p.page.getViewport({ scale }), dpr = Math.min(devicePixelRatio || 1, Math.sqrt(16e6 / (v.width * v.height)));
    const canvas = p.canvas = el('', 'canvas'); canvas.width = v.width * dpr; canvas.height = v.height * dpr;
    p.div.prepend(canvas);
    const text = p.text = el('textLayer'); text.style.setProperty('--total-scale-factor', scale); p.div.append(text);
    const job = p.job = p.page.render({ canvas, viewport: p.page.getViewport({ scale: scale * dpr }) });
    try {
      p.tl = new TextLayer({ textContentSource: p.page.streamTextContent(), container: text, viewport: v });
      await Promise.all([job.promise, p.tl.render()]);
      if (p.canvas !== canvas) return;
      text.append(el('endOfContent')); p.done = true;
      const links = (await p.page.getAnnotations()).filter(a => a.subtype === 'Link' && (a.url || a.dest));
      if (p.canvas !== canvas || !links.length) return;
      p.links = el('links');
      for (const a of links) {
        const [x1, y1, x2, y2] = v.convertToViewportRectangle(a.rect), d = el('', 'a');
        d.href = a.url || '#'; d.target = '_blank'; d.rel = 'noopener noreferrer'; d._dest = a.url ? null : a.dest;
        d.style.cssText = `left:${Math.min(x1, x2)}px;top:${Math.min(y1, y2)}px;width:${Math.abs(x2 - x1)}px;height:${Math.abs(y2 - y1)}px`; p.links.append(d);
      }
      p.div.append(p.links);
    } catch (e) { if (!/cancel|abort/i.test(e?.name + e?.message)) console.warn('Page', p.i + 1, e); }
  }

  // ---------- moving around ----------
  goto(loc, animate) {
    const p = this.pages[Math.max(0, Math.min(loc?.p ?? 0, this.pages.length - 1))];
    this.vp.scrollTo({ top: p.div.offsetTop + (loc?.y || 0) * p.div.offsetHeight - (loc?.y ? 0 : 16), behavior: animate ? 'smooth' : 'instant' }); this.on.move();
  }
  current() {
    const mid = this.vp.scrollTop + this.vp.clientHeight * .4; let lo = 0, hi = this.pages.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (this.pages[m].div.offsetTop <= mid) lo = m; else hi = m - 1; }
    if (this.two) lo -= lo % 2; return lo;
  }
  next() { this.vp.scrollBy({ top: this.vp.clientHeight * .88, behavior: 'smooth' }); }
  prev() { this.vp.scrollBy({ top: -this.vp.clientHeight * .88, behavior: 'smooth' }); }
  seek(pct) { this.vp.scrollTo({ top: pct * (this.vp.scrollHeight - this.vp.clientHeight), behavior: 'instant' }); }
  where() {
    const { vp } = this, c = this.current(), max = vp.scrollHeight - vp.clientHeight; let i = c;
    while (i > 0 && this.pages[i].div.offsetTop > vp.scrollTop) i--;
    const p = this.pages[i], y = Math.max(0, Math.min(1, (vp.scrollTop - p.div.offsetTop) / p.div.offsetHeight));
    return { loc: { p: i, y }, pct: max > 0 ? Math.min(1, vp.scrollTop / max) : 1, label: `Page ${c + 1} of ${this.pages.length}`, chapter: this.chapter(c), pos: c, page: c };
  }
  chapter(p) { let best = ''; for (const t of this.toc) if (t.p <= p) best = t.label; return best; }

  // ---------- creating marks ----------
  mark(p, y, anchor, quote) { return { anchor, quote, pos: p + y, chapter: this.chapter(p), page: p + 1 }; }
  tidy(s) { return s.replace(/(\w)-\s*\n\s*(?=[a-z])/g, '$1').replace(/\s+/g, ' ').trim(); }
  textNodes(p) { const w = document.createTreeWalker(p.text, NodeFilter.SHOW_TEXT), out = []; for (let n; (n = w.nextNode());) if (n.data.trim()) out.push(n); return out; }
  wholeWords(sel) {
    const r = sel.getRangeAt(0).cloneRange(), w = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{N}\p{M}]/u;
    const { startContainer: a, endContainer: b } = r; let i = r.startOffset, j = r.endOffset;
    if (a.nodeType === 3 && w.test(a.data[i] || ' ')) while (i > 0 && w.test(a.data[i - 1])) i--;
    if (b.nodeType === 3 && j > 0 && w.test(b.data[j - 1])) while (j < b.data.length && w.test(b.data[j])) j++;
    if (i === r.startOffset && j === r.endOffset) return;
    r.setStart(a, i); r.setEnd(b, j); sel.removeAllRanges(); sel.addRange(r);
  }
  fromSelection(sel) {
    if (!sel.rangeCount || sel.isCollapsed) return null;
    if (!this.vp.contains(sel.getRangeAt(0).commonAncestorContainer)) return null;
    this.wholeWords(sel); const r = sel.getRangeAt(0), parts = [], sub = document.createRange();
    for (const p of this.pages) {
      if (!p.text || !r.intersectsNode(p.text)) continue;
      const base = p.div.getBoundingClientRect(), out = [];
      for (const n of this.textNodes(p)) {
        if (!r.intersectsNode(n)) continue;
        sub.selectNodeContents(n); if (n === r.startContainer) sub.setStart(n, r.startOffset); if (n === r.endContainer) sub.setEnd(n, r.endOffset);
        for (const c of sub.getClientRects()) {
          if (c.width < .5) continue;
          const q = [(c.left - base.left) / base.width, (c.top - base.top) / base.height, c.width / base.width, c.height / base.height], l = out.at(-1);
          if (l && Math.abs(l[1] + l[3] / 2 - q[1] - q[3] / 2) < q[3] * .4 && q[0] >= l[0] && q[0] - l[0] - l[2] < .02) { const y2 = Math.max(l[1] + l[3], q[1] + q[3]); l[2] = q[0] + q[2] - l[0]; l[1] = Math.min(l[1], q[1]); l[3] = y2 - l[1]; } else out.push(q);
        }
      }
      if (out.length) parts.push({ p: p.i, r: out });
    }
    return parts.length ? this.mark(parts[0].p, parts[0].r[0][1], { parts }, this.tidy(sel.toString())) : null;
  }
  pageAt(x, y) { return this.pages.find(p => { const b = p.div.getBoundingClientRect(); return x >= b.left && x <= b.right && y >= b.top && y <= b.bottom; }); }
  words(p, box) {
    const r = document.createRange(), out = []; if (!p.text) return '';
    for (const n of this.textNodes(p)) for (const m of n.data.matchAll(/\S+/g)) {
      r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length); const c = r.getBoundingClientRect(), x = c.left + c.width / 2, y = c.top + c.height / 2;
      if (x > box.left && x < box.right && y > box.top && y < box.bottom) out.push(m[0]);
    }
    return out.join(' ');
  }
  fromPoint(x, y) {
    const p = this.pageAt(x, y); if (!p) return null;
    const b = p.div.getBoundingClientRect(), fy = (y - b.top) / b.height;
    return this.mark(p.i, fy, { parts: [{ p: p.i, r: [[(x - b.left) / b.width, fy, 0, 0]] }] }, this.words(p, new DOMRect(b.left, y - 9, b.width, 18)).slice(0, 140));
  }
  fromBox(box) {
    const p = this.pageAt(box.left + box.width / 2, box.top + box.height / 2); if (!p) return null;
    const b = p.div.getBoundingClientRect(), x = Math.max(0, (box.left - b.left) / b.width), y = Math.max(0, (box.top - b.top) / b.height);
    const r = [x, y, Math.min(1, (box.right - b.left) / b.width) - x, Math.min(1, (box.bottom - b.top) / b.height) - y];
    return { ...this.mark(p.i, y, { parts: [{ p: p.i, r: [r] }] }, this.words(p, box)), thumb: p.done ? crop(p.canvas, p.canvas.width, p.canvas.height, r) : null };
  }

  // ---------- notes placed anywhere ----------
  // A note is stored as fractions of its page; below 0 or above 1 means it sits beside the paper.
  noteHome() { return this.vp; }
  noteBounds() { const l = this.pages.at(-1).div; return { w: Math.max(this.vp.clientWidth, this.maxW * this.scale * (this.two ? 2 : 1)), h: l.offsetTop + l.offsetHeight + 16 }; }
  notePlace({ anchor }) {
    const { p, r: [[x, y, w, h]] } = anchor.parts[0], d = this.pages[p]?.div; if (!d) return null;
    return { x: d.offsetLeft + x * d.offsetWidth, y: d.offsetTop + y * d.offsetHeight, w: w * d.offsetWidth, h: h * d.offsetHeight };
  }
  noteAnchor({ x, y, w, h }) {
    const mid = y + Math.min(h / 2, 40), row = this.pages.findLast(q => q.div.offsetTop - 8 <= mid) || this.pages[0], left = this.two && this.pages[row.i - row.i % 2], p = left && x + w / 2 < left.div.offsetLeft + left.div.offsetWidth + 6 ? left : row, d = p.div, W = d.offsetWidth, H = d.offsetHeight, fy = (y - d.offsetTop) / H;
    return { anchor: { parts: [{ p: p.i, r: [[(x - d.offsetLeft) / W, fy, w / W, h / H]] }] }, pos: p.i + Math.max(0, Math.min(.999, fy)), chapter: this.chapter(p.i), page: p.i + 1 };
  }
  noteTarget(x, y) {
    const p = this.pageAt(x, y); if (!p) return null;
    const b = p.div.getBoundingClientRect(), g = document.createRange(); let best = null;
    if (p.text) for (const n of this.textNodes(p)) {
      const o = n.parentElement.getBoundingClientRect(); if (y < o.top - 12 || y > o.bottom + 12) continue;
      for (const m of n.data.matchAll(/\S+/g)) {
        g.setStart(n, m.index); g.setEnd(n, m.index + m[0].length); const c = g.getBoundingClientRect(), d = Math.hypot(Math.max(0, c.left - x, x - c.right), Math.max(0, c.top - y, y - c.bottom));
        if (d < 12 && (!best || d < best.d)) best = { d, r: [(c.left - b.left) / b.width, (c.top - b.top) / b.height, c.width / b.width, c.height / b.height] };
      }
    }
    if (best) { const [, t, , h] = best.r, mid = b.top + (t + h / 2) * b.height; return { p: p.i, rs: [best.r], quote: this.tidy(this.words(p, new DOMRect(b.left, mid - 9, b.width, 18))).slice(0, 140) }; }
    return { p: p.i, rs: [[(x - b.left) / b.width, (y - b.top) / b.height, 0, 0]], quote: '' }; // a spot in a picture
  }
  noteTargetRects({ p, rs }) { const d = this.pages[p]?.div; return d ? rs.map(([x, y, w, h]) => ({ x: d.offsetLeft + x * d.offsetWidth, y: d.offsetTop + y * d.offsetHeight, w: w * d.offsetWidth, h: h * d.offsetHeight })) : []; }
  noteLink(m) { return { p: m.anchor.parts[0].p, rs: m.anchor.parts[0].r, quote: m.quote }; }

  // ---------- drawing marks ----------
  setAnnos(list) { this.annos = list; this.draw(); }
  draw() {
    this.pages.forEach(p => p.ov.replaceChildren()); this.drawn.clear();
    for (const a of this.annos) {
      if (a.type === 'note' || (a.type === 'bookmark' && !a.text) || !a.anchor?.parts) continue;
      const d = { els: [], spots: [] };
      const add = (p, cls, css, spot) => { const e = el(`${cls} c-${a.color}`); e.style.cssText = css; p.ov.append(e); d.els.push(e); if (!cls.startsWith('mk')) d.spots.push({ e, p, pin: cls === 'pin' || cls === 'dot' }); };
      for (const { p: i, r } of a.anchor.parts) {
        const p = this.pages[i]; if (!p) continue;
        for (const q of r) {
          if (a.type === 'sticky') add(p, 'pin', `left:calc(${q[0] * 100}% - 12px);top:calc(${q[1] * 100}% - 12px);width:24px;height:24px`);
          else add(p, a.type === 'box' ? 'bx' : a.type === 'bookmark' ? d.els.length ? 'mk' : 'mk first' : 'hl', `left:${q[0] * 100}%;top:${q[1] * 100}%;width:${q[2] * 100}%;height:${q[3] * 100}%`);
        }
      }
      if (a.note && a.type !== 'sticky' && d.els.length) { const { p: i, r: [q] } = a.anchor.parts[0]; add(this.pages[i], 'dot', `left:max(4px,calc(${q[0] * 100}% - 18px));top:calc(${(q[1] + (a.type === 'box' ? 0 : q[3] / 2)) * 100}% - 6px);width:11px;height:11px`); }
      if (d.els.length) this.drawn.set(a.id, d);
    }
    this.on.draw?.();
  }
  hit(x, y) {
    const type = id => this.annos.find(a => a.id === id)?.type, order = [...this.drawn].reverse();
    const on = (s, m) => { const r = s.e.getBoundingClientRect(); return x >= r.left - m && x <= r.right + m && y >= r.top - m && y <= r.bottom + m; };
    return (order.find(([, d]) => d.spots.some(s => s.pin && on(s, 4))) || order.find(([id, d]) => type(id) === 'highlight' && d.spots.some(s => on(s, 1))) || order.find(([, d]) => d.spots.some(s => on(s, 0))))?.[0] || null;
  }
  screenRect(id) { return this.drawn.get(id)?.els[0].getBoundingClientRect(); }
  inView() {
    const v = this.vp.getBoundingClientRect(), ids = new Set();
    for (const [id, d] of this.drawn) if (d.els.some(e => { const r = e.getBoundingClientRect(); return r.bottom > v.top && r.top < v.bottom; })) ids.add(id);
    return ids;
  }
  async reveal(a) {
    if (!this.inView().has(a.id)) {
      const { p, r } = a.anchor.parts[0], d = this.pages[p].div;
      this.vp.scrollTo({ top: d.offsetTop + (r?.[0]?.[1] || 0) * d.offsetHeight - this.vp.clientHeight * .3, behavior: 'instant' }); this.on.move();
    }
    this.pulse(a.id);
  }
  pulse(id) { for (const e of this.drawn.get(id)?.els || []) { e.classList.remove('pulse'); void e.offsetWidth; e.classList.add('pulse'); } }
  async link(a) {
    if (!a._dest) { window.open(a.href, '_blank', 'noopener,noreferrer'); return; }
    const p = await this.destPage(a._dest); if (p != null) this.on.jump(() => this.goto({ p }));
  }

  async *search(q) {
    this.texts ??= [];
    for (const p of this.pages) {
      const t = this.texts[p.i] ??= (await p.page.getTextContent()).items.map(i => (i.str || '') + (i.hasEOL ? ' ' : '')).join('');
      let nth = 0;
      for (const m of matches(t, q)) { const k = nth++; yield { ...m, chapter: `Page ${p.i + 1}`, go: () => this.showMatch(p, q, k) }; }
    }
  }
  // Finds the match again in the drawn page so it can be outlined exactly.
  async showMatch(p, q, k) {
    this.goto({ p: p.i });
    for (let i = 0; i < 60 && !p.done; i++) await new Promise(r => setTimeout(r, 50));
    if (!p.text) return;
    const nodes = [], w = document.createTreeWalker(p.text, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT); let s = '';
    for (let n; (n = w.nextNode());) { if (n.nodeType === 3) { nodes.push({ n, at: s.length }); s += n.data; } else if (n.localName === 'br') s += ' '; }
    const m = [...matches(s, q)][k]; if (!m) return;
    const b = p.div.getBoundingClientRect(), r = document.createRange(), out = [];
    for (const { n, at } of nodes) {
      if (at >= m.b || at + n.data.length <= m.a) continue;
      r.setStart(n, Math.max(0, m.a - at)); r.setEnd(n, Math.min(n.data.length, m.b - at));
      for (const c of r.getClientRects()) out.push([(c.left - b.left) / b.width, (c.top - b.top) / b.height, c.width / b.width, c.height / b.height]);
    }
    if (!out.length) return;
    const a = { id: 'find', type: 'highlight', color: 'find', anchor: { parts: [{ p: p.i, r: out }] } };
    this.setAnnos([...this.annos.filter(x => x.id !== 'find'), a]); this.reveal(a);
  }
}
