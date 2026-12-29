// Stannum — 메인 프로세스
// 단축키 → 화면 캡처 → 오버레이에서 지점 선택 → (글자 인식) → AI 호출(CLI 또는 API 키) → 주석·형광펜 표시

const {
  app, BrowserWindow, globalShortcut, screen, desktopCapturer,
  ipcMain, Tray, Menu, nativeImage, clipboard, dialog, safeStorage, shell,
} = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn, exec } = require('child_process');
const { AGENTS, runAgent, detectInstalled, imageHint, attachHint, resolveExe, installAgent, openLogin, checkAgent } = require('./agents');
const { API_MODELS, KEY_PAGES, runApi, testKey } = require('./apiAgents');

// 설치판에서는 앱 파일이 읽기 전용 묶음(app.asar)에 들어간다. 바깥에서 실행해야 하는 파일은 풀어 둔 자리를 쓴다
const unpacked = (p) => p.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);

const DEFAULT_CONFIG = {
  hotkey: 'Alt+Q',
  font: 'orbit',
  autoSpeak: false,
  highlight: true,
  webSearch: true,
  askScope: 'around',
  configVersion: 3,
  setupDone: false,
  launchAtLogin: true,
  agent: 'claude',
  connect: { claude: 'cli', codex: 'cli', gemini: 'cli' }, // cli: 설치한 도구(구독) · api: API 키
  models: { claude: '', codex: '', gemini: '' },
  apiModels: { claude: '', codex: '', gemini: '' },
  keys: {}, // 윈도우 암호화(DPAPI)로 잠근 API 키. 화면 쪽으로는 절대 보내지 않는다
  paths: { claude: 'claude', codex: 'codex', gemini: 'agy' },
  aroundSize: { width: 900, height: 560 },
  presets: [
    { id: 'p1', name: '설명', symbol: 'Explain', icon: 'explain', scope: 'around', prompt: '가리킨 부분이 무엇인지, 무슨 뜻인지 쉽게 설명해 주세요.' },
    { id: 'p2', name: '번역', symbol: 'Translate', icon: 'translate', scope: 'around', prompt: '가리킨 부분의 글을 자연스러운 한국어로 번역해 주세요. 이미 한국어라면 영어로 번역해 주세요.' },
    { id: 'p3', name: '요약', symbol: 'Summary', icon: 'summary', scope: 'screen', prompt: '화면 전체 내용을 세 줄로 요약해 주세요.' },
    { id: 'p4', name: '풀이', symbol: 'Solve', icon: 'solve', scope: 'around', prompt: '가리킨 문제의 답과 풀이 과정을 단계별로 알려 주세요.' },
    { id: 'p5', name: '검토', symbol: 'Review', icon: 'review', scope: 'around', prompt: '가리킨 글이나 코드에서 틀린 점이나 고칠 점을 찾아 주세요. 고친 버전을 새로 쓰지 말고 문제만 짚어 주세요.' },
    { id: 'p6', name: '핵심', symbol: 'Highlight', icon: 'highlight', scope: 'screen', prompt: '화면에서 가장 중요한 문장을 3~5개 골라 형광펜으로 표시해 주세요. 고른 문장마다 왜 중요한지 한 줄로 짧게 덧붙여 주세요.' },
  ],
};

const CAPTURE_DIR = path.join(os.tmpdir(), 'stannum');
// 기록 파일은 설정과 같은 폴더(%APPDATA%\\Stannum)에 둔다. 설치판의 앱 폴더는 쓸 수 없다
const LOG_FILE = path.join(app.isPackaged ? app.getPath('userData') : __dirname, 'stannum-log.txt');

// 문제가 생겼을 때 원인을 볼 수 있도록 앱 폴더에 기록을 남긴다
function log(...parts) {
  const line = parts.map((p) => (p instanceof Error ? p.stack : typeof p === 'string' ? p : JSON.stringify(p))).join(' ');
  try { fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true }); fs.appendFileSync(LOG_FILE, `[${new Date().toLocaleString('ko-KR')}] ${line}\n`, 'utf8'); } catch { /* 무시 */ }
}
process.on('uncaughtException', (e) => log('오류', e));
process.on('unhandledRejection', (e) => log('오류(비동기)', e));
const CLAUDE_TIMEOUT_MS = 180000;

let config;
let overlay = null;
let settingsWin = null;
let tray = null;
let overlayDisplayId = null;
let overlayDisplay = null;
let keyHelper = null;
let installedCache = null; // 어떤 AI 도구가 설치돼 있는지 (시작할 때와 설정을 열 때 확인)
let lastCapture = null; // { image, display }
let busyCapturing = false;

// ---------- 설정 ----------
function configPath() {
  return path.join(app.getPath('userData'), 'config.json');
}

