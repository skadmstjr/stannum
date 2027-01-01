// Stannum — connecting to AI tools (CLI agents)
//
// Runs Claude Code, Codex (GPT) or Antigravity CLI (Gemini) for a question,
// passes the answer along as it streams with onEvent({ delta | reset | status }),
// and finally returns { text, sessionId } or { error }.
// All three are the user's own CLIs, signed in with their own subscription.

const { spawn, exec } = require('child_process');
const path = require('path');
const { t } = require('./i18n');

// Model lists: [value, name, tier]. The first entry is always the default. Prefer aliases that survive version bumps.
const AGENTS = {
  claude: {
    label: 'Claude',
    product: 'Claude Code',
    exe: 'claude',
    models: [
      ['', '', 'recommended'],
      ['haiku', 'Haiku', 'fast'],
      ['sonnet', 'Sonnet', 'balanced'],
      ['opus', 'Opus', 'deep'],
    ],
  },
  codex: {
    label: 'GPT',
    product: 'Codex CLI',
    exe: 'codex',
    models: [
      ['', '', 'recommended'],
      ['gpt-5.6-luna', 'GPT-5.6 Luna', 'fast'],
      ['gpt-5.5', 'GPT-5.5', 'balanced'],
      ['gpt-6-astra', 'GPT-6 Astra', 'deep'],
    ],
  },
  gemini: {
    label: 'Gemini',
    // For personal accounts, Gemini CLI was replaced by Antigravity CLI (agy) in June 2026
    product: 'Antigravity CLI',
    exe: 'agy',
    models: [
      ['', '', 'recommended'],
      ['gemini-4-hydrogen-medium', 'Gemini 4 Hydrogen', 'fast'],
      ['gemini-4-neon-medium', 'Gemini 4 Neon', 'balanced'],
      ['gemini-4-carbon-high', 'Gemini 4 Carbon', 'deep'],
    ],
  },
};

const SAFE = /^[\w.\-:\[\]]+$/;
const TIMEOUT_MS = 180000;

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') exec(`taskkill /pid ${child.pid} /T /F`);
  else child.kill('SIGKILL');
}

// Windows does not refresh PATH for running programs. Re-read the latest PATH from the registry
// so a tool installed a moment ago can be found
function refreshPath() {
  if (process.platform !== 'win32') return Promise.resolve();
  const ps = "[Environment]::GetEnvironmentVariable('Path','Machine')+';'+[Environment]::GetEnvironmentVariable('Path','User')";
  return new Promise((resolve) => {
    exec(`powershell -NoProfile -Command "${ps}"`, { windowsHide: true, timeout: 8000 }, (err, out) => {
      const fresh = String(out || '').trim();
      if (!err && fresh) {
        const key = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') || 'Path';
        const seen = new Set();
        process.env[key] = [...fresh.split(';'), ...String(process.env[key] || '').split(';')]
          .filter((d) => d && !seen.has(d.toLowerCase()) && seen.add(d.toLowerCase())).join(';');
      }
      resolve();
    });
  });
}

// Installed or not: look for the program on PATH
async function detectInstalled(paths) {
  await refreshPath();
  const check = (id) => new Promise((resolve) => {
    const p = (paths && paths[id]) || AGENTS[id].exe;
    if (/[\\/]/.test(p)) { resolve(require('fs').existsSync(p)); return; }
    const cmd = process.platform === 'win32' ? `where ${p}` : `command -v ${p}`;
    if (!SAFE.test(p)) { resolve(false); return; }
    exec(cmd, { windowsHide: true }, (err) => resolve(!err));
  });
  return Promise.all(Object.keys(AGENTS).map(async (id) => [id, await check(id)]))
    .then((pairs) => Object.fromEntries(pairs));
}

// Each tool takes images differently, so the prompt describes the image differently
function imageHint(agent, file) {
  if (agent === 'codex') return t('prompt.imageCodex', { file });
  if (agent === 'gemini') return t('prompt.imageGemini', { file });
  return t('prompt.imageClaude', { file });
}
function attachHint(agent, file) {
  return `./${file}`;
}

