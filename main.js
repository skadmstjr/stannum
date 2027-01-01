// Stannum — main process
// Hotkey → screen capture → pick a point on the overlay → (text recognition) → ask the AI (CLI or API key) → show notes and highlights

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
const I18N = require('./i18n');
const { t } = I18N;

// In the installed app, files live in a read-only archive (app.asar). Files run by outside programs use the unpacked copy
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
  connect: { claude: 'cli', codex: 'cli', gemini: 'cli' }, // cli: installed tool (subscription) · api: API key
  models: { claude: '', codex: '', gemini: '' },
  apiModels: { claude: '', codex: '', gemini: '' },
  keys: {}, // API keys locked with Windows encryption (DPAPI). Never sent to the windows
  paths: { claude: 'claude', codex: 'codex', gemini: 'agy' },
  aroundSize: { width: 900, height: 560 },
  language: 'en', // en | ko. A new install follows the Windows language
  presets: I18N.defaultPresets('en'),
};

const CAPTURE_DIR = path.join(os.tmpdir(), 'stannum');
// The log lives next to the settings (%APPDATA%\\Stannum); the installed app folder is not writable
const LOG_FILE = path.join(app.isPackaged ? app.getPath('userData') : __dirname, 'stannum-log.txt');

// Keep a log so problems can be traced
function log(...parts) {
  const line = parts.map((p) => (p instanceof Error ? p.stack : typeof p === 'string' ? p : JSON.stringify(p))).join(' ');
  try { fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true }); fs.appendFileSync(LOG_FILE, `[${new Date().toLocaleString()}] ${line}\n`, 'utf8'); } catch { /* ignore */ }
}
process.on('uncaughtException', (e) => log('Error', e));
process.on('unhandledRejection', (e) => log('Error (async)', e));
const CLAUDE_TIMEOUT_MS = 180000;

let config;
let overlay = null;
let settingsWin = null;
let tray = null;
let overlayDisplayId = null;
let overlayDisplay = null;
let keyHelper = null;
let installedCache = null; // Which AI tools are installed (checked at start and when settings open)
let lastCapture = null; // { image, display }
let busyCapturing = false;

// ---------- Settings ----------
function configPath() {
  return path.join(app.getPath('userData'), 'config.json');
}

