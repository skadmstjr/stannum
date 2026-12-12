// 주석 — 설정 화면
const api = window.stannum;
const $ = (id) => document.getElementById(id);
const list = $('presets');
const rowTpl = $('preset-row');
let defaults = null;

function addRow(p = { id: '', name: '', symbol: '', icon: 'question', scope: 'around', prompt: '' }) {
  const row = rowTpl.content.firstElementChild.cloneNode(true);
  row.dataset.id = p.id || `p${Date.now()}${Math.floor(Math.random() * 1000)}`;
  row.querySelector('.name').value = p.name;
  row.querySelector('.symbol').value = p.symbol || '';
  row.querySelector('.icon').value = p.icon || '';
  row.querySelector('.scope').value = p.scope;
  row.querySelector('.prompt').value = p.prompt;
  row.querySelector('.up').addEventListener('click', () => {
    if (row.previousElementSibling) list.insertBefore(row, row.previousElementSibling);
  });
  row.querySelector('.down').addEventListener('click', () => {
    if (row.nextElementSibling) list.insertBefore(row.nextElementSibling, row);
  });
  row.querySelector('.del').addEventListener('click', () => row.remove());
  list.append(row);
  return row;
}

function fill(c) {
  $('hotkey').value = c.hotkey;
  $('font').value = c.font || 'orbit';
  $('autoSpeak').checked = !!c.autoSpeak;
  $('highlight').checked = c.highlight !== false;
  $('webSearch').checked = c.webSearch !== false;
  $('askScope').value = c.askScope === 'screen' ? 'screen' : 'around';
  agentState = {
    agent: c.agent || 'claude',
    models: { ...(c.models || {}) },
    paths: { ...(c.paths || {}) },
  };
  renderAgents();
  $('aw').value = c.aroundSize.width;
  $('ah').value = c.aroundSize.height;
  list.innerHTML = '';
  c.presets.forEach(addRow);
}

function collect() {
  return {
    hotkey: $('hotkey').value,
    font: $('font').value,
    autoSpeak: $('autoSpeak').checked,
    highlight: $('highlight').checked,
    webSearch: $('webSearch').checked,
    askScope: $('askScope').value,
    agent: agentState.agent,
    models: (saveAgentFields(), agentState.models),
    paths: agentState.paths,
    aroundSize: { width: Number($('aw').value), height: Number($('ah').value) },
    presets: [...list.children].map((row) => ({
      id: row.dataset.id,
      name: row.querySelector('.name').value,
      symbol: row.querySelector('.symbol').value,
      icon: row.querySelector('.icon').value,
      scope: row.querySelector('.scope').value,
      prompt: row.querySelector('.prompt').value,
    })),
  };
}

function setStatus(msg, isError = false) {
  const s = $('status');
  s.textContent = msg;
  s.classList.toggle('error', isError);
}

// 단축키 입력: 실제로 누른 키 조합을 Electron 형식으로 기록한다
const KEY_NAMES = {
  ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  Escape: 'Esc', Enter: 'Enter', Tab: 'Tab', Backspace: 'Backspace', Delete: 'Delete',
  Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Insert: 'Insert',
  '`': '`', '-': '-', '=': '=', '[': '[', ']': ']', ';': ';', "'": "'", ',': ',', '.': '.', '/': '/', '\\': '\\',
};
$('hotkey').addEventListener('keydown', (e) => {
  e.preventDefault();
  if (['Control', 'Alt', 'Shift', 'Meta', 'Process', 'HangulMode', 'HanjaMode'].includes(e.key)) return;
  const mods = [];
  if (e.ctrlKey) mods.push('Ctrl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (e.metaKey) mods.push('Super');
  let key;
  if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
  else if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
  else if (/^F\d{1,2}$/.test(e.key)) key = e.key;
  else key = KEY_NAMES[e.key];
  if (!key) return;
  if (!mods.some((m) => m !== 'Shift') && !/^F\d/.test(key)) {
    setStatus('Ctrl이나 Alt를 함께 눌러야 다른 프로그램과 겹치지 않습니다.', true);
    return;
  }
  e.target.value = [...mods, key].join('+');
  setStatus('');
});

// 앱을 껐다 켜기 전 버전에는 끄기 기능이 없으므로 버튼을 숨긴다
if (typeof api.quit === 'function') $('quit').addEventListener('click', () => api.quit());
else $('quit').hidden = true;

$('add').addEventListener('click', () => addRow().querySelector('.name').focus());

$('reset').addEventListener('click', () => {
  if (!defaults) return;
  list.innerHTML = '';
  defaults.presets.forEach(addRow);
  setStatus('기본 기능으로 바꿨습니다. 저장을 눌러야 적용됩니다.');
});

$('save').addEventListener('click', async () => {
  const res = await api.saveConfig(collect());
  if (res.ok) {
    fill(res.config);
    setStatus('저장했습니다.');
  } else {
    setStatus(res.error, true);
  }
});

// ---------- AI 고르기 ----------
let agentMeta = {};
let agentState = { agent: 'claude', models: {}, paths: {} };

function saveAgentFields() {
  const id = agentState.agent;
  const sel = $('modelSel').value;
  agentState.models[id] = sel === '__custom' ? $('modelCustom').value.trim() : sel;
  agentState.paths[id] = $('agentPath').value.trim();
}

function renderAgents() {
  const box = $('agents');
  box.innerHTML = '';
  for (const [id, a] of Object.entries(agentMeta)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `agent${id === agentState.agent ? ' sel' : ''}`;
    b.innerHTML = '<span class="nm"></span><span class="st"></span>';
    b.querySelector('.nm').textContent = a.label;
    b.querySelector('.st').textContent = a.installed ? a.product : `${a.product} 설치 안 됨`;
    b.addEventListener('click', () => {
      saveAgentFields();
      agentState.agent = id;
      renderAgents();
    });
    box.append(b);
  }
  const a = agentMeta[agentState.agent];
  if (!a) return;
  $('agentHelp').textContent = a.installed
    ? '질문을 받을 AI를 고르세요. 입력 바에서 질문마다 바꿀 수도 있습니다.'
    : `${a.product}가 설치되어 있지 않습니다. README의 설치 방법을 확인하세요.`;
  // 모델 목록: 도구마다 다르다. 목록에 없는 모델은 '기타'로 직접 입력
  const sel = $('modelSel');
  sel.innerHTML = '';
  for (const [v, label] of a.models) {
    const o = document.createElement('option');
    o.value = v; o.textContent = label;
    sel.append(o);
  }
  const other = document.createElement('option');
  other.value = '__custom'; other.textContent = '기타 (직접 입력)';
  sel.append(other);
  const cur = agentState.models[agentState.agent] || '';
  const known = a.models.some(([v]) => v === cur);
  sel.value = known ? cur : '__custom';
  $('modelCustom').value = known ? '' : cur;
  $('modelCustom').hidden = known;
  $('agentPath').value = agentState.paths[agentState.agent] || '';
}

$('modelSel').addEventListener('change', () => {
  const custom = $('modelSel').value === '__custom';
  $('modelCustom').hidden = !custom;
  if (custom) $('modelCustom').focus();
});

api.getConfig().then(({ config, defaults: d, agents }) => {
  defaults = d;
  agentMeta = agents || {};
  fill(config);
});
