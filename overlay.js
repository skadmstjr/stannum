// Stannum — overlay
//
// Coordinates: every note is placed in monitor coordinates (stage coordinates).
// The window covers the whole monitor only while picking a point; after that it shrinks to the notes' area.
// A window covering the whole screen makes browsers like Chrome think they are hidden,
// and they stop repainting (videos freeze). When the window shrinks, #stage is shifted the other way
// so the notes stay where they were.

const api = window.stannum;
const stage = document.getElementById('stage');
const root = document.getElementById('root');
const dim = document.getElementById('dim');
const hint = document.getElementById('hint');
const toastEl = document.getElementById('toast');
const links = document.getElementById('links');
const marks = document.getElementById('marks');
const SVG_NS = 'http://www.w3.org/2000/svg';

const state = {
  picking: false,
  composer: null,   // { x, y, marker, card, input, radial, slash, files: [] }
  presets: [],
  dragging: null,   // { ann, dx, dy }
  annotations: new Set(),
  autoSpeak: false,
  highlight: true,
};
let annSeq = 0;

const SCREEN = { w: window.screen.width, h: window.screen.height };
const T = (key, vars) => I18N.t(key, vars);
const OFF = { x: 0, y: 0 }; // where the window currently starts on the monitor
let region = null;          // null: the window covers the whole monitor (or is hidden)

function applyOffset() {
  stage.style.left = `${-OFF.x}px`;
  stage.style.top = `${-OFF.y}px`;
  stage.style.width = `${SCREEN.w}px`;
  stage.style.height = `${SCREEN.h}px`;
}
applyOffset();

// window coordinates ↔ stage coordinates
const toStage = (cx, cy) => ({ x: cx + OFF.x, y: cy + OFF.y });
function rectOf(node) {
  const r = node.getBoundingClientRect();
  return { left: r.left + OFF.x, top: r.top + OFF.y, right: r.right + OFF.x, bottom: r.bottom + OFF.y, width: r.width, height: r.height };
}

// ---------- Window size ----------
const fullMode = () => state.picking || state.composer || state.dragging;

async function useFullScreen() {
  if (!region && OFF.x === 0 && OFF.y === 0) return;
  region = null;
  await api.setRegion({ x: 0, y: 0, w: SCREEN.w, h: SCREEN.h });
  OFF.x = 0; OFF.y = 0;
  applyOffset();
}

let regionTimer;
function scheduleRegion() {
  clearTimeout(regionTimer);
  regionTimer = setTimeout(fitRegion, 120);
}

// Shrink the window to the notes' area, reserving the maximum height so a growing answer does not keep resizing it
async function fitRegion() {
  if (fullMode()) return;
  if (!state.annotations.size) {
    region = null;
    await api.setRegion(null);
    OFF.x = 0; OFF.y = 0;
    applyOffset();
    return;
  }
  let x1 = Infinity; let y1 = Infinity; let x2 = -Infinity; let y2 = -Infinity;
  const maxNoteH = SCREEN.h * 0.64 + 40;
  for (const ann of state.annotations) {
    const r = rectOf(ann.card);
    x1 = Math.min(x1, ann.x, r.left);
    y1 = Math.min(y1, ann.y, r.top);
    x2 = Math.max(x2, ann.x, r.right);
    y2 = Math.max(y2, ann.y, r.top + Math.max(r.height, maxNoteH));
    if (ann.hlShown) {
      for (const h of ann.highlights) {
        x1 = Math.min(x1, h.x - 4); y1 = Math.min(y1, h.y - 4);
        x2 = Math.max(x2, h.x + h.w + 4); y2 = Math.max(y2, h.y + h.h + 4);
      }
    }
  }
  const pad = 20;
  const next = {
    x: Math.max(0, Math.floor(x1 - pad)),
    y: Math.max(0, Math.floor(y1 - pad)),
  };
  next.w = Math.min(SCREEN.w, Math.ceil(x2 + pad)) - next.x;
  next.h = Math.min(SCREEN.h, Math.ceil(y2 + pad)) - next.y;
  if (region && region.x === next.x && region.y === next.y && region.w === next.w && region.h === next.h) return;
  region = next;
  await api.setRegion(next);
  OFF.x = next.x; OFF.y = next.y;
  applyOffset();
}

// ---------- Click-through ----------
// Clicks outside notes pass through to the app below; the overlay takes the mouse only over notes
let ignoring = true;
api.setIgnore(true); // keep in sync with the main process right after a reload
function setInteractive(on) {
  if (ignoring === !on) return;
  ignoring = !on;
  api.setIgnore(!on);
}

