// Stannum setup guide: choose AI → connection → install and sign in, or API key → done
const api = window.setup;
const $ = (id) => document.getElementById(id);
const T = (key, vars) => I18N.t(key, vars);

const WHO = { claude: 'Anthropic', codex: 'OpenAI', gemini: 'Google' };

let agents = {};
let hotkey = 'Alt+Q';
let current = null; // chosen AI id
let mode = 'cli';
let screen = 'pick';
const busy = { install: false, check: false, key: false };

// ---------- Screens ----------
const ORDER = ['pick', 'how', 'connect', 'done'];
function show(id) {
  screen = id;
  for (const el of document.querySelectorAll('.screen')) el.hidden = el.id !== id;
  const step = id.startsWith('connect') ? 'connect' : id;
  const at = ORDER.indexOf(step);
  for (const li of document.querySelectorAll('.progress li')) {
    const i = ORDER.indexOf(li.dataset.step);
    li.className = i < at ? 'past' : i === at ? 'now' : '';
  }
}
for (const b of document.querySelectorAll('[data-back]')) b.addEventListener('click', () => show(b.dataset.back));

// ---------- Language ----------
// Changing the language refills the fixed text and the dynamic text on the current screen
function paintLanguage(lang) {
  I18N.setLang(lang);
  I18N.apply(document);
  for (const b of $('lang').children) b.classList.toggle('on', b.dataset.lang === lang);
  renderCards();
  if (current) paintAgentText();
  if (screen === 'connect-cli') paintCliIdle();
  if (screen === 'connect-api') paintApiIdle();
  paintDone1();
  if (!$('checkDesc').classList.contains('bad')) $('checkDesc').textContent = T('su.checkDesc');
}
for (const b of $('lang').children) {
  b.addEventListener('click', async () => {
    const r = await api.setLanguage(b.dataset.lang);
    agents = r.agents;
    paintLanguage(r.language);
  });
}

// Show the hotkey in a phrase like 'Press {key}.' as a key cap
function paintDone1() {
  const li = $('done1');
  li.textContent = '';
  const [before, after = ''] = I18N.t('su.done1').split('{key}');
  const kbd = document.createElement('kbd');
  kbd.textContent = hotkey;
  li.append(before, kbd, after);
}

