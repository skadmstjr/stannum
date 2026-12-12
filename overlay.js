// Stannum — 오버레이 화면
//
// 좌표계: 모든 주석은 "모니터 기준 좌표(stage 좌표)"로 배치한다.
// 지점을 고를 때만 창이 모니터 전체를 덮고, 그 뒤에는 주석이 있는 영역만큼 창을 줄인다.
// 창이 화면 전체를 덮고 있으면 크롬 같은 브라우저가 자기 창이 가려졌다고 보고
// 화면 갱신(영상 재생 등)을 멈추기 때문이다. 창이 줄어든 만큼 #stage를 반대로 밀어서
// 주석은 원래 자리에 그대로 보이게 한다.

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
const OFF = { x: 0, y: 0 }; // 지금 창이 모니터의 어디서부터 시작하는지
let region = null;          // null이면 창이 모니터 전체(또는 숨김)

function applyOffset() {
  stage.style.left = `${-OFF.x}px`;
  stage.style.top = `${-OFF.y}px`;
  stage.style.width = `${SCREEN.w}px`;
  stage.style.height = `${SCREEN.h}px`;
}
applyOffset();

// 화면 좌표 ↔ stage 좌표
const toStage = (cx, cy) => ({ x: cx + OFF.x, y: cy + OFF.y });
function rectOf(node) {
  const r = node.getBoundingClientRect();
  return { left: r.left + OFF.x, top: r.top + OFF.y, right: r.right + OFF.x, bottom: r.bottom + OFF.y, width: r.width, height: r.height };
}

// ---------- 창 크기 조절 ----------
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

// 주석들이 차지하는 영역만 덮도록 창을 줄인다. 답이 길어져도 창을 계속 바꾸지 않게 최대 높이만큼 미리 잡아 둔다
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

// ---------- 클릭 통과 제어 ----------
// 주석이 없는 곳은 클릭이 아래 앱으로 그대로 지나가고, 주석 위에서만 마우스를 받는다
let ignoring = true;
api.setIgnore(true); // 새로고침된 직후에도 메인 프로세스와 상태를 맞춘다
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

// 파일을 창에 떨어뜨렸을 때 그 파일을 열어 버리지 않도록 막는다
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());

// ---------- 유틸 ----------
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

// 가리킨 지점 옆에 붙이되, 화면 밖으로 나가면 반대쪽으로 넘긴다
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

// + 메뉴 원 안에 넣는 선 아이콘 (24×24, 선 굵기는 CSS에서 통일)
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


// ---------- 마크다운(최소) ----------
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

