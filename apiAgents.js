// Stannum — calling AI APIs directly with an API key
//
// Calls each company's API with the user's own key, no CLI needed.
// Same shape as runAgent in agents.js: streams onEvent({ delta | reset | status })
// and finally returns { text, sessionId } or { error }.
// For follow-ups, conversations are kept in memory only while the app runs.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { t } = require('./i18n');

// Model lists: [value, name, tier]. The empty default becomes DEFAULT_MODEL
const API_MODELS = {
  claude: [
    ['', 'Sonnet 5.5', 'default'],
    ['claude-haiku-5-5', 'Claude Haiku 5.5', 'fast'],
    ['claude-sonnet-5-5', 'Claude Sonnet 5.5', 'balanced'],
    ['claude-opus-5-5', 'Claude Opus 5.5', 'deep'],
  ],
  codex: [
    ['', 'GPT-5.6 Terra', 'default'],
    ['gpt-6-luna', 'GPT-6 Luna', 'fast'],
    ['gpt-5.6-terra', 'GPT-5.6 Terra', 'balanced'],
    ['gpt-6-astra', 'GPT-6 Astra', 'deep'],
  ],
  gemini: [
    ['', 'Gemini 4 Hydrogen', 'default'],
    ['gemini-4-hydrogen', 'Gemini 4 Hydrogen', 'fast'],
    ['gemini-4-neon', 'Gemini 4 Neon', 'balanced'],
    ['gemini-4-carbon', 'Gemini 4 Carbon', 'deep'],
  ],
};
const DEFAULT_MODEL = { claude: 'claude-sonnet-5-5', codex: 'gpt-5.6-terra', gemini: 'gemini-4-hydrogen' };

// Where to create a key (linked from Settings and the setup guide)
const KEY_PAGES = {
  claude: { company: 'Anthropic', url: 'https://platform.claude.com/settings/keys' },
  codex: { company: 'OpenAI', url: 'https://platform.openai.com/api-keys' },
  gemini: { company: 'Google AI Studio', url: 'https://aistudio.google.com/apikey' },
};

const TIMEOUT_MS = 180000;
const MAX_TEXT_FILE = 200 * 1024;
const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|xml|yaml|yml|log|ini|html?|css|js|mjs|ts|tsx|jsx|py|c|h|cpp|hpp|cs|java|kt|go|rs|rb|php|swift|sql|sh|bat|ps1|tex)$/i;

// Conversations for follow-ups: sessionId → { agent, model, turns: [{ role, parts }] }
const sessions = new Map();

// ---------- Building the request ----------
// Sort files into image / PDF / text / unsupported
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
        notes.push(t('api.attachText', { name: f.name, partial: buf.length > MAX_TEXT_FILE ? t('api.attachPartial') : '', text }));
      } else {
        notes.push(t('api.attachUnsupported', { name: f.name }));
      }
    } catch {
      notes.push(t('api.attachUnreadable', { name: f.name }));
    }
  }
  return { parts, notes };
}

// Common format → each company's format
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

// ---------- Reading the stream (SSE) ----------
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
      try { j = JSON.parse(data); } catch { continue; } // skip lines in another format
      onData(j);
    }
  }
}

// Tell the user what to do for each status code
async function httpError(res, company) {
  let msg = '';
  try {
    const j = await res.json();
    msg = (j.error && (j.error.message || j.error)) || j.message || '';
  } catch { /* ignore */ }
  if (res.status === 401 || res.status === 403) return t('api.badKey', { company });
  if (res.status === 429) return t('api.rateLimit', { company });
  if (res.status === 404) return t('api.noModel', { company, detail: msg }).trim();
  return t('api.httpError', { company, status: res.status, detail: typeof msg === 'string' ? msg : JSON.stringify(msg) }).trim();
}

// ---------- Per-company calls ----------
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
    // If the organization turned web search off, ask again without it
    if (webSearch && /web.?search/i.test(err)) return callAnthropic({ key, model, turns, webSearch: false, signal }, onEvent, st);
    throw new Error(err);
  }
  await readSSE(res, (j) => {
    if (j.type === 'content_block_start' && j.content_block && j.content_block.type === 'server_tool_use') {
      onEvent({ status: t('status.searching') });
    }
    if (j.type === 'content_block_delta' && j.delta && j.delta.type === 'text_delta') {
      st.text += j.delta.text;
      onEvent({ delta: j.delta.text });
    }
    if (j.type === 'error') throw new Error((j.error && j.error.message) || t('agent.error'));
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
      onEvent({ status: t('status.searching') });
    }
    if (j.type === 'response.failed') throw new Error((j.response && j.response.error && j.response.error.message) || t('agent.error'));
    if (j.type === 'error') throw new Error(j.message || (j.error && j.error.message) || t('agent.error'));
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
    if (j.error) throw new Error(j.error.message || t('agent.error'));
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

// ---------- Running ----------
// first: { dir, images: [file...], attachments: [{file,name}] } — only for a new conversation
async function runApi(agent, { prompt, sessionId, model, key, webSearch, first, log }, onEvent = () => {}) {
  if (!CALLERS[agent]) return { error: t('err.unknownAgent') };
  if (!key) return { error: t('api.noKey', { company: COMPANY[agent] }) };

  let session = sessionId && sessions.get(sessionId);
  if (sessionId && !session) return { error: t('api.sessionGone') };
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
    if (e.name === 'AbortError') return { error: t('agent.timeout') };
    const msg = /fetch failed|ENOTFOUND|ECONNRESET|ETIMEDOUT/i.test(String(e.message))
      ? t('api.offline')
      : String(e.message || e);
    log && log(`${COMPANY[agent]} API failed`, msg);
    return { error: msg };
  }
  clearTimeout(timer);
  if (!st.text) return { error: t('api.empty', { company: COMPANY[agent] }) };

  session.turns = [...turns, { role: 'assistant', parts: [{ kind: 'text', text: st.text }] }];
  sessions.set(sessionId, session);
  return { text: st.text, sessionId };
}

// Quick check that a key works (the setup guide's check button)
async function testKey(agent, key, model) {
  const r = await runApi(agent, { prompt: t('check.prompt'), model, key, webSearch: false });
  if (r.sessionId) sessions.delete(r.sessionId);
  return r.error ? { ok: false, error: r.error } : { ok: true };
}

module.exports = { API_MODELS, DEFAULT_MODEL, KEY_PAGES, runApi, testKey };
