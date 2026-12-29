// Stannum — API 키로 AI를 직접 부르기
//
// 명령줄 도구(CLI) 없이, 사용자가 넣은 API 키로 각 회사의 API를 바로 부른다.
// agents.js의 runAgent와 같은 모양으로 onEvent({ delta | reset | status })를 흘리고
// 마지막에 { text, sessionId } 또는 { error }를 돌려준다.
// 이어서 묻는 질문을 위해 대화 내용은 앱이 켜져 있는 동안만 메모리에 들고 있는다.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// 모델 목록: 맨 위 '기본값'은 DEFAULT_MODEL로 바뀐다
const API_MODELS = {
  claude: [
    ['', '기본값 (Sonnet 5.5)'],
    ['claude-haiku-5-5', 'Claude Haiku 5.5 · 빠름'],
    ['claude-sonnet-5-5', 'Claude Sonnet 5.5 · 균형'],
    ['claude-opus-5-5', 'Claude Opus 5.5 · 깊게'],
  ],
  codex: [
    ['', '기본값 (GPT-5.6 Terra)'],
    ['gpt-6-luna', 'GPT-6 Luna · 빠름'],
    ['gpt-5.6-terra', 'GPT-5.6 Terra · 균형'],
    ['gpt-6-astra', 'GPT-6 Astra · 깊게'],
  ],
  gemini: [
    ['', '기본값 (Gemini 4 Hydrogen)'],
    ['gemini-4-hydrogen', 'Gemini 4 Hydrogen · 빠름'],
    ['gemini-4-neon', 'Gemini 4 Neon · 균형'],
    ['gemini-4-carbon', 'Gemini 4 Carbon · 깊게'],
  ],
};
const DEFAULT_MODEL = { claude: 'claude-sonnet-5-5', codex: 'gpt-5.6-terra', gemini: 'gemini-4-hydrogen' };

// 키를 만드는 곳 (설정·시작 도우미에서 링크로 보여 준다)
const KEY_PAGES = {
  claude: { company: 'Anthropic', url: 'https://platform.claude.com/settings/keys' },
  codex: { company: 'OpenAI', url: 'https://platform.openai.com/api-keys' },
  gemini: { company: 'Google AI Studio', url: 'https://aistudio.google.com/apikey' },
};

const TIMEOUT_MS = 180000;
const MAX_TEXT_FILE = 200 * 1024;
const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|xml|yaml|yml|log|ini|html?|css|js|mjs|ts|tsx|jsx|py|c|h|cpp|hpp|cs|java|kt|go|rs|rb|php|swift|sql|sh|bat|ps1|tex)$/i;

// 이어서 묻기를 위한 대화 기록: sessionId → { agent, model, turns: [{ role, parts }] }
const sessions = new Map();

// ---------- 질문 재료 만들기 ----------
// 파일을 '이미지 / PDF / 글 / 읽을 수 없음'으로 나눈다
function readParts(dir, files) {
  const parts = [];
  const notes = [];
  for (const f of files) {
    const full = path.join(dir, f.file);
    const ext = path.extname(f.file).toLowerCase();
    try {
      if (IMAGE_TYPES[ext]) {
        parts.push({ kind: 'image', mime: IMAGE_TYPES[ext], data: fs.readFileSync(full).toString('base64'), name: f.name });
      } else if (ext === '.pdf') {
        parts.push({ kind: 'pdf', mime: 'application/pdf', data: fs.readFileSync(full).toString('base64'), name: f.name });
      } else if (TEXT_EXT.test(ext)) {
        const buf = fs.readFileSync(full);
        const text = buf.subarray(0, MAX_TEXT_FILE).toString('utf8');
        notes.push(`--- 첨부 파일: ${f.name}${buf.length > MAX_TEXT_FILE ? ' (앞부분만)' : ''} ---\n${text}\n--- 끝 ---`);
      } else {
        notes.push(`(첨부 파일 ${f.name}은 API 방식에서 읽을 수 없는 형식이라 보내지 못했습니다. 사용자에게 PDF나 이미지로 바꿔 달라고 알려 주세요.)`);
      }
    } catch {
      notes.push(`(첨부 파일 ${f.name}을 읽지 못했습니다.)`);
    }
  }
  return { parts, notes };
}