function loadConfig() {
  // Bring over settings saved under the old app name (주석)
  const legacy = path.join(app.getPath('appData'), '주석', 'config.json');
  try {
    if (!fs.existsSync(configPath()) && fs.existsSync(legacy)) {
      fs.mkdirSync(path.dirname(configPath()), { recursive: true });
      fs.copyFileSync(legacy, configPath());
    }
  } catch { /* ignore */ }
  try {
    const raw = JSON.parse(fs.readFileSync(configPath(), 'utf8'));
    const c = { ...structuredClone(DEFAULT_CONFIG), ...raw };
    // Anyone using Stannum before the language setting existed was using Korean
    if (!I18N.LANGS.includes(raw.language)) c.language = 'ko';
    // Default actions with no menu label, or the old two-letter symbols (Ex, Tr…), get the English word
    const OLD = ['Ex', 'Tr', 'Su', 'So', 'Rv'];
    for (const p of c.presets || []) {
      const d = DEFAULT_CONFIG.presets.find((x) => x.id === p.id);
      if (d && (!p.symbol || OLD.includes(p.symbol))) p.symbol = d.symbol;
      if (d && !p.icon) p.icon = d.icon;
    }
    // Move the model and path from older settings (Claude only) to the new format
    c.models = { ...DEFAULT_CONFIG.models, ...(raw.models || {}) };
    c.paths = { ...DEFAULT_CONFIG.paths, ...(raw.paths || {}) };
    c.connect = { ...DEFAULT_CONFIG.connect, ...(raw.connect || {}) };
    c.apiModels = { ...DEFAULT_CONFIG.apiModels, ...(raw.apiModels || {}) };
    c.keys = { ...(raw.keys || {}) };
    // Anyone using Stannum before the setup guide existed is already set up
    if (raw.setupDone === undefined) c.setupDone = true;
    if (!raw.models && raw.model) c.models.claude = raw.model;
    if (!raw.paths && raw.claudePath) c.paths.claude = raw.claudePath;
    if (!AGENTS[c.agent]) c.agent = 'claude';
    // Gemini CLI became Antigravity CLI, with a new program name and model names
    if (c.paths.gemini === 'gemini') c.paths.gemini = 'agy';
    if (['flash-lite', 'flash', 'pro'].includes(c.models.gemini)) c.models.gemini = '';
    // If a typed model name (e.g. Sonnet) differs from a list value only in case, use the list value
    for (const id of Object.keys(AGENTS)) {
      const hit = AGENTS[id].models.find(([v]) => v && v.toLowerCase() === String(c.models[id] || '').toLowerCase());
      if (hit) c.models[id] = hit[0];
    }
    delete c.model; delete c.claudePath;
    // Settings from before highlighting existed get the Highlight action
    if (!raw.configVersion || raw.configVersion < 2) {
      if (!c.presets.some((p) => p.id === 'p6')) c.presets.push(I18N.defaultPresets(c.language).find((p) => p.id === 'p6'));
    }
    if (!raw.configVersion || raw.configVersion < 3) {
      c.configVersion = 3;
      try { saveConfig(c); } catch { /* ignore */ }
    }
    return c;
  } catch {
    // First install: start in Korean if Windows is in Korean
    const lang = String(app.getLocale() || '').toLowerCase().startsWith('ko') ? 'ko' : 'en';
    return { ...structuredClone(DEFAULT_CONFIG), language: lang, presets: I18N.defaultPresets(lang) };
  }
}

// When the language changes and the quick actions were never edited, switch them to the new language's defaults
function samePresets(a, b) {
  const pick = (p) => [p.id, p.name, p.symbol, p.icon, p.scope, p.prompt].join('\u0001');
  return a.length === b.length && a.every((p, i) => pick(p) === pick(b[i]));
}
function switchLanguage(c, lang) {
  if (!I18N.LANGS.includes(lang) || c.language === lang) return c;
  const untouched = samePresets(c.presets || [], I18N.defaultPresets(c.language));
  return { ...c, language: lang, presets: untouched ? I18N.defaultPresets(lang) : c.presets };
}
function applyLanguage() {
  I18N.setLang(config.language);
  if (tray) buildTrayMenu();
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.setTitle(t('app.settingsTitle'));
  if (setupWin && !setupWin.isDestroyed()) setupWin.setTitle(t('app.setupTitle'));
}

function saveConfig(c) {
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(c, null, 2), 'utf8');
}

// ---------- API keys ----------
function getKey(id) {
  const v = config.keys && config.keys[id];
  if (!v) return '';
  try { return safeStorage.decryptString(Buffer.from(v, 'base64')); } catch { return ''; }
}
function setKey(id, key) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error(t('err.keyStorage'));
  config.keys = { ...(config.keys || {}), [id]: safeStorage.encryptString(key).toString('base64') };
}

// Whether each AI is usable now: its tool is installed or its key is saved, depending on the connection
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
    log('Register hotkey', accel, ok ? 'ok' : 'failed');
    return ok;
  } catch (e) {
    log('Hotkey registration error', accel, e);
    return false;
  }
}

// ---------- Windows ----------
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
    log('Overlay', msg);
  });
  overlay.webContents.on('render-process-gone', (_e, d) => log('Overlay process gone', d));

  // During development, reload the overlay when its files change
  let reloadTimer;
  if (app.isPackaged) return;
  try {
    fs.watch(__dirname, (_ev, name) => {
      if (!name || !/^overlay\.(css|js|html)$/.test(name)) return;
      clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => {
        log('Reloaded overlay', name);
        overlay.webContents.reloadIgnoringCache();
      }, 300);
    });
  } catch (e) { log('File watch failed', e); }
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
    title: t('app.settingsTitle'),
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
  buildTrayMenu();
  tray.on('click', openSettings);
}
function buildTrayMenu() {
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: t('tray.settings'), click: openSettings },
    { label: t('tray.clear'), click: () => overlay && overlay.webContents.send('clear') },
    { type: 'separator' },
    { label: t('tray.quit'), click: () => app.quit() },
  ]));
}

