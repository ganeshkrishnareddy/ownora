// Local vision model client for coding problem screenshots.
// Supports Ollama (/api/chat with images: [rawBase64]) and OpenAI-compatible
// (/v1/chat/completions with data URL image_url).

import { normalizeBase } from './llm.mjs';

export function buildVisionPrompt(extra = '') {
  const base =
    'Analyze this coding problem screenshot concisely and accurately. Structure your response as:\n' +
    '1. Problem summary (1-2 sentences, note key constraints and examples).\n' +
    '2. Approach & intuition (the optimal algorithm and why it works).\n' +
    '3. Complexity (time and space Big-O).\n' +
    '4. Clean solution (complete, idiomatic code matching the language shown, or Python/JavaScript if none is shown).';
  const note = String(extra || '').trim();
  return note ? `${base}\n\nAdditional instruction: ${note}` : base;
}

function parseImageInput(imageBase64, mimeType) {
  const raw = String(imageBase64 || '').trim();
  if (!raw) throw new Error('No image data provided.');
  const dataUrlMatch = raw.match(/^data:([^;]+);base64,([\s\S]+)$/i);
  if (dataUrlMatch) {
    return {
      rawBase64: dataUrlMatch[2].replace(/\s+/g, ''),
      resolvedMime: dataUrlMatch[1].trim() || mimeType || 'image/png',
    };
  }
  return {
    rawBase64: raw.replace(/\s+/g, ''),
    resolvedMime: String(mimeType || 'image/png').trim() || 'image/png',
  };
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

export async function streamVisionChat({
  provider = 'ollama',
  baseUrl,
  model,
  imageBase64,
  mimeType = 'image/png',
  prompt,
  maxTokens = 650,
  temperature = 0.2,
  signal,
  onDelta,
  fetchImpl = fetch,
} = {}) {
  if (!model) throw new Error('No vision model set. Open Settings and choose a vision model.');
  const { rawBase64, resolvedMime } = parseImageInput(imageBase64, mimeType);
  const textPrompt = prompt && String(prompt).trim() ? String(prompt).trim() : buildVisionPrompt();
  const isOllama = provider === 'ollama';
  const base = normalizeBase(provider, baseUrl);
  const url = isOllama ? `${base}/api/chat` : `${base}/chat/completions`;

  const body = isOllama
    ? {
        model,
        messages: [{ role: 'user', content: textPrompt, images: [rawBase64] }],
        stream: true,
        options: { temperature, num_predict: maxTokens },
      }
    : {
        model,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: textPrompt },
              { type: 'image_url', image_url: { url: `data:${resolvedMime};base64,${rawBase64}` } },
            ],
          },
        ],
        stream: true,
        temperature,
        max_tokens: maxTokens,
      };

  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new Error(`Cannot reach the vision model server at ${base}. Start it, or check Settings.`);
  }

  if (!res.ok || !res.body) {
    let detail = '';
    try { detail = (await res.text()).slice(0, 300); } catch { /* ignore */ }
    throw new Error(`Vision request failed (${res.status}). ${detail}`.trim());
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