window.addEventListener('mousemove', (e) => {
  if (state.dragging) {
    const { ann, dx, dy } = state.dragging;
    const p = toStage(e.clientX, e.clientY);
    ann.card.style.left = `${p.x - dx}px`;
    ann.card.style.top = `${p.y - dy}px`;
    updateLink(ann);
    return;
  }
  if (state.picking || state.composer) return;
  const el = document.elementFromPoint(e.clientX, e.clientY);
  setInteractive(!!(el && el.closest('.interactive')));
});

window.addEventListener('mouseup', () => {
  if (!state.dragging) return;
  const { ann } = state.dragging;
  ann.card.classList.remove('dragging');
  state.dragging = null;
  setInteractive(false);
  scheduleRegion();
  setTimeout(() => watchHighlights(ann), 300);
});

// Do not open a file that is dropped on the window
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());

// ---------- Helpers ----------
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function el(tag, cls) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  return n;
}

let toastTimer;
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('on'), 2600);
}

// Place next to the clicked point, flipping to the other side if it would go off screen
function positionNear(card, x, y) {
  const w = card.offsetWidth;
  const h = card.offsetHeight;
  let left = x + 18;
  if (left + w > SCREEN.w - 8) left = x - 18 - w;
  left = clamp(left, 8, SCREEN.w - w - 8);
  const top = clamp(y - 22, 8, SCREEN.h - h - 8);
  card.style.left = `${left}px`;
  card.style.top = `${top}px`;
}

function makeMarker(x, y) {
  const m = el('div', 'marker');
  m.style.left = `${x}px`;
  m.style.top = `${y}px`;
  root.append(m);
  return m;
}

const baseName = (p) => String(p).split(/[\\/]/).pop();

// Line icons for the + menu circles (24×24, stroke width set in CSS)
const ICONS = {
  explain: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.6.5.9 1.2.9 2V16h5.4v-.2c0-.8.3-1.5.9-2A6 6 0 0 0 12 3z"/>',
  translate: '<path d="M4 5h8M8 3v2M6 5c0 4 2.5 7 6 8M10 5c-.5 3-2.5 6-6 8"/><path d="M13 21l4-9 4 9M14.5 18h5"/>',
  summary: '<path d="M5 6h14M5 10h14M5 14h9M5 18h6"/>',
  solve: '<path d="M4 12.5l5 5L20 6.5"/>',
  review: '<circle cx="11" cy="11" r="6"/><path d="M15.5 15.5L20 20"/>',
  cite: '<path d="M7 7h4v5c0 2.5-1.5 4-4 5M14 7h4v5c0 2.5-1.5 4-4 5"/>',
  figure: '<path d="M4 20h16M4 20V4"/><path d="M8 16v-5M12 16V8M16 16v-7"/>',
  error: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.5"/>',
  word: '<path d="M5 4h9a4 4 0 0 1 4 4v12H9a4 4 0 0 1-4-4z"/><path d="M5 16a4 4 0 0 1 4-4h9"/>',
  notes: '<path d="M6 3h9l4 4v14H6z"/><path d="M15 3v4h4M9 12h7M9 16h5"/>',
  code: '<path d="M9 7l-5 5 5 5M15 7l5 5-5 5"/>',
  question: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7M12 17v.5"/>',
  highlight: '<path d="M14.5 4.5l5 5L10 19H5v-5z"/><path d="M12 7l5 5M4 21h8"/>',
  idea: '<path d="M12 3l2.5 5.5L20 9l-4 4 1 6-5-3-5 3 1-6-4-4 5.5-.5z"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/>',
};
const iconSvg = (name) => ICONS[name]
  ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`
  : '';


// ---------- Markdown (minimal) ----------
function esc(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function inline(s) {
  return esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}
function md(src) {
  const lines = String(src).replace(/\r/g, '').split('\n');
  let html = '';
  let list = null;
  let para = [];
  let inCode = false;
  let code = [];
  const flushPara = () => {
    if (para.length) { html += `<p>${para.map(inline).join('<br>')}</p>`; para = []; }
  };
  const closeList = () => {
    if (list) { html += `</${list}>`; list = null; }
  };
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      if (inCode) { html += `<pre><code>${esc(code.join('\n'))}</code></pre>`; code = []; inCode = false; }
      else { flushPara(); closeList(); inCode = true; }
      continue;
    }
    if (inCode) { code.push(line); continue; }
    let m;
    if (!line.trim()) { flushPara(); closeList(); continue; }
    if ((m = line.match(/^#{1,6}\s+(.*)/))) {
      flushPara(); closeList();
      html += `<p class="h">${inline(m[1])}</p>`;
      continue;
    }
    if ((m = line.match(/^\s*[-*•]\s+(.*)/))) {
      flushPara();
      if (list !== 'ul') { closeList(); html += '<ul>'; list = 'ul'; }
      html += `<li>${inline(m[1])}</li>`;
      continue;
    }
    if ((m = line.match(/^\s*\d+[.)]\s+(.*)/))) {
      flushPara();
      if (list !== 'ol') { closeList(); html += '<ol>'; list = 'ol'; }
      html += `<li>${inline(m[1])}</li>`;
      continue;
    }
    closeList();
    para.push(line);
  }
  if (inCode) html += `<pre><code>${esc(code.join('\n'))}</code></pre>`;
  flushPara();
  closeList();
  return html;
}

// Strip markdown symbols before reading aloud
function plain(src) {
  return String(src)
    .replace(/```[\s\S]*?```/g, T('ov.codeSkipped'))
    .replace(/[`*#>]/g, '')
    .replace(/^\s*[-•]\s+/gm, '')
    .replace(/\s+\n/g, '\n');
}

