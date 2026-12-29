// Stannum 시작 도우미: AI 고르기 → 연결 방식 → 설치·로그인 또는 API 키 → 완료
const api = window.setup;
const $ = (id) => document.getElementById(id);

// AI마다 다른 안내 문구 (구독 이름, 회사 이름)
const INFO = {
  claude: { who: 'Anthropic', plan: 'Claude Pro 이상' },
  codex: { who: 'OpenAI', plan: 'ChatGPT Plus 이상' },
  gemini: { who: 'Google', plan: 'Google 계정(무료 사용량 포함)' },
};

let agents = {};
let hotkey = 'Alt+Q';
let current = null; // 고른 AI id
let mode = 'cli';
const busy = { install: false, check: false, key: false };

// ---------- 화면 전환 ----------
const ORDER = ['pick', 'how', 'connect', 'done'];
function show(id) {
  for (const el of document.querySelectorAll('.screen')) el.hidden = el.id !== id;
  const step = id.startsWith('connect') ? 'connect' : id;
  const at = ORDER.indexOf(step);
  for (const li of document.querySelectorAll('.progress li')) {
    const i = ORDER.indexOf(li.dataset.step);
    li.className = i < at ? 'past' : i === at ? 'now' : '';
  }
}
for (const b of document.querySelectorAll('[data-back]')) b.addEventListener('click', () => show(b.dataset.back));

// ---------- 1. AI 고르기 ----------
function renderCards() {
  const box = $('agentCards');
  box.innerHTML = '';
  for (const [id, a] of Object.entries(agents)) {
    const b = document.createElement('button');
    b.className = 'card';
    b.innerHTML = '<span><span class="name"></span><span class="who"></span></span>';
    b.querySelector('.name').textContent = a.label;
    b.querySelector('.who').textContent = `${INFO[id].who} · ${a.product}`;
    // 이미 연결되어 있거나 도구만 깔려 있으면 알려 준다
    let chip = '';
    if (a.ready) chip = ['ready', '바로 쓸 수 있음'];
    else if (a.installed) chip = ['half', '설치되어 있음'];
    else if (a.hasKey) chip = ['half', 'API 키 있음'];
    if (chip) {
      const c = document.createElement('span');
      c.className = `chip ${chip[0]}`;
      c.textContent = chip[1];
      b.append(c);
    }
    b.addEventListener('click', () => pickAgent(id));
    box.append(b);
  }
}

function pickAgent(id) {
  current = id;
  const a = agents[id];
  for (const el of document.querySelectorAll('.aiName')) el.textContent = a.label;
  for (const el of document.querySelectorAll('.product')) el.textContent = a.product;
  $('cliDesc').textContent = `${INFO[id].plan} 구독이 있으면 추가 요금 없이 씁니다. ${a.product}를 설치하고 내 계정으로 로그인합니다.`;
  $('apiDesc').textContent = `${a.keyPage.company}에서 발급한 키를 붙여 넣습니다. 설치할 것은 없지만, 쓴 만큼 요금이 나갑니다.`;
  show('how');
}

$('later').addEventListener('click', () => api.close());

// ---------- 2. 연결 방식 ----------
for (const b of document.querySelectorAll('.option')) {
  b.addEventListener('click', () => {
    mode = b.dataset.mode;
    if (mode === 'cli') { resetCli(); show('connect-cli'); } else { resetApi(); show('connect-api'); }
  });
}

// ---------- 3-1. 구독 계정: 설치 → 로그인 → 확인 ----------
function setStep(li, state) {
  li.classList.toggle('done', state === 'done');
  li.classList.toggle('busy', state === 'busy');
}

function resetCli() {
  const a = agents[current];
  setStep($('stepInstall'), a.installed ? 'done' : '');
  setStep($('stepLogin'), '');
  setStep($('stepCheck'), '');
  $('installLog').hidden = true;
  $('installDesc').className = 'step-desc';
  $('installDesc').textContent = a.installed
    ? '이미 설치되어 있습니다.'
    : `${INFO[current].who}의 공식 설치 프로그램을 내려받아 설치합니다. 1~3분쯤 걸립니다.`;
  $('installBtn').textContent = a.installed ? '다시 설치' : '설치하기';
  $('installBtn').disabled = false;
  $('checkDesc').className = 'step-desc';
  $('checkDesc').textContent = '짧은 질문을 하나 보내서 답이 오는지 확인합니다.';
  $('checkBtn').disabled = false;
}