// ---------- Capture ----------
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
  if (!src || src.thumbnail.isEmpty()) throw new Error(t('err.captureFailed'));
  return src.thumbnail;
}

async function startAsk() {
  if (busyCapturing) return;
  busyCapturing = true;
  log('Hotkey pressed');
  try {
    const point = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(point);

    // Hide existing notes for a moment so they are not in the capture
    if (overlay.isVisible()) {
      overlay.hide();
      await wait(150);
    }

    const image = await captureDisplay(display);
    log('Captured', image.getSize());
    lastCapture = { image, display };

    if (overlayDisplayId !== display.id) {
      overlay.webContents.send('clear');
      overlayDisplayId = display.id;
    }
    // Cover the whole monitor only while picking a point (otherwise only the notes' area)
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
      language: config.language,
      agent: config.agent,
      agents: (() => {
        const st = agentStatus();
        return Object.entries(AGENTS).map(([id, a]) => ({ id, label: a.label, installed: st[id].ready }));
      })(),
      screen: { w: display.bounds.width, h: display.bounds.height },
      cursor: { x: point.x - display.bounds.x, y: point.y - display.bounds.y },
    });
  } catch (e) {
    log('Capture error', e);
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
  } catch { /* ignore a missing folder */ }
}

// ---------- Claude Code ----------
// How to answer (depends on the language and whether web search is allowed)
const answerStyle = () => [
  t('prompt.styleHeader'),
  t('prompt.styleBubble'),
  t('prompt.styleNoProcess'),
  t('prompt.styleLanguage'),
  ...(config.webSearch ? [t('prompt.search'), t('prompt.searchCite')] : []),
].join('\n');

// For highlighting: have the AI end its answer with the numbers of the screen-text lines it relied on
const sourceRule = () => [
  t('prompt.sourceHeader'),
  t('prompt.source1'),
  t('prompt.source2'),
  t('prompt.source3'),
  t('prompt.source4'),
].join('\n');

function buildPrompt(agent, task, file, px, py, scope, attachments = [], ocrLines = [], mode = 'cli') {
  const target = scope === 'screen' ? t('prompt.scopeScreen') : t('prompt.scopeAround');
  const lines = [
    task,
    '',
    t('prompt.screenHeader'),
    mode === 'api' ? t('prompt.imageApi') : imageHint(agent, file),
    t('prompt.point', { x: px, y: py }),
    `- ${target}`,
  ];
  if (attachments.length) {
    lines.push('', t('prompt.attachHeader'));
    for (const a of attachments) {
      lines.push(mode === 'api' ? t('prompt.attachApi', { name: a.name }) : t('prompt.attachCli', { path: attachHint(agent, a.file), name: a.name }));
    }
  }
  if (ocrLines.length) {
    lines.push('', t('prompt.ocrHeader'));
    for (const l of ocrLines) lines.push(`${l.id}: ${l.text}`);
    lines.push('', sourceRule());
  }
  lines.push('', answerStyle());
  return lines.join('\n');
}

// ---------- Text recognition (OCR) ----------
// Calls the OCR built into Windows through PowerShell. If it fails, only highlighting is skipped
const OCR_MAX_SIDE = 2400;
const OCR_MAX_LINES = 150;

