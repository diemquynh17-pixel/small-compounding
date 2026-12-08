'use strict';
/* =========================================================
   Small Compounding Sync — plugin Obsidian
   Đồng bộ hai chiều "Việc hôm nay" của app Small Compounding với Daily note.
   Ghi mỗi video YouTube đã xem (có note do AI tóm tắt) thành một note riêng trong
   Projects/<dự án>/YouTube/ (chưa phân loại thì vào Small Compounding/YouTube/).
   Ghi mỗi Dự án (series) của app thành note Projects/<tên>/<tên>.md, mỗi bước thành một
   TaskNote (projects: [[...]]). Một chiều app -> vault; hai chiều chỉ ở khối trong Daily note.
   - Đọc/ghi cùng gist đồng bộ (đã mã hóa AES-GCM) mà app dùng, mở bằng mã kết nối.
   - Chỉ sửa nội dung nằm giữa hai dấu %% small-compounding:start %% và %% small-compounding:end %%.
   ========================================================= */
const { Plugin, PluginSettingTab, Setting, Notice, requestUrl, moment, TFile, normalizePath } = require('obsidian');

const GIST_FILE = 'small-compounding.sync.json';
const PAIR_PREFIX = 'SC1.';
const START = '%% small-compounding:start %%';
const END = '%% small-compounding:end %%';
const LINE_RE = /^\s*[-*]\s+\[( |x|X)\]\s+(.*?)\s*(?:%%\s*sc:([\w-]+)\s*%%)?\s*$/;
const COLLS = ['notes', 'tasks', 'readings', 'reminders', 'videos', 'series'];
const DEFAULTS = { token: '', pass: '', gistId: '', folder: '', format: '', heading: 'Việc hôm nay', interval: 60, lastWritten: {}, videos: true, videoFiles: {}, series: true, taskFolder: 'TaskNotes/Tasks', seriesFiles: {}, stepFiles: {}, attachFolder: 'Small Compounding/Attachments', imgFiles: {} };

// ---------- Mã hóa (giống hệt app) ----------
const enc = new TextEncoder(), dec = new TextDecoder();
function b64(buf) { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); }
function unb64(s) { return Uint8Array.from(atob(s), c => c.charCodeAt(0)); }
async function deriveKey(pw, salt, iter) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function aesSeal(key, text) { const iv = crypto.getRandomValues(new Uint8Array(12)); const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(text)); return { iv: b64(iv), ct: b64(ct) }; }
async function aesOpen(key, iv, ct) { return dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(ct))); }
const passVariants = p => [...new Set([p.normalize('NFC'), p, p.normalize('NFD'), p.trim().normalize('NFC'), p.trim()])];
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36);

function parsePair(code) {
  code = (code || '').trim().replace(/\s+/g, '');
  if (!code.startsWith(PAIR_PREFIX)) return null;
  try { const o = JSON.parse(decodeURIComponent(escape(atob(code.slice(PAIR_PREFIX.length))))); return o.t && o.p ? o : null; } catch (e) { return null; }
}
function normalizeState(s) {
  s = Object.assign({ notes: [], tasks: [], readings: [], reminders: [], videos: [], series: [], logs: {}, del: {}, habits: [] }, s || {});
  COLLS.forEach(c => { if (!Array.isArray(s[c])) s[c] = []; });
  if (!s.del || typeof s.del !== 'object') s.del = {};
  return s;
}

