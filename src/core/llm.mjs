// Local model client. Works with Ollama (/api/chat) and any local OpenAI-compatible
// server such as llama.cpp llama-server or LM Studio.

export function normalizeBase(provider, baseUrl) {
  let base = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (provider === 'ollama') return base || 'http://127.0.0.1:11434';
  if (!base) base = 'http://127.0.0.1:8080/v1';
  if (!/\/v1$/.test(base)) base += '/v1';
  return base;
}

function parseOllamaLine(line) {
  let obj;
  try { obj = JSON.parse(line); } catch { return ''; }
  if (obj.error) throw new Error(String(obj.error));
  return obj.message?.content || '';
}

function parseSseLine(line) {
  if (!line.startsWith('data:')) return '';
  const data = line.slice(5).trim();
  if (!data || data === '[DONE]') return '';
  let obj;
  try { obj = JSON.parse(data); } catch { return ''; }
  if (obj.error) throw new Error(String(obj.error.message || obj.error));
  const choice = obj.choices?.[0];
  return choice?.delta?.content || choice?.text || '';
}

export async function supportsThinking({ baseUrl, model, fetchImpl = fetch } = {}) {
  try {
    const res = await fetchImpl(`${normalizeBase('ollama', baseUrl)}/api/show`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model }),
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return false;
    const json = await res.json();
    return Array.isArray(json.capabilities) && json.capabilities.includes('thinking');
  } catch {
    return false;
  }
}

export async function streamChat({
  provider = 'ollama',
  baseUrl,
  model,
  messages,
  temperature = 0.4,
  maxTokens = 350,
  think,
  signal,
  onDelta,
  fetchImpl = fetch,
}) {
  if (!model) throw new Error('No model set. Open Settings and enter a model name.');
  const isOllama = provider === 'ollama';
  const base = normalizeBase(provider, baseUrl);
  const url = isOllama ? `${base}/api/chat` : `${base}/chat/completions`;
  const body = isOllama
    ? { model, messages, stream: true, keep_alive: '30m', options: { temperature, num_predict: maxTokens, num_ctx: 2048 } }
    : { model, messages, stream: true, temperature, max_tokens: maxTokens };
  // Reasoning models are slow. Turn thinking off unless the user asked for it.
  if (isOllama && think === false) body.think = false;
  const headers = { 'content-type': 'application/json' };

  let res;
  try {
    res = await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body), signal });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new Error(`Cannot reach the model server at ${base}. Start it, or check the URL in Settings.`);
  }
  if (!res.ok || !res.body) {
    let detail = '';
    try { detail = (await res.text()).slice(0, 300); } catch { /* ignore */ }
    throw new Error(`Model request failed (${res.status}). ${detail}`.trim());
  }

  let full = '';
  let buf = '';
  const decoder = new TextDecoder();
  const handleLine = (raw) => {
    const line = raw.trim();
    if (!line) return;
    const text = isOllama ? parseOllamaLine(line) : parseSseLine(line);
    if (text) {
      full += text;
      if (onDelta) onDelta(text);
    }
  };

  for await (const chunk of res.body) {
    buf += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      handleLine(buf.slice(0, nl));
      buf = buf.slice(nl + 1);
    }
  }
  buf += decoder.decode();
  if (buf.trim()) handleLine(buf);
  return full;
}

export async function listModels({ provider = 'ollama', baseUrl, fetchImpl = fetch } = {}) {
  const isOllama = provider === 'ollama';
  const base = normalizeBase(provider, baseUrl);
  const url = isOllama ? `${base}/api/tags` : `${base}/models`;
  let res;
  try {
    res = await fetchImpl(url, { signal: AbortSignal.timeout(5000) });
  } catch {
    throw new Error(`Cannot reach ${base}. Is the model server running?`);
  }
  if (!res.ok) throw new Error(`Model server answered ${res.status} at ${url}.`);
  const json = await res.json();
  return isOllama
    ? (json.models || []).map((m) => m.name).filter(Boolean)
    : (json.data || []).map((m) => m.id).filter(Boolean);
}
