import { LLM_PROVIDER, LLM_MODELS } from './config.js';

/**
 * Small provider-agnostic LLM client. It uses plain fetch so the app works
 * with Gemini, BytePlus ModelArk, OpenRouter or Groq without extra SDKs.
 * With no key configured it reports disabled; the app then uses its local,
 * data-grounded fallback engine so live cricket never stops.
 */
export function getLLMInfo() {
  const has = (name) => Boolean(process.env[name] && String(process.env[name]).trim());
  let provider = null;

  if (LLM_PROVIDER === 'gemini' && has('GEMINI_API_KEY')) provider = 'gemini';
  else if (LLM_PROVIDER === 'byteplus' && has('ARK_API_KEY')) provider = 'byteplus';
  else if (LLM_PROVIDER === 'openrouter' && has('OPENROUTER_API_KEY')) provider = 'openrouter';
  else if (LLM_PROVIDER === 'groq' && has('GROQ_API_KEY')) provider = 'groq';
  else if (!LLM_PROVIDER) {
    if (has('GEMINI_API_KEY')) provider = 'gemini';
    else if (has('ARK_API_KEY')) provider = 'byteplus';
    else if (has('OPENROUTER_API_KEY')) provider = 'openrouter';
    else if (has('GROQ_API_KEY')) provider = 'groq';
  }

  if (!provider) {
    return { enabled: false, provider: null, model: null, mode: 'local', label: 'Match-data engine' };
  }

  const model = LLM_MODELS[provider];
  const labels = {
    gemini: 'Google Gemini',
    byteplus: 'BytePlus ModelArk',
    openrouter: 'OpenRouter',
    groq: 'Groq'
  };
  return { enabled: true, provider, model, mode: 'llm', label: labels[provider] || provider };
}

async function fetchJson(url, options, timeoutMs) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  const raw = await response.text();
  if (!response.ok) {
    throw new Error(`LLM request failed (${response.status}): ${raw.slice(0, 240)}`);
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error('LLM returned a non-JSON HTTP response');
  }
}

export async function llmChat({
  system,
  user,
  json = false,
  maxTokens = 220,
  temperature = 0.7,
  timeoutMs = 4500
}) {
  const info = getLLMInfo();
  if (!info.enabled) return null;

  if (info.provider === 'gemini') {
    const key = process.env.GEMINI_API_KEY;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(info.model)}:generateContent`;
    const payload = {
      system_instruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: {
        temperature,
        maxOutputTokens: maxTokens,
        ...(json ? { responseMimeType: 'application/json' } : {})
      }
    };
    const data = await fetchJson(
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(payload)
      },
      timeoutMs
    );
    const parts = data?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return null;
    return parts.map((part) => part.text || '').join('').trim();
  }

  const configs = {
    byteplus: {
      url: `${(process.env.ARK_BASE_URL || 'https://ark.ap-southeast.bytepluses.com/api/v3').replace(/\/$/, '')}/chat/completions`,
      key: process.env.ARK_API_KEY
    },
    openrouter: {
      url: 'https://openrouter.ai/api/v1/chat/completions',
      key: process.env.OPENROUTER_API_KEY
    },
    groq: {
      url: 'https://api.groq.com/openai/v1/chat/completions',
      key: process.env.GROQ_API_KEY
    }
  };
  const config = configs[info.provider];
  const payload = {
    model: info.model,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user }
    ],
    temperature,
    max_tokens: maxTokens,
    ...(json ? { response_format: { type: 'json_object' } } : {})
  };
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${config.key}`
  };
  if (info.provider === 'openrouter') {
    headers['HTTP-Referer'] = process.env.PUBLIC_URL || 'http://localhost:3000';
    headers['X-Title'] = 'Krikbuzz Live';
  }
  const data = await fetchJson(
    config.url,
    { method: 'POST', headers, body: JSON.stringify(payload) },
    timeoutMs
  );
  return data?.choices?.[0]?.message?.content?.trim() || null;
}