function loadConfig() {
  // 예전 이름(주석)으로 쓰던 설정이 있으면 그대로 가져온다
  const legacy = path.join(app.getPath('appData'), '주석', 'config.json');
  try {
    if (!fs.existsSync(configPath()) && fs.existsSync(legacy)) {
      fs.mkdirSync(path.dirname(configPath()), { recursive: true });
      fs.copyFileSync(legacy, configPath());
    }
  } catch { /* 무시 */ }
  try {
    const raw = JSON.parse(fs.readFileSync(configPath(), 'utf8'));
    const c = { ...structuredClone(DEFAULT_CONFIG), ...raw };
    // 영어 이름이 없거나 예전 두 글자 기호(Ex, Tr…)인 기본 기능은 영어 단어로 채워 준다
    const OLD = ['Ex', 'Tr', 'Su', 'So', 'Rv'];
    for (const p of c.presets || []) {
      const d = DEFAULT_CONFIG.presets.find((x) => x.id === p.id);
      if (d && (!p.symbol || OLD.includes(p.symbol))) p.symbol = d.symbol;
      if (d && !p.icon) p.icon = d.icon;
    }
    // 예전 설정(Claude 하나만 쓰던 때)의 모델·실행 경로를 새 형식으로 옮긴다
    c.models = { ...DEFAULT_CONFIG.models, ...(raw.models || {}) };
    c.paths = { ...DEFAULT_CONFIG.paths, ...(raw.paths || {}) };
    c.connect = { ...DEFAULT_CONFIG.connect, ...(raw.connect || {}) };
    c.apiModels = { ...DEFAULT_CONFIG.apiModels, ...(raw.apiModels || {}) };
    c.keys = { ...(raw.keys || {}) };
    // 시작 도우미가 생기기 전부터 쓰던 사람은 이미 설정을 마친 것으로 본다
    if (raw.setupDone === undefined) c.setupDone = true;
    if (!raw.models && raw.model) c.models.claude = raw.model;
    if (!raw.paths && raw.claudePath) c.paths.claude = raw.claudePath;
    if (!AGENTS[c.agent]) c.agent = 'claude';
    // Gemini CLI → Antigravity CLI로 바뀌면서 실행 파일과 모델 이름이 달라졌다
    if (c.paths.gemini === 'gemini') c.paths.gemini = 'agy';
    if (['flash-lite', 'flash', 'pro'].includes(c.models.gemini)) c.models.gemini = '';
    // 직접 적던 모델 이름(예: Sonnet)이 목록의 이름과 대소문자만 다르면 목록 값으로 맞춘다
    for (const id of Object.keys(AGENTS)) {
      const hit = AGENTS[id].models.find(([v]) => v && v.toLowerCase() === String(c.models[id] || '').toLowerCase());
      if (hit) c.models[id] = hit[0];
    }
    delete c.model; delete c.claudePath;
    // 형광펜 기능이 생기기 전 설정에는 '핵심' 기능을 하나 붙여 준다
    if (!raw.configVersion || raw.configVersion < 2) {
      if (!c.presets.some((p) => p.id === 'p6')) c.presets.push(structuredClone(DEFAULT_CONFIG.presets.find((p) => p.id === 'p6')));
    }
    if (!raw.configVersion || raw.configVersion < 3) {
      c.configVersion = 3;
      try { saveConfig(c); } catch { /* 무시 */ }
    }
    return c;
  } catch {
    return structuredClone(DEFAULT_CONFIG);
  }
}

function saveConfig(c) {
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(c, null, 2), 'utf8');
}

// ---------- API 키 ----------
function getKey(id) {
  const v = config.keys && config.keys[id];
  if (!v) return '';
  try { return safeStorage.decryptString(Buffer.from(v, 'base64')); } catch { return ''; }
}
function setKey(id, key) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('이 컴퓨터에서는 키를 안전하게 저장할 수 없습니다.');
  config.keys = { ...(config.keys || {}), [id]: safeStorage.encryptString(key).toString('base64') };
}

// AI마다 지금 쓸 수 있는지: 고른 연결 방식에 맞게 도구가 깔렸거나 키가 있어야 한다
function agentStatus() {
  return Object.fromEntries(Object.keys(AGENTS).map((id) => {
    const installed = installedCache ? installedCache[id] === true : false;
    const hasKey = !!(config.keys && config.keys[id]);
    const mode = config.connect[id] === 'api' ? 'api' : 'cli';
    return [id, { installed, hasKey, mode, ready: mode === 'api' ? hasKey : installed }];
  }));
}

function registerHotkey(accel) {
  globalShortcut.unregisterAll();
  try {
    const ok = globalShortcut.register(accel, startAsk);
    log('단축키 등록', accel, ok ? '성공' : '실패');
    return ok;
  } catch (e) {
    log('단축키 등록 오류', accel, e);
    return false;
  }
}