api.onLine((line) => {
  $('installLog').hidden = false;
  $('installLog').textContent = line;
});

$('installBtn').addEventListener('click', async () => {
  if (busy.install) return;
  busy.install = true;
  const li = $('stepInstall');
  setStep(li, 'busy');
  $('installBtn').disabled = true;
  $('installBtn').textContent = '설치하는 중';
  $('installDesc').className = 'step-desc';
  $('installDesc').textContent = '설치하는 동안 이 창을 닫지 마세요.';
  const r = await api.install(current);
  busy.install = false;
  $('installBtn').disabled = false;
  $('installLog').hidden = true;
  if (r.ok) {
    agents[current].installed = true;
    setStep(li, 'done');
    $('installDesc').className = 'step-desc good';
    $('installDesc').textContent = '설치했습니다. 이제 로그인하세요.';
    $('installBtn').textContent = '다시 설치';
  } else {
    setStep(li, '');
    $('installDesc').className = 'step-desc bad';
    $('installDesc').textContent = r.error || '설치하지 못했습니다.';
    $('installBtn').textContent = '다시 시도';
  }
});

$('loginBtn').addEventListener('click', async () => {
  if (!agents[current].installed) {
    $('installDesc').className = 'step-desc bad';
    $('installDesc').textContent = '먼저 설치를 마쳐야 로그인할 수 있습니다.';
    return;
  }
  const r = await api.login(current);
  if (r.ok) setStep($('stepLogin'), 'done');
});

$('checkBtn').addEventListener('click', async () => {
  if (busy.check) return;
  busy.check = true;
  const li = $('stepCheck');
  setStep(li, 'busy');
  $('checkBtn').disabled = true;
  $('checkBtn').textContent = '확인하는 중';
  $('checkDesc').className = 'step-desc';
  $('checkDesc').textContent = '답을 기다리고 있습니다. 10초쯤 걸립니다.';
  const r = await api.check(current);
  busy.check = false;
  $('checkBtn').disabled = false;
  $('checkBtn').textContent = '확인하기';
  if (r.ok) {
    setStep(li, 'done');
    await finish();
  } else {
    setStep(li, '');
    $('checkDesc').className = 'step-desc bad';
    // 로그인이 안 된 경우가 가장 흔하다
    $('checkDesc').textContent = `연결되지 않았습니다. 로그인을 마쳤는지 확인하고 다시 누르세요. (${shorten(r.error)})`;
  }
});

const shorten = (s) => String(s || '').split('\n').filter(Boolean).slice(-1)[0]?.slice(0, 140) || '원인을 알 수 없음';

// ---------- 3-2. API 키 ----------
function resetApi() {
  const a = agents[current];
  $('apiLead').textContent = `${a.keyPage.company}에서 API 키를 만들어 아래에 붙여 넣으세요. 키가 맞는지 짧은 질문으로 확인한 뒤 저장합니다.`;
  $('keyPage').textContent = `${a.keyPage.company}에서 키 만들기 ↗`;
  $('keyInput').value = '';
  $('keyMsg').textContent = a.hasKey ? '이미 저장된 키가 있습니다. 새 키를 넣으면 바뀝니다.' : '';
  $('keyMsg').className = 'msg';
  setTimeout(() => $('keyInput').focus(), 50);
}
$('keyPage').addEventListener('click', () => api.openExternal(agents[current].keyPage.url));
$('keyInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('keyBtn').click(); });

$('keyBtn').addEventListener('click', async () => {
  if (busy.key) return;
  busy.key = true;
  $('keyBtn').disabled = true;
  $('keyMsg').className = 'msg';
  $('keyMsg').textContent = '키를 확인하고 있습니다.';
  const r = await api.saveKey(current, $('keyInput').value);
  busy.key = false;
  $('keyBtn').disabled = false;
  if (r.ok) {
    $('keyInput').value = '';
    agents[current].hasKey = true;
    await finish();
  } else {
    $('keyMsg').className = 'msg bad';
    $('keyMsg').textContent = r.error;
  }
});

// ---------- 4. 완료 ----------
async function finish() {
  const r = await api.finish(current, mode);
  $('hotkeyKbd').textContent = r.hotkey || hotkey;
  show('done');
}
$('startBtn').addEventListener('click', () => api.close());

// ---------- 시작 ----------
api.status().then((s) => {
  agents = s.agents;
  hotkey = s.hotkey;
  renderCards();
  show('pick');
});