// ---------- Read aloud ----------
let speakingAnn = null;
function speak(ann, text) {
  stopSpeaking();
  const u = new SpeechSynthesisUtterance(plain(text));
  const voices = speechSynthesis.getVoices();
  // Use a Korean voice for answers with Korean text, otherwise an English voice
  const korean = /[가-힣]/.test(text);
  const voice = voices.find((v) => (korean ? /^ko/i : /^en/i).test(v.lang));
  if (voice) u.voice = voice;
  u.lang = voice ? voice.lang : korean ? 'ko-KR' : 'en-US';
  u.rate = 1.05;
  u.onend = () => { if (speakingAnn === ann) setSpeakLabel(ann, false); speakingAnn = null; };
  speakingAnn = ann;
  setSpeakLabel(ann, true);
  speechSynthesis.speak(u);
}
function stopSpeaking() {
  if (speakingAnn) setSpeakLabel(speakingAnn, false);
  speakingAnn = null;
  speechSynthesis.cancel();
}
function setSpeakLabel(ann, on) {
  const b = ann.card.querySelector('.speak');
  if (b) b.textContent = on ? T('ov.stop') : T('ov.listen');
}

// ---------- Picking a point ----------
api.onPickMode(({ presets, font, screen, autoSpeak, highlight, askScope, agent, agents, language }) => {
  I18N.setLang(language);
  I18N.apply(document);
  state.presets = presets || [];
  state.agents = (agents || []).filter((a) => a.installed);
  if (!state.agents.length) state.agents = agents || [];
  state.agent = agent || 'claude';
  state.askScope = askScope === 'screen' ? 'screen' : 'around';
  state.autoSpeak = !!autoSpeak;
  state.highlight = highlight !== false;
  if (font) document.documentElement.dataset.font = font;
  if (screen) { SCREEN.w = screen.w; SCREEN.h = screen.h; }
  // The main process has stretched the window over the whole monitor
  region = null;
  OFF.x = 0; OFF.y = 0;
  applyOffset();
  cancelComposer();
  state.picking = true;
  ignoring = false; // the main process already turned mouse input on
  dim.classList.add('on');
  hint.classList.add('on');
});

dim.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  const p = toStage(e.clientX, e.clientY);
  placeComposer(p.x, p.y);
});

