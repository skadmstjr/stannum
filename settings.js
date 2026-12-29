// Stannum — settings window
const api = window.stannum;
const T = (key, vars) => I18N.t(key, vars);
const $ = (id) => document.getElementById(id);
const list = $('presets');
const rowTpl = $('preset-row');
let defaults = null;

function addRow(p = { id: '', name: '', symbol: '', icon: 'question', scope: 'around', prompt: '' }) {
  const row = rowTpl.content.firstElementChild.cloneNode(true);
  I18N.apply(row);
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

// Changing the language refills the text right away (model names update on save)
function setLanguage(lang) {
  I18N.setLang(lang);
  I18N.apply(document);
  for (const row of list.children) I18N.apply(row);
  $('version').textContent = appVersion ? T('st.version', { v: appVersion }) : '';
  if (agentState && agentMeta[agentState.agent]) renderAgents();
}
$('language').addEventListener('change', () => { saveAgentFields(); setLanguage($('language').value); });

function fill(c) {
  $('language').value = c.language || 'en';
  setLanguage($('language').value);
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
    language: $('language').value,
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

// Hotkey box: record the pressed combination in Electron's format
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
    setStatus(T('st.needModifier'), true);
    return;
  }
  e.target.value = [...mods, key].join('+');
  setStatus('');
});

// Hide the quit button if the running app is too old to support it
if (typeof api.quit === 'function') $('quit').addEventListener('click', () => api.quit());
else $('quit').hidden = true;

$('add').addEventListener('click', () => addRow().querySelector('.name').focus());

$('reset').addEventListener('click', () => {
  list.innerHTML = '';
  I18N.defaultPresets($('language').value).forEach(addRow);
  setStatus(T('st.resetDone'));
});

$('save').addEventListener('click', async () => {
  const res = await api.saveConfig(collect());
  if (res.ok) {
    if (res.agents) agentMeta = res.agents;
    fill(res.config);
    setStatus(T('st.saved'));
  } else {
    setStatus(res.error, true);
  }
});

// ---------- Choosing the AI ----------
let agentMeta = {};
let agentState = { agent: 'claude', connect: {}, models: {}, apiModels: {}, paths: {}, newKeys: {}, clearKeys: new Set(), hasKeys: {} };

const modeOf = (id) => (agentState.connect[id] === 'api' ? 'api' : 'cli');

// Copy the fields of the AI being shown into the state (before switching AI or saving)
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
    if (agentState.newKeys[id]) return T('st.statusKeyPending');
    return agentState.hasKeys[id] && !agentState.clearKeys.has(id) ? T('st.statusKeyOk') : T('st.statusKeyNone');
  }
  return a.installed ? a.product : T('st.statusNotInstalled', { product: a.product });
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
    ? T('st.connApiHelp', { company: a.keyPage.company })
    : T('st.connCliHelp', { product: a.product });
  $('keyField').hidden = mode !== 'api';
  $('pathField').hidden = mode === 'api';
  $('keyInput').value = agentState.newKeys[id] || '';
  const saved = agentState.hasKeys[id] && !agentState.clearKeys.has(id);
  $('keyInput').placeholder = saved ? T('st.keySaved') : T('st.keyPaste');
  $('keyClear').hidden = !saved && !agentState.newKeys[id];
  $('keyPage').textContent = T('st.keyPage', { company: a.keyPage.company });

  const ready = mode === 'api' ? saved || !!agentState.newKeys[id] : a.installed;
  $('agentHelp').textContent = ready
    ? T('st.aiHelp')
    : mode === 'api'
      ? T('st.aiNeedKey', { label: a.label })
      : T('st.aiNeedInstall', { product: a.product });

  // Model list differs per connection. Models not in the list can be typed via 'Other'
  const models = mode === 'api' ? a.apiModels : a.models;
  const sel = $('modelSel');
  sel.innerHTML = '';
  for (const [v, label] of models) {
    const o = document.createElement('option');
    o.value = v; o.textContent = label;
    sel.append(o);
  }
  const other = document.createElement('option');
  other.value = '__custom'; other.textContent = T('model.custom');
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

let appVersion = '';
api.getConfig().then(({ config, defaults: d, agents, version }) => {
  defaults = d;
  agentMeta = agents || {};
  appVersion = version || '';
  fill(config);
});