// ---------- Arguments and output parsing per tool ----------
function buildArgs(agent, { model, sessionId, webSearch, images }) {
  const m = model && SAFE.test(model) ? model : '';
  const sid = sessionId && /^[\w-]+$/.test(sessionId) ? sessionId : '';
  if (agent === 'claude') {
    const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      // Reading the capture and attachments always; web search only when allowed
      '--allowedTools', webSearch ? 'Read,WebSearch,WebFetch' : 'Read'];
    if (m) args.push('--model', m);
    if (sid) args.push('--resume', sid);
    return args;
  }
  if (agent === 'codex') {
    // Read-only sandbox: cannot change files or run risky commands
    const args = ['exec', '--json', '--skip-git-repo-check', '--sandbox', 'read-only'];
    if (m) args.push('-m', m);
    if (sid) {
      args.push('resume', sid);
    } else {
      for (const img of images || []) if (SAFE.test(img)) args.push('-i', img);
    }
    args.push('-'); // the question goes in through stdin
    return args;
  }
  // gemini (agy): the question goes in as one JSON line on stdin. Plan mode does not change files
  const args = ['--input-format', 'stream-json', '--output-format', 'stream-json', '--mode', 'plan'];
  if (m) args.push('--model', m);
  if (sid) args.push('--conversation', sid);
  return args;
}

// Read one JSON line and update the state. Returns nothing
function makeParser(agent, onEvent) {
  const st = { text: '', sessionId: '', error: '', done: false, final: null };

  if (agent === 'claude') {
    st.handle = (j) => {
      if (j.type === 'stream_event' && j.event) {
        const ev = j.event;
        // When a new message starts, clear the earlier in-between text (e.g. narration before a tool call)
        if (ev.type === 'message_start') onEvent({ reset: true });
        if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') onEvent({ delta: ev.delta.text });
        if (ev.type === 'content_block_start' && ev.content_block && ev.content_block.type === 'tool_use') {
          const name = ev.content_block.name || '';
          if (/WebSearch/.test(name)) onEvent({ status: t('status.searching') });
          else if (/WebFetch/.test(name)) onEvent({ status: t('status.fetching') });
          else if (/Read/.test(name)) onEvent({ status: t('status.reading') });
        }
      } else if (j.type === 'result') {
        st.done = true;
        if (j.is_error) st.error = j.result || t('agent.error');
        else { st.text = j.result || ''; st.sessionId = j.session_id || ''; }
      }
    };
    return st;
  }

  if (agent === 'codex') {
    st.handle = (j) => {
      if (j.type === 'thread.started') st.sessionId = j.thread_id || j.session_id || st.sessionId;
      const item = j.item || {};
      if (j.type === 'item.started') {
        if (item.type === 'web_search') onEvent({ status: t('status.searching') });
        else if (item.type === 'command_execution') onEvent({ status: t('status.readingFile') });
        else if (item.type === 'reasoning') onEvent({ status: t('status.thinking') });
      }
      // Codex sends each message complete. The last message is the answer
      if (j.type === 'item.completed' && item.type === 'agent_message' && typeof item.text === 'string') {
        onEvent({ reset: true });
        onEvent({ delta: item.text });
        st.text = item.text;
      }
      if (j.type === 'turn.completed') st.done = true;
      if (j.type === 'turn.failed') { st.done = true; st.error = (j.error && j.error.message) || t('agent.error'); }
      if (j.type === 'error' && !st.text) st.error = j.message || (j.error && j.error.message) || st.error;
    };
    return st;
  }

  // gemini (agy): text_delta in step_update events is the answer, then one result event
  let lastStep = '';
  st.handle = (line) => {
    // The payload sits under a key named after the event ({"event":"result","result":{...}})
    const j = { ...(line[line.event] && typeof line[line.event] === 'object' ? line[line.event] : {}), ...line };
    if (j.conversation_id) st.sessionId = j.conversation_id;
    if (j.event === 'step_update') {
      if (j.step_type === 'agent_response' && typeof j.text_delta === 'string' && j.text_delta) {
        // If it starts talking again after a tool call, clear the earlier narration
        if (lastStep === 'tool') { onEvent({ reset: true }); st.text = ''; }
        lastStep = 'agent_response';
        onEvent({ delta: j.text_delta });
        st.text += j.text_delta;
      } else if (j.step_type === 'tool' && j.state === 'ACTIVE') {
        lastStep = 'tool';
        const name = j.tool_name || (j.tool_info && j.tool_info.name) || '';
        if (/search/i.test(name)) onEvent({ status: t('status.searching') });
        else if (/fetch|url|browse/i.test(name)) onEvent({ status: t('status.fetching') });
        else onEvent({ status: t('status.reading') });
      }
    }
    if (j.event === 'result') {
      st.done = true;
      if (j.status && j.status !== 'SUCCESS') st.error = j.error || t('agent.errorStatus', { status: j.status });
      else if (typeof j.response === 'string' && j.response) st.text = j.response;
    }
  };
  return st;
}

