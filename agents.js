// Stannum — AI 도구(에이전트) 연결
//
// 질문을 받아 Claude Code, Codex(GPT), Antigravity CLI(Gemini) 중 하나를 실행하고,
// 답이 만들어지는 대로 onEvent({ delta | reset | status })로 넘긴 뒤
// 마지막에 { text, sessionId } 또는 { error }를 돌려준다.
// 세 도구 모두 사용자가 이미 쓰는 계정(구독)으로 로그인한 CLI를 그대로 부른다.

const { spawn, exec } = require('child_process');
const path = require('path');

// 모델 목록: 맨 위는 늘 '기본값'. 버전이 바뀌어도 통하는 별칭을 우선 쓴다.
const AGENTS = {
  claude: {
    label: 'Claude',
    product: 'Claude Code',
    exe: 'claude',
    models: [
      ['', '기본값 (추천)'],
      ['haiku', 'Haiku · 빠름'],
      ['sonnet', 'Sonnet · 균형'],
      ['opus', 'Opus · 깊게'],
    ],
  },
  codex: {
    label: 'GPT',
    product: 'Codex CLI',
    exe: 'codex',
    models: [
      ['', '기본값 (추천)'],
      ['gpt-5.6-luna', 'GPT-5.6 Luna · 빠름'],
      ['gpt-5.5', 'GPT-5.5 · 균형'],
      ['gpt-6-astra', 'GPT-6 Astra · 깊게'],
    ],
  },
  gemini: {
    label: 'Gemini',
    // 개인 계정용 Gemini CLI는 2026년 6월에 Antigravity CLI(agy)로 바뀌었다
    product: 'Antigravity CLI',
    exe: 'agy',
    models: [
      ['', '기본값 (추천)'],
      ['gemini-4-hydrogen-medium', 'Gemini 4 Hydrogen · 빠름'],
      ['gemini-4-neon-medium', 'Gemini 4 Neon · 균형'],
      ['gemini-4-carbon-high', 'Gemini 4 Carbon · 깊게'],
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

// 윈도우는 켜 둔 프로그램의 PATH를 새로 고쳐 주지 않는다. 도구를 방금 설치했어도 찾을 수 있게
// 레지스트리에 저장된 최신 PATH를 다시 읽어 온다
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

// 설치 여부: PATH에서 실행 파일을 찾는다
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

// 도구마다 이미지를 넘기는 방식이 달라서, 프롬프트에 넣을 안내 문장도 다르다
function imageHint(agent, file) {
  if (agent === 'codex') return `- 캡처 이미지: 이 메시지에 첨부된 이미지 (${file})`;
  if (agent === 'gemini') return `- 캡처 이미지: ./${file} (먼저 파일 보기 도구로 이 이미지를 열어서 보세요)`;
  return `- 캡처 이미지: ./${file} (먼저 Read 도구로 이 이미지를 열어서 보세요)`;
}
function attachHint(agent, file) {
  return `./${file}`;
}

// ---------- 도구별 실행 인자와 출력 해석 ----------
function buildArgs(agent, { model, sessionId, webSearch, images }) {
  const m = model && SAFE.test(model) ? model : '';
  const sid = sessionId && /^[\w-]+$/.test(sessionId) ? sessionId : '';
  if (agent === 'claude') {
    const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      // 화면·첨부 파일 읽기는 항상, 웹 검색은 허용했을 때만
      '--allowedTools', webSearch ? 'Read,WebSearch,WebFetch' : 'Read'];
    if (m) args.push('--model', m);
    if (sid) args.push('--resume', sid);
    return args;
  }
  if (agent === 'codex') {
    // 읽기 전용 샌드박스: 파일을 고치거나 위험한 명령을 실행하지 못한다
    const args = ['exec', '--json', '--skip-git-repo-check', '--sandbox', 'read-only'];
    if (m) args.push('-m', m);
    if (sid) {
      args.push('resume', sid);
    } else {
      for (const img of images || []) if (SAFE.test(img)) args.push('-i', img);
    }
    args.push('-'); // 질문은 표준입력으로
    return args;
  }
  // gemini(agy): 질문은 표준입력에 JSON 한 줄로 넣는다. plan 모드는 파일을 고치지 않는다
  const args = ['--input-format', 'stream-json', '--output-format', 'stream-json', '--mode', 'plan'];
  if (m) args.push('--model', m);
  if (sid) args.push('--conversation', sid);
  return args;
}

// 한 줄(JSON)을 읽어 상태를 갱신한다. 반환값 없음
function makeParser(agent, onEvent) {
  const st = { text: '', sessionId: '', error: '', done: false, final: null };

  if (agent === 'claude') {
    st.handle = (j) => {
      if (j.type === 'stream_event' && j.event) {
        const ev = j.event;
        // 새 메시지가 시작되면 앞서 흘러나온 중간 말(도구 쓰기 전 혼잣말 등)은 지운다
        if (ev.type === 'message_start') onEvent({ reset: true });
        if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') onEvent({ delta: ev.delta.text });
        if (ev.type === 'content_block_start' && ev.content_block && ev.content_block.type === 'tool_use') {
          const name = ev.content_block.name || '';
          if (/WebSearch/.test(name)) onEvent({ status: '웹에서 찾고 있습니다' });
          else if (/WebFetch/.test(name)) onEvent({ status: '웹 페이지를 읽고 있습니다' });
          else if (/Read/.test(name)) onEvent({ status: '화면을 읽고 있습니다' });
        }
      } else if (j.type === 'result') {
        st.done = true;
        if (j.is_error) st.error = j.result || '오류가 발생했습니다.';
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
        if (item.type === 'web_search') onEvent({ status: '웹에서 찾고 있습니다' });
        else if (item.type === 'command_execution') onEvent({ status: '파일을 읽고 있습니다' });
        else if (item.type === 'reasoning') onEvent({ status: '생각하고 있습니다' });
      }
      // Codex는 메시지를 한 번에 완성해서 보낸다. 마지막 메시지가 답이다
      if (j.type === 'item.completed' && item.type === 'agent_message' && typeof item.text === 'string') {
        onEvent({ reset: true });
        onEvent({ delta: item.text });
        st.text = item.text;
      }
      if (j.type === 'turn.completed') st.done = true;
      if (j.type === 'turn.failed') { st.done = true; st.error = (j.error && j.error.message) || '오류가 발생했습니다.'; }
      if (j.type === 'error' && !st.text) st.error = j.message || (j.error && j.error.message) || st.error;
    };
    return st;
  }

  // gemini(agy): step_update의 text_delta가 답, 마지막에 result 한 번
  let lastStep = '';
  st.handle = (line) => {
    // 실제 내용은 이벤트 이름과 같은 키 아래에 들어 있다 ({"event":"result","result":{...}})
    const j = { ...(line[line.event] && typeof line[line.event] === 'object' ? line[line.event] : {}), ...line };
    if (j.conversation_id) st.sessionId = j.conversation_id;
    if (j.event === 'step_update') {
      if (j.step_type === 'agent_response' && typeof j.text_delta === 'string' && j.text_delta) {
        // 도구를 쓴 뒤 새로 말하기 시작하면 앞서 나온 혼잣말은 지운다
        if (lastStep === 'tool') { onEvent({ reset: true }); st.text = ''; }
        lastStep = 'agent_response';
        onEvent({ delta: j.text_delta });
        st.text += j.text_delta;
      } else if (j.step_type === 'tool' && j.state === 'ACTIVE') {
        lastStep = 'tool';
        const name = j.tool_name || (j.tool_info && j.tool_info.name) || '';
        if (/search/i.test(name)) onEvent({ status: '웹에서 찾고 있습니다' });
        else if (/fetch|url|browse/i.test(name)) onEvent({ status: '웹 페이지를 읽고 있습니다' });
        else onEvent({ status: '화면을 읽고 있습니다' });
      }
    }
    if (j.event === 'result') {
      st.done = true;
      if (j.status && j.status !== 'SUCCESS') st.error = j.error || `오류가 발생했습니다 (${j.status}).`;
      else if (typeof j.response === 'string' && j.response) st.text = j.response;
    }
  };
  return st;
}

// ---------- 실행 ----------
function runAgent(agent, { prompt, sessionId, model, path: exePath, webSearch, images, cwd, log }, onEvent = () => {}) {
  const meta = AGENTS[agent] || AGENTS.claude;
  if (!AGENTS[agent]) agent = 'claude';
  return new Promise((resolve) => {
    const args = buildArgs(agent, { model, sessionId, webSearch, images });
    const raw = exePath || meta.exe;
    const exe = /\s/.test(raw) ? `"${raw}"` : raw;
    let child;
    try {
      // npm으로 설치한 도구(.cmd)도 찾을 수 있게 셸로 실행하되, 사용자 입력은 표준입력으로만 넘긴다
      child = spawn(exe, args, { cwd, shell: true, windowsHide: true });
    } catch (e) {
      resolve({ error: `${meta.product}를 실행하지 못했습니다. ${e.message}` });
      return;
    }

    const st = makeParser(agent, onEvent);
    let buf = '';
    const err = [];
    const tail = [];
    const recent = []; // 답이 비었을 때 원인을 찾으려고 마지막 출력 몇 줄을 남겨 둔다
    const handleLine = (line) => {
      if (!line.trim()) return;
      recent.push(line.slice(0, 400));
      if (recent.length > 30) recent.shift();
      let j;
      try { j = JSON.parse(line); } catch { tail.push(line); return; }
      try { st.handle(j); } catch (e) { log && log('출력 해석 오류', agent, e); }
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
      resolve({ error: `${meta.product}를 실행하지 못했습니다. ${e.message}` });
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      handleLine(buf);
      if (timedOut) { resolve({ error: '답변이 너무 오래 걸려서 중단했습니다. 다시 시도하세요.' }); return; }
      if (st.error && !st.text) { resolve({ error: String(st.error) }); return; }
      if (!st.text && log) {
        const stderrText = Buffer.concat(err).toString('utf8').replace(/\x1b\[[0-9;]*m/g, '').trim();
        log(`${meta.product} 빈 답변`, `종료 코드 ${code}`, stderrText.slice(0, 800), recent.join('\n'));
      }
      if (st.text || st.done) { resolve({ text: st.text, sessionId: st.sessionId }); return; }
      const stderr = Buffer.concat(err).toString('utf8').replace(/\x1b\[[0-9;]*m/g, '').trim();
      const detail = (stderr || tail.join('\n') || `종료 코드 ${code}`).slice(0, 600);
      log && log(`${meta.product} 실패`, detail);
      resolve({
        error: `${meta.product} 응답을 읽지 못했습니다. 설치와 로그인이 되어 있는지, 설정의 실행 경로가 맞는지 확인하세요.\n${detail}`,
      });
    });

    child.stdin.on('error', () => {});
    const input = agent === 'gemini'
      ? JSON.stringify({ event: 'user', message: { content: prompt } }) + '\n'
      : prompt;
    child.stdin.write(input, 'utf8');
    child.stdin.end();
  });
}

// ---------- 시작 도우미: 설치·로그인·연결 확인 ----------
// 각 회사의 공식 설치 스크립트 (관리자 권한 없이 사용자 폴더에 설치된다)
const INSTALL = {
  claude: 'irm https://claude.ai/install.ps1 | iex',
  codex: 'irm https://chatgpt.com/codex/install.ps1 | iex',
  gemini: 'irm https://antigravity.google/cli/install.ps1 | iex',
};
// 로그인은 본인이 브라우저에서 해야 하므로, 로그인 화면이 뜨는 명령을 새 창으로 연다
const LOGIN = { claude: 'claude', codex: 'codex login', gemini: 'agy' };

// 설치 직후 PATH에 아직 안 잡혔을 때 찾아볼 자리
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

// 실행 파일 위치를 찾는다. PATH에 있으면 이름 그대로, 아니면 전체 경로, 없으면 ''
async function resolveExe(id, configured) {
  await refreshPath();
  const name = configured || AGENTS[id].exe;
  const found = await detectInstalled({ [id]: name });
  if (found[id]) return name;
  const hit = candidatePaths(id).find((p) => { try { return require('fs').statSync(p).isFile(); } catch { return false; } });
  return hit || '';
}

// 설치 스크립트를 숨긴 PowerShell로 돌리고, 출력은 onLine으로 흘린다
function installAgent(id, onLine = () => {}) {
  return new Promise((resolve) => {
    if (!INSTALL[id] || process.platform !== 'win32') { resolve({ ok: false, error: '이 컴퓨터에서는 자동 설치를 할 수 없습니다.' }); return; }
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
      resolve(where ? { ok: true, path: where } : { ok: false, error: `설치를 마치지 못했습니다 (종료 코드 ${code}). 인터넷 연결을 확인하고 다시 시도하세요.` });
    });
  });
}

// 로그인 창: 새 PowerShell 창에서 로그인 명령을 실행한다 (최신 PATH를 다시 읽고 실행)
function openLogin(id, exePath) {
  if (process.platform !== 'win32') return false;
  const cmd = LOGIN[id].replace(/^\S+/, (exe) => {
    const p = exePath || exe;
    return /[\\/]/.test(p) ? `& '${p.replace(/'/g, "''")}'` : p;
  });
  const ps = "$env:Path=[Environment]::GetEnvironmentVariable('Path','Machine')+';'+[Environment]::GetEnvironmentVariable('Path','User'); "
    + `Write-Host '브라우저가 열리면 로그인하세요. 로그인이 끝나면 이 창을 닫고 Stannum으로 돌아가세요.' -ForegroundColor Cyan; ${cmd}`;
  // detached로 띄우면 윈도우가 따로 콘솔 창을 만들어 준다
  spawn('powershell', ['-NoExit', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps],
    { detached: true, stdio: 'ignore', windowsHide: false }).unref();
  return true;
}

// 실제로 짧은 질문을 보내 로그인까지 되었는지 확인한다
async function checkAgent(id, exePath, log) {
  const r = await runAgent(id, {
    prompt: '연결 확인입니다. OK라고만 답하세요.',
    path: exePath,
    cwd: require('os').tmpdir(),
    webSearch: false,
    log,
  });
  if (r.error) return { ok: false, error: r.error };
  return { ok: true };
}

module.exports = { AGENTS, runAgent, detectInstalled, imageHint, attachHint, refreshPath, resolveExe, installAgent, openLogin, checkAgent };