function runOcr(pngPath) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') { resolve(null); return; }
    const script = unpacked(path.join(__dirname, 'ocr.ps1'));
    const child = spawn('powershell', ['-NoProfile', '-NoLogo', '-ExecutionPolicy', 'Bypass', '-File', script, '-Path', pngPath], { windowsHide: true });
    const out = [];
    child.stdout.on('data', (d) => out.push(d));
    child.on('error', (e) => { log('OCR could not start', e); resolve(null); });
    const timer = setTimeout(() => { killTree(child); }, 20000);
    child.on('close', () => {
      clearTimeout(timer);
      try {
        const j = JSON.parse(Buffer.concat(out).toString('utf8').trim().replace(/^\uFEFF/, ''));
        if (!j.ok) { log('OCR failed', j.error); resolve(null); return; }
        const lines = Array.isArray(j.lines) ? j.lines : (j.lines ? [j.lines] : []);
        resolve({ width: j.width, height: j.height, lines });
      } catch (e) {
        log('Could not read OCR output', e);
        resolve(null);
      }
    });
  });
}

// Run OCR on an image (physical pixels) and return each line's position in the monitor's logical coordinates
// origin: the physical pixel of the image's top-left corner; k: logical → physical scale
async function ocrImage(img, origin, k) {
  const { width, height } = img.getSize();
  const f = Math.min(1, OCR_MAX_SIDE / Math.max(width, height));
  const src = f < 1 ? img.resize({ width: Math.round(width * f), height: Math.round(height * f), quality: 'best' }) : img;
  const file = path.join(CAPTURE_DIR, `capture-ocr-${Date.now()}.png`);
  fs.writeFileSync(file, src.toPNG());
  const started = Date.now();
  const r = await runOcr(file);
  if (!r) return [];
  log('OCR', `${r.lines.length} lines`, `${Date.now() - started}ms`);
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

// Strip the trailing <<source: 1, 2>> (or <<근거: …>>) tag and return those lines' positions
function extractSources(text, ocrLines) {
  const re = /<<\s*(?:근거|sources?)\s*:\s*([\d,\s]+)>>/gi;
  const ids = new Set();
  let m;
  while ((m = re.exec(text))) for (const n of m[1].split(/[,\s]+/)) if (n) ids.add(Number(n));
  const clean = text.replace(re, '').replace(/\s+$/, '');
  const highlights = ocrLines
    .filter((l) => ids.has(l.id))
    .map((l) => ({ ...l.box, text: l.text }));
  return { text: clean, highlights };
}

// Remember each conversation's screen text so follow-up answers can highlight too
const sessionLines = new Map();

// Copy attachments into the working folder the AI tools can read
const MAX_ATTACH = 5;
const MAX_ATTACH_BYTES = 30 * 1024 * 1024;
function copyAttachments(files) {
  const list = [];
  const paths = Array.isArray(files) ? files.slice(0, MAX_ATTACH) : [];
  for (const [i, src] of paths.entries()) {
    try {
      const st = fs.statSync(src);
      if (!st.isFile()) continue;
      if (st.size > MAX_ATTACH_BYTES) return { error: t('err.fileTooBig', { name: path.basename(src) }), list };
      const name = path.basename(src);
      const safe = name.replace(/[^\w.\-가-힣]/g, '_').slice(-80);
      const file = `attach-${Date.now()}-${i}-${safe}`;
      fs.copyFileSync(src, path.join(CAPTURE_DIR, file));
      list.push({ file, name });
    } catch (e) {
      return { error: t('err.fileUnreadable', { name: path.basename(String(src)) }), list };
    }
  }
  return { list };
}

// Open Windows voice typing (Win+H). Starting PowerShell each time is slow, so one helper stays running
function pressVoiceTyping() {
  if (process.platform !== 'win32') return;
  if (!keyHelper || keyHelper.exitCode !== null) {
    keyHelper = spawn('powershell', ['-NoProfile', '-NoLogo', '-ExecutionPolicy', 'Bypass', '-Command', '-'], { windowsHide: true });
    keyHelper.on('error', (e) => log('Voice typing helper error', e));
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

// Send the question to the chosen AI (see agents.js and apiAgents.js)
const sessionAgents = new Map(); // sessionId → { agent, mode } that started the conversation
function callAgent(agent, prompt, sessionId, onEvent, images = [], attachments = [], modeOverride) {
  const mode = modeOverride || (config.connect[agent] === 'api' ? 'api' : 'cli');
  if (mode === 'api') {
    log('AI', agent, 'API', config.apiModels[agent] || 'default model', sessionId ? 'follow-up' : 'new');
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
  log('AI', agent, config.models[agent] || 'default model', sessionId ? 'follow-up' : 'new');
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

// Shrink the window to the notes' area, or hide it when there are none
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
  // The overlay is always on top, so lower it briefly so the file dialog is not hidden
  overlay.setAlwaysOnTop(false);
  try {
    const r = await dialog.showOpenDialog(overlay, { title: t('ov.pickFilesTitle'), properties: ['openFile', 'multiSelections'] });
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
  if (!cap) return { error: t('err.noCapture') };

  const preset = req.presetId ? config.presets.find((p) => p.id === req.presetId) : null;
  const question = String(req.question || '').trim();
  if (!preset && !question) return { error: t('err.emptyQuestion') };

  // Quick actions use their own area; typed questions use the one chosen in the input bar
  const scope = preset ? preset.scope : (req.scope === 'screen' ? 'screen' : 'around');
  const img = cap.image;
  const { width: iw, height: ih } = img.getSize();
  const k = iw / cap.display.bounds.width; // logical → physical pixels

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
  if (preset && question) task += `\n${t('prompt.extra', { text: question })}`;

  const attached = copyAttachments(req.files);
  if (attached.error) return { error: attached.error };

  let ocrLines = [];
  if (config.highlight !== false) {
    ocrLines = await ocrImage(cropped, { x: rect.x, y: rect.y }, k);
  }

  log('Question', preset ? preset.name : question, file, attached.list.length ? `${attached.list.length} attachment(s)` : '');
  const agent = AGENTS[req.agent] ? req.agent : config.agent;
  const mode = config.connect[agent] === 'api' ? 'api' : 'cli';
  const prompt = buildPrompt(agent, task, file, px, py, scope, attached.list, ocrLines, mode);
  let raw;
  if (mode === 'api') {
    // API mode sends the capture as the first image and attachments by type (image, PDF, text)
    raw = await callAgent(agent, prompt, null, streamTo(e.sender, req.reqId), [file], attached.list);
  } else {
    // Codex takes images separately with -i (attached images too)
    const images = [file, ...attached.list.filter((a) => /\.(png|jpe?g|gif|webp|bmp)$/i.test(a.file)).map((a) => a.file)];
    raw = await callAgent(agent, prompt, null, streamTo(e.sender, req.reqId), images);
  }
  if (raw.sessionId) sessionAgents.set(raw.sessionId, { agent, mode });
  let result = raw;
  if (!raw.error) {
    const src = extractSources(raw.text || '', ocrLines);
    result = { ...raw, text: src.text, highlights: src.highlights };
    if (raw.sessionId && ocrLines.length) sessionLines.set(raw.sessionId, ocrLines);
    if (src.highlights.length) log('Highlight', `${src.highlights.length} lines`);
  }
  log('Answer', result.error ? `error: ${result.error}` : `${(result.text || '').length} chars`);
  return result;
});

ipcMain.handle('follow-up', async (e, req) => {
  const question = String(req.question || '').trim();
  if (!question) return { error: t('err.emptyQuestion') };
  const ocrLines = sessionLines.get(req.sessionId) || [];
  const rule = ocrLines.length ? `\n\n${sourceRule()}\n${t('prompt.sourceFollow')}` : '';
  const prev = sessionAgents.get(req.sessionId) || { agent: config.agent };
  const raw = await callAgent(prev.agent, `${question}${rule}\n\n${answerStyle()}`, req.sessionId, streamTo(e.sender, req.reqId), [], [], prev.mode);
  if (raw.sessionId) sessionAgents.set(raw.sessionId, prev);
  if (raw.error) return raw;
  const src = extractSources(raw.text || '', ocrLines);
  if (raw.sessionId && ocrLines.length) sessionLines.set(raw.sessionId, ocrLines);
  return { ...raw, text: src.text, highlights: src.highlights };
});

// ---------- Watch whether the screen under a highlight changed ----------
// Highlights are drawn where the text was at capture time, so if scrolling changes the screen beneath, tell the overlay to hide them.
// The notes themselves appear in the capture, so the first sample is the baseline and only later changes count.
const watchers = new Map(); // annId → { rects, base }
let watchTimer = null;
let pickActive = false;
const WATCH_SCALE = 0.5;

function sampleRects(bitmap, size, rects) {
  // Sample brightness every 4px across each area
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
    // Logical coordinates → thumbnail pixels: scale by WATCH_SCALE, corrected to the real size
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
        log('Screen under highlight changed', Math.round(diff));
        if (overlay && !overlay.isDestroyed()) overlay.webContents.send('highlights-stale', { annId });
      }
    }
  } catch (e) {
    log('Highlight watch error', e);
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
  // Use the screen after the picking view disappears as the new baseline
  for (const w of watchers.values()) w.base = null;
});

// Find where the same sentences are on the current screen by text (without asking the AI again)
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
  log('Find highlight again', `${found.length}/${texts.length}`);
  return found;
});