function placeComposer(x, y) {
  const keepFiles = state.composer ? state.composer.files : [];
  cancelComposer();
  state.picking = false;
  hint.classList.remove('on');

  const marker = makeMarker(x, y);
  const card = el('div', 'composer interactive');
  card.innerHTML = '<div class="bar"><span class="sym">※</span>'
    + '<input class="q" type="text" maxlength="2000" data-i18n-ph="ov.placeholder">'
    + '<button class="tool scope" data-i18n-title="ov.scopeTip"></button>'
    + '<button class="tool agent" data-i18n-title="ov.agentTip"></button>'
    + '<button class="tool attach" data-i18n-title="ov.fileTip" data-i18n="ov.file"></button>'
    + '<button class="tool voice" data-i18n-title="ov.voiceTip" data-i18n="ov.voice"></button>'
    + '<button class="plus" data-i18n-title="ov.plusTip">+</button></div>'
    + '<div class="files"></div><div class="slash"></div>';
  I18N.apply(card);
  root.append(card);
  positionNear(card, x, y);

  const input = card.querySelector('.q');
  const c = { x, y, marker, card, input, radial: null, files: keepFiles, slashIndex: 0, scope: state.askScope || 'around' };
  state.composer = c;
  renderFiles();

  // Area button: toggles nearby ↔ full screen
  const scopeBtn = card.querySelector('.scope');
  const paintScope = () => {
    scopeBtn.textContent = c.scope === 'screen' ? T('ov.scopeScreen') : T('ov.scopeAround');
    scopeBtn.classList.toggle('on', c.scope === 'screen');
  };
  paintScope();
  scopeBtn.addEventListener('click', () => {
    c.scope = c.scope === 'screen' ? 'around' : 'screen';
    paintScope();
    input.focus();
  });

  // AI button: cycles through the connected AIs
  c.agent = state.agent;
  const agentBtn = card.querySelector('.agent');
  const paintAgent = () => {
    const a = state.agents.find((x) => x.id === c.agent) || { label: c.agent };
    agentBtn.textContent = a.label;
  };
  paintAgent();
  agentBtn.hidden = state.agents.length < 2;
  agentBtn.addEventListener('click', () => {
    const i = state.agents.findIndex((x) => x.id === c.agent);
    c.agent = state.agents[(i + 1) % state.agents.length].id;
    paintAgent();
    input.focus();
  });

  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    const items = slashItems();
    if (items.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        c.slashIndex = (c.slashIndex + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        renderSlash();
        return;
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !/\s/.test(input.value))) {
        e.preventDefault();
        completeSlash(items[c.slashIndex]);
        return;
      }
    }
    if (e.key === 'Enter') { e.preventDefault(); submitFromInput(); }
  });
  input.addEventListener('input', () => { c.slashIndex = 0; renderSlash(); });

  card.querySelector('.plus').addEventListener('click', toggleRadial);
  card.querySelector('.attach').addEventListener('click', async () => {
    const paths = await api.pickFiles();
    addFiles(paths);
    input.focus();
  });
  card.querySelector('.voice').addEventListener('click', () => {
    input.focus();
    api.voiceTyping();
  });

  card.addEventListener('dragover', (e) => { e.preventDefault(); card.classList.add('drop'); });
  card.addEventListener('dragleave', () => card.classList.remove('drop'));
  card.addEventListener('drop', (e) => {
    e.preventDefault();
    card.classList.remove('drop');
    addFiles([...e.dataTransfer.files].map((f) => api.pathForFile(f)).filter(Boolean));
    input.focus();
  });

  setTimeout(() => input.focus(), 0);
}

function cancelComposer() {
  const c = state.composer;
  if (!c) return;
  c.card.remove();
  c.marker.remove();
  if (c.radial) c.radial.remove();
  state.composer = null;
}

function endPicking() {
  state.picking = false;
  dim.classList.remove('on');
  hint.classList.remove('on');
  setInteractive(false);
  scheduleRegion();
  api.pickEnded();
}

// ---------- Attachments ----------
const MAX_FILES = 5;
function addFiles(paths) {
  const c = state.composer;
  if (!c || !paths || !paths.length) return;
  for (const p of paths) {
    if (!c.files.includes(p)) c.files.push(p);
  }
  if (c.files.length > MAX_FILES) {
    c.files = c.files.slice(0, MAX_FILES);
    toast(T('ov.maxFiles', { n: MAX_FILES }));
  }
  renderFiles();
}
function renderFiles() {
  const c = state.composer;
  if (!c) return;
  const box = c.card.querySelector('.files');
  box.innerHTML = '';
  for (const p of c.files) {
    const chip = el('button', 'file');
    chip.textContent = baseName(p);
    chip.title = T('ov.chipTip');
    chip.addEventListener('click', () => {
      c.files = c.files.filter((f) => f !== p);
      renderFiles();
      c.input.focus();
    });
    box.append(chip);
  }
}