// ---------- 1. Choose AI ----------
function renderCards() {
  const box = $('agentCards');
  box.innerHTML = '';
  for (const [id, a] of Object.entries(agents)) {
    const b = document.createElement('button');
    b.className = 'card';
    b.innerHTML = '<span><span class="name"></span><span class="who"></span></span>';
    b.querySelector('.name').textContent = a.label;
    b.querySelector('.who').textContent = `${WHO[id]} · ${a.product}`;
    // Show if it is already connected, or just installed
    let chip = null;
    if (a.ready) chip = ['ready', T('su.chipReady')];
    else if (a.installed) chip = ['half', T('su.chipInstalled')];
    else if (a.hasKey) chip = ['half', T('su.chipKey')];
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

// Text that includes the chosen AI's name
function paintAgentText() {
  const a = agents[current];
  $('howTitle').textContent = T('su.howTitle', { ai: a.label });
  $('cliDesc').textContent = T('su.cliDesc', { plan: T(`plan.${current}`), product: a.product });
  $('apiDesc').textContent = T('su.apiDesc', { company: a.keyPage.company });
  $('cliConnTitle').textContent = T('su.cliConnTitle', { ai: a.label });
  $('installTitle').textContent = T('su.install', { product: a.product });
  $('apiConnTitle').textContent = T('su.apiConnTitle', { ai: a.label });
  $('apiLead').textContent = T('su.apiLead', { company: a.keyPage.company });
  $('keyPage').textContent = T('su.keyPage', { company: a.keyPage.company });
}

function pickAgent(id) {
  current = id;
  paintAgentText();
  show('how');
}

$('later').addEventListener('click', () => api.close());

// ---------- 2. Connection ----------
for (const b of document.querySelectorAll('.option')) {
  b.addEventListener('click', () => {
    mode = b.dataset.mode;
    if (mode === 'cli') { resetCli(); show('connect-cli'); } else { resetApi(); show('connect-api'); }
  });
}

// ---------- 3-1. Subscription: install → sign in → check ----------
function setStep(li, state) {
  li.classList.toggle('done', state === 'done');
  li.classList.toggle('busy', state === 'busy');
}

// Install step text when nothing is running
function paintCliIdle() {
  if (busy.install) return;
  const a = agents[current];
  if (!$('installDesc').classList.contains('bad')) {
    $('installDesc').className = 'step-desc';
    $('installDesc').textContent = a.installed ? T('su.installAlready') : T('su.installDesc', { who: WHO[current] });
  }
  $('installBtn').textContent = a.installed ? T('su.reinstall') : T('su.installBtn');
}

function resetCli() {
  const a = agents[current];
  setStep($('stepInstall'), a.installed ? 'done' : '');
  setStep($('stepLogin'), '');
  setStep($('stepCheck'), '');
  $('installLog').hidden = true;
  $('installDesc').className = 'step-desc';
  $('installBtn').disabled = false;
  paintCliIdle();
  $('checkDesc').className = 'step-desc';
  $('checkDesc').textContent = T('su.checkDesc');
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
  $('installBtn').textContent = T('su.installing');
  $('installDesc').className = 'step-desc';
  $('installDesc').textContent = T('su.installKeepOpen');
  const r = await api.install(current);
  busy.install = false;
  $('installBtn').disabled = false;
  $('installLog').hidden = true;
  if (r.ok) {
    agents[current].installed = true;
    setStep(li, 'done');
    $('installDesc').className = 'step-desc good';
    $('installDesc').textContent = T('su.installDone');
    $('installBtn').textContent = T('su.reinstall');
  } else {
    setStep(li, '');
    $('installDesc').className = 'step-desc bad';
    $('installDesc').textContent = r.error || T('su.installFail');
    $('installBtn').textContent = T('su.retry');
  }
});

$('loginBtn').addEventListener('click', async () => {
  if (!agents[current].installed) {
    $('installDesc').className = 'step-desc bad';
    $('installDesc').textContent = T('su.loginNeedInstall');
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
  $('checkBtn').textContent = T('su.checking');
  $('checkDesc').className = 'step-desc';
  $('checkDesc').textContent = T('su.checkWait');
  const r = await api.check(current);
  busy.check = false;
  $('checkBtn').disabled = false;
  $('checkBtn').textContent = T('su.checkBtn');
  if (r.ok) {
    setStep(li, 'done');
    await finish();
  } else {
    setStep(li, '');
    $('checkDesc').className = 'step-desc bad';
    // Not being signed in is the most common cause
    $('checkDesc').textContent = T('su.checkFail', { detail: shorten(r.error) });
  }
});

const shorten = (s) => String(s || '').split('\n').filter(Boolean).slice(-1)[0]?.slice(0, 140) || T('su.unknownCause');

// ---------- 3-2. API key ----------
function paintApiIdle() {
  if (busy.key || $('keyMsg').classList.contains('bad')) return;
  $('keyMsg').textContent = agents[current].hasKey ? T('su.keyExists') : '';
}
function resetApi() {
  $('keyInput').value = '';
  $('keyMsg').className = 'msg';
  paintApiIdle();
  setTimeout(() => $('keyInput').focus(), 50);
}
$('keyPage').addEventListener('click', () => api.openExternal(agents[current].keyPage.url));
$('keyInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('keyBtn').click(); });

$('keyBtn').addEventListener('click', async () => {
  if (busy.key) return;
  busy.key = true;
  $('keyBtn').disabled = true;
  $('keyMsg').className = 'msg';
  $('keyMsg').textContent = T('su.keyChecking');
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

// ---------- 4. Done ----------
async function finish() {
  const r = await api.finish(current, mode);
  hotkey = r.hotkey || hotkey;
  paintDone1();
  show('done');
}
$('startBtn').addEventListener('click', () => api.close());

// ---------- Start ----------
api.status().then((s) => {
  agents = s.agents;
  hotkey = s.hotkey;
  paintLanguage(s.language);
  show('pick');
});
