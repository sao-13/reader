// Turns files into books. PDFs keep their pages; every other format becomes a list of
// sections of clean HTML that the reflowing reader can lay out.
import DOMPurify from '../vendor/purify.es.mjs';
import * as pdfjs from '../vendor/pdfjs/pdf.min.mjs';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
const vendor = p => new URL('../vendor/pdfjs/' + p, import.meta.url).href;

export class BookError extends Error {}
const DRM = 'This book is copy-protected (DRM), so only the store’s own app can open it.';
const UNSUPPORTED = 'This kind of file isn’t supported. Try PDF, EPUB, MOBI, AZW3, FB2, CBZ, TXT or HTML.';

export function openPdf(data) {
  const task = pdfjs.getDocument({
    data, cMapUrl: vendor('cmaps/'), cMapPacked: true, standardFontDataUrl: vendor('standard_fonts/'),
    wasmUrl: vendor('wasm/'), iccUrl: vendor('iccs/'),
  });
  task.onPassword = (retry, reason) => {
    const pw = prompt(reason === 2 ? 'That password didn’t work. Try again:' : 'This PDF has a password. Type it to open the book:');
    if (pw === null) task.destroy(); else retry(pw);
  };
  return task.promise;
}

// ---------- HTML and CSS cleaning ----------
const clean = html => new DOMParser().parseFromString(DOMPurify.sanitize(html, {
  FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select', 'option', 'audio', 'video', 'dialog'],
  SANITIZE_DOM: false, ALLOW_UNKNOWN_PROTOCOLS: true,
}), 'text/html');

const scaleSizes = css => css.replace(/font-size:\s*([\d.]+)(px|pt)/gi, (_, n, u) => `font-size: calc(var(--fs) * ${n / (u.toLowerCase() === 'px' ? 16 : 12)})`);

// Book ids and class names are renamed so they can never clash with the app's own.
function isolate(doc) {
  for (const el of doc.body.querySelectorAll('*')) {
    const id = el.getAttribute('id') || (el.localName === 'a' && el.getAttribute('name'));
    if (id) el.dataset.id = id;
    for (const a of ['id', 'name', 'tabindex']) el.removeAttribute(a);
    const c = el.getAttribute('class');
    if (c) el.setAttribute('class', c.trim().split(/\s+/).map(x => 'b_' + x).join(' '));
    const st = el.getAttribute('style');
    if (st) el.setAttribute('style', scaleSizes(st.replace(/url\([^)]*\)/gi, 'none')));
  }
}

function splitTop(sel) {
  const out = []; let depth = 0, cur = '';
  for (const ch of sel) {
    if ('(['.includes(ch)) depth++; else if (')]'.includes(ch)) depth--;
    if (ch === ',' && !depth) { out.push(cur); cur = ''; } else cur += ch;
  }
  return [...out, cur];
}
const scopeSel = sel => splitTop(sel).map(s => '.book ' + s.trim()
  .replace(/\[[^\]]*\]|\.(-?[A-Za-z_\u0080-\uffff][\w\u0080-\uffff-]*)|#(-?[A-Za-z_][\w-]*)/g, (m, c, i) => c ? '.b_' + c : i ? `[data-id="${i}"]` : m)
  .replace(/(^|[\s>+~])(html|body|:root)(?![\w-])/gi, '$1.b_body')
  .replace(/\.b_body\s*>?\s*\.b_body/g, '.b_body')).join(',');

function scopeCss(css) {
  const sheet = new CSSStyleSheet(); let faces = '';
  try { sheet.replaceSync(css); } catch { return { css: '', faces }; }
  const walk = rules => [...rules].map(r => {
    if (r instanceof CSSFontFaceRule) { faces += r.cssText; return ''; }
    if (r instanceof CSSStyleRule) return `${scopeSel(r.selectorText)}{${scaleSizes(r.style.cssText)}}`;
    if (r instanceof CSSMediaRule) return `@media ${r.conditionText}{${walk(r.cssRules)}}`;
    if (r instanceof CSSSupportsRule) return `@supports ${r.conditionText}{${walk(r.cssRules)}}`;
    return '';
  }).join('\n');
  return { css: walk(sheet.cssRules), faces };
}