// ---------- Slash commands ----------
function slashItems() {
  const c = state.composer;
  if (!c) return [];
  const m = c.input.value.match(/^\/(\S*)$/);
  if (!m) return [];
  const q = m[1].toLowerCase();
  return state.presets.filter((p) => p.name.toLowerCase().startsWith(q) || (p.symbol || '').toLowerCase().startsWith(q));
}
function renderSlash() {
  const c = state.composer;
  if (!c) return;
  const box = c.card.querySelector('.slash');
  const items = slashItems();
  box.innerHTML = '';
  box.classList.toggle('on', items.length > 0);
  items.forEach((p, i) => {
    const row = el('button', `cmd${i === c.slashIndex ? ' sel' : ''}`);
    const name = el('span', 'cmd-name');
    name.textContent = p.symbol && p.symbol !== p.name ? `/${p.name} · ${p.symbol}` : `/${p.name}`;
    const desc = el('span', 'cmd-desc');
    desc.textContent = p.prompt || '';
    row.append(name, desc);
    row.addEventListener('mousedown', (e) => { e.preventDefault(); completeSlash(p); });
    box.append(row);
  });
}
function completeSlash(p) {
  const c = state.composer;
  c.input.value = `/${p.name} `;
  renderSlash();
  c.input.focus();
}

// Send what is typed: "/translate more casual" → the Translate action plus an extra request
function submitFromInput() {
  const c = state.composer;
  const v = c.input.value.trim();
  const m = v.match(/^\/(\S+)\s*([\s\S]*)$/);
  if (m) {
    const key = m[1].toLowerCase();
    const preset = state.presets.find((p) => p.name.toLowerCase() === key || (p.symbol || '').toLowerCase() === key);
    if (!preset) { toast(T('ov.noAction', { name: m[1] })); return; }
    submit(preset.id, m[2].trim());
    return;
  }
  submit(null, v);
}

// ---------- + menu ----------
function toggleRadial() {
  const c = state.composer;
  if (!c) return;
  const plus = c.card.querySelector('.plus');
  if (c.radial) {
    c.radial.remove();
    c.radial = null;
    plus.classList.remove('open');
    c.input.focus();
    return;
  }

  const r = rectOf(plus);
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  const items = state.presets.length
    ? state.presets
    : [{ id: '__settings', name: T('ov.settings'), symbol: T('ov.settings'), icon: 'settings' }];
  const n = items.length;
  // Space circles 70px apart along the arc so they do not overlap; grow the radius when there are many
  const GAP = 62;
  const R = Math.max(96, (GAP * (n - 1)) / Math.PI);
  const spread = n === 1 ? 0 : ((GAP * (n - 1)) / R) * (180 / Math.PI); // spread angle (degrees)

  // Open to the right; if there is no room, downward; otherwise upward
  let base = 0;
  if (cx + R + 34 > SCREEN.w) base = cy + R + 34 < SCREEN.h ? 90 : -90;

  const wrap = el('div');
  items.forEach((p, i) => {
    const a = n === 1 ? 0 : -spread / 2 + (spread * i) / (n - 1);
    const rad = ((base + a) * Math.PI) / 180;
    // Icon inside the circle, a number key at the top left, and the label on hover
    const b = el('button', 'petal interactive');
    if (Math.cos(rad) < -0.3) b.classList.add('left'); // circles opened to the left get their label on the left
    const label = p.symbol || p.name;
    const svg = iconSvg(p.icon);
    b.innerHTML = svg || `<span class="initial"></span>`;
    if (!svg) b.querySelector('.initial').textContent = label.slice(0, 1).toUpperCase();
    if (i < 9 && p.id !== '__settings') {
      const no = el('span', 'no');
      no.textContent = String(i + 1);
      b.append(no);
    }
    const nm = el('span', 'nm');
    nm.textContent = label;
    b.append(nm);
    b.setAttribute('aria-label', label === p.name ? label : `${label} (${p.name})`);
    b.style.left = `${cx + R * Math.cos(rad)}px`;
    b.style.top = `${cy + R * Math.sin(rad)}px`;
    b.style.animationDelay = `${i * 22}ms`;
    b.addEventListener('click', () => {
      if (p.id === '__settings') { cancelComposer(); endPicking(); api.openSettings(); return; }
      submit(p.id, c.input.value.trim());
    });
    wrap.append(b);
  });
  root.append(wrap);
  c.radial = wrap;
  plus.classList.add('open');
}

// ---------- Sending a question ----------
const streams = new Map(); // reqId → turn

