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
  $('launchAtLogin').checked = c.launchAtLogin !== false;
  agentState = {
    agent: c.agent || 'claude',
    connect: { ...(c.connect || {}) },
    models: { ...(c.models || {}) },
    apiModels: { ...(c.apiModels || {}) },
    paths: { ...(c.paths || {}) },
    newKeys: {},
    clearKeys: new Set(),
    hasKeys: { ...(c.hasKeys || {}) },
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
    launchAtLogin: $('launchAtLogin').checked,
    agent: agentState.agent,
    models: (saveAgentFields(), agentState.models),
    apiModels: agentState.apiModels,
    connect: agentState.connect,
    paths: agentState.paths,
    newKeys: agentState.newKeys,
    clearKeys: [...agentState.clearKeys],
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
    if (res.agents) agentMeta = res.agents;
    fill(res.config);
    setStatus('저장했습니다.');
  } else {
    setStatus(res.error, true);
  }
});

// ---------- AI 고르기 ----------
let agentMeta = {};
let agentState = { agent: 'claude', connect: {}, models: {}, apiModels: {}, paths: {}, newKeys: {}, clearKeys: new Set(), hasKeys: {} };

const modeOf = (id) => (agentState.connect[id] === 'api' ? 'api' : 'cli');

// 지금 보고 있는 AI의 입력칸 값을 상태에 옮겨 둔다 (다른 AI로 넘어가거나 저장할 때)
function saveAgentFields() {
  const id = agentState.agent;
  const sel = $('modelSel').value;
  const value = sel === '__custom' ? $('modelCustom').value.trim() : sel;
  if (modeOf(id) === 'api') agentState.apiModels[id] = value;
  else agentState.models[id] = value;
  agentState.paths[id] = $('agentPath').value.trim();
  const key = $('keyInput').value.trim();
  if (key) { agentState.newKeys[id] = key; agentState.clearKeys.delete(id); }
}

function statusText(id, a) {
  if (modeOf(id) === 'api') {
    if (agentState.newKeys[id]) return 'API 키 저장 전';
    return agentState.hasKeys[id] && !agentState.clearKeys.has(id) ? 'API 키 연결됨' : 'API 키 없음';
  }
  return a.installed ? a.product : `${a.product} 설치 안 됨`;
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
    b.querySelector('.st').textContent = statusText(id, a);
    b.addEventListener('click', () => {
      saveAgentFields();
      agentState.agent = id;
      renderAgents();
    });
    box.append(b);
  }
  const id = agentState.agent;
  const a = agentMeta[id];
  if (!a) return;
  const mode = modeOf(id);

  for (const btn of $('connSeg').children) btn.classList.toggle('on', btn.dataset.mode === mode);
  $('connHelp').textContent = mode === 'api'
    ? `${a.keyPage.company}에서 발급한 API 키로 질문합니다. 쓴 만큼 요금이 나갑니다.`
    : `${a.product}에 로그인한 내 구독 계정으로 질문합니다. 추가 요금이 없습니다.`;
  $('keyField').hidden = mode !== 'api';
  $('pathField').hidden = mode === 'api';
  $('keyInput').value = agentState.newKeys[id] || '';
  const saved = agentState.hasKeys[id] && !agentState.clearKeys.has(id);
  $('keyInput').placeholder = saved ? '저장된 키가 있습니다. 바꾸려면 새 키를 붙여 넣으세요' : '키를 붙여 넣으세요';
  $('keyClear').hidden = !saved && !agentState.newKeys[id];
  $('keyPage').textContent = `${a.keyPage.company}에서 키 만들기 ↗`;

  const ready = mode === 'api' ? saved || !!agentState.newKeys[id] : a.installed;
  $('agentHelp').textContent = ready
    ? '질문을 받을 AI를 고르세요. 입력 바에서 질문마다 바꿀 수도 있습니다.'
    : mode === 'api'
      ? `${a.label}를 쓰려면 아래에 API 키를 넣으세요.`
      : `${a.product}가 설치되어 있지 않습니다. 아래 시작 도우미를 누르면 설치부터 로그인까지 안내합니다.`;

  // 모델 목록: 연결 방식마다 다르다. 목록에 없는 모델은 '기타'로 직접 입력
  const models = mode === 'api' ? a.apiModels : a.models;
  const sel = $('modelSel');
  sel.innerHTML = '';
  for (const [v, label] of models) {
    const o = document.createElement('option');
    o.value = v; o.textContent = label;
    sel.append(o);
  }
  const other = document.createElement('option');
  other.value = '__custom'; other.textContent = '기타 (직접 입력)';
  sel.append(other);
  const cur = (mode === 'api' ? agentState.apiModels[id] : agentState.models[id]) || '';
  const known = models.some(([v]) => v === cur);
  sel.value = known ? cur : '__custom';
  $('modelCustom').value = known ? '' : cur;
  $('modelCustom').hidden = known;
  $('agentPath').value = agentState.paths[id] || '';
}

for (const btn of $('connSeg').children) {
  btn.addEventListener('click', () => {
    saveAgentFields();
    agentState.connect[agentState.agent] = btn.dataset.mode;
    renderAgents();
  });
}
$('keyClear').addEventListener('click', () => {
  const id = agentState.agent;
  delete agentState.newKeys[id];
  agentState.clearKeys.add(id);
  $('keyInput').value = '';
  renderAgents();
});
$('keyPage').addEventListener('click', () => api.openExternal(agentMeta[agentState.agent].keyPage.url));
$('openSetup').addEventListener('click', () => api.openSetup());

$('modelSel').addEventListener('change', () => {
  const custom = $('modelSel').value === '__custom';
  $('modelCustom').hidden = !custom;
  if (custom) $('modelCustom').focus();
});

api.getConfig().then(({ config, defaults: d, agents, version }) => {
  defaults = d;
  agentMeta = agents || {};
  $('version').textContent = version ? `버전 ${version}` : '';
  fill(config);
});