function section(doc, css = '', bodyClass = '') {
  isolate(doc);
  const node = document.createElement('div');
  node.className = ['b_body', ...bodyClass.split(/\s+/).filter(Boolean).map(x => 'b_' + x)].join(' ');
  for (const c of [...doc.body.childNodes]) node.append(document.importNode(c, true));
  return { node, css };
}
const imageSection = src => section(new DOMParser().parseFromString(`<img alt="" src="${src}">`, 'text/html'));

// Reparse XHTML through an HTML document so self-closed tags survive.
function parseMarkup(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xhtml+xml');
  if (doc.querySelector('parsererror') || !doc.querySelector('body')) return new DOMParser().parseFromString(text, 'text/html');
  const html = document.implementation.createHTMLDocument('');
  html.replaceChild(html.importNode(doc.documentElement, true), html.documentElement);
  return html;
}

// ---------- EPUB ----------
const dirOf = p => p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '';
const safeDecode = s => { try { return decodeURIComponent(s); } catch { return s; } };
function resolvePath(base, href) {
  const parts = (href.startsWith('/') ? '' : dirOf(base)).split('/').filter(Boolean);
  for (const p of safeDecode(href.split(/[?#]/)[0]).split('/')) { if (p === '..') parts.pop(); else if (p && p !== '.') parts.push(p); }
  return parts.join('/');
}
const byName = (root, name) => [...root.getElementsByTagNameNS('*', name)];
const xml = s => new DOMParser().parseFromString(s.replace(/^\uFEFF/, ''), 'application/xml');
const mimeOf = p => ({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp' })[p.split('.').pop().toLowerCase()] || '';

async function openEpub(zip) {
  const names = new Map(Object.keys(zip.files).map(n => [n.toLowerCase(), n]));
  const get = p => zip.file(p) || zip.file(names.get(p.toLowerCase()) || '\0');
  const read = async p => { const f = get(p); return f ? f.async('string') : null; };
  const enc = await read('META-INF/encryption.xml');
  if (enc && byName(xml(enc), 'EncryptedData').some(d => !/obfuscation|RC$/i.test(byName(d, 'EncryptionMethod')[0]?.getAttribute('Algorithm') || ''))) throw new BookError(DRM);
  const container = await read('META-INF/container.xml');
  const opfPath = container && byName(xml(container), 'rootfile')[0]?.getAttribute('full-path');
  const opfText = opfPath && await read(opfPath);
  if (!opfText) throw new BookError('This EPUB is missing its contents file, so it can’t be opened.');
  const opf = xml(opfText);
  const items = new Map(byName(opf, 'item').map(i => [i.getAttribute('id'), {
    path: resolvePath(opfPath, i.getAttribute('href') || ''), type: i.getAttribute('media-type') || '', props: i.getAttribute('properties') || '',
  }]));
  const spine = byName(opf, 'itemref').map(r => items.get(r.getAttribute('idref'))).filter(i => i && get(i.path));
  if (!spine.length) throw new BookError('This EPUB has no readable chapters.');

  const urls = new Map();
  const blobUrl = p => {
    if (!urls.has(p)) urls.set(p, (async () => {
      const f = get(p); if (!f) return null;
      const type = mimeOf(p) || [...items.values()].find(i => i.path === p)?.type || '';
      return URL.createObjectURL(new Blob([await f.async('arraybuffer')], { type }));
    })());
    return urls.get(p);
  };
  const withUrls = async (css, path) => {
    for (const m of new Set([...css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)].map(x => x[0]))) {
      const ref = m.match(/url\(\s*["']?([^"')]+)/i)[1];
      if (/^(data|blob):/i.test(ref)) continue;
      const u = /^\w+:/.test(ref) ? null : await blobUrl(resolvePath(path, ref));
      css = css.replaceAll(m, u ? `url("${u}")` : 'url("data:,")');
    }
    return css;
  };
  const rawCss = async (path, depth = 0) => {
    let css = await read(path) || '';
    for (const m of [...css.matchAll(/@import\s+(?:url\()?\s*["']?([^"')\s;]+)["']?\s*\)?[^;]*;/gi)]) {
      const inner = depth < 4 && !/^\w+:/.test(m[1]) ? await rawCss(resolvePath(path, m[1]), depth + 1) : '';
      css = css.replace(m[0], () => inner);
    }
    return withUrls(css, path);
  };
  const faces = new Set(), styles = [];
  const addFaces = f => {
    if (!f || faces.has(f)) return;
    faces.add(f);
    const s = document.createElement('style'); s.textContent = f; document.head.append(s); styles.push(s);
  };
  const sheets = new Map();
  const sheet = path => {
    if (!sheets.has(path)) sheets.set(path, rawCss(path).then(c => { const r = scopeCss(c); addFaces(r.faces); return r.css; }));
    return sheets.get(path);
  };

  const sections = spine.map(item => ({
    path: item.path,
    async load() {
      if (/^image\//.test(item.type)) return imageSection(await blobUrl(item.path));
      const doc = parseMarkup(await read(item.path) || '');
      let css = '';
      for (const l of doc.querySelectorAll('link[rel~="stylesheet"][href]')) css += await sheet(resolvePath(item.path, l.getAttribute('href')));
      for (const s of doc.querySelectorAll('style')) { const r = scopeCss(await withUrls(s.textContent, item.path)); addFaces(r.faces); css += r.css; }
      const out = clean(doc.body.innerHTML);
      for (const img of out.querySelectorAll('img, image')) {
        const attr = img.localName === 'img' ? 'src' : img.hasAttribute('href') ? 'href' : 'xlink:href';
        const src = img.getAttribute(attr); img.removeAttribute('srcset');
        if (!src || /^data:/i.test(src)) continue;
        const u = /^\w+:/.test(src) ? null : await blobUrl(resolvePath(item.path, src));
        if (u) img.setAttribute(attr, u); else img.removeAttribute(attr);
      }
      return section(out, css, doc.body.className);
    },
  }));
  const index = new Map(spine.map((s, i) => [s.path.toLowerCase(), i]));
  const at = (base, href) => {
    const path = href.startsWith('#') ? base : resolvePath(base, href);
    const s = index.get(path.toLowerCase()); if (s == null) return null;
    const id = safeDecode(href.split('#')[1] || ''); return id ? { s, id } : { s };
  };

  const toc = [];
  const nav = [...items.values()].find(i => /\bnav\b/.test(i.props));
  if (nav && get(nav.path)) {
    const doc = parseMarkup(await read(nav.path));
    const root = [...doc.querySelectorAll('nav')].find(n => /toc/.test([...n.attributes].find(a => a.localName === 'type' || a.name === 'epub:type')?.value || '')) || doc.querySelector('nav');
    const walk = (ol, level) => {
      for (const li of ol?.children || []) {
        const a = li.querySelector(':scope > a, :scope > span'), to = a?.getAttribute('href') && at(nav.path, a.getAttribute('href'));
        if (to) toc.push({ label: a.textContent.trim().replace(/\s+/g, ' '), level, ...to });
        walk(li.querySelector(':scope > ol'), level + 1);
      }
    };
    walk(root?.querySelector('ol'), 0);
  }
  if (!toc.length) {
    const ncx = [...items.values()].find(i => /ncx/.test(i.type)), text = ncx && await read(ncx.path);
    if (text) {
      const walk = (el, level) => {
        for (const p of [...el.children].filter(c => c.localName === 'navPoint')) {
          const to = at(ncx.path, byName(p, 'content')[0]?.getAttribute('src') || '');
          if (to) toc.push({ label: (byName(p, 'text')[0]?.textContent || '').trim(), level, ...to });
          walk(p, level + 1);
        }
      };
      const map = byName(xml(text), 'navMap')[0]; if (map) walk(map, 0);
    }
  }
  const dc = n => [...opf.getElementsByTagNameNS('http://purl.org/dc/elements/1.1/', n)].map(e => e.textContent.trim()).filter(Boolean);
  const coverItem = [...items.values()].find(i => /cover-image/.test(i.props))
    || items.get(byName(opf, 'meta').find(m => m.getAttribute('name') === 'cover')?.getAttribute('content'))
    || [...items.entries()].find(([id, i]) => /^image/.test(i.type) && /cover/i.test(id + i.path))?.[1];
  return {
    title: dc('title')[0], author: dc('creator').join(', '), sections, toc,
    resolve: async (href, from) => at(sections[from].path, href),
    cover: async () => coverItem && /^image/.test(coverItem.type) ? blobUrl(coverItem.path) : null,
    destroy() { for (const u of urls.values()) u.then(x => x && URL.revokeObjectURL(x)); styles.forEach(s => s.remove()); },
  };
}

// ---------- Kindle (MOBI, AZW, AZW3) ----------
async function openMobi(file) {
  const [{ MOBI }, { unzlibSync }] = await Promise.all([import('../vendor/mobi.js'), import('../vendor/fflate.js')]);
  const rec0 = new DataView(await file.slice(78, 82).arrayBuffer()).getUint32(0);
  if (new DataView(await file.slice(rec0 + 12, rec0 + 14).arrayBuffer()).getUint16(0)) throw new BookError(DRM);
  const raw = await new MOBI({ unzlib: unzlibSync }).open(file);
  const keep = raw.sections.map((s, i) => [s, i]).filter(([s]) => s.load);
  const map = new Map(keep.map(([, i], n) => [i, n]));
  const getDoc = async s => parseMarkup(await (await fetch(await s.load())).text());
  const sections = keep.map(([s]) => ({
    async load() {
      const doc = await getDoc(s); let css = '';
      for (const l of doc.querySelectorAll('link[href^="blob:"]')) css += scopeCss(await (await fetch(l.getAttribute('href'))).text()).css;
      for (const st of doc.querySelectorAll('style')) css += scopeCss(st.textContent).css;
      return section(clean(doc.body.innerHTML), css, doc.body.className);
    },
  }));
  const resolve = async href => {
    try {
      const r = await raw.resolveHref(href), s = map.get(r?.index); if (s == null) return null;
      const doc = await getDoc(raw.sections[r.index]), el = r.anchor?.(doc);
      if (!el) return { s };
      const range = doc.createRange(); range.setStart(doc.body, 0); range.setEndBefore(el);
      return { s, off: range.toString().length };
    } catch { return null; }
  };
  const toc = [];
  const walk = async (list, level) => {
    for (const t of list || []) {
      const to = t.label && await resolve(t.href); if (to) toc.push({ label: t.label.trim(), level, ...to });
      await walk(t.subitems, level + 1);
    }
  };
  // The contents list is saved at import, so it is only worked out when asked for.
  return {
    title: raw.metadata.title, author: (raw.metadata.author || []).join(', '), sections, resolve,
    toc, loadToc: () => walk(raw.toc, 0),
    cover: async () => { const b = await raw.getCover(); return b ? URL.createObjectURL(b) : null; },
    destroy: () => raw.destroy?.(),
  };
}

// ---------- FictionBook, comics, web pages, plain text ----------
const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const fromHtml = (html, css) => ({ load: async () => section(clean(html), css) });
const byId = sections => async (href, from) => {
  if (!href.startsWith('#')) return null;
  const id = safeDecode(href.slice(1));
  for (const s of [from, ...sections.keys()]) if ((await sections[s].load()).node.querySelector(`[data-id="${CSS.escape(id)}"]`)) return { s, id };
  return null;
};
async function decodeText(file) {
  const buf = await file.arrayBuffer(), b = new Uint8Array(buf, 0, Math.min(200, buf.byteLength));
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
  const declared = String.fromCharCode(...b).match(/encoding=["']([\w-]+)/)?.[1];
  if (declared) try { return new TextDecoder(declared).decode(buf); } catch { /* unknown name, guess below */ }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('windows-1252').decode(buf); }
}

function openFb2(text) {
  const doc = xml(text);
  if (doc.querySelector('parsererror')) throw new BookError('This FB2 file is damaged and can’t be read.');
  const bin = new Map(byName(doc, 'binary').map(b => [b.getAttribute('id'), `data:${b.getAttribute('content-type') || 'image/jpeg'};base64,${b.textContent.replace(/\s/g, '')}`]));
  const hrefOf = e => [...e.attributes].find(a => a.localName === 'href')?.value || '';
  const tags = {
    p: 'p', v: 'p', emphasis: 'em', strong: 'strong', strikethrough: 's', sub: 'sub', sup: 'sup', code: 'code', subtitle: 'h3', epigraph: 'blockquote',
    cite: 'blockquote', poem: 'blockquote', stanza: 'div', table: 'table', tr: 'tr', td: 'td', th: 'th', 'text-author': 'p', date: 'p', section: 'div', annotation: 'div',
  };
  const conv = (n, d) => {
    if (n.nodeType === 3) return esc(n.data);
    if (n.nodeType !== 1) return '';
    const kids = () => [...n.childNodes].map(c => conv(c, n.localName === 'section' ? d + 1 : d)).join('');
    const id = n.getAttribute('id') ? ` id="${esc(n.getAttribute('id'))}"` : '', h = 'h' + Math.min(d, 5);
    if (n.localName === 'title') return `<${h}${id}>${[...n.children].map(c => [...c.childNodes].map(x => conv(x, d)).join('')).filter(Boolean).join('<br>')}</${h}>`;
    if (n.localName === 'image') { const src = bin.get(hrefOf(n).slice(1)); return src ? `<img alt="" src="${src}">` : ''; }
    if (n.localName === 'empty-line') return '<br>';
    if (n.localName === 'a') return `<a href="${esc(hrefOf(n))}">${kids()}</a>`;
    const t = tags[n.localName]; return t ? `<${t}${id}>${kids()}</${t}>` : kids();
  };
  const sections = [], toc = [];
  for (const body of byName(doc, 'body')) {
    const front = [...body.children].filter(c => c.localName !== 'section').map(c => conv(c, 1)).join('');
    if (front) sections.push(fromHtml(front));
    for (const s of [...body.children].filter(c => c.localName === 'section')) {
      const t = [...s.children].find(c => c.localName === 'title')?.textContent.trim().replace(/\s+/g, ' ');
      if (t) toc.push({ label: t, level: 0, s: sections.length });
      sections.push(fromHtml(conv(s, 1)));
    }
  }
  if (!sections.length) throw new BookError('This FB2 file has no readable text.');
  const info = byName(doc, 'title-info')[0] || doc, a = byName(info, 'author')[0], cp = byName(info, 'coverpage')[0], cover = cp && byName(cp, 'image')[0];
  return {
    title: byName(info, 'book-title')[0]?.textContent.trim(),
    author: a ? [...a.children].filter(c => /name$/.test(c.localName)).map(c => c.textContent.trim()).join(' ') : '',
    sections, toc, resolve: byId(sections), cover: async () => cover ? bin.get(hrefOf(cover).slice(1)) : null, destroy() {},
  };
}

function openComic(zip, pages) {
  const urls = new Map();
  const url = async n => {
    if (!urls.has(n)) urls.set(n, URL.createObjectURL(new Blob([await zip.file(n).async('arraybuffer')], { type: mimeOf(n) })));
    return urls.get(n);
  };
  return {
    sections: pages.map(n => ({ load: async () => imageSection(await url(n)) })), comic: true,
    toc: pages.map((_, i) => ({ label: `Page ${i + 1}`, level: 0, s: i })),
    resolve: async () => null, cover: () => url(pages[0]), destroy() { urls.forEach(u => URL.revokeObjectURL(u)); },
  };
}

function openText(text) {
  const heading = l => /^#{1,3}\s+\S/.test(l) || (l.length < 70 && /^(chapter|part|book|act|prologue|epilogue|introduction|preface|foreword|afterword|appendix)\b(?!.*[,;]$)/i.test(l));
  const parts = [{ html: [] }], toc = [];
  text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const paras = text.split(/\n\s*\n/), oneLine = paras.length < 4 && text.length > 4000; // some files use one line per paragraph
  for (const raw of oneLine ? text.split('\n') : paras) {
    const line = raw.trim().replace(/\s*\n\s*/g, ' '); if (!line) continue;
    if (heading(line)) { const label = line.replace(/^#+\s*/, ''); parts.push({ label, html: [`<h2>${esc(label)}</h2>`] }); continue; }
    if (parts.at(-1).html.length > 400) parts.push({ html: [] });
    parts.at(-1).html.push(`<p>${esc(line)}</p>`);
  }
  const used = parts.filter(p => p.html.length);
  if (!used.length) throw new BookError('This file is empty.');
  used.forEach((p, s) => p.label && toc.push({ label: p.label, level: 0, s }));
  return { sections: used.map(p => fromHtml(p.html.join(''))), toc, resolve: async () => null, cover: async () => null, destroy() {} };
}

function openHtml(text) {
  const doc = new DOMParser().parseFromString(text, 'text/html');
  const css = [...doc.querySelectorAll('style')].map(s => scopeCss(s.textContent.replace(/url\([^)]*\)/gi, 'none')).css).join('');
  for (const i of doc.querySelectorAll('img')) { i.removeAttribute('srcset'); if (!/^data:/i.test(i.getAttribute('src') || '')) i.remove(); } // pictures live outside the file
  const sections = [fromHtml(doc.body.innerHTML, css)];
  return { title: doc.title, sections, toc: [], resolve: byId(sections), cover: async () => null, destroy() {} };
}

// ---------- Choosing a format ----------
export async function openFlow(file, name) {
  const ascii = String.fromCharCode(...new Uint8Array(await file.slice(0, 68).arrayBuffer())), ext = name.split('.').pop().toLowerCase();
  if (ascii.slice(60, 68) === 'BOOKMOBI') return { format: ext === 'azw3' ? 'AZW3' : 'MOBI', ...await openMobi(file) };
  if (ascii.startsWith('PK')) {
    const zip = await JSZip.loadAsync(file).catch(() => { throw new BookError('This file is damaged and can’t be opened.'); });
    const names = Object.keys(zip.files).filter(n => !zip.files[n].dir && !/__MACOSX|\/\._/.test(n));
    if (names.some(n => n.toLowerCase() === 'meta-inf/container.xml')) return { format: 'EPUB', ...await openEpub(zip) };
    const fb = names.find(n => /\.fb2$/i.test(n));
    if (fb) return { format: 'FB2', ...openFb2(await decodeText(await zip.file(fb).async('blob'))) };
    const pages = names.filter(n => mimeOf(n)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (pages.length && !/^(docx|pptx|xlsx|odt)$/.test(ext)) return { format: 'CBZ', ...openComic(zip, pages) };
    throw new BookError(UNSUPPORTED);
  }
  if (['txt', 'text', 'md', 'html', 'htm', 'xhtml', 'fb2'].includes(ext)) {
    const text = await decodeText(file);
    if (ext === 'fb2') return { format: 'FB2', ...openFb2(text) };
    return /html?$/.test(ext) ? { format: 'HTML', ...openHtml(text) } : { format: 'TXT', ...openText(text) };
  }
  throw new BookError(UNSUPPORTED);
}

export async function shrink(src, max = 480) {
  const img = new Image(); img.src = src; await img.decode();
  const w = img.naturalWidth || max, h = img.naturalHeight || max * 1.5, k = Math.min(1, max / w), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
  return new Promise(ok => c.toBlob(ok, 'image/jpeg', .85));
}

// Reads a new file once: title, author, cover, contents, and how long each chapter is.
export async function readDetails(file) {
  const buf = await file.arrayBuffer();
  const id = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map(x => x.toString(16).padStart(2, '0')).join('');
  const base = { id, file: file.name, size: file.size, added: Date.now(), opened: 0, pct: 0, loc: null };
  const fallback = file.name.replace(/\.(fb2\.zip|[^.]+)$/i, '').replace(/_/g, ' ').trim();
  if (new TextDecoder('latin1').decode(buf.slice(0, 1024)).includes('%PDF-')) {
    let pdf;
    try { pdf = await openPdf(buf); } catch (e) { throw new BookError(e?.name === 'InvalidPDFException' ? 'This PDF is damaged and can’t be opened.' : 'This PDF couldn’t be opened.'); }
    const info = (await pdf.getMetadata().catch(() => null))?.info || {}, pages = pdf.numPages;
    let cover = null;
    try {
      const page = await pdf.getPage(1), v = page.getViewport({ scale: 480 / page.getViewport({ scale: 1 }).width }), canvas = document.createElement('canvas');
      canvas.width = v.width; canvas.height = v.height;
      await page.render({ canvas, viewport: v, intent: 'print' }).promise; // 'print' keeps going while the tab is in the background
      cover = await new Promise(ok => canvas.toBlob(ok, 'image/jpeg', .85));
    } catch (e) { console.warn('No cover', e); }
    pdf.loadingTask.destroy();
    const t = (info.Title || '').trim();
    return { ...base, kind: 'pdf', format: 'PDF', title: t && !/^(untitled|microsoft word)|\.(docx?|indd|pdf|tex)$/i.test(t) ? t : fallback, author: (info.Author || '').trim(), pages, cover };
  }
  const book = await openFlow(file, file.name);
  try {
    const lens = [], heads = [];
    for (const [s, sec] of book.sections.entries()) {
      const { node } = await sec.load();
      lens.push(book.comic ? 1 : Math.max(1, node.textContent.length));
      const h = node.querySelector('h1,h2,h3')?.textContent.trim().replace(/\s+/g, ' ');
      if (h && h.length < 120) heads.push({ label: h, level: 0, s });
    }
    await book.loadToc?.();
    let cover = null;
    try { const c = await book.cover(); if (c) cover = await shrink(c); } catch (e) { console.warn('No cover', e); }
    return { ...base, kind: 'flow', format: book.format, comic: !!book.comic, title: book.title || fallback, author: book.author || '', lens, toc: book.toc.length ? book.toc : heads, cover };
  } finally { book.destroy(); }
}