async function submit(presetId, question) {
  const c = state.composer;
  if (!c) return;
  if (!presetId && !question) return;

  const preset = state.presets.find((p) => p.id === presetId);
  const { x, y, marker, files, scope, agent } = c;

  c.card.remove();
  if (c.radial) c.radial.remove();
  state.composer = null;

  const fileNote = files.length ? T('ov.files', { n: files.length }) : '';
  const agentLabel = state.agents.length > 1 ? ((state.agents.find((a) => a.id === agent) || {}).label || '') : '';
  const title = [agentLabel, question, fileNote].filter(Boolean).join(' · ');
  const ann = createNote(x, y, marker, preset ? preset.name : T('ov.question'), title);
  endPicking();
  const turn = startTurn(ann);
  const res = await api.ask({ x, y, presetId: presetId || null, question, files, scope, agent, reqId: turn.reqId });
  finishTurn(ann, turn, res);
}

function createNote(x, y, marker, tag, title) {
  const note = el('div', 'note interactive');
  note.innerHTML = '<div class="head"><span class="tag"></span><span class="title"></span>'
    + '<span class="acts"><button class="mark-toggle" hidden data-i18n="ov.highlight"></button><button class="speak" data-i18n="ov.listen"></button><button class="copy" data-i18n="ov.copy"></button><button class="close" data-i18n="ov.close"></button></span></div>'
    + '<div class="body"></div>'
    + '<div class="hlbar" hidden><span class="hlmsg"></span><button class="refind" data-i18n="ov.refind"></button></div>'
    + '<form class="follow"><input type="text" maxlength="2000" data-i18n-ph="ov.follow" disabled></form>';
  I18N.apply(note);
  note.querySelector('.tag').textContent = `※ ${tag}`;
  note.querySelector('.title').textContent = title;
  root.append(note);

  const path = document.createElementNS(SVG_NS, 'path');
  links.append(path);

  const ann = {
    id: ++annSeq, x, y, marker, card: note, path, body: note.querySelector('.body'),
    sessionId: null, lastText: '', highlights: [], hlEls: [], hlShown: false,
  };
  state.annotations.add(ann);
  placeNote(ann);

  // Hovering a note darkens its highlights so you can see which answer they belong to
  note.addEventListener('mouseenter', () => ann.hlEls.forEach((h) => h.classList.add('focus')));
  note.addEventListener('mouseleave', () => ann.hlEls.forEach((h) => h.classList.remove('focus')));
  note.querySelector('.mark-toggle').addEventListener('click', () => {
    if (ann.hlShown) hideHighlights(ann); else showHighlights(ann);
  });
  note.querySelector('.refind').addEventListener('click', () => refind(ann));

  note.querySelector('.close').addEventListener('click', () => removeAnnotation(ann));
  note.querySelector('.copy').addEventListener('click', (e) => {
    if (!ann.lastText) return;
    api.copy(ann.lastText);
    const b = e.currentTarget;
    b.textContent = T('ov.copied');
    setTimeout(() => { b.textContent = T('ov.copy'); }, 1400);
  });
  note.querySelector('.speak').addEventListener('click', () => {
    if (speakingAnn === ann) { stopSpeaking(); return; }
    if (ann.lastText) speak(ann, ann.lastText);
  });

  note.querySelector('.head').addEventListener('mousedown', (e) => {
    if (e.target.closest('button')) return;
    const r = rectOf(note);
    const p = toStage(e.clientX, e.clientY);
    state.dragging = { ann, dx: p.x - r.left, dy: p.y - r.top };
    note.classList.add('dragging');
    // While dragging, widen the window so the note can go anywhere
    useFullScreen();
  });

  const form = note.querySelector('.follow');
  const input = form.querySelector('input');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (!q || input.disabled) return;
    input.value = '';
    input.disabled = true;
    const you = el('div', 'you');
    you.textContent = q;
    ann.body.append(you);
    const turn = startTurn(ann);
    const res = await api.followUp({ sessionId: ann.sessionId, question: q, reqId: turn.reqId });
    finishTurn(ann, turn, res);
  });

  return ann;
}

// Draw a line up and to the right from the point and place the note at its end; flip left if there is no room
function placeNote(ann) {
  const note = ann.card;
  const w = note.offsetWidth;
  let left = ann.x + 42;
  let flip = false;
  if (left + w > SCREEN.w - 12) { left = ann.x - 42 - w; flip = true; }
  left = clamp(left, 12, SCREEN.w - w - 12);
  const top = clamp(ann.y - 64, 12, SCREEN.h - 80);
  note.style.left = `${left}px`;
  note.style.top = `${top}px`;
  note.classList.toggle('flip', flip);
  updateLink(ann);
}