// 공통 형식 → 회사별 형식
function toAnthropic(turns) {
  return turns.map((t) => ({
    role: t.role,
    content: t.parts.map((p) => {
      if (p.kind === 'text') return { type: 'text', text: p.text };
      if (p.kind === 'image') return { type: 'image', source: { type: 'base64', media_type: p.mime, data: p.data } };
      return { type: 'document', source: { type: 'base64', media_type: p.mime, data: p.data } };
    }),
  }));
}
function toOpenAI(turns) {
  return turns.map((t) => {
    if (t.role === 'assistant') return { role: 'assistant', content: t.parts.map((p) => p.text).join('\n') };
    return {
      role: 'user',
      content: t.parts.map((p) => {
        if (p.kind === 'text') return { type: 'input_text', text: p.text };
        if (p.kind === 'image') return { type: 'input_image', image_url: `data:${p.mime};base64,${p.data}` };
        return { type: 'input_file', filename: p.name || 'file.pdf', file_data: `data:${p.mime};base64,${p.data}` };
      }),
    };
  });
}
function toGemini(turns) {
  return turns.map((t) => ({
    role: t.role === 'assistant' ? 'model' : 'user',
    parts: t.parts.map((p) => (p.kind === 'text' ? { text: p.text } : { inline_data: { mime_type: p.mime, data: p.data } })),
  }));
}

// ---------- 스트리밍(SSE) 읽기 ----------
async function readSSE(res, onData) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.search(/\r?\n\r?\n/)) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i).replace(/^\r?\n\r?\n/, '');
      const data = block.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n');
      if (!data || data === '[DONE]') continue;
      let j;
      try { j = JSON.parse(data); } catch { continue; } // 형식이 다른 줄은 건너뛴다
      onData(j);
    }
  }
}

// 응답 코드별로 사용자가 할 일을 알려 준다
async function httpError(res, company) {
  let msg = '';
  try {
    const j = await res.json();
    msg = (j.error && (j.error.message || j.error)) || j.message || '';
  } catch { /* 무시 */ }
  if (res.status === 401 || res.status === 403) return `${company} API 키가 맞지 않거나 권한이 없습니다. 설정에서 키를 다시 확인하세요.`;
  if (res.status === 429) return `${company} 사용 한도에 걸렸거나 잔액이 부족합니다. 잠시 뒤 다시 하거나 결제 정보를 확인하세요.`;
  if (res.status === 404) return `${company}에서 이 모델을 찾지 못했습니다. 설정에서 다른 모델을 고르세요. ${msg}`.trim();
  return `${company} 응답 오류 (${res.status}) ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`.trim();
}

// ---------- 회사별 호출 ----------
async function callAnthropic({ key, model, turns, webSearch, signal }, onEvent, st) {
  const body = { model, max_tokens: 4096, stream: true, messages: toAnthropic(turns) };
  if (webSearch) body.tools = [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3 }];
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    signal,
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await httpError(res, 'Anthropic');
    // 조직에서 웹 검색을 꺼 둔 경우에는 검색 없이 한 번 더 묻는다
    if (webSearch && /web.?search/i.test(err)) return callAnthropic({ key, model, turns, webSearch: false, signal }, onEvent, st);
    throw new Error(err);
  }
  await readSSE(res, (j) => {
    if (j.type === 'content_block_start' && j.content_block && j.content_block.type === 'server_tool_use') {
      onEvent({ status: '웹에서 찾고 있습니다' });
    }
    if (j.type === 'content_block_delta' && j.delta && j.delta.type === 'text_delta') {
      st.text += j.delta.text;
      onEvent({ delta: j.delta.text });
    }
    if (j.type === 'error') throw new Error((j.error && j.error.message) || 'Anthropic 오류');
  });
}

