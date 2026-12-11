// 주석 — 오버레이 화면
const api = window.stannum;
const root = document.getElementById('root');
const dim = document.getElementById('dim');
const hint = document.getElementById('hint');
const toastEl = document.getElementById('toast');
const links = document.getElementById('links');
const SVG_NS = 'http://www.w3.org/2000/svg';

const state = {
  picking: false,
  composer: null,   // { x, y, marker, card, input, radial }
  presets: [],
  dragging: null,   // { ann, dx, dy }
  annotations: new Set(),
};

// ---------- 클릭 통과 제어 ----------
// 주석이 없는 곳은 클릭이 아래 앱으로 그대로 지나가고, 말풍선 위에서만 오버레이가 마우스를 받는다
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
    ann.card.style.left = `${e.clientX - dx}px`;
    ann.card.style.top = `${e.clientY - dy}px`;
    updateLink(ann);
    return;
  }
  if (state.picking || state.composer) return;
  const el = document.elementFromPoint(e.clientX, e.clientY);
  setInteractive(!!(el && el.closest('.interactive')));
});

window.addEventListener('mouseup', () => {
  if (state.dragging) state.dragging.ann.card.classList.remove('dragging');
  state.dragging = null;
});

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
  if (left + w > innerWidth - 8) left = x - 18 - w;
  left = clamp(left, 8, innerWidth - w - 8);
  const top = clamp(y - 22, 8, innerHeight - h - 8);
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

// ---------- 지점 고르기 ----------
api.onPickMode(({ presets, font }) => {
  state.presets = presets || [];
  if (font) document.documentElement.dataset.font = font;
  cancelComposer();
  state.picking = true;
  ignoring = false; // 메인에서 이미 마우스를 받도록 바꿔 둠
  dim.classList.add('on');
  hint.classList.add('on');
});

dim.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  placeComposer(e.clientX, e.clientY);
});

function placeComposer(x, y) {
  cancelComposer();
  state.picking = false;
  hint.classList.remove('on');

  const marker = makeMarker(x, y);
  const card = el('div', 'composer interactive');
  card.innerHTML = '<span class="sym">※</span>'
    + '<input class="q" type="text" maxlength="2000" placeholder="이 부분에 대해 질문하세요">'
    + '<button class="plus" title="빠른 기능">+</button>';
  root.append(card);
  positionNear(card, x, y);

  const input = card.querySelector('.q');
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit(null); }
  });
  card.querySelector('.plus').addEventListener('click', toggleRadial);

  state.composer = { x, y, marker, card, input, radial: null };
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

  const r = plus.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  const items = state.presets.length
    ? state.presets
    : [{ id: '__settings', name: '설정' }];
  const n = items.length;
  // 원끼리 겹치지 않게 호를 따라 60px 간격을 두고, 개수가 많으면 반지름을 키운다
  const R = Math.max(90, (60 * (n - 1)) / Math.PI);
  const spread = n === 1 ? 0 : ((60 * (n - 1)) / R) * (180 / Math.PI); // 펼칠 각도(도)

  // 오른쪽 공간이 없으면 아래, 아래도 없으면 위로 펼친다
  let base = 0;
  if (cx + R + 34 > innerWidth) base = cy + R + 34 < innerHeight ? 90 : -90;

  const wrap = el('div');
  items.forEach((p, i) => {
    const a = n === 1 ? 0 : -spread / 2 + (spread * i) / (n - 1);
    const rad = ((base + a) * Math.PI) / 180;
    const b = el('button', 'petal interactive');
    b.textContent = p.name;
    b.style.left = `${cx + R * Math.cos(rad)}px`;
    b.style.top = `${cy + R * Math.sin(rad)}px`;
    b.style.animationDelay = `${i * 22}ms`;
    b.addEventListener('click', () => {
      if (p.id === '__settings') { cancelComposer(); endPicking(); api.openSettings(); return; }
      submit(p.id);
    });
    wrap.append(b);
  });
  root.append(wrap);
  c.radial = wrap;
  plus.classList.add('open');
}

// ---------- 질문 보내기 ----------
const streams = new Map(); // reqId → turn