// ---------- Running ----------
// Signed-out or expired sessions get their own message and a way to sign in again
const NEED_LOGIN = /failed to authenticate|not (logged|signed) in|(log|sign) ?in again|auth login|codex login|login (has )?expired|session expired|reached its time limit|unauthori[sz]ed|invalid (api key|credentials)|please (log|sign) ?in|\b401\b/i;
function runAgent(agent, { prompt, sessionId, model, path: exePath, webSearch, images, cwd, log }, onEvent = () => {}) {
  const meta = AGENTS[agent] || AGENTS.claude;
  const loginAware = (detail) => (NEED_LOGIN.test(detail)
    ? { error: `${t('agent.needLogin', { product: meta.product })}\n${detail.split('\n').filter(Boolean).slice(-1)[0].slice(0, 200)}`, needLogin: agent }
    : { error: detail });
  if (!AGENTS[agent]) agent = 'claude';
  return new Promise((resolve) => {
    const args = buildArgs(agent, { model, sessionId, webSearch, images });
    const raw = exePath || meta.exe;
    const exe = /\s/.test(raw) ? `"${raw}"` : raw;
    let child;
    try {
      // Run through the shell so npm-installed tools (.cmd) are found, but pass user input only on stdin
      child = spawn(exe, args, { cwd, shell: true, windowsHide: true });
    } catch (e) {
      resolve({ error: t('agent.runFailed', { product: meta.product, detail: e.message }) });
      return;
    }

    const st = makeParser(agent, onEvent);
    let buf = '';
    const err = [];
    const tail = [];
    const recent = []; // keep the last few output lines to diagnose empty answers
    const handleLine = (line) => {
      if (!line.trim()) return;
      recent.push(line.slice(0, 400));
      if (recent.length > 30) recent.shift();
      let j;
      try { j = JSON.parse(line); } catch { tail.push(line); return; }
      try { st.handle(j); } catch (e) { log && log('Output parse error', agent, e); }
    };

    child.stdout.on('data', (d) => {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        handleLine(buf.slice(0, i));
        buf = buf.slice(i + 1);
      }
    });
    child.stderr.on('data', (d) => err.push(d));

    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, TIMEOUT_MS);

    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ error: t('agent.runFailed', { product: meta.product, detail: e.message }) });
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      handleLine(buf);
      if (timedOut) { resolve({ error: t('agent.timeout') }); return; }
      if (st.error && !st.text) { resolve(loginAware(String(st.error))); return; }
      if (!st.text && log) {
        const stderrText = Buffer.concat(err).toString('utf8').replace(/\x1b\[[0-9;]*m/g, '').trim();
        log(`${meta.product} empty answer`, `exit code ${code}`, stderrText.slice(0, 800), recent.join('\n'));
      }
      if (st.text || st.done) { resolve({ text: st.text, sessionId: st.sessionId }); return; }
      const stderr = Buffer.concat(err).toString('utf8').replace(/\x1b\[[0-9;]*m/g, '').trim();
      const detail = (stderr || tail.join('\n') || t('agent.exitCode', { code })).slice(0, 600);
      log && log(`${meta.product} failed`, detail);
      const out = loginAware(detail);
      resolve(out.needLogin ? out : { error: t('agent.noResponse', { product: meta.product, detail }) });
    });

    child.stdin.on('error', () => {});
    const input = agent === 'gemini'
      ? JSON.stringify({ event: 'user', message: { content: prompt } }) + '\n'
      : prompt;
    child.stdin.write(input, 'utf8');
    child.stdin.end();
  });
}