// Settings sent to the windows never include keys (only whether one exists)
function publicConfig() {
  const { keys, ...rest } = config;
  return { ...rest, hasKeys: Object.fromEntries(Object.keys(AGENTS).map((id) => [id, !!(keys && keys[id])])) };
}
function agentInfo() {
  const st = agentStatus();
  return Object.fromEntries(Object.entries(AGENTS).map(([id, a]) => [id, {
    label: a.label, product: a.product,
    models: a.models.map((m) => [m[0], I18N.modelLabel(m)]),
    apiModels: API_MODELS[id].map((m) => [m[0], I18N.modelLabel(m)]),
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
      name: String(p.name || '').trim().slice(0, 12),
      symbol: String(p.symbol || '').trim().slice(0, 12),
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
    language: I18N.LANGS.includes(next.language) ? next.language : config.language,
    presets,
  };
  // If the language changes and the quick actions are still the defaults, use the new language's defaults
  if (candidate.language !== config.language && samePresets(presets, I18N.defaultPresets(config.language))) {
    candidate.presets = I18N.defaultPresets(candidate.language);
  }

  if (!registerHotkey(candidate.hotkey)) {
    registerHotkey(config.hotkey);
    return { ok: false, error: t('err.hotkeyTaken', { hotkey: candidate.hotkey }) };
  }

  // Encrypt and store new keys; drop keys marked for removal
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
  applyLanguage();
  applyLoginItem();
  if (tray) tray.setToolTip(`Stannum · ${config.hotkey}`);
  return { ok: true, config: publicConfig(), agents: agentInfo() };
});

// ---------- Setup guide ----------
let setupWin = null;
function openSetup() {
  if (setupWin && !setupWin.isDestroyed()) { setupWin.show(); setupWin.focus(); return; }
  setupWin = new BrowserWindow({
    width: 600,
    height: 700,
    resizable: false,
    maximizable: false,
    title: t('app.setupTitle'),
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'setup-preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  setupWin.loadFile('setup.html');
}

ipcMain.on('open-setup', openSetup);
// "Sign in again" button on an answer whose AI tool was signed out
ipcMain.handle('relogin', async (_e, id) => {
  if (!AGENTS[id]) return { ok: false };
  const p = await resolveExe(id, config.paths[id]);
  log('Sign in again', id);
  return { ok: openLogin(id, p || config.paths[id]) };
});
ipcMain.handle('setup-status', async () => {
  installedCache = await detectInstalled(config.paths);
  return { agents: agentInfo(), hotkey: config.hotkey, agent: config.agent, language: config.language };
});
// Language buttons at the top of the setup guide
ipcMain.handle('set-language', (_e, lang) => {
  config = switchLanguage(config, lang);
  saveConfig(config);
  applyLanguage();
  return { language: config.language, agents: agentInfo() };
});
ipcMain.handle('setup-install', async (e, id) => {
  if (!AGENTS[id]) return { ok: false, error: t('err.unknownAgent') };
  log('Install started', id);
  const r = await installAgent(id, (line) => { if (!e.sender.isDestroyed()) e.sender.send('setup-line', line); });
  log('Install result', id, r);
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
  if (!AGENTS[id]) return { ok: false, error: t('err.unknownAgent') };
  const p = await resolveExe(id, config.paths[id]);
  if (!p) return { ok: false, error: t('err.notInstalled', { product: AGENTS[id].product }) };
  config.paths[id] = p;
  const r = await checkAgent(id, p, log);
  log('Connection check', id, r.ok ? 'ok' : r.error);
  return r;
});
ipcMain.handle('setup-key', async (_e, { id, key }) => {
  if (!AGENTS[id]) return { ok: false, error: t('err.unknownAgent') };
  const k = String(key || '').trim();
  if (!k) return { ok: false, error: t('err.pasteKey') };
  const r = await testKey(id, k, config.apiModels[id] || '');
  log('API key check', id, r.ok ? 'ok' : r.error);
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
  log('Setup finished', id, mode);
  return { ok: true, hotkey: config.hotkey };
});
ipcMain.on('open-external', (_e, url) => {
  // Open only known addresses, such as the key pages
  const allowed = Object.values(KEY_PAGES).map((k) => k.url).concat(['https://github.com/skadmstjr/stannum']);
  if (allowed.includes(url)) shell.openExternal(url);
});
ipcMain.on('setup-close', () => { if (setupWin && !setupWin.isDestroyed()) setupWin.close(); });

// ---------- Start with Windows · auto-update (installed app only) ----------
function applyLoginItem() {
  if (!app.isPackaged || process.platform !== 'win32') return;
  app.setLoginItemSettings({ openAtLogin: config.launchAtLogin !== false });
}
function checkForUpdates() {
  if (!app.isPackaged) return;
  try {
    const { autoUpdater } = require('electron-updater');
    autoUpdater.logger = { info: (m) => log('Update', m), warn: (m) => log('Update warning', m), error: (m) => log('Update error', m), debug: () => {} };
    autoUpdater.on('update-downloaded', (info) => {
      log('Update downloaded', info.version);
      if (tray && process.platform === 'win32') {
        tray.displayBalloon({ title: t('notify.updateTitle', { version: info.version }), content: t('notify.updateBody') });
      }
    });
    autoUpdater.checkForUpdates().catch((e) => log('Update check failed', e));
    setInterval(() => autoUpdater.checkForUpdates().catch(() => {}), 6 * 60 * 60 * 1000);
  } catch (e) {
    log('Could not load the updater', e);
  }
}

// ---------- App ----------
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => (config && !config.setupDone ? openSetup() : openSettings()));

  app.whenReady().then(() => {
    log('Start', `electron ${process.versions.electron}`);
    config = loadConfig();
    I18N.setLang(config.language);
    detectInstalled(config.paths).then((m) => { installedCache = m; log('Installed AI tools', m); });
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
        title: t('notify.startedTitle'),
        content: t('notify.startedBody', { hotkey: config.hotkey }),
      });
    }
  });

  // The overlay is always running, so do not quit when all windows close
  app.on('window-all-closed', () => {});
  app.on('will-quit', () => {
    log('Quit');
    globalShortcut.unregisterAll();
    if (keyHelper && keyHelper.exitCode === null) keyHelper.kill();
  });
}