function keepInView(card) {
  const r = rectOf(card);
  if (r.bottom > SCREEN.h - 12) {
    card.style.top = `${Math.max(12, SCREEN.h - 12 - r.height)}px`;
    return true;
  }
  return false;
}

// ---------- Streaming the answer ----------
function startTurn(ann) {
  const div = el('div', 'answer');
  ann.body.append(div);
  const turn = {
    reqId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    ann, el: div, target: '', shown: 0, done: false, error: null,
  };
  streams.set(turn.reqId, turn);
  ann.turn = turn;
  renderTurn(turn);
  tick();
  return turn;
}

api.onStream(({ reqId, delta, reset, status }) => {
  const turn = streams.get(reqId);
  if (!turn || turn.done) return;
  if (status) turn.status = status;
  if (reset) { turn.target = ''; turn.shown = 0; }
  if (delta) turn.target += delta;
  tick();
});

function finishTurn(ann, turn, res) {
  streams.delete(turn.reqId);
  if (!state.annotations.has(ann)) return; // closed while waiting
  if (res && !res.error) {
    turn.target = res.text || '';
    turn.shown = Math.min(turn.shown, turn.target.length);
    ann.lastText = res.text || '';
    if (res.sessionId) ann.sessionId = res.sessionId;
    if (state.autoSpeak && ann.lastText) speak(ann, ann.lastText);
    if (state.highlight && res.highlights && res.highlights.length) {
      ann.highlights = res.highlights;
      setBar(ann, '');
      showHighlights(ann);
    }
  } else {
    turn.error = (res && res.error) || T('ov.unknownError');
    turn.needLogin = res && res.needLogin;
  }
  turn.done = true;
  tick();
}

const CARET = '\u0000';
function renderTurn(turn) {
  const { el: div } = turn;
  if (turn.error) {
    div.innerHTML = '';
    const e = el('div', 'error');
    e.textContent = turn.error;
    div.append(e);
    if (turn.needLogin) {
      const b = el('button', 'relogin interactive');
      b.textContent = turn.reloginOpened ? T('ov.reloginOpened') : T('ov.relogin');
      b.disabled = !!turn.reloginOpened;
      b.addEventListener('click', async () => {
        await api.relogin(turn.needLogin);
        turn.reloginOpened = true;
        renderTurn(turn);
      });
      div.append(b);
    }
    return;
  }
  const streaming = !turn.done || turn.shown < turn.target.length;
  if (!turn.target && streaming) {
    div.innerHTML = '<div class="wait"><span class="msg"></span><span class="caret"></span></div>';
    div.querySelector('.msg').textContent = turn.status || T('status.reading');
    return;
  }
  let visible = turn.target.slice(0, turn.shown);
  const tag = visible.indexOf('<<'); // the trailing <<source: …>> tag is for highlighting, so hide it
  if (tag >= 0) visible = visible.slice(0, tag).replace(/\s+$/, '');
  const text = visible + (streaming ? CARET : '');
  div.innerHTML = md(text).replace(CARET, '<span class="caret"></span>');
}

let ticking = false;
function tick() {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(step);
}
function step() {
  ticking = false;
  let more = false;
  for (const ann of state.annotations) {
    const turn = ann.turn;
    if (!turn || turn.finished) continue;
    const remaining = turn.target.length - turn.shown;
    if (remaining > 0) {
      // Catch up fast when far behind, one character at a time when close
      turn.shown += Math.max(1, Math.ceil(remaining / 14));
      more = true;
    }
    renderTurn(turn);
    const atBottom = ann.body.scrollHeight - ann.body.scrollTop - ann.body.clientHeight < 40;
    if (atBottom) ann.body.scrollTop = ann.body.scrollHeight;
    if (keepInView(ann.card)) scheduleRegion();
    updateLink(ann);
    if (turn.done && turn.shown >= turn.target.length) {
      turn.finished = true;
      ann.card.querySelector('.follow input').disabled = !ann.sessionId;
    }
  }
  if (more) tick();
}

// Connect the point to the note's header underline with a bent line
function updateLink(ann) {
  const r = rectOf(ann.card);
  const head = rectOf(ann.card.querySelector('.head'));
  const flip = ann.card.classList.contains('flip');
  const ax = flip ? r.right - 14 : r.left + 14; // step in by the padding to meet the underline
  const ay = head.bottom;
  const knee = ax + (flip ? 14 : -14);
  ann.path.setAttribute('d', `M ${ann.x} ${ann.y} L ${knee} ${ay} L ${ax} ${ay}`);
}