// ---------- Setup guide: install, sign in, check ----------
// Each company's official install script (installs into the user folder, no admin rights)
const INSTALL = {
  claude: 'irm https://claude.ai/install.ps1 | iex',
  codex: 'irm https://chatgpt.com/codex/install.ps1 | iex',
  gemini: 'irm https://antigravity.google/cli/install.ps1 | iex',
};
// Signing in happens in the user's browser, so open the sign-in command in a new window
const LOGIN = { claude: 'claude auth login', codex: 'codex login', gemini: 'agy' };

// Places to look right after install, before PATH picks it up
function candidatePaths(id) {
  const home = require('os').homedir();
  const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const exe = AGENTS[id].exe + (process.platform === 'win32' ? '.exe' : '');
  return [
    path.join(home, '.local', 'bin', exe),
    path.join(home, `.${id === 'gemini' ? 'antigravity' : id}`, 'bin', exe),
    path.join(local, 'Programs', AGENTS[id].exe, exe),
    path.join(local, 'Microsoft', 'WinGet', 'Links', exe),
  ];
}

// Find the program: its name if it is on PATH, otherwise the full path, or '' if missing
async function resolveExe(id, configured) {
  await refreshPath();
  const name = configured || AGENTS[id].exe;
  const found = await detectInstalled({ [id]: name });
  if (found[id]) return name;
  const hit = candidatePaths(id).find((p) => { try { return require('fs').statSync(p).isFile(); } catch { return false; } });
  return hit || '';
}

// Run the install script in a hidden PowerShell and pass its output to onLine
function installAgent(id, onLine = () => {}) {
  return new Promise((resolve) => {
    if (!INSTALL[id] || process.platform !== 'win32') { resolve({ ok: false, error: t('install.unsupported') }); return; }
    const child = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
      `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${INSTALL[id]}`], { windowsHide: true });
    const feed = (d) => String(d).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').split(/\r?\n|\r/).map((l) => l.trim()).filter(Boolean).forEach(onLine);
    child.stdout.on('data', feed);
    child.stderr.on('data', feed);
    const timer = setTimeout(() => killTree(child), 10 * 60 * 1000);
    child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, error: e.message }); });
    child.on('close', async (code) => {
      clearTimeout(timer);
      const where = await resolveExe(id);
      resolve(where ? { ok: true, path: where } : { ok: false, error: t('install.failed', { detail: t('agent.exitCode', { code }) }) });
    });
  });
}

// Sign-in window: run the sign-in command in a new PowerShell window (after re-reading PATH)
function openLogin(id, exePath) {
  if (process.platform !== 'win32') return false;
  const cmd = LOGIN[id].replace(/^\S+/, (exe) => {
    const p = exePath || exe;
    return /[\\/]/.test(p) ? `& '${p.replace(/'/g, "''")}'` : p;
  });
  const ps = "$env:Path=[Environment]::GetEnvironmentVariable('Path','Machine')+';'+[Environment]::GetEnvironmentVariable('Path','User'); "
    + `Write-Host '${t('login.banner').replace(/'/g, "''")}' -ForegroundColor Cyan; ${cmd}`;
  // detached makes Windows give it its own console window
  spawn('powershell', ['-NoExit', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps],
    { detached: true, stdio: 'ignore', windowsHide: false }).unref();
  return true;
}

// Send a short question to confirm it is installed and signed in
async function checkAgent(id, exePath, log) {
  const r = await runAgent(id, {
    prompt: t('check.prompt'),
    path: exePath,
    cwd: require('os').tmpdir(),
    webSearch: false,
    log,
  });
  if (r.error) return { ok: false, error: r.error };
  return { ok: true };
}

module.exports = { AGENTS, runAgent, detectInstalled, imageHint, attachHint, refreshPath, resolveExe, installAgent, openLogin, checkAgent };