// 소리로 읽을 때는 마크다운 기호를 뺀다
function plain(src) {
  return String(src)
    .replace(/```[\s\S]*?```/g, ' 코드 생략. ')
    .replace(/[`*#>]/g, '')
    .replace(/^\s*[-•]\s+/gm, '')
    .replace(/\s+\n/g, '\n');
}

// ---------- 소리로 읽기 ----------
let speakingAnn = null;
function speak(ann, text) {
  stopSpeaking();
  const u = new SpeechSynthesisUtterance(plain(text));
  const voices = speechSynthesis.getVoices();
  const ko = voices.find((v) => /^ko/i.test(v.lang));
  if (ko && /[가-힣]/.test(text)) u.voice = ko;
  u.lang = ko && /[가-힣]/.test(text) ? ko.lang : (u.lang || 'ko-KR');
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
  if (b) b.textContent = on ? '멈춤' : '듣기';
}

// ---------- 지점 고르기 ----------
api.onPickMode(({ presets, font, screen, autoSpeak, highlight, askScope, agent, agents }) => {
  state.presets = presets || [];
  state.agents = (agents || []).filter((a) => a.installed);
  if (!state.agents.length) state.agents = agents || [];
  state.agent = agent || 'claude';
  state.askScope = askScope === 'screen' ? 'screen' : 'around';
  state.autoSpeak = !!autoSpeak;
  state.highlight = highlight !== false;
  if (font) document.documentElement.dataset.font = font;
  if (screen) { SCREEN.w = screen.w; SCREEN.h = screen.h; }
  // 메인이 창을 모니터 전체로 펼쳐 둔 상태다
  region = null;
  OFF.x = 0; OFF.y = 0;
  applyOffset();
  cancelComposer();
  state.picking = true;
  ignoring = false; // 메인에서 이미 마우스를 받도록 바꿔 둠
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
    + '<input class="q" type="text" maxlength="2000" placeholder="질문하거나 /로 빠른 기능을 고르세요">'
    + '<button class="tool scope" title="직접 쓴 질문을 보낼 때 클릭한 주변만 보낼지, 화면 전체를 보낼지 고릅니다. 빠른 기능은 각 기능의 범위를 따릅니다."></button>'
    + '<button class="tool agent" title="이번 질문을 받을 AI입니다. 누를 때마다 설치된 AI로 바뀝니다."></button>'
    + '<button class="tool attach" title="파일을 함께 보냅니다. 파일을 여기로 끌어다 놓아도 됩니다.">파일</button>'
    + '<button class="tool voice" title="윈도우 음성 입력(Win+H)으로 말해서 입력합니다">음성</button>'
    + '<button class="plus" title="빠른 기능">+</button></div>'
    + '<div class="files"></div><div class="slash"></div>';
  root.append(card);
  positionNear(card, x, y);

  const input = card.querySelector('.q');
  const c = { x, y, marker, card, input, radial: null, files: keepFiles, slashIndex: 0, scope: state.askScope || 'around' };
  state.composer = c;
  renderFiles();

  // 범위 버튼: 누를 때마다 주변 ↔ 화면 전체
  const scopeBtn = card.querySelector('.scope');
  const paintScope = () => {
    scopeBtn.textContent = c.scope === 'screen' ? '화면 전체' : '주변만';
    scopeBtn.classList.toggle('on', c.scope === 'screen');
  };
  paintScope();
  scopeBtn.addEventListener('click', () => {
    c.scope = c.scope === 'screen' ? 'around' : 'screen';
    paintScope();
    input.focus();
  });

  // AI 버튼: 누를 때마다 설치된 AI 사이에서 바뀐다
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

// ---------- 첨부 파일 ----------
const MAX_FILES = 5;
function addFiles(paths) {
  const c = state.composer;
  if (!c || !paths || !paths.length) return;
  for (const p of paths) {
    if (!c.files.includes(p)) c.files.push(p);
  }
  if (c.files.length > MAX_FILES) {
    c.files = c.files.slice(0, MAX_FILES);
    toast(`파일은 ${MAX_FILES}개까지 보낼 수 있습니다.`);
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
    chip.title = '누르면 첨부에서 뺍니다';
    chip.addEventListener('click', () => {
      c.files = c.files.filter((f) => f !== p);
      renderFiles();
      c.input.focus();
    });
    box.append(chip);
  }
}

// ---------- 슬래시 명령 ----------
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
    name.textContent = p.symbol ? `/${p.name} · ${p.symbol}` : `/${p.name}`;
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

// 입력칸 내용으로 보내기: "/번역 좀 더 자연스럽게" → 번역 기능 + 추가 요청
function submitFromInput() {
  const c = state.composer;
  const v = c.input.value.trim();
  const m = v.match(/^\/(\S+)\s*([\s\S]*)$/);
  if (m) {
    const key = m[1].toLowerCase();
    const preset = state.presets.find((p) => p.name.toLowerCase() === key || (p.symbol || '').toLowerCase() === key);
    if (!preset) { toast(`/${m[1]} 기능이 없습니다. +를 눌러 기능 목록을 확인하세요.`); return; }
    submit(preset.id, m[2].trim());
    return;
  }
  submit(null, v);
}

// ---------- + 메뉴 ----------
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
    : [{ id: '__settings', name: '설정', symbol: 'Settings', icon: 'settings' }];
  const n = items.length;
  // 칸끼리 겹치지 않게 호를 따라 70px 간격을 두고, 개수가 많으면 반지름을 키운다
  const GAP = 62;
  const R = Math.max(96, (GAP * (n - 1)) / Math.PI);
  const spread = n === 1 ? 0 : ((GAP * (n - 1)) / R) * (180 / Math.PI); // 펼칠 각도(도)

  // 오른쪽 공간이 없으면 아래, 아래도 없으면 위로 펼친다
  let base = 0;
  if (cx + R + 34 > SCREEN.w) base = cy + R + 34 < SCREEN.h ? 90 : -90;

  const wrap = el('div');
  items.forEach((p, i) => {
    const a = n === 1 ? 0 : -spread / 2 + (spread * i) / (n - 1);
    const rad = ((base + a) * Math.PI) / 180;
    // 원 안에는 아이콘, 왼쪽 위 작은 숫자는 누르면 바로 실행되는 키, 마우스를 올리면 아래에 이름이 뜬다
    const b = el('button', 'petal interactive');
    if (Math.cos(rad) < -0.3) b.classList.add('left'); // 왼쪽으로 펼쳐진 원은 이름표도 왼쪽에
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
    b.setAttribute('aria-label', `${label} (${p.name})`);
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

// ---------- 질문 보내기 ----------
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

  const fileNote = files.length ? `파일 ${files.length}개` : '';
  const agentLabel = state.agents.length > 1 ? ((state.agents.find((a) => a.id === agent) || {}).label || '') : '';
  const title = [agentLabel, question, fileNote].filter(Boolean).join(' · ');
  const ann = createNote(x, y, marker, preset ? preset.name : '질문', title);
  endPicking();
  const turn = startTurn(ann);
  const res = await api.ask({ x, y, presetId: presetId || null, question, files, scope, agent, reqId: turn.reqId });
  finishTurn(ann, turn, res);
}

function createNote(x, y, marker, tag, title) {
  const note = el('div', 'note interactive');
  note.innerHTML = '<div class="head"><span class="tag"></span><span class="title"></span>'
    + '<span class="acts"><button class="mark-toggle" hidden>형광펜</button><button class="speak">듣기</button><button class="copy">복사</button><button class="close">닫기</button></span></div>'
    + '<div class="body"></div>'
    + '<div class="hlbar" hidden><span class="hlmsg"></span><button class="refind">다시 찾기</button></div>'
    + '<form class="follow"><input type="text" maxlength="2000" placeholder="이어서 질문하세요" disabled></form>';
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

  // 주석에 마우스를 올리면 그 주석의 형광펜이 진해져서 어느 답의 근거인지 보인다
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
    b.textContent = '복사됨';
    setTimeout(() => { b.textContent = '복사'; }, 1400);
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
    // 옮기는 동안에는 화면 어디로든 끌 수 있게 창을 잠시 넓힌다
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

// 가리킨 지점에서 오른쪽 위로 선을 뻗고 그 끝에 주석을 단다. 자리가 없으면 왼쪽으로 넘긴다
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

// ---------- 답이 흘러나오게 보여 주기 ----------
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
  if (!state.annotations.has(ann)) return; // 기다리는 사이 닫은 경우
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
    turn.error = (res && res.error) || '알 수 없는 오류가 발생했습니다.';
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
    return;
  }
  const streaming = !turn.done || turn.shown < turn.target.length;
  if (!turn.target && streaming) {
    div.innerHTML = '<div class="wait"><span class="msg"></span><span class="caret"></span></div>';
    div.querySelector('.msg').textContent = turn.status || '화면을 읽고 있습니다';
    return;
  }
  let visible = turn.target.slice(0, turn.shown);
  const tag = visible.indexOf('<<'); // 답 끝의 <<근거: …>>는 형광펜용이라 화면에 보이지 않게 한다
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
      // 밀린 글자가 많으면 빨리, 적으면 한 글자씩 — 받은 만큼 좌르륵 따라잡는다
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

// 지점에서 주석 머리글 밑줄까지 꺾인 선으로 잇는다
function updateLink(ann) {
  const r = rectOf(ann.card);
  const head = rectOf(ann.card.querySelector('.head'));
  const flip = ann.card.classList.contains('flip');
  const ax = flip ? r.right - 14 : r.left + 14; // 안쪽 여백만큼 들어가서 밑줄 시작점에 닿게 한다
  const ay = head.bottom;
  const knee = ax + (flip ? 14 : -14);
  ann.path.setAttribute('d', `M ${ann.x} ${ann.y} L ${knee} ${ay} L ${ax} ${ay}`);
}

// ---------- 형광펜 ----------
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
  t.textContent = '형광펜 끄기';
  scheduleRegion();
  setTimeout(() => watchHighlights(ann), 600);
}

function hideHighlights(ann) {
  clearHighlightEls(ann);
  ann.hlShown = false;
  api.unwatchHighlights(ann.id);
  const t = ann.card.querySelector('.mark-toggle');
  t.textContent = '형광펜';
  scheduleRegion();
}

function clearHighlightEls(ann) {
  ann.hlEls.forEach((d) => d.remove());
  ann.hlEls = [];
}

// 주석과 겹치지 않는 형광펜 영역만 골라서, 그 아래 화면이 바뀌는지 메인에게 지켜봐 달라고 한다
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
  setBar(ann, '화면이 바뀌어서 형광펜을 숨겼습니다.');
  scheduleRegion();
});

// 같은 문장을 지금 화면에서 글자로 다시 찾아 칠한다 (AI를 다시 부르지 않는다)
async function refind(ann) {
  const btn = ann.card.querySelector('.refind');
  if (btn.disabled) return;
  btn.disabled = true;
  btn.textContent = '찾는 중';
  const found = await api.refindHighlights(ann.highlights.map((h) => h.text));
  btn.disabled = false;
  btn.textContent = '다시 찾기';
  if (!state.annotations.has(ann)) return;
  if (found.length) {
    ann.highlights = found;
    setBar(ann, '');
    showHighlights(ann);
  } else {
    setBar(ann, '지금 화면에서 그 문장을 찾지 못했습니다.');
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

// ---------- 키보드 ----------
window.addEventListener('keydown', (e) => {
  const c = state.composer;
  // + 메뉴가 펼쳐져 있을 때 숫자 키를 누르면 그 칸의 기능을 바로 보낸다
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