// ---------- Highlights ----------
function showHighlights(ann) {
  clearHighlightEls(ann);
  ann.highlights.forEach((h, i) => {
    const d = el('div', 'hl');
    d.style.left = `${h.x - 3}px`;
    d.style.top = `${h.y - 2}px`;
    d.style.width = `${h.w + 6}px`;
    d.style.height = `${h.h + 4}px`;
    d.style.animationDelay = `${i * 90}ms`;
    marks.append(d);
    ann.hlEls.push(d);
  });
  ann.hlShown = ann.highlights.length > 0;
  const t = ann.card.querySelector('.mark-toggle');
  t.hidden = !ann.highlights.length;
  t.textContent = T('ov.highlightOff');
  scheduleRegion();
  setTimeout(() => watchHighlights(ann), 600);
}

function hideHighlights(ann) {
  clearHighlightEls(ann);
  ann.hlShown = false;
  api.unwatchHighlights(ann.id);
  const t = ann.card.querySelector('.mark-toggle');
  t.textContent = T('ov.highlight');
  scheduleRegion();
}

function clearHighlightEls(ann) {
  ann.hlEls.forEach((d) => d.remove());
  ann.hlEls = [];
}

// Ask the main process to watch the highlight areas that do not overlap notes for screen changes
function watchHighlights(ann) {
  if (!ann.hlShown || !state.annotations.has(ann)) return;
  const notes = [...state.annotations].map((a) => {
    const r = rectOf(a.card);
    return { l: r.left - 8, t: r.top - 8, r: r.right + 8, b: r.top + Math.max(r.height, SCREEN.h * 0.64 + 40) };
  });
  const rects = ann.highlights.filter((h) => !notes.some((n) => h.x < n.r && h.x + h.w > n.l && h.y < n.b && h.y + h.h > n.t));
  api.watchHighlights(ann.id, rects.map((h) => ({ x: h.x, y: h.y, w: h.w, h: h.h })));
}

function setBar(ann, msg) {
  const bar = ann.card.querySelector('.hlbar');
  bar.hidden = !msg;
  bar.querySelector('.hlmsg').textContent = msg;
}

api.onHighlightsStale(({ annId }) => {
  const ann = [...state.annotations].find((a) => a.id === annId);
  if (!ann || !ann.hlShown) return;
  clearHighlightEls(ann);
  ann.hlShown = false;
  ann.card.querySelector('.mark-toggle').hidden = true;
  setBar(ann, T('ov.stale'));
  scheduleRegion();
});

// Find the same sentences on the current screen by text and highlight them again (no new AI call)
async function refind(ann) {
  const btn = ann.card.querySelector('.refind');
  if (btn.disabled) return;
  btn.disabled = true;
  btn.textContent = T('ov.finding');
  const found = await api.refindHighlights(ann.highlights.map((h) => h.text));
  btn.disabled = false;
  btn.textContent = T('ov.refind');
  if (!state.annotations.has(ann)) return;
  if (found.length) {
    ann.highlights = found;
    setBar(ann, '');
    showHighlights(ann);
  } else {
    setBar(ann, T('ov.notFound'));
  }
}

function removeAnnotation(ann) {
  if (speakingAnn === ann) stopSpeaking();
  clearHighlightEls(ann);
  api.unwatchHighlights(ann.id);
  ann.card.remove();
  ann.marker.remove();
  ann.path.remove();
  state.annotations.delete(ann);
  setInteractive(false);
  scheduleRegion();
}

function clearAll() {
  cancelComposer();
  for (const ann of [...state.annotations]) removeAnnotation(ann);
  endPicking();
}

// ---------- Keyboard ----------
window.addEventListener('keydown', (e) => {
  const c = state.composer;
  // With the + menu open, a number key sends that action right away
  if (c && c.radial && /^[1-9]$/.test(e.key)) {
    const p = state.presets[Number(e.key) - 1];
    if (p) { e.preventDefault(); submit(p.id, c.input.value.trim()); }
    return;
  }
  if (e.key !== 'Escape') return;
  if (c && c.card.querySelector('.slash.on')) { c.input.value = ''; renderSlash(); return; }
  if (c && c.radial) { toggleRadial(); return; }
  if (c || state.picking) { cancelComposer(); endPicking(); }
});

api.onClear(clearAll);
api.onToast(toast);