// ---------- 창 ----------
function createOverlay() {
  overlay = new BrowserWindow({
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.setIgnoreMouseEvents(true, { forward: true });
  overlay.loadFile('overlay.html');
  overlay.webContents.on('console-message', (...args) => {
    const msg = typeof args[0] === 'object' && args[0].message ? args[0].message : args[2];
    log('오버레이', msg);
  });
  overlay.webContents.on('render-process-gone', (_e, d) => log('오버레이 종료', d));

  // 화면 파일을 고치면 앱을 껐다 켜지 않아도 바로 반영되게 한다
  let reloadTimer;
  if (app.isPackaged) return;
  try {
    fs.watch(__dirname, (_ev, name) => {
      if (!name || !/^overlay\.(css|js|html)$/.test(name)) return;
      clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => {
        log('화면 다시 불러옴', name);
        overlay.webContents.reloadIgnoringCache();
      }, 300);
    });
  } catch (e) { log('파일 감시 실패', e); }
}

function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show();
    settingsWin.focus();
    return;
  }
  settingsWin = new BrowserWindow({
    width: 720,
    height: 760,
    title: 'Stannum 설정',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  settingsWin.loadFile('settings.html');
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'icon.png')));
  tray.setToolTip(`Stannum · ${config.hotkey}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '설정 열기', click: openSettings },
    { label: '주석 모두 지우기', click: () => overlay && overlay.webContents.send('clear') },
    { type: 'separator' },
    { label: '종료', click: () => app.quit() },
  ]));
  tray.on('click', openSettings);
}

// ---------- 캡처 ----------
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

async function captureDisplay(display) {
  const scale = display.scaleFactor || 1;
  const size = {
    width: Math.round(display.bounds.width * scale),
    height: Math.round(display.bounds.height * scale),
  };
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
  const src = sources.find((s) => s.display_id === String(display.id)) || sources[0];
  if (!src || src.thumbnail.isEmpty()) throw new Error('화면을 캡처하지 못했습니다.');
  return src.thumbnail;
}

async function startAsk() {
  if (busyCapturing) return;
  busyCapturing = true;
  log('단축키 눌림');
  try {
    const point = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(point);

    // 이미 떠 있는 주석이 캡처에 찍히지 않도록 잠깐 숨긴다
    if (overlay.isVisible()) {
      overlay.hide();
      await wait(150);
    }

    const image = await captureDisplay(display);
    log('캡처', image.getSize());
    lastCapture = { image, display };

    if (overlayDisplayId !== display.id) {
      overlay.webContents.send('clear');
      overlayDisplayId = display.id;
    }
    // 지점을 고르는 동안만 모니터 전체를 덮는다 (평소엔 주석 영역만 덮는다)
    pickActive = true;
    overlayDisplay = display;
    overlay.setBounds(display.bounds);

    overlay.show();
    overlay.setIgnoreMouseEvents(false);
    overlay.focus();
    overlay.webContents.send('pick-mode', {
      presets: config.presets.map((p) => ({ id: p.id, name: p.name, symbol: p.symbol, icon: p.icon, prompt: p.prompt, scope: p.scope })),
      font: config.font,
      autoSpeak: config.autoSpeak,
      highlight: config.highlight !== false,
      askScope: config.askScope,
      agent: config.agent,
      agents: (() => {
        const st = agentStatus();
        return Object.entries(AGENTS).map(([id, a]) => ({ id, label: a.label, installed: st[id].ready }));
      })(),
      screen: { w: display.bounds.width, h: display.bounds.height },
      cursor: { x: point.x - display.bounds.x, y: point.y - display.bounds.y },
    });
  } catch (e) {
    log('캡처 오류', e);
    if (overlay) {
      overlay.show();
      overlay.webContents.send('toast', e.message || String(e));
    }
  } finally {
    busyCapturing = false;
  }
}

function cleanupOldCaptures() {
  try {
    const dayAgo = Date.now() - 24 * 3600 * 1000;
    for (const f of fs.readdirSync(CAPTURE_DIR)) {
      if (!f.startsWith('capture-') && !f.startsWith('attach-')) continue;
      const p = path.join(CAPTURE_DIR, f);
      if (fs.statSync(p).mtimeMs < dayAgo) fs.unlinkSync(p);
    }
  } catch { /* 폴더가 없으면 무시 */ }
}

// ---------- Claude Code ----------
const ANSWER_STYLE_BASE = [
  '[답변 방식]',
  '- 답은 화면 위 작은 말풍선에 표시됩니다. 핵심만 짧게 쓰고, 필요하면 짧은 목록을 쓰세요.',
  '- 이미지를 열었다는 말이나 작업 과정 설명은 쓰지 마세요.',
  '- 사용자가 다른 언어를 요청하지 않으면 한국어로 답하세요.',
];
const SEARCH_RULE = [
  '- 화면만으로 답하기 어렵거나 최신 정보·사실 확인이 필요하면 웹 검색(WebSearch, WebFetch)을 써도 됩니다.',
  '- 웹에서 찾은 내용을 썼다면 답 끝에 "출처: 사이트 이름" 형식으로 짧게 적으세요.',
];
// 설정(웹 검색 허용 여부)에 따라 답변 방식 안내를 만든다
const answerStyle = () => [...ANSWER_STYLE_BASE, ...(config.webSearch ? SEARCH_RULE : [])].join('\n');

// 형광펜용 지시: 답의 근거가 된 화면 글자 줄 번호를 정해진 형식으로 끝에 적게 한다
const SOURCE_RULE = [
  '[근거 표시]',
  '- 답이 위 [화면 글자] 목록의 내용에 근거했다면, 답의 맨 마지막 줄에 근거가 된 줄 번호를 <<근거: 3, 7>> 형식으로 적으세요.',
  '- 형광펜을 칠해 달라는 요청이면 칠할 줄 번호를 같은 형식으로 적으세요.',
  '- 근거는 꼭 필요한 줄만 고르고(보통 1~5줄), 화면 글자가 근거가 아니면 이 줄을 쓰지 마세요.',
  '- 답 본문에는 줄 번호를 언급하지 마세요.',
].join('\n');

function buildPrompt(agent, task, file, px, py, scope, attachments = [], ocrLines = [], mode = 'cli') {
  const target = scope === 'screen'
    ? '화면 전체가 질문의 대상입니다. 가리킨 지점은 참고만 하세요.'
    : '가리킨 지점 바로 주변의 내용이 질문의 대상입니다.';
  const lines = [
    task,
    '',
    '[화면 정보]',
    mode === 'api' ? '- 캡처 이미지: 이 메시지에 첨부된 첫 번째 이미지' : imageHint(agent, file),
    `- 사용자가 가리킨 지점: 이미지 기준 가로 ${px}px, 세로 ${py}px`,
    `- ${target}`,
  ];
  if (attachments.length) {
    lines.push('', '[첨부 파일] 사용자가 함께 보낸 파일입니다. 열어서 질문에 참고하세요.');
    for (const a of attachments) lines.push(mode === 'api' ? `- ${a.name} (이 메시지에 함께 첨부)` : `- ${attachHint(agent, a.file)} (원래 이름: ${a.name})`);
  }
  if (ocrLines.length) {
    lines.push('', '[화면 글자] 캡처 이미지에서 읽어 낸 글자를 줄 단위로 번호를 붙인 것입니다. 글자 인식이라 조금 틀릴 수 있으니 이미지와 함께 보세요.');
    for (const l of ocrLines) lines.push(`${l.id}: ${l.text}`);
    lines.push('', SOURCE_RULE);
  }
  lines.push('', answerStyle());
  return lines.join('\n');
}

// ---------- 글자 인식(OCR) ----------
// 윈도우에 기본으로 들어 있는 OCR을 PowerShell로 부른다. 실패하면 형광펜만 빠지고 답은 그대로 나간다
const OCR_MAX_SIDE = 2400;
const OCR_MAX_LINES = 150;

function runOcr(pngPath) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') { resolve(null); return; }
    const script = unpacked(path.join(__dirname, 'ocr.ps1'));
    const child = spawn('powershell', ['-NoProfile', '-NoLogo', '-ExecutionPolicy', 'Bypass', '-File', script, '-Path', pngPath], { windowsHide: true });
    const out = [];
    child.stdout.on('data', (d) => out.push(d));
    child.on('error', (e) => { log('OCR 실행 실패', e); resolve(null); });
    const timer = setTimeout(() => { killTree(child); }, 20000);
    child.on('close', () => {
      clearTimeout(timer);
      try {
        const j = JSON.parse(Buffer.concat(out).toString('utf8').trim().replace(/^\uFEFF/, ''));
        if (!j.ok) { log('OCR 실패', j.error); resolve(null); return; }
        const lines = Array.isArray(j.lines) ? j.lines : (j.lines ? [j.lines] : []);
        resolve({ width: j.width, height: j.height, lines });
      } catch (e) {
        log('OCR 결과를 읽지 못함', e);
        resolve(null);
      }
    });
  });
}

// 이미지(실제 픽셀)를 OCR해서 각 줄의 위치를 모니터 기준 논리 좌표로 바꿔 돌려준다
// origin: 이미지 왼쪽 위가 모니터의 어느 실제 픽셀인지, k: 논리 좌표 → 실제 픽셀 배율
async function ocrImage(img, origin, k) {
  const { width, height } = img.getSize();
  const f = Math.min(1, OCR_MAX_SIDE / Math.max(width, height));
  const src = f < 1 ? img.resize({ width: Math.round(width * f), height: Math.round(height * f), quality: 'best' }) : img;
  const file = path.join(CAPTURE_DIR, `capture-ocr-${Date.now()}.png`);
  fs.writeFileSync(file, src.toPNG());
  const started = Date.now();
  const r = await runOcr(file);
  if (!r) return [];
  log('OCR', `${r.lines.length}줄`, `${Date.now() - started}ms`);
  return r.lines
    .filter((l) => l && String(l.t || '').trim())
    .slice(0, OCR_MAX_LINES)
    .map((l, i) => ({
      id: i + 1,
      text: String(l.t).trim(),
      box: {
        x: (origin.x + l.x / f) / k,
        y: (origin.y + l.y / f) / k,
        w: l.w / f / k,
        h: l.h / f / k,
      },
    }));
}

// 답 끝의 <<근거: 1, 2>>를 떼어 내고, 그 번호의 줄 위치를 돌려준다
function extractSources(text, ocrLines) {
  const re = /<<\s*근거\s*:\s*([\d,\s]+)>>/g;
  const ids = new Set();
  let m;
  while ((m = re.exec(text))) for (const n of m[1].split(/[,\s]+/)) if (n) ids.add(Number(n));
  const clean = text.replace(re, '').replace(/\s+$/, '');
  const highlights = ocrLines
    .filter((l) => ids.has(l.id))
    .map((l) => ({ ...l.box, text: l.text }));
  return { text: clean, highlights };
}

// 질문한 대화(session)마다 그때 읽은 화면 글자를 기억해서, 이어서 질문할 때도 형광펜을 칠할 수 있게 한다
const sessionLines = new Map();

// 첨부 파일은 Claude Code가 읽을 수 있는 작업 폴더로 복사해서 넘긴다
const MAX_ATTACH = 5;
const MAX_ATTACH_BYTES = 30 * 1024 * 1024;
function copyAttachments(files) {
  const list = [];
  const paths = Array.isArray(files) ? files.slice(0, MAX_ATTACH) : [];
  for (const [i, src] of paths.entries()) {
    try {
      const st = fs.statSync(src);
      if (!st.isFile()) continue;
      if (st.size > MAX_ATTACH_BYTES) return { error: `${path.basename(src)} 파일이 너무 큽니다. 30MB 이하 파일만 보낼 수 있습니다.`, list };
      const name = path.basename(src);
      const safe = name.replace(/[^\w.\-가-힣]/g, '_').slice(-80);
      const file = `attach-${Date.now()}-${i}-${safe}`;
      fs.copyFileSync(src, path.join(CAPTURE_DIR, file));
      list.push({ file, name });
    } catch (e) {
      return { error: `${path.basename(String(src))} 파일을 읽지 못했습니다.`, list };
    }
  }
  return { list };
}

// 윈도우 음성 입력(Win+H)을 띄운다. 매번 PowerShell을 새로 켜면 느려서 하나를 띄워 두고 재사용한다
function pressVoiceTyping() {
  if (process.platform !== 'win32') return;
  if (!keyHelper || keyHelper.exitCode !== null) {
    keyHelper = spawn('powershell', ['-NoProfile', '-NoLogo', '-ExecutionPolicy', 'Bypass', '-Command', '-'], { windowsHide: true });
    keyHelper.on('error', (e) => log('음성 입력 도우미 오류', e));
    keyHelper.stdin.on('error', () => {});
    keyHelper.stdin.write("Add-Type -Name K -Namespace W -MemberDefinition '[DllImport(\"user32.dll\")] public static extern void keybd_event(byte b, byte s, uint f, System.UIntPtr e);'\n");
  }
  keyHelper.stdin.write('[W.K]::keybd_event(0x5B,0,0,[UIntPtr]::Zero); [W.K]::keybd_event(0x48,0,0,[UIntPtr]::Zero); [W.K]::keybd_event(0x48,0,2,[UIntPtr]::Zero); [W.K]::keybd_event(0x5B,0,2,[UIntPtr]::Zero)\n');
}

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') exec(`taskkill /pid ${child.pid} /T /F`);
  else child.kill('SIGKILL');
}

// 고른 AI 도구로 질문을 보낸다 (도구별 실행 방식은 agents.js)
const sessionAgents = new Map(); // sessionId → { agent, mode } 그 대화를 시작한 도구와 방식
function callAgent(agent, prompt, sessionId, onEvent, images = [], attachments = [], modeOverride) {
  const mode = modeOverride || (config.connect[agent] === 'api' ? 'api' : 'cli');
  if (mode === 'api') {
    log('AI', agent, 'API', config.apiModels[agent] || '기본 모델', sessionId ? '이어서' : '새 대화');
    return runApi(agent, {
      prompt,
      sessionId,
      model: config.apiModels[agent] || '',
      key: getKey(agent),
      webSearch: config.webSearch,
      first: sessionId ? null : { dir: CAPTURE_DIR, images, attachments },
      log,
    }, onEvent);
  }
  log('AI', agent, config.models[agent] || '기본 모델', sessionId ? '이어서' : '새 대화');
  return runAgent(agent, {
    prompt,
    sessionId,
    model: config.models[agent] || '',
    path: config.paths[agent] || AGENTS[agent].exe,
    webSearch: config.webSearch,
    images,
    cwd: CAPTURE_DIR,
    log,
  }, onEvent);
}

function streamTo(sender, reqId) {
  return (ev) => {
    if (!sender.isDestroyed()) sender.send('stream', { reqId, ...ev });
  };
}

// ---------- IPC ----------
ipcMain.on('set-ignore', (_e, ignore) => {
  if (!overlay) return;
  if (ignore) overlay.setIgnoreMouseEvents(true, { forward: true });
  else overlay.setIgnoreMouseEvents(false);
});

ipcMain.on('copy', (_e, text) => clipboard.writeText(String(text || '')));

// 창을 주석이 있는 영역만큼만 덮게 줄이거나, 주석이 없으면 숨긴다
ipcMain.handle('set-region', (_e, r) => {
  if (!overlay || !overlayDisplay) return;
  if (!r) { overlay.hide(); return; }
  const b = overlayDisplay.bounds;
  overlay.setBounds({
    x: Math.round(b.x + r.x), y: Math.round(b.y + r.y),
    width: Math.max(1, Math.round(r.w)), height: Math.max(1, Math.round(r.h)),
  });
  if (!overlay.isVisible()) overlay.showInactive();
});

ipcMain.handle('pick-files', async () => {
  // 오버레이가 항상 맨 위에 있으므로 파일 선택 창이 가려지지 않게 잠시 내린다
  overlay.setAlwaysOnTop(false);
  try {
    const r = await dialog.showOpenDialog(overlay, { title: '함께 보낼 파일 고르기', properties: ['openFile', 'multiSelections'] });
    return r.canceled ? [] : r.filePaths;
  } finally {
    overlay.setAlwaysOnTop(true, 'screen-saver');
    overlay.focus();
  }
});

ipcMain.on('voice-typing', () => pressVoiceTyping());
ipcMain.on('open-settings', openSettings);
ipcMain.on('quit', () => app.quit());

ipcMain.handle('ask', async (e, req) => {
  const cap = lastCapture;
  if (!cap) return { error: '캡처한 화면이 없습니다. 단축키를 다시 누르세요.' };

  const preset = req.presetId ? config.presets.find((p) => p.id === req.presetId) : null;
  const question = String(req.question || '').trim();
  if (!preset && !question) return { error: '질문을 입력하세요.' };

  // 빠른 기능은 그 기능의 범위를, 직접 쓴 질문은 입력 바에서 고른 범위를 따른다
  const scope = preset ? preset.scope : (req.scope === 'screen' ? 'screen' : 'around');
  const img = cap.image;
  const { width: iw, height: ih } = img.getSize();
  const k = iw / cap.display.bounds.width; // 논리 좌표 → 실제 픽셀

  let rect;
  if (scope === 'screen') {
    rect = { x: 0, y: 0, width: iw, height: ih };
  } else {
    const w = Math.min(iw, Math.round(config.aroundSize.width * k));
    const h = Math.min(ih, Math.round(config.aroundSize.height * k));
    rect = {
      x: clamp(Math.round(req.x * k - w / 2), 0, iw - w),
      y: clamp(Math.round(req.y * k - h / 2), 0, ih - h),
      width: w,
      height: h,
    };
  }

  const cropped = scope === 'screen' ? img : img.crop(rect);
  fs.mkdirSync(CAPTURE_DIR, { recursive: true });
  const file = `capture-${Date.now()}.png`;
  fs.writeFileSync(path.join(CAPTURE_DIR, file), cropped.toPNG());

  const px = Math.round(req.x * k - rect.x);
  const py = Math.round(req.y * k - rect.y);

  let task = preset ? preset.prompt : question;
  if (preset && question) task += `\n추가 요청: ${question}`;

  const attached = copyAttachments(req.files);
  if (attached.error) return { error: attached.error };

  let ocrLines = [];
  if (config.highlight !== false) {
    ocrLines = await ocrImage(cropped, { x: rect.x, y: rect.y }, k);
  }

  log('질문', preset ? preset.name : question, file, attached.list.length ? `첨부 ${attached.list.length}개` : '');
  const agent = AGENTS[req.agent] ? req.agent : config.agent;
  const mode = config.connect[agent] === 'api' ? 'api' : 'cli';
  const prompt = buildPrompt(agent, task, file, px, py, scope, attached.list, ocrLines, mode);
  let raw;
  if (mode === 'api') {
    // API는 캡처를 첫 이미지로, 첨부는 형식에 맞게(이미지·PDF·글) 함께 보낸다
    raw = await callAgent(agent, prompt, null, streamTo(e.sender, req.reqId), [file], attached.list);
  } else {
    // Codex는 이미지를 -i로 따로 붙인다 (첨부한 그림 파일도 함께)
    const images = [file, ...attached.list.filter((a) => /\.(png|jpe?g|gif|webp|bmp)$/i.test(a.file)).map((a) => a.file)];
    raw = await callAgent(agent, prompt, null, streamTo(e.sender, req.reqId), images);
  }
  if (raw.sessionId) sessionAgents.set(raw.sessionId, { agent, mode });
  let result = raw;
  if (!raw.error) {
    const src = extractSources(raw.text || '', ocrLines);
    result = { ...raw, text: src.text, highlights: src.highlights };
    if (raw.sessionId && ocrLines.length) sessionLines.set(raw.sessionId, ocrLines);
    if (src.highlights.length) log('형광펜', `${src.highlights.length}줄`);
  }
  log('응답', result.error ? `오류: ${result.error}` : `${(result.text || '').length}자`);
  return result;
});

ipcMain.handle('follow-up', async (e, req) => {
  const question = String(req.question || '').trim();
  if (!question) return { error: '질문을 입력하세요.' };
  const ocrLines = sessionLines.get(req.sessionId) || [];
  const rule = ocrLines.length ? `\n\n${SOURCE_RULE}\n(줄 번호는 처음에 준 [화면 글자] 목록 기준입니다)` : '';
  const prev = sessionAgents.get(req.sessionId) || { agent: config.agent };
  const raw = await callAgent(prev.agent, `${question}${rule}\n\n${answerStyle()}`, req.sessionId, streamTo(e.sender, req.reqId), [], [], prev.mode);
  if (raw.sessionId) sessionAgents.set(raw.sessionId, prev);
  if (raw.error) return raw;
  const src = extractSources(raw.text || '', ocrLines);
  if (raw.sessionId && ocrLines.length) sessionLines.set(raw.sessionId, ocrLines);
  return { ...raw, text: src.text, highlights: src.highlights };
});

// ---------- 형광펜 아래 화면이 바뀌었는지 살피기 ----------
// 형광펜은 캡처한 순간의 위치에 그려지므로, 스크롤 등으로 그 아래 화면이 바뀌면 알려서 숨기게 한다.
// 주석 창 자체도 캡처에 찍히므로, 처음 찍은 모습을 기준으로 삼고 그 뒤의 변화만 본다.
const watchers = new Map(); // annId → { rects, base }
let watchTimer = null;
let pickActive = false;
const WATCH_SCALE = 0.5;

function sampleRects(bitmap, size, rects) {
  // 각 영역을 4px 간격으로 훑어 밝기 값을 모은다
  const out = [];
  for (const r of rects) {
    const x1 = Math.max(0, Math.floor(r.x * WATCH_SCALE)); const y1 = Math.max(0, Math.floor(r.y * WATCH_SCALE));
    const x2 = Math.min(size.width, Math.ceil((r.x + r.w) * WATCH_SCALE)); const y2 = Math.min(size.height, Math.ceil((r.y + r.h) * WATCH_SCALE));
    for (let y = y1; y < y2; y += 2) {
      for (let x = x1; x < x2; x += 4) {
        const i = (y * size.width + x) * 4;
        out.push((bitmap[i] + bitmap[i + 1] + bitmap[i + 2]) / 3);
      }
    }
  }
  return out;
}

async function watchTick() {
  if (!watchers.size) { clearInterval(watchTimer); watchTimer = null; return; }
  if (pickActive || !overlayDisplay) return;
  try {
    const d = overlayDisplay;
    const scale = (d.scaleFactor || 1) * WATCH_SCALE;
    const size = { width: Math.round(d.bounds.width * scale), height: Math.round(d.bounds.height * scale) };
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
    const src = sources.find((s) => s.display_id === String(d.id)) || sources[0];
    if (!src) return;
    const img = src.thumbnail;
    const real = img.getSize();
    const bmp = img.toBitmap();
    // 논리 좌표 → 이 썸네일 픽셀로: WATCH_SCALE을 곱하되 실제 크기에 맞춰 보정
    const adj = real.width / (d.bounds.width * WATCH_SCALE);
    for (const [annId, w] of watchers) {
      const rects = w.rects.map((r) => ({ x: r.x * adj, y: r.y * adj, w: r.w * adj, h: r.h * adj }));
      const vals = sampleRects(bmp, real, rects);
      if (!w.base) { w.base = vals; continue; }
      let diff = 0;
      const n = Math.min(vals.length, w.base.length);
      for (let i = 0; i < n; i++) diff += Math.abs(vals[i] - w.base[i]);
      diff = n ? diff / n : 0;
      if (diff > 14) {
        watchers.delete(annId);
        log('형광펜 아래 화면 바뀜', Math.round(diff));
        if (overlay && !overlay.isDestroyed()) overlay.webContents.send('highlights-stale', { annId });
      }
    }
  } catch (e) {
    log('형광펜 감시 오류', e);
  }
}

ipcMain.on('watch-highlights', (_e, { annId, rects }) => {
  if (!rects || !rects.length) { watchers.delete(annId); return; }
  watchers.set(annId, { rects, base: null });
  if (!watchTimer) watchTimer = setInterval(watchTick, 1500);
});
ipcMain.on('unwatch-highlights', (_e, { annId }) => watchers.delete(annId));
ipcMain.on('pick-ended', () => {
  pickActive = false;
  // 지점 고르기 화면이 사라진 뒤의 모습을 새 기준으로 삼는다
  for (const w of watchers.values()) w.base = null;
});

// 같은 문장이 지금 화면 어디에 있는지 글자로 다시 찾는다 (AI를 다시 부르지 않는다)
function norm(s) {
  return String(s).toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
}
function similarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const grams = (s) => { const g = new Map(); for (let i = 0; i < s.length - 1; i++) { const k = s.slice(i, i + 2); g.set(k, (g.get(k) || 0) + 1); } return g; };
  const ga = grams(a); const gb = grams(b);
  let inter = 0;
  for (const [k, v] of ga) inter += Math.min(v, gb.get(k) || 0);
  return (2 * inter) / (Math.max(1, a.length - 1) + Math.max(1, b.length - 1));
}

ipcMain.handle('refind-highlights', async (_e, { texts }) => {
  const d = overlayDisplay;
  if (!d || !Array.isArray(texts) || !texts.length) return [];
  const wasVisible = overlay.isVisible();
  if (wasVisible) { overlay.hide(); await wait(150); }
  let image;
  try { image = await captureDisplay(d); } finally { if (wasVisible) overlay.showInactive(); }
  const k = image.getSize().width / d.bounds.width;
  const lines = await ocrImage(image, { x: 0, y: 0 }, k);
  const found = [];
  for (const t of texts) {
    const nt = norm(t);
    let best = null; let bestScore = 0;
    for (const l of lines) {
      const sc = similarity(nt, norm(l.text));
      if (sc > bestScore) { bestScore = sc; best = l; }
    }
    if (best && bestScore >= 0.6) found.push({ ...best.box, text: best.text });
  }
  log('형광펜 다시 찾기', `${found.length}/${texts.length}`);
  return found;
});

// 화면 쪽으로 보내는 설정에는 키를 넣지 않는다 (있는지 여부만)
function publicConfig() {
  const { keys, ...rest } = config;
  return { ...rest, hasKeys: Object.fromEntries(Object.keys(AGENTS).map((id) => [id, !!(keys && keys[id])])) };
}
function agentInfo() {
  const st = agentStatus();
  return Object.fromEntries(Object.entries(AGENTS).map(([id, a]) => [id, {
    label: a.label, product: a.product, models: a.models, apiModels: API_MODELS[id],
    keyPage: KEY_PAGES[id], ...st[id],
  }]));
}

ipcMain.handle('get-config', async () => {
  installedCache = await detectInstalled(config.paths);
  return { config: publicConfig(), defaults: { ...DEFAULT_CONFIG, keys: undefined }, agents: agentInfo(), version: app.getVersion() };
});

ipcMain.handle('save-config', (_e, next) => {
  const presets = (Array.isArray(next.presets) ? next.presets : [])
    .map((p, i) => ({
      id: String(p.id || `p${Date.now()}${i}`),
      name: String(p.name || '').trim().slice(0, 4),
      symbol: String(p.symbol || '').trim().slice(0, 10),
      icon: /^[a-z]{1,20}$/.test(p.icon || '') ? p.icon : '',
      scope: p.scope === 'screen' ? 'screen' : 'around',
      prompt: String(p.prompt || '').trim(),
    }))
    .filter((p) => p.name && p.prompt);

  const candidate = {
    hotkey: String(next.hotkey || '').trim() || DEFAULT_CONFIG.hotkey,
    font: ['orbit', 'pretendard', 'system'].includes(next.font) ? next.font : 'orbit',
    autoSpeak: !!next.autoSpeak,
    highlight: next.highlight !== false,
    webSearch: next.webSearch !== false,
    askScope: next.askScope === 'screen' ? 'screen' : 'around',
    configVersion: 3,
    setupDone: config.setupDone,
    launchAtLogin: next.launchAtLogin !== false,
    agent: AGENTS[next.agent] ? next.agent : 'claude',
    connect: Object.fromEntries(Object.keys(AGENTS).map((id) => [id, (next.connect || {})[id] === 'api' ? 'api' : 'cli'])),
    apiModels: Object.fromEntries(Object.keys(AGENTS).map((id) => {
      const v = String((next.apiModels || {})[id] || '').trim();
      return [id, /^[\w.\-:\[\]]*$/.test(v) ? v : ''];
    })),
    keys: { ...(config.keys || {}) },
    models: Object.fromEntries(Object.keys(AGENTS).map((id) => {
      const v = String((next.models || {})[id] || '').trim();
      return [id, /^[\w.\-:\[\]]*$/.test(v) ? v : ''];
    })),
    paths: Object.fromEntries(Object.keys(AGENTS).map((id) => [id, String((next.paths || {})[id] || '').trim() || AGENTS[id].exe])),
    aroundSize: {
      width: clamp(Number(next.aroundSize?.width) || 900, 200, 4000),
      height: clamp(Number(next.aroundSize?.height) || 560, 150, 4000),
    },
    presets,
  };

  if (!registerHotkey(candidate.hotkey)) {
    registerHotkey(config.hotkey);
    return { ok: false, error: `${candidate.hotkey}는 등록할 수 없습니다. 다른 프로그램이 쓰고 있거나 형식이 맞지 않습니다.` };
  }

  // 새로 넣은 키는 암호화해서 저장하고, 지우기를 누른 키는 뺀다
  const prevKeys = config.keys;
  config = candidate;
  try {
    for (const [id, k] of Object.entries(next.newKeys || {})) {
      if (AGENTS[id] && String(k || '').trim()) setKey(id, String(k).trim());
    }
  } catch (e) {
    config.keys = prevKeys;
    return { ok: false, error: e.message };
  }
  for (const id of Array.isArray(next.clearKeys) ? next.clearKeys : []) if (config.keys) delete config.keys[id];
  saveConfig(config);
  applyLoginItem();
  if (tray) tray.setToolTip(`Stannum · ${config.hotkey}`);
  return { ok: true, config: publicConfig(), agents: agentInfo() };
});

// ---------- 시작 도우미 ----------
let setupWin = null;
function openSetup() {
  if (setupWin && !setupWin.isDestroyed()) { setupWin.show(); setupWin.focus(); return; }
  setupWin = new BrowserWindow({
    width: 600,
    height: 700,
    resizable: false,
    maximizable: false,
    title: 'Stannum 시작하기',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'setup-preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  setupWin.loadFile('setup.html');
}

ipcMain.on('open-setup', openSetup);
ipcMain.handle('setup-status', async () => {
  installedCache = await detectInstalled(config.paths);
  return { agents: agentInfo(), hotkey: config.hotkey, agent: config.agent };
});
ipcMain.handle('setup-install', async (e, id) => {
  if (!AGENTS[id]) return { ok: false, error: '알 수 없는 AI입니다.' };
  log('설치 시작', id);
  const r = await installAgent(id, (line) => { if (!e.sender.isDestroyed()) e.sender.send('setup-line', line); });
  log('설치 결과', id, r);
  if (r.ok) {
    config.paths[id] = r.path;
    installedCache = { ...(installedCache || {}), [id]: true };
    saveConfig(config);
  }
  return r;
});
ipcMain.handle('setup-login', async (_e, id) => {
  if (!AGENTS[id]) return { ok: false };
  const p = await resolveExe(id, config.paths[id]);
  if (p) { config.paths[id] = p; saveConfig(config); }
  return { ok: openLogin(id, p || config.paths[id]) };
});
ipcMain.handle('setup-check', async (_e, id) => {
  if (!AGENTS[id]) return { ok: false, error: '알 수 없는 AI입니다.' };
  const p = await resolveExe(id, config.paths[id]);
  if (!p) return { ok: false, error: `${AGENTS[id].product}가 아직 설치되지 않았습니다.` };
  config.paths[id] = p;
  const r = await checkAgent(id, p, log);
  log('연결 확인', id, r.ok ? '성공' : r.error);
  return r;
});
ipcMain.handle('setup-key', async (_e, { id, key }) => {
  if (!AGENTS[id]) return { ok: false, error: '알 수 없는 AI입니다.' };
  const k = String(key || '').trim();
  if (!k) return { ok: false, error: '키를 붙여 넣으세요.' };
  const r = await testKey(id, k, config.apiModels[id] || '');
  log('API 키 확인', id, r.ok ? '성공' : r.error);
  if (!r.ok) return r;
  try { setKey(id, k); } catch (err) { return { ok: false, error: err.message }; }
  saveConfig(config);
  return { ok: true };
});
ipcMain.handle('setup-finish', (_e, { id, mode }) => {
  if (AGENTS[id]) {
    config.agent = id;
    config.connect[id] = mode === 'api' ? 'api' : 'cli';
  }
  config.setupDone = true;
  saveConfig(config);
  log('시작 도우미 완료', id, mode);
  return { ok: true, hotkey: config.hotkey };
});
ipcMain.on('open-external', (_e, url) => {
  // 키 발급 페이지 같은 정해 둔 주소만 연다
  const allowed = Object.values(KEY_PAGES).map((k) => k.url).concat(['https://github.com/skadmstjr/stannum']);
  if (allowed.includes(url)) shell.openExternal(url);
});
ipcMain.on('setup-close', () => { if (setupWin && !setupWin.isDestroyed()) setupWin.close(); });

// ---------- 윈도우 시작 시 실행 · 자동 업데이트 (설치판에서만) ----------
function applyLoginItem() {
  if (!app.isPackaged || process.platform !== 'win32') return;
  app.setLoginItemSettings({ openAtLogin: config.launchAtLogin !== false });
}
function checkForUpdates() {
  if (!app.isPackaged) return;
  try {
    const { autoUpdater } = require('electron-updater');
    autoUpdater.logger = { info: (m) => log('업데이트', m), warn: (m) => log('업데이트 경고', m), error: (m) => log('업데이트 오류', m), debug: () => {} };
    autoUpdater.on('update-downloaded', (info) => {
      log('업데이트 받음', info.version);
      if (tray && process.platform === 'win32') {
        tray.displayBalloon({ title: `Stannum ${info.version} 준비됨`, content: '다음에 Stannum을 다시 켤 때 새 버전이 적용됩니다.' });
      }
    });
    autoUpdater.checkForUpdates().catch((e) => log('업데이트 확인 실패', e));
    setInterval(() => autoUpdater.checkForUpdates().catch(() => {}), 6 * 60 * 60 * 1000);
  } catch (e) {
    log('업데이트 기능을 불러오지 못함', e);
  }
}

// ---------- 앱 ----------
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => (config && !config.setupDone ? openSetup() : openSettings()));

  app.whenReady().then(() => {
    log('시작', `electron ${process.versions.electron}`);
    config = loadConfig();
    detectInstalled(config.paths).then((m) => { installedCache = m; log('AI 도구 설치 여부', m); });
    fs.mkdirSync(CAPTURE_DIR, { recursive: true });
    cleanupOldCaptures();
    createOverlay();
    createTray();

    applyLoginItem();
    checkForUpdates();
    if (!config.setupDone) {
      registerHotkey(config.hotkey);
      openSetup();
    } else if (!registerHotkey(config.hotkey)) {
      openSettings();
    } else if (process.platform === 'win32') {
      tray.displayBalloon({
        title: 'Stannum이 실행되었습니다',
        content: `${config.hotkey}를 누른 다음 질문할 곳을 클릭하세요.`,
      });
    }
  });

  // 오버레이가 항상 떠 있으므로 창이 모두 닫혀도 종료하지 않는다
  app.on('window-all-closed', () => {});
  app.on('will-quit', () => {
    log('종료');
    globalShortcut.unregisterAll();
    if (keyHelper && keyHelper.exitCode === null) keyHelper.kill();
  });
}