async function callOpenAI({ key, model, turns, webSearch, signal }, onEvent, st) {
  const body = { model, stream: true, store: false, input: toOpenAI(turns) };
  if (webSearch) body.tools = [{ type: 'web_search' }];
  const res = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    signal,
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await httpError(res, 'OpenAI'));
  await readSSE(res, (j) => {
    if (j.type === 'response.output_text.delta' && typeof j.delta === 'string') {
      st.text += j.delta;
      onEvent({ delta: j.delta });
    }
    if (j.type && j.type.startsWith('response.web_search_call') && j.type.endsWith('in_progress')) {
      onEvent({ status: '웹에서 찾고 있습니다' });
    }
    if (j.type === 'response.failed') throw new Error((j.response && j.response.error && j.response.error.message) || 'OpenAI 오류');
    if (j.type === 'error') throw new Error(j.message || (j.error && j.error.message) || 'OpenAI 오류');
  });
}

async function callGemini({ key, model, turns, webSearch, signal }, onEvent, st) {
  const body = { contents: toGemini(turns) };
  if (webSearch) body.tools = [{ google_search: {} }];
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
  const res = await fetch(url, {
    method: 'POST',
    signal,
    headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await httpError(res, 'Google'));
  await readSSE(res, (j) => {
    if (j.error) throw new Error(j.error.message || 'Google 오류');
    const parts = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [];
    for (const p of parts) {
      if (p.thought || typeof p.text !== 'string' || !p.text) continue;
      st.text += p.text;
      onEvent({ delta: p.text });
    }
  });
}

const CALLERS = { claude: callAnthropic, codex: callOpenAI, gemini: callGemini };
const COMPANY = { claude: 'Anthropic', codex: 'OpenAI', gemini: 'Google' };

// ---------- 실행 ----------
// first: { dir, images: [file...], attachments: [{file,name}] } — 새 대화일 때만
async function runApi(agent, { prompt, sessionId, model, key, webSearch, first, log }, onEvent = () => {}) {
  if (!CALLERS[agent]) return { error: '알 수 없는 AI입니다.' };
  if (!key) return { error: `${COMPANY[agent]} API 키가 없습니다. 설정에서 키를 넣으세요.` };

  let session = sessionId && sessions.get(sessionId);
  if (sessionId && !session) return { error: '앱을 다시 켜서 이전 대화를 이어 갈 수 없습니다. 새로 질문하세요.' };
  if (!session) {
    session = { agent, model: model || DEFAULT_MODEL[agent], turns: [] };
    sessionId = `api-${crypto.randomUUID()}`;
  }

  const parts = [];
  let text = prompt;
  if (first) {
    const imgs = readParts(first.dir, (first.images || []).map((f) => ({ file: f, name: f })));
    const att = readParts(first.dir, first.attachments || []);
    parts.push(...imgs.parts, ...att.parts);
    if (att.notes.length) text += `\n\n${att.notes.join('\n\n')}`;
  }
  parts.push({ kind: 'text', text });
  const turns = [...session.turns, { role: 'user', parts }];

  const st = { text: '' };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    await CALLERS[agent]({ key, model: session.model, turns, webSearch, signal: ctrl.signal }, onEvent, st);
  } catch (e) {
    clearTimeout(timer);
    if (e.name === 'AbortError') return { error: '답변이 너무 오래 걸려서 중단했습니다. 다시 시도하세요.' };
    const msg = /fetch failed|ENOTFOUND|ECONNRESET|ETIMEDOUT/i.test(String(e.message))
      ? '인터넷에 연결되어 있는지 확인하세요.'
      : String(e.message || e);
    log && log(`${COMPANY[agent]} API 실패`, msg);
    return { error: msg };
  }
  clearTimeout(timer);
  if (!st.text) return { error: `${COMPANY[agent]}에서 빈 답변이 왔습니다. 다시 시도하세요.` };

  session.turns = [...turns, { role: 'assistant', parts: [{ kind: 'text', text: st.text }] }];
  sessions.set(sessionId, session);
  return { text: st.text, sessionId };
}

// 키가 맞는지 짧게 확인한다 (시작 도우미·설정의 '확인' 버튼)
async function testKey(agent, key, model) {
  const r = await runApi(agent, { prompt: '연결 확인입니다. OK라고만 답하세요.', model, key, webSearch: false });
  if (r.sessionId) sessions.delete(r.sessionId);
  return r.error ? { ok: false, error: r.error } : { ok: true };
}

module.exports = { API_MODELS, DEFAULT_MODEL, KEY_PAGES, runApi, testKey };
