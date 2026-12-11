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
  $('claudePath').value = c.claudePath;
  $('model').value = c.model;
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
    claudePath: $('claudePath').value,
    model: $('model').value,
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

api.getConfig().then(({ config, defaults: d }) => {
  defaults = d;
  fill(config);
});