async function submit(presetId) {
  const c = state.composer;
  if (!c) return;
  const question = c.input.value.trim();
  if (!presetId && !question) return;

  const preset = state.presets.find((p) => p.id === presetId);
  const { x, y, marker } = c;

  c.card.remove();
  if (c.radial) c.radial.remove();
  state.composer = null;
  endPicking();

  const ann = createNote(x, y, marker, preset ? preset.name : '질문', question);
  const turn = startTurn(ann);
  const res = await api.ask({ x, y, presetId: presetId || null, question, reqId: turn.reqId });
  finishTurn(ann, turn, res);
}

function createNote(x, y, marker, tag, title) {
  const note = el('div', 'note interactive');
  note.innerHTML = '<div class="head"><span class="tag"></span><span class="title"></span>'
    + '<span class="acts"><button class="copy">복사</button><button class="close">닫기</button></span></div>'
    + '<div class="body"></div>'
    + '<form class="follow"><input type="text" maxlength="2000" placeholder="이어서 질문하세요" disabled></form>';
  note.querySelector('.tag').textContent = `※ ${tag}`;
  note.querySelector('.title').textContent = title;
  root.append(note);

  const path = document.createElementNS(SVG_NS, 'path');
  links.append(path);

  const ann = { x, y, marker, card: note, path, body: note.querySelector('.body'), sessionId: null, lastText: '' };
  state.annotations.add(ann);
  placeNote(ann);

  note.querySelector('.close').addEventListener('click', () => removeAnnotation(ann));
  note.querySelector('.copy').addEventListener('click', () => {
    if (!ann.lastText) return;
    api.copy(ann.lastText);
    toast('답변을 복사했습니다.');
  });

  note.querySelector('.head').addEventListener('mousedown', (e) => {
    if (e.target.closest('button')) return;
    const r = note.getBoundingClientRect();
    state.dragging = { ann, dx: e.clientX - r.left, dy: e.clientY - r.top };
    note.classList.add('dragging');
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
  if (left + w > innerWidth - 12) { left = ann.x - 42 - w; flip = true; }
  left = clamp(left, 12, innerWidth - w - 12);
  const top = clamp(ann.y - 64, 12, innerHeight - 80);
  note.style.left = `${left}px`;
  note.style.top = `${top}px`;
  note.classList.toggle('flip', flip);
  updateLink(ann);
}

function keepInView(card) {
  const r = card.getBoundingClientRect();
  if (r.bottom > innerHeight - 12) card.style.top = `${Math.max(12, innerHeight - 12 - r.height)}px`;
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

api.onStream(({ reqId, delta, reset }) => {
  const turn = streams.get(reqId);
  if (!turn || turn.done) return;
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
    div.innerHTML = '<div class="wait">화면을 읽고 있습니다<span class="caret"></span></div>';
    return;
  }
  const text = turn.target.slice(0, turn.shown) + (streaming ? CARET : '');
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
    keepInView(ann.card);
    updateLink(ann);
    if (turn.done && turn.shown >= turn.target.length) {
      turn.finished = true;
      ann.card.querySelector('.follow input').disabled = !ann.sessionId;
    } else if (!turn.done) {
      more = more || remaining > 0;
    }
  }
  if (more) tick();
}

// 지점에서 주석 머리글 밑줄까지 꺾인 선으로 잇는다
function updateLink(ann) {
  const r = ann.card.getBoundingClientRect();
  const head = ann.card.querySelector('.head').getBoundingClientRect();
  const flip = ann.card.classList.contains('flip');
  const ax = flip ? r.right - 14 : r.left + 14; // 안쪽 여백만큼 들어가서 밑줄 시작점에 닿게 한다
  const ay = head.bottom;
  const knee = ax + (flip ? 14 : -14);
  ann.path.setAttribute('d', `M ${ann.x} ${ann.y} L ${knee} ${ay} L ${ax} ${ay}`);
}

function removeAnnotation(ann) {
  ann.card.remove();
  ann.marker.remove();
  ann.path.remove();
  state.annotations.delete(ann);
  setInteractive(false);
}

function clearAll() {
  cancelComposer();
  for (const ann of [...state.annotations]) removeAnnotation(ann);
  endPicking();
}

// ---------- 키보드 ----------
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const c = state.composer;
  if (c && c.radial) { toggleRadial(); return; }
  if (c || state.picking) { cancelComposer(); endPicking(); }
});

api.onClear(clearAll);
api.onToast(toast);
