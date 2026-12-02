'use strict';
/* =========================================================
   Soạn thảo ghi chú dự án.
   - Dùng Squire (MIT, github.com/fastmail/Squire, file vendor/squire.js) làm lõi soạn thảo.
   - Mọi HTML đi vào hay đi ra đều qua bộ lọc (chỉ giữ thẻ và kiểu an toàn).
   - toMarkdown: đổi HTML sang Markdown để plugin Obsidian ghi vào note dự án.
     Obsidian không hiểu Markdown nằm trong thẻ HTML, nên đoạn có màu, nền hoặc cỡ chữ
     được ghi bằng thẻ HTML đầy đủ (<span style>, <b>, <i>...); đoạn thường ghi bằng Markdown.
   ========================================================= */
const RTX = (() => {
  const OK = new Set(['B', 'I', 'U', 'S', 'SUB', 'SUP', 'SPAN', 'MARK', 'A', 'P', 'DIV', 'BR', 'UL', 'OL', 'LI', 'H1', 'H2', 'H3', 'BLOCKQUOTE', 'HR',
    'TABLE', 'THEAD', 'TBODY', 'TR', 'TD', 'TH', 'IMG', 'CODE', 'PRE']);
  const ALIAS = { STRONG: 'B', EM: 'I', STRIKE: 'S', DEL: 'S', H4: 'H3', H5: 'H3', H6: 'H3', SECTION: 'DIV', ARTICLE: 'DIV', MAIN: 'DIV', HEADER: 'DIV',
    FOOTER: 'DIV', FIGURE: 'DIV', FIGCAPTION: 'DIV', FONT: 'SPAN', TFOOT: 'TBODY' };
  const DROP = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'LINK', 'META', 'FORM', 'INPUT', 'BUTTON', 'SELECT', 'TEXTAREA', 'SVG', 'MATH', 'NOSCRIPT', 'TEMPLATE', 'TITLE', 'HEAD', 'CANVAS', 'VIDEO', 'AUDIO']);
  const COLOR_RE = /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.\s,%/]+\)|hsla?\(\s*[\d.\s,%/deg]+\)|[a-z]{3,20}|transparent)$/i;
  const SIZE_RE = /^\d+(\.\d+)?(px|pt|em|rem|%)$/i;
  const IMG_RE = /^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+$/;
  const HL_DEFAULT = ['#fff2a8', 'rgb(255, 242, 168)'];

  // ---------- Bộ lọc HTML ----------
  function parseStyle(s) {
    const o = {};
    for (const d of String(s || '').split(';')) {
      const i = d.indexOf(':'); if (i < 0) continue;
      const k = d.slice(0, i).trim().toLowerCase(), v = d.slice(i + 1).trim();
      if ((k === 'color') && COLOR_RE.test(v)) o.color = v;
      else if ((k === 'background-color' || k === 'background') && COLOR_RE.test(v)) o.bg = v;
      else if (k === 'font-size' && SIZE_RE.test(v)) o.size = v;
      else if (k === 'text-align' && /^(left|center|right)$/i.test(v)) o.align = v.toLowerCase();
      else if (k === 'font-weight' && (/^(bold|bolder)$/i.test(v) || +v >= 600)) o.bold = true;
      else if (k === 'font-weight' && (/^(normal|lighter)$/i.test(v) || +v < 600)) o.notBold = true;
      else if (k === 'font-style' && /italic|oblique/i.test(v)) o.italic = true;
      else if ((k === 'text-decoration' || k === 'text-decoration-line') && /underline/i.test(v)) o.underline = true;
      else if ((k === 'text-decoration' || k === 'text-decoration-line') && /line-through/i.test(v)) o.strike = true;
    }
    return o;
  }
  const styleText = o => [o.color && `color: ${o.color}`, o.bg && `background-color: ${o.bg}`, o.size && `font-size: ${o.size}`, o.align && `text-align: ${o.align}`].filter(Boolean).join('; ');
  function hash(str) {   // cyrb53: mã ngắn để đặt tên file hình
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) { const ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }
  function kids(src, dst, doc) { for (const c of src.childNodes) { const n = build(c, doc); if (n) dst.appendChild(n); } }
  function build(src, doc) {
    if (src.nodeType === 3) return doc.createTextNode(src.nodeValue);
    if (src.nodeType !== 1) return null;
    let tag = src.tagName.toUpperCase();
    if (DROP.has(tag)) return null;
    if (src.classList && src.classList.contains('squire-image-resize-container')) return null;
    tag = ALIAS[tag] || tag;
    const st = parseStyle(src.getAttribute('style'));
    if (src.tagName.toUpperCase() === 'FONT' && src.getAttribute('color') && COLOR_RE.test(src.getAttribute('color'))) st.color = src.getAttribute('color');
    if ((tag === 'B') && st.notBold) { const f = doc.createDocumentFragment(); kids(src, f, doc); return f; }   // Google Docs bọc <b style="font-weight:normal">
    if (!OK.has(tag)) { const f = doc.createDocumentFragment(); kids(src, f, doc); return f; }
    if (tag === 'SPAN') {   // màu, nền, cỡ chữ; kiểu dán từ nơi khác (đậm, nghiêng...) đổi thành thẻ chuẩn
      const cls = src.getAttribute('class'), css = styleText(st), chain = [];
      if (css || /^(colour|highlight|size|font)$/.test(cls || '')) {
        const sp = doc.createElement('span'); if (css) sp.setAttribute('style', css); if (/^(colour|highlight|size|font)$/.test(cls || '')) sp.setAttribute('class', cls); chain.push(sp);
      }
      for (const [flag, t] of [['bold', 'b'], ['italic', 'i'], ['underline', 'u'], ['strike', 's']]) if (st[flag]) chain.push(doc.createElement(t));
      if (!chain.length) { const f = doc.createDocumentFragment(); kids(src, f, doc); return f; }
      chain.forEach((n, i) => { if (i) chain[i - 1].appendChild(n); });
      kids(src, chain[chain.length - 1], doc); return chain[0];
    }
    const el = doc.createElement(tag.toLowerCase());
    if (tag === 'A') {
      const h = (src.getAttribute('href') || '').trim();
      if (/^(https?:|obsidian:|mailto:)/i.test(h)) el.setAttribute('href', h); else { const f = doc.createDocumentFragment(); kids(src, f, doc); return f; }
    } else if (tag === 'IMG') {
      const s = (src.getAttribute('src') || '').trim(); if (!IMG_RE.test(s)) return null;
      el.setAttribute('src', s);
      const di = src.getAttribute('data-i'); el.setAttribute('data-i', /^[a-z0-9]{4,16}$/.test(di || '') ? di : hash(s));
      const dw = src.getAttribute('data-w'); if (/^\d{1,4}$/.test(dw || '')) el.setAttribute('data-w', dw);
      return el;
    } else if (tag === 'TD' || tag === 'TH') {
      for (const a of ['colspan', 'rowspan']) { const v = src.getAttribute(a); if (/^\d{1,2}$/.test(v || '')) el.setAttribute(a, v); }
    }
    const css = styleText({ color: st.color, bg: st.bg, size: st.size, align: st.align });
    if (css && (tag === 'MARK' || /^(P|DIV|LI|TD|TH|H1|H2|H3|BLOCKQUOTE)$/.test(tag))) el.setAttribute('style', css);
    kids(src, el, doc);
    return el;
  }
  function fragment(html, doc) {
    const parsed = new DOMParser().parseFromString(String(html || ''), 'text/html');
    const f = (doc || document).createDocumentFragment(); kids(parsed.body, f, doc || document); return f;
  }
  function isBlank(div) { return !div.querySelector('img,table,hr,li') && !div.textContent.replace(/[\s\u200b\u00a0]+/g, ''); }
  function cleanHtml(html) {
    const box = document.createElement('div'); box.appendChild(fragment(html, document));
    return isBlank(box) ? '' : box.innerHTML;
  }

  // ---------- Hiển thị (chế độ đọc): link bấm được ----------
  function viewHtml(html, vault) {
    const box = document.createElement('div'); box.appendChild(fragment(html, document));
    const re = /(https?:\/\/[^\s<]+|\[\[[^\]\n]+\]\])/g;
    const w = document.createTreeWalker(box, NodeFilter.SHOW_TEXT), todo = [];
    for (let n = w.nextNode(); n; n = w.nextNode()) if (!n.parentElement.closest('a') && re.test(n.nodeValue)) todo.push(n);
    for (const n of todo) {
      const f = document.createDocumentFragment(); let i = 0, m; re.lastIndex = 0; const t = n.nodeValue;
      while ((m = re.exec(t))) {
        f.appendChild(document.createTextNode(t.slice(i, m.index))); i = m.index + m[0].length;
        const a = document.createElement('a');
        if (m[0][0] === '[') {
          const inner = m[0].slice(2, -2), name = inner.split('|')[0].split('#')[0].trim();
          a.href = `obsidian://open?vault=${encodeURIComponent(vault || '')}&file=${encodeURIComponent(name)}`; a.textContent = inner.split('|').pop();
        } else {
          const url = m[0].replace(/[.,;:!?)]+$/, ''); i -= m[0].length - url.length; a.href = url; a.textContent = url; a.target = '_blank'; a.rel = 'noopener';
        }
        f.appendChild(a);
      }
      f.appendChild(document.createTextNode(t.slice(i))); n.replaceWith(f);
    }
    box.querySelectorAll('a[href^="http"]').forEach(a => { a.target = '_blank'; a.rel = 'noopener'; });
    return box.innerHTML;
  }
  function plainToHtml(t) {
    const e = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return String(t || '').split('\n').map(l => l.trim() ? `<div>${e(l)}</div>` : '<div><br></div>').join('');
  }

  // ---------- HTML -> Markdown (Obsidian) ----------
  const escHtml = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\|/g, '&#124;');
  function escMd(t) {
    t = t.replace(/\u00a0/g, ' ');
    return t.split(/(https?:\/\/[^\s<]+|\[\[[^\]\n]+\]\])/g).map((seg, i) => i % 2 ? seg : seg
      .replace(/\\/g, '\\\\').replace(/\*/g, '\\*').replace(/`/g, '\\`').replace(/</g, '&lt;').replace(/\|/g, '\\|')
      .replace(/(^|\s)_|_(\s|$)/g, m => m.replace('_', '\\_')).replace(/~~/g, '\\~\\~').replace(/==/g, '\\=\\=')).join('');
  }
  const wrapMd = (mark, s) => { const m = s.match(/^(\s*)([\s\S]*?)(\s*)$/); return m[2] ? m[1] + mark + m[2] + mark + m[3] : s; };
  const IS_BLOCK = /^(P|DIV|UL|OL|LI|H[1-6]|BLOCKQUOTE|HR|TABLE|PRE)$/;
  function imgMd(n) {
    const id = n.getAttribute('data-i'), m = (n.getAttribute('src') || '').match(/^data:image\/(png|jpe?g|gif|webp)/);
    if (!id || !m) return '';
    const ext = m[1] === 'jpeg' ? 'jpg' : m[1], w = parseInt(n.getAttribute('data-w'), 10);
    return `![[sc-${id}.${ext}${w ? '|' + Math.min(w, 600) : ''}]]`;
  }
  function inl(nodes, html) { let s = ''; for (const n of nodes) s += inlNode(n, html); return s; }
  function inlNode(n, html) {
    if (n.nodeType === 3) return html ? escHtml(n.nodeValue.replace(/\u00a0/g, ' ')) : escMd(n.nodeValue);
    if (n.nodeType !== 1) return '';
    const tag = n.tagName, inner = () => inl(n.childNodes, html);
    switch (tag) {
      case 'BR': return html ? '<br>' : '\n';
      case 'IMG': return imgMd(n);
      case 'B': case 'I': case 'S': {
        const t = tag.toLowerCase(), mark = { B: '**', I: '*', S: '~~' }[tag];
        if (html || n.querySelector('span[style],mark')) return `<${t}>${inl(n.childNodes, true)}</${t}>`;
        return wrapMd(mark, inner());
      }
      case 'U': return `<u>${inl(n.childNodes, true)}</u>`;
      case 'SUB': case 'SUP': return `<${tag.toLowerCase()}>${inl(n.childNodes, true)}</${tag.toLowerCase()}>`;
      case 'CODE': return html ? `<code>${escHtml(n.textContent)}</code>` : '`' + n.textContent.replace(/`/g, "'") + '`';
      case 'A': {
        const href = n.getAttribute('href') || '', txt = inner();
        if (html) return `<a href="${href.replace(/"/g, '%22')}">${txt}</a>`;
        return n.textContent.trim() === href ? href : `[${txt}](${href.replace(/ /g, '%20').replace(/\)/g, '%29')})`;
      }
      case 'SPAN': case 'MARK': {
        let node = n; const st = parseStyle(n.getAttribute('style'));
        if (tag === 'MARK' && !st.bg) st.bg = HL_DEFAULT[0];
        while (node.childNodes.length === 1 && node.firstChild.nodeType === 1 && /^(SPAN|MARK)$/.test(node.firstChild.tagName)) {   // gộp span lồng nhau, span trong thắng
          node = node.firstChild; const x = parseStyle(node.getAttribute('style')); if (node.tagName === 'MARK' && !x.bg) x.bg = HL_DEFAULT[0]; Object.assign(st, x);
        }
        if (!st.color && !st.size && !st.bg) return inl(node.childNodes, html);
        if (st.bg && !st.color && !st.size && !html && HL_DEFAULT.includes(st.bg.toLowerCase()) && !node.querySelector('span[style],mark')) return wrapMd('==', inl(node.childNodes, false));
        return `<span style="${styleText({ color: st.color, bg: st.bg, size: st.size })}">${inl(node.childNodes, true)}</span>`;
      }
      default: return inner();
    }
  }
  const softEsc = l => l.replace(/^\s+/, '').replace(/^([#>+-]|\d+[.)])(\s|$)/, '\\$1$2');
  function toMarkdown(html) {
    const body = new DOMParser().parseFromString(cleanHtml(html), 'text/html').body, L = [];
    const blank = () => { if (L.length && L[L.length - 1].t.trim()) L.push({ t: '' }); };
    const push = (t, soft) => L.push({ t, soft: !!soft });
    const hasContent = n => n.nodeType === 3 ? !!n.nodeValue.replace(/[\s\u200b\u00a0]+/g, '') : n.nodeType === 1 && (n.tagName === 'IMG' || !!n.querySelector('img') || !!n.textContent.replace(/[\s\u200b\u00a0]+/g, ''));
    function text(nodes) {
      const s = [...nodes].some(hasContent) ? inl(nodes, false).replace(/\n+$/, '') : '';
      if (!s.trim()) { L.push({ t: '', soft: true, empty: true }); return; }
      for (const line of s.split('\n')) push(softEsc(line), true);
    }
    function blocks(parent) {
      let run = [];
      const flush = () => { if (run.length) { text(run); run = []; } };
      for (const n of parent.childNodes) { if (n.nodeType === 1 && IS_BLOCK.test(n.tagName)) { flush(); block(n); } else run.push(n); }
      flush();
    }
    function list(el, depth) {
      let i = el.tagName === 'OL' ? (parseInt(el.getAttribute('start'), 10) || 1) : 0;
      for (const li of el.children) {
        if (li.tagName !== 'LI') continue;
        const mark = (el.tagName === 'OL' ? `${i++}. ` : '- '), ind = '    '.repeat(depth);
        const own = [...li.childNodes].filter(c => !(c.nodeType === 1 && /^(UL|OL)$/.test(c.tagName)));
        push(ind + mark + inl(own, false).replace(/\n+$/, '').replace(/\n/g, '  \n' + ind + '  ') .trim(), false);
        for (const c of li.children) if (/^(UL|OL)$/.test(c.tagName)) list(c, depth + 1);
      }
    }
    function cell(td) {
      const parts = []; let run = [];
      const flush = () => { if (run.length) { parts.push(inl(run, false)); run = []; } };
      for (const n of td.childNodes) { if (n.nodeType === 1 && IS_BLOCK.test(n.tagName)) { flush(); parts.push(inl(n.childNodes, false)); } else run.push(n); }
      flush();
      return parts.map(p => p.replace(/\n+$/, '')).filter(p => p.trim()).join('\n').replace(/\n/g, '<br>').trim() || ' ';
    }
    function table(el) {
      const rows = [...el.querySelectorAll('tr')].filter(r => r.closest('table') === el).map(r => [...r.children].filter(c => /^(TD|TH)$/.test(c.tagName)).map(cell)).filter(r => r.length);
      if (!rows.length) return;
      const cols = Math.max(...rows.map(r => r.length)); rows.forEach(r => { while (r.length < cols) r.push(' '); });
      blank();
      push('| ' + rows[0].join(' | ') + ' |', false); push('|' + ' --- |'.repeat(cols), false);
      rows.slice(1).forEach(r => push('| ' + r.join(' | ') + ' |', false));
      blank();
    }
    function block(n) {
      switch (n.tagName) {
        case 'DIV': case 'P': if ([...n.children].some(c => IS_BLOCK.test(c.tagName))) blocks(n); else text(n.childNodes); break;
        case 'H1': case 'H2': case 'H3': blank(); push('#'.repeat(+n.tagName[1]) + ' ' + inl(n.childNodes, false).replace(/\n+/g, ' ').trim(), false); blank(); break;
        case 'UL': case 'OL': blank(); list(n, 0); blank(); break;
        case 'LI': blank(); list({ tagName: 'UL', children: [n] }, 0); blank(); break;
        case 'BLOCKQUOTE': {
          blank(); const keep = L.length; blocks(n);
          const inner = L.splice(keep); inner.forEach(x => push(x.t.trim() ? '> ' + x.t : '>', false)); blank(); break;
        }
        case 'HR': blank(); push('---', false); blank(); break;
        case 'TABLE': table(n); break;
        case 'PRE': blank(); push('```', false); n.textContent.replace(/\n$/, '').split('\n').forEach(x => push(x, false)); push('```', false); blank(); break;
      }
    }
    blocks(body);
    // nối các dòng thường bằng xuống dòng cứng (hai dấu cách); dòng trống giữ ngắt đoạn
    const out = [];
    L.forEach((x, i) => {
      let t = x.t; const nx = L[i + 1];
      if (x.soft && !x.empty && t.trim() && nx && nx.soft && !nx.empty && nx.t.trim()) t += '  ';
      out.push(t);
    });
    return out.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\s+|\s+$/g, '');
  }

  // ---------- Hình ảnh: thu nhỏ trước khi lưu (giữ dữ liệu nhỏ để đồng bộ nhanh) ----------
  async function loadBitmap(file) {
    if (window.createImageBitmap) { try { return await createImageBitmap(file); } catch (e) { } }
    return new Promise((ok, no) => { const u = URL.createObjectURL(file), im = new Image(); im.onload = () => { ok(im); URL.revokeObjectURL(u); }; im.onerror = () => no(new Error('Không đọc được ảnh')); im.src = u; });
  }
  async function compressImage(file) {
    const bmp = await loadBitmap(file), w0 = bmp.width || bmp.naturalWidth, h0 = bmp.height || bmp.naturalHeight;
    for (const [max, q] of [[1000, 0.78], [900, 0.68], [760, 0.58]]) {
      const k = Math.min(1, max / Math.max(w0, h0)), w = Math.max(1, Math.round(w0 * k)), h = Math.max(1, Math.round(h0 * k));
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(bmp, 0, 0, w, h);
      const src = c.toDataURL('image/jpeg', q);
      if (src.length <= 650000 || q === 0.58) { if (src.length > 900000) throw new Error('Ảnh quá lớn'); return { src, w }; }
    }
  }

  // ---------- Trình soạn thảo ----------
  const TEXT_COLORS = [['Đỏ', '#c0392b'], ['Cam', '#d9730d'], ['Vàng đậm', '#a16207'], ['Xanh lá', '#2f7a55'], ['Xanh dương', '#2563eb'], ['Tím', '#7c3aed'], ['Xám', '#6b7280']];
  const HL_COLORS = [['Vàng', '#fff2a8'], ['Xanh lá', '#c8f0d8'], ['Xanh dương', '#cfe3ff'], ['Hồng', '#ffd6e0'], ['Cam', '#ffe0b8'], ['Tím', '#e5d9ff']];
  const SIZES = [['Nhỏ', '13px'], ['Thường', ''], ['Lớn', '20px'], ['Rất lớn', '28px']];
  const BAR = `
    <button type="button" class="tb" data-r="bold" title="Đậm" aria-label="Đậm"><b>B</b></button>
    <button type="button" class="tb" data-r="italic" title="Nghiêng" aria-label="Nghiêng"><i>I</i></button>
    <button type="button" class="tb" data-r="underline" title="Gạch chân" aria-label="Gạch chân"><u>U</u></button>
    <button type="button" class="tb" data-r="strike" title="Gạch ngang" aria-label="Gạch ngang"><s>S</s></button>
    <span class="sep"></span>
    <select class="tb" data-r="size" aria-label="Cỡ chữ" title="Cỡ chữ"><option value="" disabled selected>Cỡ chữ</option>${SIZES.map(([n, v]) => `<option value="${v}" data-s="1">${n}</option>`).join('')}</select>
    <button type="button" class="tb" data-r="pop-color" title="Màu chữ" aria-label="Màu chữ"><span class="ac">A</span></button>
    <button type="button" class="tb" data-r="pop-hl" title="Tô nền (highlight)" aria-label="Tô nền"><span class="hl">ab</span></button>
    <span class="sep"></span>
    <button type="button" class="tb" data-r="ul" title="Danh sách chấm" aria-label="Danh sách chấm">• Danh sách</button>
    <button type="button" class="tb" data-r="ol" title="Danh sách số" aria-label="Danh sách số">1. Số</button>
    <span class="sep"></span>
    <button type="button" class="tb" data-r="link" title="Chèn link" aria-label="Chèn link">Link</button>
    <button type="button" class="tb" data-r="pop-table" title="Chèn bảng" aria-label="Chèn bảng">Bảng</button>
    <button type="button" class="tb" data-r="image" title="Chèn hình ảnh" aria-label="Chèn hình ảnh">Hình</button>
    <span class="sep"></span>
    <button type="button" class="tb" data-r="clear" title="Xóa định dạng" aria-label="Xóa định dạng">Xóa định dạng</button>
    <button type="button" class="tb" data-r="undo" title="Hoàn tác" aria-label="Hoàn tác">↶</button>
    <button type="button" class="tb" data-r="redo" title="Làm lại" aria-label="Làm lại">↷</button>`;
  const TABLE_BAR = `<span class="lbl">Bảng:</span>
    <button type="button" class="tb" data-r="addrow">+ Hàng</button><button type="button" class="tb" data-r="addcol">+ Cột</button>
    <button type="button" class="tb" data-r="delrow">− Hàng</button><button type="button" class="tb" data-r="delcol">− Cột</button>
    <button type="button" class="tb" data-r="deltable">Xóa bảng</button>`;

  function createEditor(o) {
    const wrap = document.createElement('div'); wrap.className = 'rt';
    wrap.innerHTML = `<div class="rt-bar" role="toolbar" aria-label="Công cụ định dạng">${BAR}</div><div class="rt-bar rt-tt" hidden>${TABLE_BAR}</div><div class="rt-pop" hidden></div><div class="rt-edit" spellcheck="true" aria-label="Nội dung ghi chú"></div><input type="file" accept="image/*" hidden>`;
    const root = wrap.querySelector('.rt-edit'), pop = wrap.querySelector('.rt-pop'), tt = wrap.querySelector('.rt-tt'), file = wrap.querySelector('input[type=file]');
    const sq = new Squire(root, { sanitizeToDOMFragment: (h, ed) => fragment(h, ed.getRoot().ownerDocument) });
    sq.setHTML(o.html || '');
    let timer = null;
    const changed = () => { clearTimeout(timer); timer = setTimeout(() => o.onInput && o.onInput(), 600); };
    const getHtml = () => cleanHtml(sq.getHTML());
    const toast = m => o.toast && o.toast(m);

    // ----- trạng thái nút -----
    const cell = () => { let n = sq.getSelection().startContainer; while (n && n !== root) { if (n.nodeName === 'TD' || n.nodeName === 'TH') return n; n = n.parentNode; } return null; };
    function refresh() {
      const on = (r, v) => wrap.querySelector(`[data-r="${r}"]`)?.classList.toggle('on', !!v);
      try { on('bold', sq.hasFormat('B')); on('italic', sq.hasFormat('I')); on('underline', sq.hasFormat('U')); on('strike', sq.hasFormat('S')); } catch (e) { }
      const p = sq.getPath(); on('ul', /(^|>)UL/.test(p)); on('ol', /(^|>)OL/.test(p));
      tt.hidden = !cell();
    }
    sq.addEventListener('pathChange', refresh); sq.addEventListener('select', refresh); sq.addEventListener('cursor', refresh);
    sq.addEventListener('input', changed);
    sq.addEventListener('focus', () => closePop());

    // ----- ô chọn màu / bảng -----
    let popKind = '';
    function closePop() { pop.hidden = true; popKind = ''; }
    function showPop(kind, btn) {
      if (popKind === kind) return closePop();
      popKind = kind; pop.hidden = false;
      if (kind === 'color') pop.innerHTML = TEXT_COLORS.map(([n, c]) => `<button type="button" class="sw" data-r="color" data-v="${c}" title="${n}" aria-label="${n}" style="background:${c}"></button>`).join('') + `<button type="button" class="tb" data-r="color" data-v="">Mặc định</button>`;
      else if (kind === 'hl') pop.innerHTML = HL_COLORS.map(([n, c]) => `<button type="button" class="sw" data-r="hl" data-v="${c}" title="${n}" aria-label="${n}" style="background:${c}"></button>`).join('') + `<button type="button" class="tb" data-r="hl" data-v="">Bỏ nền</button>`;
      else {
        let g = ''; for (let r = 1; r <= 6; r++) for (let c = 1; c <= 6; c++) g += `<button type="button" class="gc" data-r="mktable" data-rows="${r}" data-cols="${c}" aria-label="${r} hàng ${c} cột"></button>`;
        pop.innerHTML = `<div class="grid6">${g}</div><div class="lbl" id="gl">Rê chuột hoặc chạm để chọn số hàng × cột</div>`;
      }
      if (btn) {   // hiện ngay dưới nút vừa bấm (thanh công cụ có thể xuống nhiều hàng trên điện thoại)
        pop.style.top = (btn.offsetTop + btn.offsetHeight + 4) + 'px';
        pop.style.left = Math.max(0, Math.min(btn.offsetLeft, wrap.clientWidth - pop.offsetWidth)) + 'px';
      }
    }
    pop.addEventListener('mouseover', e => {
      const b = e.target.closest('.gc'); if (!b) return;
      const r = +b.dataset.rows, c = +b.dataset.cols;
      pop.querySelectorAll('.gc').forEach(x => x.classList.toggle('on', +x.dataset.rows <= r && +x.dataset.cols <= c));
      const l = pop.querySelector('#gl'); if (l) l.textContent = `${r} hàng × ${c} cột`;
    });

    // ----- bảng -----
    function insertTable(r, c) {
      const row = tag => `<tr>${`<${tag}><div><br></div></${tag}>`.repeat(c)}</tr>`;
      sq.insertHTML(`<table><tbody>${row('th')}${row('td').repeat(r - 1)}</tbody></table><div><br></div>`);
    }
    function tableOp(op) {
      const td = cell(); if (!td) return;
      const tr = td.parentNode, table = td.closest('table'), idx = [...tr.children].indexOf(td);
      const blankCell = tag => { const e = document.createElement(tag); e.innerHTML = '<div><br></div>'; return e; };
      if (op === 'addrow') { const n = document.createElement('tr'); [...tr.children].forEach(() => n.appendChild(blankCell('td'))); tr.after(n); }
      else if (op === 'addcol') table.querySelectorAll('tr').forEach(r => { const ref = r.children[idx]; if (ref) ref.after(blankCell(ref.tagName.toLowerCase())); });
      else if (op === 'delrow') { if (table.querySelectorAll('tr').length > 1) tr.remove(); else table.remove(); }
      else if (op === 'delcol') { if (tr.children.length > 1) table.querySelectorAll('tr').forEach(r => r.children[idx]?.remove()); else table.remove(); }
      else if (op === 'deltable') table.remove();
      sq.focus(); refresh(); changed();
    }

    // ----- hình -----
    async function addImage(f) {
      if (!f || !/^image\//.test(f.type)) return;
      try {
        toast('Đang xử lý ảnh…');
        const { src, w } = await compressImage(f);
        sq.focus(); sq.insertImage(src, { 'data-i': hash(src), 'data-w': String(w) });
        changed(); toast('Đã chèn ảnh'); o.onImage && o.onImage();
      } catch (e) { toast(e.message || 'Không chèn được ảnh'); }
    }
    file.addEventListener('change', () => { const f = file.files[0]; file.value = ''; addImage(f); });
    sq.addEventListener('pasteImage', e => { for (const it of e.detail.clipboardData.items) if (it.kind === 'file' && /^image\//.test(it.type)) { addImage(it.getAsFile()); break; } });
    root.addEventListener('drop', e => { const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (f && /^image\//.test(f.type)) { e.preventDefault(); addImage(f); } });

    // ----- lệnh -----
    function run(cmd, v, el) {
      if (cmd.startsWith('pop-')) { showPop(cmd.slice(4), el); return; }
      closePop();
      switch (cmd) {
        case 'bold': sq.hasFormat('B') ? sq.removeBold() : sq.bold(); break;
        case 'italic': sq.hasFormat('I') ? sq.removeItalic() : sq.italic(); break;
        case 'underline': sq.hasFormat('U') ? sq.removeUnderline() : sq.underline(); break;
        case 'strike': sq.hasFormat('S') ? sq.removeStrikethrough() : sq.strikethrough(); break;
        case 'color': sq.setTextColor(v || null); break;
        case 'hl': sq.setHighlightColor(v || null); break;
        case 'ul': /(^|>)UL/.test(sq.getPath()) ? sq.removeList() : sq.makeUnorderedList(); break;
        case 'ol': /(^|>)OL/.test(sq.getPath()) ? sq.removeList() : sq.makeOrderedList(); break;
        case 'link': {
          if (sq.hasFormat('A')) { sq.removeLink(); break; }
          const url = (prompt('Dán link (https://…)', 'https://') || '').trim(); if (!/^https?:\/\/\S+$/i.test(url)) { if (url && url !== 'https://') toast('Link cần bắt đầu bằng https://'); break; }
          if (sq.getSelection().collapsed) sq.insertHTML(`<a href="${url.replace(/"/g, '%22')}">${url.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</a>`); else sq.makeLink(url);
          break;
        }
        case 'mktable': insertTable(+el.dataset.rows, +el.dataset.cols); break;
        case 'image': file.click(); return;
        case 'clear': sq.removeAllFormatting(); break;
        case 'undo': sq.undo(); break;
        case 'redo': sq.redo(); break;
        case 'addrow': case 'addcol': case 'delrow': case 'delcol': case 'deltable': tableOp(cmd); return;
      }
      sq.focus(); refresh(); changed();
    }
    // Giữ vùng chọn khi bấm nút (không cướp focus của ô soạn thảo)
    wrap.addEventListener('mousedown', e => { if (e.target.closest('button')) e.preventDefault(); });
    wrap.addEventListener('click', e => { const b = e.target.closest('button[data-r]'); if (b) { e.preventDefault(); run(b.dataset.r, b.dataset.v, b); } });
    wrap.addEventListener('change', e => { const s = e.target.closest('select[data-r="size"]'); if (s) { sq.setFontSize(s.value || null); s.selectedIndex = 0; sq.focus(); changed(); } });
    return { wrap, sq, getHtml, focus: () => sq.focus(), destroy: () => { clearTimeout(timer); try { sq.destroy(); } catch (e) { } } };
  }

  return { cleanHtml, viewHtml, toMarkdown, plainToHtml, createEditor, hash, fragment };
})();