// ---------- Khối việc trong Daily note ----------
const oneLine = s => String(s || '').replace(/\s*\n\s*/g, ' ').replace(/%%/g, '%').trim();
function parseBlock(text) {
  const a = text.indexOf(START), b = text.indexOf(END);
  if (a < 0 || b < a) return null;
  const lines = [];
  for (const raw of text.slice(a + START.length, b).split('\n')) {
    const m = raw.match(LINE_RE);
    if (m) lines.push({ done: m[1] !== ' ', title: oneLine(m[2]), id: m[3] || null });
  }
  return { lines };
}
// prefixOf(t) trả về tiền tố "[[note dự án|tên]] · " cho bước thuộc một dự án (hoặc chuỗi rỗng).
function blockText(tasks, prefixOf) {
  const rows = tasks.map(t => `- [${t.done ? 'x' : ' '}] ${(prefixOf && prefixOf(t)) || ''}${oneLine(t.title)} %%sc:${t.id}%%`);
  return [START, ...rows, END].join('\n');
}
function writeBlock(text, tasks, heading, prefixOf) {
  const block = blockText(tasks, prefixOf);
  const a = text.indexOf(START), b = text.indexOf(END);
  if (a >= 0 && b > a) return text.slice(0, a) + block + text.slice(b + END.length);
  // Chưa có khối: đặt ở cuối mục có tiêu đề `heading`, nếu không có thì thêm mục mới ở cuối note.
  const lines = text.split('\n');
  const esc = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const hi = lines.findIndex(l => new RegExp(`^(#{1,6})\\s+${esc}\\s*$`).test(l.trim()));
  if (hi >= 0) {
    const level = lines[hi].trim().match(/^#+/)[0].length;
    let end = lines.length;
    for (let i = hi + 1; i < lines.length; i++) { const m = lines[i].match(/^(#{1,6})\s/); if (m && m[1].length <= level) { end = i; break; } }
    while (end > hi + 1 && lines[end - 1].trim() === '') end--;
    lines.splice(end, 0, '', block, '');
    return lines.join('\n');
  }
  return text.replace(/\s*$/, '') + `\n\n## ${heading} (Small Compounding)\n${block}\n`;
}
// Áp thay đổi người dùng làm trong khối vào dữ liệu. Trả về true nếu có thay đổi.
// `last` là những gì plugin đã ghi lần trước ({ id: { d, t } }): một dòng chỉ được coi là
// người dùng sửa khi nó khác với lần ghi đó; còn lại là app đã đổi và app thắng.
function applyEdits(state, block, today, last) {
  const now = Date.now(), byId = new Map(state.tasks.map(t => [t.id, t])), seen = new Set();
  last = last && !Array.isArray(last) ? last : {};
  let changed = false;
  for (const l of block.lines) {
    if (l.id) {
      seen.add(l.id);
      const t = byId.get(l.id), prev = last[l.id]; if (!t || !prev) continue;
      if (l.done !== prev.d && !!t.done !== l.done) { t.done = l.done; t.doneAt = l.done ? now : null; t.u = now; changed = true; }
      let title = l.title;
      if (prev.p && title.startsWith(prev.p)) title = title.slice(prev.p.length);   // bỏ tiền tố link dự án do plugin thêm
      if (title && title !== prev.t && title !== oneLine(t.title)) { t.title = title; t.u = now; changed = true; }
    } else if (l.title) {
      state.tasks.push({ id: uid(), title: l.title, date: today, done: l.done, doneAt: l.done ? now : null, min: 0, created: now, u: now });
      changed = true;
    }
  }
  for (const id of Object.keys(last)) {
    const t = byId.get(id);
    if (!seen.has(id) && t && t.date === today) { state.tasks = state.tasks.filter(x => x.id !== id); state.del[id] = now; changed = true; }
  }
  return changed;
}
const tasksFor = (state, day) => state.tasks.filter(t => t.date === day).sort((a, b) => (a.created || 0) - (b.created || 0));

// ---------- Note video YouTube ----------
const stableJson = o => JSON.stringify(o, Object.keys(o || {}).sort());
const safeName = s => String(s || '').replace(/[\\/:*?"<>|#^[\]]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Không tên';
const yq = s => '"' + String(s || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\s*\n\s*/g, ' ') + '"';
function videoMarkdown(v, state, projLink) {
  const h = (state.habits || []).find(x => x.id === v.habitId);
  const title = v.title || ('Video ' + v.vid);
  return [
    '---', 'type: youtube', `title: ${yq(title)}`, v.channel ? `channel: ${yq(v.channel)}` : null, `url: ${v.url}`, `watched: ${v.date}`,
    `project: ${yq(projLink || '')}`, h ? `habit: ${yq(h.name)}` : null, 'tags: [youtube, small-compounding]', `sc_id: ${v.id}`, '---',
    `# ${title}`, '', `![](${v.url})`, '',
    `Xem ngày [[${v.date}]]${v.channel ? ' · Kênh ' + v.channel : ''}${projLink ? ' · Dự án ' + projLink : ''}`, '',
    String(v.summary || '').trim(), '',
    ...(v.mindmap ? ['## Mindmap', '', '```markmap', String(v.mindmap).trim().replace(/```/g, "'''"), '```', ''] : []),
    '*Tạo từ Small Compounding (tóm tắt bằng Gemini). Sửa note này trong Obsidian thì app sẽ không ghi đè nữa.*', ''
  ].filter(x => x !== null).join('\n');
}

// ---------- Dự án (series): note dự án và TaskNote cho từng bước ----------
const SERIES_START = '%% small-compounding:series:start %%';
const SERIES_END = '%% small-compounding:series:end %%';
// Hình trong ghi chú dự án nằm trong s.nh (HTML) dạng <img src="data:..." data-i="mã">; note Markdown tham chiếu ![[sc-mã.đuôi]].
function extractImages(nh) {
  const out = [];
  for (const tag of String(nh || '').match(/<img\b[^>]*>/gi) || []) {
    const m = tag.match(/src="data:image\/(png|jpe?g|gif|webp);base64,([A-Za-z0-9+/=]+)"/i), id = (tag.match(/data-i="([a-z0-9]+)"/) || [])[1];
    if (m && id) out.push({ id, ext: m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase(), b64: m[2] });
  }
  return out;
}
const noExt = p => String(p).replace(/\.md$/, '');
const dirOf = p => p.split('/').slice(0, -1).join('/');
const FM_RE = /^---\r?\n([\s\S]*?)\r?\n---/;
// Đọc/sửa một dòng `key: giá trị` trong frontmatter. val = null nghĩa là bỏ dòng đó.
function fmGet(text, key) {
  const m = text.match(FM_RE); if (!m) return undefined;
  const r = m[1].match(new RegExp(`^${key}:[ \\t]*(.*)$`, 'm'));
  return r ? r[1].trim() : undefined;
}
function fmSet(text, key, val) {
  const m = text.match(FM_RE); if (!m) return text;
  let fm = m[1];
  if (val === null) fm = fm.replace(new RegExp(`^${key}:.*(\\r?\\n)?`, 'm'), '').replace(/\s+$/, '');
  else if (new RegExp(`^${key}:`, 'm').test(fm)) fm = fm.replace(new RegExp(`^${key}:.*$`, 'm'), () => `${key}: ${val}`);
  else fm = fm + '\n' + `${key}: ${val}`;
  return text.replace(m[0], () => '---\n' + fm + '\n---');
}
const ymdOf = t => moment(t).format('YYYY-MM-DD');
// Các trường TaskNotes mà app quản lý ở mỗi bước (null = không có dòng đó).
function stepFields(t) {
  return { title: yq(t.title), status: t.done ? 'done' : 'open', scheduled: t.date || null, completedDate: t.done && t.doneAt ? ymdOf(t.doneAt) : null };
}
function stepMarkdown(t, projLink) {
  const f = stepFields(t);
  return [
    '---', 'tags:', '  - task', '  - small-compounding', `title: ${f.title}`, `status: ${f.status}`,
    f.scheduled ? `scheduled: ${f.scheduled}` : null, f.completedDate ? `completedDate: ${f.completedDate}` : null,
    'projects:', `  - ${yq(projLink)}`, t.created ? `dateCreated: ${new Date(t.created).toISOString()}` : null,
    `sc_id: ${t.id}`, '---', '', `Bước của dự án ${projLink}.`, '', stepNoteBlock(t), ''
  ].filter(x => x !== null).join('\n');
}
// Ghi chú nhỏ của bước (t.note) nằm giữa hai dấu trong phần thân TaskNote.
const SNOTE_START = '%% small-compounding:step-note:start %%';
const SNOTE_END = '%% small-compounding:step-note:end %%';
const clean = s => String(s || '').replace(/%%/g, '%').trim();
const stepNoteBlock = t => [SNOTE_START, clean(t.note) ? '## Ghi chú\n' + clean(t.note) : '', SNOTE_END].filter(Boolean).join('\n');
function updateStepNote(text, t) {
  const a = text.indexOf(SNOTE_START), b = text.indexOf(SNOTE_END);
  if (a >= 0 && b > a) return text.slice(0, a) + stepNoteBlock(t) + text.slice(b + SNOTE_END.length);
  return clean(t.note) ? text.replace(/\s*$/, '') + '\n\n' + stepNoteBlock(t) + '\n' : text;
}
// Ý tưởng của dự án (ghi chú có sid) -> mục trong note dự án.
const IDEAS_START = '%% small-compounding:ideas:start %%';
const IDEAS_END = '%% small-compounding:ideas:end %%';
function ideasBlock(ideas, usedOf) {
  const rows = ideas.map(n => {
    const lines = clean(n.text).split('\n'), head = lines[0].trim(), rest = lines.slice(1).join('\n').trim();
    return `- [${usedOf(n) ? 'x' : ' '}] ${head}${usedOf(n) ? ' *(đã thành bước)*' : ''}${rest ? '\n' + rest.split('\n').map(l => '    ' + l).join('\n') : ''}`;
  });
  return [IDEAS_START, rows.length ? rows.join('\n') : '*(chưa có ý tưởng)*', IDEAS_END].join('\n');
}
function projectBlock(s, steps, stepPathOf) {
  const done = steps.filter(x => x.done).length, next = steps.find(x => !x.done);
  const rows = steps.map(t => {
    const p = stepPathOf(t.id), name = oneLine(t.title);
    return `- [${t.done ? 'x' : ' '}] ${p ? `[[${noExt(p)}|${safeName(name)}]]` : name}${t.date && !t.done ? ` · ${t.date}` : ''}`;
  });
  return [SERIES_START, `Tiến độ: ${done}/${steps.length} bước${s.status === 'done' ? ' · đã hoàn thành' : next ? ` · kế tiếp: ${oneLine(next.title)}` : ''}`,
    '*Danh sách này tự cập nhật từ Small Compounding. Tích bước trong app.*', '', ...rows, SERIES_END].join('\n');
}
const NOTES_START = '%% small-compounding:notes:start %%';
const NOTES_END = '%% small-compounding:notes:end %%';
const notesBlock = s => [NOTES_START, String(s.notes || '').replace(/%%/g, '%').trim() || '*(chưa có ghi chú)*', NOTES_END].join('\n');
function newProjectMarkdown(s, steps, stepPathOf, ideas) {
  return ['---', 'type: project', `title: ${yq(s.title)}`, `status: ${s.status === 'done' ? 'done' : 'active'}`,
    `steps_done: ${steps.filter(x => x.done).length}`, `steps_total: ${steps.length}`, 'tags:', '  - project', '  - small-compounding', `sc_id: ${s.id}`, '---',
    `# ${s.title}`, '', '## Các bước', projectBlock(s, steps, stepPathOf), '', '## Ghi chú', notesBlock(s), '', '## Ý tưởng', ideas, ''].join('\n');
}
// Chỉ thay khối giữa hai dấu (và vài dòng frontmatter nếu note do plugin tạo); phần còn lại của note giữ nguyên.
function updateProjectText(text, s, steps, stepPathOf, ours, ideas, hasIdeas) {
  const block = projectBlock(s, steps, stepPathOf), a = text.indexOf(SERIES_START), b = text.indexOf(SERIES_END);
  let out = a >= 0 && b > a ? text.slice(0, a) + block + text.slice(b + SERIES_END.length) : text.replace(/\s*$/, '') + `\n\n## Các bước (Small Compounding)\n${block}\n`;
  const na = out.indexOf(NOTES_START), nb = out.indexOf(NOTES_END);
  if (na >= 0 && nb > na) out = out.slice(0, na) + notesBlock(s) + out.slice(nb + NOTES_END.length);
  else if (String(s.notes || '').trim()) out = out.replace(/\s*$/, '') + `\n\n## Ghi chú (Small Compounding)\n${notesBlock(s)}\n`;
  const ia = out.indexOf(IDEAS_START), ib = out.indexOf(IDEAS_END);
  if (ia >= 0 && ib > ia) out = out.slice(0, ia) + ideas + out.slice(ib + IDEAS_END.length);
  else if (hasIdeas) out = out.replace(/\s*$/, '') + `\n\n## Ý tưởng (Small Compounding)\n${ideas}\n`;
  if (ours) {
    out = fmSet(out, 'status', s.status === 'done' ? 'done' : 'active');
    out = fmSet(out, 'steps_done', steps.filter(x => x.done).length);
    out = fmSet(out, 'steps_total', steps.length);
  }
  return out;
}

// ---------- Plugin ----------
class SmallCompoundingSync extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULTS, await this.loadData());
    this.keyCache = null; this.busy = false; this.again = false; this.ignoreUntil = 0; this.timer = null;
    this.statusEl = this.addStatusBarItem();
    this.setStatus(this.configured() ? 'Small Compounding' : 'Small Compounding: chưa kết nối');
    this.addSettingTab(new SettingTab(this.app, this));
    this.addRibbonIcon('refresh-cw', 'Small Compounding: đồng bộ việc hôm nay', () => this.sync(true));
    this.addCommand({ id: 'sync-now', name: 'Đồng bộ việc hôm nay', callback: () => this.sync(true) });
    this.addCommand({ id: 'open-daily-and-sync', name: 'Mở Daily note hôm nay và ghi việc vào', callback: async () => { await this.ensureDaily(); await this.sync(true); } });
    this.registerEvent(this.app.vault.on('modify', f => {
      if (Date.now() < this.ignoreUntil || !(f instanceof TFile) || f.path !== this.dailyPath()) return;
      clearTimeout(this.timer); this.timer = setTimeout(() => this.sync(false), 2500);
    }));
    // Người dùng tự đổi tên hoặc chuyển note video: ghi nhận chỗ mới, không chuyển ngược lại.
    this.registerEvent(this.app.vault.on('rename', (f, old) => {
      if (this.selfRename) return;
      let dirty = false;
      for (const m of [this.settings.videoFiles, this.settings.seriesFiles, this.settings.stepFiles, this.settings.imgFiles]) for (const r of Object.values(m || {})) if (r.path === old) { r.path = f.path; r.moved = true; dirty = true; }
      if (dirty) this.saveSettings();
    }));
    this.registerEvent(this.app.workspace.on('file-open', f => { if (f && f.path === this.dailyPath()) this.sync(false); }));
    this.registerInterval(window.setInterval(() => this.sync(false), Math.max(30, +this.settings.interval || 60) * 1000));
    this.app.workspace.onLayoutReady(() => this.sync(false));
  }
  onunload() { clearTimeout(this.timer); }
  async saveSettings() { await this.saveData(this.settings); }
  configured() { return !!(this.settings.token && this.settings.pass); }
  setStatus(t) { if (this.statusEl) this.statusEl.setText(t); }

  dailyOptions() {
    const dn = this.app.internalPlugins && this.app.internalPlugins.getPluginById && this.app.internalPlugins.getPluginById('daily-notes');
    const o = (dn && dn.instance && dn.instance.options) || {};
    return { folder: (this.settings.folder || o.folder || '').replace(/^\/+|\/+$/g, ''), format: this.settings.format || o.format || 'YYYY-MM-DD' };
  }
  dailyPath() { const { folder, format } = this.dailyOptions(); return normalizePath(`${folder ? folder + '/' : ''}${moment().format(format)}.md`); }
  async ensureDaily() {
    if (this.app.vault.getAbstractFileByPath(this.dailyPath())) return;
    try { await this.app.commands.executeCommandById('daily-notes'); } catch (e) { }
    for (let i = 0; i < 20 && !this.app.vault.getAbstractFileByPath(this.dailyPath()); i++) await new Promise(r => setTimeout(r, 150));
    if (!this.app.vault.getAbstractFileByPath(this.dailyPath())) await this.app.vault.create(this.dailyPath(), `## ${this.settings.heading}\n`);
  }

  async ensureFolder(dir) {
    let cur = '';
    for (const part of dir.split('/')) {
      cur = cur ? cur + '/' + part : part;
      if (!this.app.vault.getAbstractFileByPath(cur)) { try { await this.app.vault.createFolder(cur); } catch (e) { } }
    }
  }
  // Ghi note cho từng video đã có tóm tắt. Trả về số note vừa tạo hoặc cập nhật.
  // Không bao giờ ghi đè note người dùng đã sửa, không xóa note khi video bị bỏ trong app.
  async syncVideos(state) {
    if (this.settings.videos === false) return 0;
    const vault = this.app.vault, files = this.settings.videoFiles || (this.settings.videoFiles = {});
    let n = 0, dirty = false;
    for (const v of state.videos || []) {
      if (!v || !v.id || !v.summary || (state.del[v.id] || 0) >= (v.u || 0)) continue;
      const p = String(v.project || '').trim(), pn = p && safeName(p);
      const dir = p ? normalizePath(`Projects/${pn}/YouTube`) : 'Small Compounding/YouTube';
      const projNote = p ? vault.getAbstractFileByPath(normalizePath(`Projects/${pn}/${pn}.md`)) : null;
      const content = videoMarkdown(v, state, projNote ? `[[${projNote.path.replace(/\.md$/, '')}|${p}]]` : p);
      const rec = files[v.id];
      let target = normalizePath(`${dir}/${v.date} ${safeName(v.title || v.vid)}.md`);
      if (rec) {
        const file = vault.getAbstractFileByPath(rec.path);
        if (!(file instanceof TFile)) continue;              // người dùng đã xóa hoặc chuyển ra ngoài: không tạo lại
        const cur = await vault.read(file);
        if (cur !== rec.text) continue;                      // người dùng đã sửa: giữ nguyên
        if (rec.moved) target = rec.path;
        if (target !== rec.path && !vault.getAbstractFileByPath(target)) {
          await this.ensureFolder(target.split('/').slice(0, -1).join('/'));
          this.selfRename = true;
          try { await this.app.fileManager.renameFile(file, target); } finally { this.selfRename = false; }
        }
        if (cur !== content) await vault.modify(file, content);
        if (file.path !== rec.path || cur !== content) { n++; files[v.id] = { path: file.path, text: content, moved: !!rec.moved }; dirty = true; }
      } else {
        if (vault.getAbstractFileByPath(target)) target = target.replace(/\.md$/, ` (${v.id.slice(0, 5)}).md`);
        if (vault.getAbstractFileByPath(target)) continue;
        await this.ensureFolder(target.split('/').slice(0, -1).join('/'));
        const file = await vault.create(target, content);
        files[v.id] = { path: file.path, text: content }; n++; dirty = true;
      }
    }
    if (dirty) await this.saveSettings();
    return n;
  }

  // Ghi mỗi dự án thành note Projects/<tên>/<tên>.md và mỗi bước thành một TaskNote. Một chiều, app -> vault.
  // Không xóa file, không tạo lại file người dùng đã xóa/chuyển. Với bước: chỉ cập nhật trường nào người dùng chưa sửa.
  // Trả về { created, updated }.
  async syncSeries(state) {
    const out = { created: 0, updated: 0 };
    if (this.settings.series === false) return out;
    const vault = this.app.vault, st = this.settings, sf = st.seriesFiles || (st.seriesFiles = {}), tf = st.stepFiles || (st.stepFiles = {});
    const folder = normalizePath((st.taskFolder || 'TaskNotes/Tasks').replace(/^\/+|\/+$/g, ''));
    const alive = o => o && o.id && (state.del[o.id] || 0) < (o.u || 0);
    let dirty = false;
    for (const s of (state.series || []).filter(x => alive(x) && x.title)) {
      const steps = (state.tasks || []).filter(t => t.sid === s.id && alive(t)).sort((a, b) => (a.created || 0) - (b.created || 0));
      const pn = safeName(s.title), prec = sf[s.id];
      const projPath = prec ? prec.path : normalizePath(`Projects/${pn}/${pn}.md`);
      const projLink = `[[${noExt(projPath)}|${pn}]]`;
      // 1. Các bước -> TaskNote
      for (const t of steps) {
        const rec = tf[t.id], want = stepFields(t);
        if (!rec) {
          let target = normalizePath(`${folder}/${pn} - ${safeName(t.title)}.md`);
          if (vault.getAbstractFileByPath(target)) target = target.replace(/\.md$/, ` (${t.id.slice(0, 5)}).md`);
          if (vault.getAbstractFileByPath(target)) continue;
          await this.ensureFolder(dirOf(target));
          const file = await vault.create(target, stepMarkdown(t, projLink));
          tf[t.id] = { path: file.path, f: want }; out.created++; dirty = true;
        } else {
          const file = vault.getAbstractFileByPath(rec.path);
          if (!(file instanceof TFile)) continue;            // người dùng đã xóa hoặc chuyển: không tạo lại
          const cur = await vault.read(file); let text = cur; const nf = Object.assign({}, rec.f);
          for (const k of Object.keys(want)) {
            const w = want[k], c = fmGet(cur, k) === undefined ? null : fmGet(cur, k), last = rec.f && rec.f[k] !== undefined ? rec.f[k] : null;
            if (c === w) nf[k] = w;
            else if (c === last) { text = fmSet(text, k, w); nf[k] = w; }   // người dùng chưa sửa trường này: app cập nhật
            // còn lại: người dùng đã sửa trong Obsidian/TaskNotes, giữ nguyên
          }
          text = updateStepNote(text, t);
          if (text !== cur) { await vault.modify(file, text); out.updated++; }
          if (stableJson(nf) !== stableJson(rec.f)) { rec.f = nf; dirty = true; }
        }
      }
      // 1b. Hình trong ghi chú -> file ảnh (tạo lại nếu file đã bị xóa)
      const imgs = st.imgFiles || (st.imgFiles = {}), attach = normalizePath((st.attachFolder || 'Small Compounding/Attachments').replace(/^\/+|\/+$/g, ''));
      for (const im of extractImages(s.nh)) {
        const have = imgs[im.id]; if (have && vault.getAbstractFileByPath(have.path)) continue;
        const path = normalizePath(`${attach}/sc-${im.id}.${im.ext}`);
        if (!vault.getAbstractFileByPath(path)) { await this.ensureFolder(attach); await vault.createBinary(path, unb64(im.b64).buffer); out.created++; }
        imgs[im.id] = { path }; dirty = true;
      }
      // 2. Dự án -> note dự án
      const stepPathOf = id => tf[id] && tf[id].path;
      const ideaList = (state.notes || []).filter(n => n.sid === s.id && alive(n)).sort((a, b) => (a.created || 0) - (b.created || 0));
      const ideas = ideasBlock(ideaList, n => n.used && steps.some(t => t.id === n.used));
      const file = vault.getAbstractFileByPath(projPath);
      if (file instanceof TFile) {
        const cur = await vault.read(file), next = updateProjectText(cur, s, steps, stepPathOf, cur.includes(`sc_id: ${s.id}`), ideas, ideaList.length > 0);
        if (next !== cur) { await vault.modify(file, next); out.updated++; }
        if (!prec) { sf[s.id] = { path: file.path }; dirty = true; }
      } else if (!prec) {
        await this.ensureFolder(dirOf(projPath));
        const f = await vault.create(projPath, newProjectMarkdown(s, steps, stepPathOf, ideas));
        sf[s.id] = { path: f.path }; out.created++; dirty = true;
      }                                                       // có prec mà file mất: người dùng đã xóa/chuyển, không tạo lại
    }
    if (dirty) await this.saveSettings();
    return out;
  }
  // Tiền tố link dự án cho dòng việc trong Daily note.
  seriesPrefix(state, t) {
    if (!t.sid) return '';
    const s = (state.series || []).find(x => x.id === t.sid), rec = (this.settings.seriesFiles || {})[t.sid];
    return s && rec ? `[[${noExt(rec.path)}|${safeName(s.title)}]] · ` : '';
  }

  async gh(path, method = 'GET', body) {
    const r = await requestUrl({
      url: 'https://api.github.com' + path, method, throw: false, contentType: body ? 'application/json' : undefined,
      headers: { Authorization: 'Bearer ' + this.settings.token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      body: body ? JSON.stringify(body) : undefined
    });
    if (r.status >= 400) { const e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
    return r.json;
  }
  async findGists() {
    const out = [];
    for (let p = 1; p <= 5; p++) {
      const list = await this.gh(`/gists?per_page=100&page=${p}`);
      list.forEach(g => { if (g.files && g.files[GIST_FILE]) out.push(g); });
      if (list.length < 100) break;
    }
    return out.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || ''))).map(g => g.id);
  }
  async readGist(id) {
    const g = await this.gh('/gists/' + id), f = g && g.files && g.files[GIST_FILE];
    if (!f) return null;
    return JSON.parse(f.truncated ? (await requestUrl({ url: f.raw_url })).text : f.content);
  }
  async open(p) {
    const c = this.keyCache;
    if (c && c.salt === p.salt && c.pass === this.settings.pass) return aesOpen(c.key, p.iv, p.ct);
    let err;
    for (const v of passVariants(this.settings.pass)) {
      const key = await deriveKey(v, unb64(p.salt), p.iter || 310000);
      try { const t = await aesOpen(key, p.iv, p.ct); this.keyCache = { salt: p.salt, pass: this.settings.pass, key, iter: p.iter || 310000 }; return t; } catch (e) { err = e; }
    }
    throw err;
  }
  async loadRemote() {
    if (this.settings.gistId) {
      try { const p = await this.readGist(this.settings.gistId); if (p) return { p, state: normalizeState(JSON.parse(await this.open(p))) }; }
      catch (e) { if (e.status !== 404 && e.name !== 'OperationError') throw e; }
    }
    for (const id of await this.findGists()) {
      if (id === this.settings.gistId) continue;
      const p = await this.readGist(id); if (!p) continue;
      try { const state = normalizeState(JSON.parse(await this.open(p))); this.settings.gistId = id; await this.saveSettings(); return { p, state }; } catch (e) { }
    }
    const e = new Error('Không mở được dữ liệu đồng bộ. Hãy dán lại mã kết nối mới từ app.'); e.name = 'OperationError'; throw e;
  }

  async sync(manual) {
    if (!this.configured()) { if (manual) new Notice('Small Compounding: hãy dán mã kết nối trong phần cài đặt plugin.'); return; }
    if (this.busy) { this.again = true; return; }
    this.busy = true; this.setStatus('Small Compounding: đang đồng bộ…');
    try {
      const { p, state } = await this.loadRemote();
      let nv = 0;
      try { nv = await this.syncVideos(state); } catch (e) { console.error('[small-compounding-sync] video', e); }
      if (nv) new Notice(`Small Compounding: đã ghi ${nv} note video YouTube`);
      try { const r = await this.syncSeries(state); if (r.created) new Notice(`Small Compounding: đã ghi ${r.created} note dự án/bước`); }
      catch (e) { console.error('[small-compounding-sync] series', e); }
      const today = moment().format('YYYY-MM-DD');
      const file = this.app.vault.getAbstractFileByPath(this.dailyPath());
      if (!(file instanceof TFile)) {
        this.setStatus('Small Compounding: chưa có Daily note hôm nay');
        if (manual) new Notice('Chưa có Daily note hôm nay. Dùng lệnh "Mở Daily note hôm nay và ghi việc vào".');
        return;
      }
      const text = await this.app.vault.read(file);
      const block = parseBlock(text);
      if (block && applyEdits(state, block, today, this.settings.lastWritten[today])) {
        const sealed = await aesSeal(this.keyCache.key, JSON.stringify(state));
        const content = JSON.stringify({ app: 'small-compounding', v: 1, salt: p.salt, iter: this.keyCache.iter, ...sealed, at: Date.now() });
        await this.gh('/gists/' + this.settings.gistId, 'PATCH', { files: { [GIST_FILE]: { content } } });
      }
      const tasks = tasksFor(state, today);
      const prefixOf = t => this.seriesPrefix(state, t);
      const next = writeBlock(text, tasks, this.settings.heading, prefixOf);
      if (next !== text) { this.ignoreUntil = Date.now() + 4000; await this.app.vault.modify(file, next); }
      this.settings.lastWritten = { [today]: Object.fromEntries(tasks.map(t => [t.id, { d: !!t.done, t: oneLine(t.title), p: prefixOf(t) }])) };
      await this.saveSettings();
      this.setStatus(`Small Compounding: ${tasks.filter(t => t.done).length}/${tasks.length} việc · ${moment().format('HH:mm')}`);
      if (manual) new Notice('Small Compounding: đã đồng bộ việc hôm nay');
    } catch (e) {
      const msg = e.name === 'OperationError' ? e.message.startsWith('Không') ? e.message : 'Mật khẩu đồng bộ không khớp. Hãy dán lại mã kết nối mới từ app.'
        : e.status === 401 ? 'Token GitHub không hợp lệ hoặc đã hết hạn.' : (e.message || 'Lỗi không rõ');
      this.setStatus('Small Compounding: lỗi đồng bộ');
      if (manual) new Notice('Small Compounding: ' + msg);
      console.error('[small-compounding-sync]', e);
    } finally {
      this.busy = false;
      if (this.again) { this.again = false; setTimeout(() => this.sync(false), 500); }
    }
  }
}

class SettingTab extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  display() {
    const { containerEl } = this, s = this.plugin.settings, d = this.plugin.dailyOptions();
    containerEl.empty();
    containerEl.createEl('h2', { text: 'Small Compounding Sync' });
    containerEl.createEl('p', { text: this.plugin.configured() ? `Đã kết nối. Daily note hôm nay: ${this.plugin.dailyPath()}` : 'Chưa kết nối. Trong app Small Compounding, vào Cài đặt → Kết nối máy khác → Sao chép mã kết nối, rồi dán vào ô dưới.' });
    new Setting(containerEl).setName('Mã kết nối').setDesc('Bắt đầu bằng SC1. Mã chứa token và mật khẩu đồng bộ, được lưu trong thư mục .obsidian của vault.')
      .addTextArea(t => t.setPlaceholder('SC1.…').onChange(async v => {
        const o = parsePair(v); if (!o) return;
        Object.assign(s, { token: o.t, pass: o.p, gistId: o.g || '' }); this.plugin.keyCache = null;
        await this.plugin.saveSettings(); new Notice('Small Compounding: đã nhận mã kết nối'); this.plugin.sync(true); this.display();
      }));
    new Setting(containerEl).setName('Thư mục Daily notes').setDesc(`Để trống để dùng theo plugin Daily notes (hiện tại: ${d.folder || 'thư mục gốc'}).`)
      .addText(t => t.setPlaceholder(d.folder).setValue(s.folder).onChange(async v => { s.folder = v.trim(); await this.plugin.saveSettings(); }));
    new Setting(containerEl).setName('Định dạng tên Daily note').setDesc(`Để trống để dùng theo plugin Daily notes (hiện tại: ${d.format}).`)
      .addText(t => t.setPlaceholder(d.format).setValue(s.format).onChange(async v => { s.format = v.trim(); await this.plugin.saveSettings(); }));
    new Setting(containerEl).setName('Tiêu đề mục').setDesc('Danh sách việc được đặt ở cuối mục có tiêu đề này.')
      .addText(t => t.setValue(s.heading).onChange(async v => { s.heading = v.trim() || DEFAULTS.heading; await this.plugin.saveSettings(); }));
    new Setting(containerEl).setName('Đồng bộ mỗi (giây)').setDesc('Áp dụng sau khi tắt và bật lại plugin. Tối thiểu 30.')
      .addText(t => t.setValue(String(s.interval)).onChange(async v => { s.interval = Math.max(30, +v || 60); await this.plugin.saveSettings(); }));
    new Setting(containerEl).setName('Ghi note video YouTube').setDesc('Mỗi video đã xem (có tóm tắt AI) thành một note trong Projects/<dự án>/YouTube. Note bạn đã sửa sẽ không bị ghi đè.')
      .addToggle(t => t.setValue(s.videos !== false).onChange(async v => { s.videos = v; await this.plugin.saveSettings(); }));
    new Setting(containerEl).setName('Ghi dự án và các bước').setDesc('Mỗi dự án thành note Projects/<tên>/<tên>.md, mỗi bước thành một TaskNote có projects: [[dự án]]. Một chiều từ app sang Obsidian. Trường nào bạn đã sửa trong Obsidian thì app không ghi đè.')
      .addToggle(t => t.setValue(s.series !== false).onChange(async v => { s.series = v; await this.plugin.saveSettings(); }));
    new Setting(containerEl).setName('Thư mục TaskNotes').setDesc('Nơi lưu note cho từng bước. Đặt trùng thư mục tác vụ của plugin TaskNotes (mặc định TaskNotes/Tasks).')
      .addText(t => t.setPlaceholder('TaskNotes/Tasks').setValue(s.taskFolder).onChange(async v => { s.taskFolder = v.trim() || DEFAULTS.taskFolder; await this.plugin.saveSettings(); }));
    new Setting(containerEl).setName('Thư mục hình ảnh').setDesc('Hình bạn chèn trong ghi chú dự án được lưu ở đây, tên sc-<mã>.jpg.')
      .addText(t => t.setPlaceholder('Small Compounding/Attachments').setValue(s.attachFolder).onChange(async v => { s.attachFolder = v.trim() || DEFAULTS.attachFolder; await this.plugin.saveSettings(); }));
    new Setting(containerEl).addButton(b => b.setButtonText('Đồng bộ ngay').setCta().onClick(() => this.plugin.sync(true)))
      .addButton(b => b.setButtonText('Ngắt kết nối').onClick(async () => { Object.assign(s, { token: '', pass: '', gistId: '' }); await this.plugin.saveSettings(); this.display(); }));
  }
}

module.exports = SmallCompoundingSync;
module.exports._test = { parseBlock, writeBlock, applyEdits, blockText, parsePair, videoMarkdown, safeName, stepMarkdown, stepFields, projectBlock, newProjectMarkdown, updateProjectText, fmGet, fmSet, extractImages };
