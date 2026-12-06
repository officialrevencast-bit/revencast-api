// AI proxy for report generation, trend simulation and the report chat.
//
// Runs on Claude Haiku 5.5 through the Anthropic SDK. The endpoint keeps its old
// name and its old request shapes, and it answers in the shape the browser code
// already reads (`output[].content[].text` for "responses" calls, `choices[0].message`
// for chat calls), so pages that were loaded before a deploy keep working.
//
// Safety: Haiku 5.5 bills a prompt above 100,000 tokens at 5x the normal rate. Every
// large prompt is measured before it is sent and trimmed to stay under
// AI_MAX_INPUT_TOKENS (default 90,000). Only the trimmable parts are cut: the search
// data (`context`), then old chat turns, then the tail of the chat's report context.
// If it still does not fit, the request is refused instead of billed at the higher rate.
//
// Rollback: set AI_PROVIDER=openai on the server to go back to OpenAI without a code change.

import Anthropic from '@anthropic-ai/sdk';
import { authorizeRequest, setCors } from './_auth-utils.js';

const DEBUG_LOGS = String(process.env.APP_DEBUG_LOGS || '').toLowerCase() === 'true' || process.env.APP_DEBUG_LOGS === '1';

function logError(...args) {
  if (DEBUG_LOGS) console.error(...args);
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

const DEFAULT_MODEL = 'claude-haiku-5-5';
// The browser can only pick from this list; anything else (old gpt-* names included)
// runs on the default model, so a modified page cannot switch to a pricier model.
const ALLOWED_MODELS = new Set(['claude-haiku-5-5']);

// The Haiku 5.5 rate card changes above 100K prompt tokens. Stay well below it.
const PRICE_TIER_LIMIT = 100000;
const MAX_INPUT_TOKENS = clampInt(process.env.AI_MAX_INPUT_TOKENS, 90000, 2000, PRICE_TIER_LIMIT - 2000);
// Prompts this short cannot reach the limit, so they skip the token count call.
const SKIP_COUNT_BELOW_CHARS = Math.floor(MAX_INPUT_TOKENS * 0.4);
const EFFORTS = new Set(['low', 'medium', 'high']);

// effort: how much the model thinks before answering (thinking is billed as output).
// maxOutput: hard ceiling on output tokens for the task, whatever the browser asks for.
const TASKS = {
  report: { effort: envEffort('AI_EFFORT_REPORT', 'medium'), maxOutput: 40000, json: true },
  trends: { effort: envEffort('AI_EFFORT_TRENDS', 'low'), maxOutput: 8000, json: true },
  chat: { effort: envEffort('AI_EFFORT_CHAT', 'low'), maxOutput: 4096, json: false }
};

const JSON_SYSTEM = [
  'You generate machine-readable data for a market research product.',
  'Reply with exactly one JSON object and nothing else: start with { and end with }.',
  'No markdown, no code fences, no comments, and no text before or after the JSON.',
  'Use double quotes for keys and strings, commas between items, numbers as plain numbers, and never put raw line breaks inside strings.'
].join(' ');

function clampInt(raw, fallback, min, max) {
  const n = Number.parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function envEffort(name, fallback) {
  const v = String(process.env[name] || '').trim().toLowerCase();
  return EFFORTS.has(v) ? v : fallback;
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

class ProxyError extends Error {
  constructor(status, code, details) {
    super(details || code);
    this.status = status;
    this.code = code;
  }
}

// ---------------------------------------------------------------------------
// Request handling
// ---------------------------------------------------------------------------

export default async function handler(req, res) {
  setCors(res, 'POST, OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const auth = await authorizeRequest(req, res);
  if (!auth || !auth.ok) return;

  const body = req.body || {};
  const provider = String(process.env.AI_PROVIDER || 'anthropic').trim().toLowerCase();

  try {
    if (provider === 'openai') {
      return await handleOpenAi(body, res);
    }
    return await handleAnthropic(body, res);
  } catch (error) {
    if (error instanceof ProxyError) {
      return res.status(error.status).json({ error: error.code, details: error.message });
    }
    if (error instanceof Anthropic.APIError) {
      const status = Number(error.status) || 0;
      console.error('Anthropic API error:', status, error.message);
      if (status === 429 || status === 529 || status >= 500) {
        return res.status(503).json({ error: 'ai_busy', details: 'The AI service is busy. Please try again in a minute.' });
      }
      return res.status(500).json({ error: 'Failed to get AI response', details: error.message });
    }
    logError('AI proxy error:', error);
    return res.status(500).json({
      error: 'Failed to get AI response',
      details: error?.message || 'Unknown error'
    });
  }
}

// Which job a request is for. New pages send `task`; older pages are recognised by shape.
function resolveTask(body, isResponsesApi) {
  const named = String(body.task || '').trim().toLowerCase();
  if (TASKS[named]) return named;
  if (!isResponsesApi) return 'chat';
  const requested = Number(body.max_output_tokens) || 0;
  return requested >= 20000 ? 'report' : 'trends';
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : (part && typeof part.text === 'string' ? part.text : '')))
      .join('');
  }
  return content == null ? '' : String(content);
}

async function handleAnthropic(body, res) {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new ProxyError(500, 'ai_not_configured', 'ANTHROPIC_API_KEY is not configured on the server');
  }

  const isResponsesApi = body.api === 'responses' || (!!body.input && !body.messages);
  const taskName = resolveTask(body, isResponsesApi);
  const task = TASKS[taskName];
  const requestedModel = String(body.model || '').trim();
  const model = ALLOWED_MODELS.has(requestedModel) ? requestedModel : DEFAULT_MODEL;

  // Thinking counts toward max_tokens, so never go below a floor that leaves room for it.
  const requestedMax = Number(body.max_output_tokens ?? body.max_completion_tokens ?? body.max_tokens) || task.maxOutput;
  const maxTokens = Math.max(2048, Math.min(task.maxOutput, Math.floor(requestedMax)));

  // Parts of the prompt. `systemFixed` and `finalUser` are never trimmed; `context`,
  // `history` and `systemTrimmable` may be trimmed to stay under the token limit.
  const parts = {
    systemFixed: '',
    systemTrimmable: '',
    history: [],
    finalUser: '',
    context: ''
  };

  if (isResponsesApi) {
    parts.finalUser = textOf(body.input);
    parts.context = textOf(body.context);
    if (!parts.context) {
      // Pages loaded before this change send the search data inside `input`, after a
      // "SOURCE_TEXT (...):" line. Split it off so it can be trimmed like `context`.
      const marker = parts.finalUser.lastIndexOf('\nSOURCE_TEXT (');
      const lineEnd = marker >= 0 ? parts.finalUser.indexOf('\n', marker + 1) : -1;
      if (lineEnd > 0) {
        parts.context = parts.finalUser.slice(lineEnd + 1);
        parts.finalUser = parts.finalUser.slice(0, lineEnd);
      }
    }
    if (!parts.finalUser.trim() && !parts.context.trim()) {
      throw new ProxyError(400, 'empty_prompt', 'No input was provided');
    }
  } else {
    const list = Array.isArray(body.messages) ? body.messages : [];
    const systemTexts = [];
    const turns = [];
    for (const m of list) {
      const role = String(m?.role || '');
      const text = textOf(m?.content);
      if (role === 'system' || role === 'developer') {
        if (text.trim()) systemTexts.push(text);
      } else if ((role === 'user' || role === 'assistant') && text.trim()) {
        turns.push({ role, content: text });
      }
    }
    while (turns.length && turns[0].role !== 'user') turns.shift();
    if (!turns.length || turns[turns.length - 1].role !== 'user') {
      throw new ProxyError(400, 'empty_prompt', 'The conversation must end with a user message');
    }
    parts.finalUser = turns.pop().content;
    parts.history = turns;
    parts.systemTrimmable = systemTexts.join('\n\n');
  }

  parts.systemFixed = task.json
    ? `${JSON_SYSTEM}\nToday's date is ${todayIso()}.`
    : `Today's date is ${todayIso()}.`;

  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const fit = await fitToTokenBudget(client, model, parts);

  const params = {
    model,
    max_tokens: maxTokens,
    thinking: { type: 'adaptive' },
    output_config: { effort: task.effort },
    ...buildPrompt(parts)
  };

  // Streaming avoids request timeouts on long outputs; finalMessage() gives the whole reply.
  const message = await client.messages.stream(params).finalMessage();

  const usage = message.usage || {};
  // One line per call in the server logs, to see real token use and cost per task.
  console.log(JSON.stringify({
    ai_usage: true,
    task: taskName,
    model: message.model || model,
    effort: task.effort,
    input_tokens: usage.input_tokens ?? null,
    cache_read_input_tokens: usage.cache_read_input_tokens ?? 0,
    cache_creation_input_tokens: usage.cache_creation_input_tokens ?? 0,
    output_tokens: usage.output_tokens ?? null,
    counted_input_tokens: fit.inputTokens,
    trimmed: fit.trimmed,
    stop_reason: message.stop_reason
  }));

  const shaped = toClientShape(message, { trimmed: fit.trimmed, task: taskName });

  if (message.stop_reason === 'refusal' && isResponsesApi) {
    return res.status(422).json({ error: 'ai_refused', details: shaped.choices[0].message.refusal });
  }
  return res.status(200).json(shaped);
}

function buildPrompt(parts) {
  const system = [{ type: 'text', text: parts.systemFixed }];
  if (parts.systemTrimmable) {
    // The chat sends the same report context on every turn: cache it so follow-up
    // questions read it at a tenth of the input price.
    system.push({ type: 'text', text: parts.systemTrimmable, cache_control: { type: 'ephemeral' } });
  }

  const finalText = parts.context ? `${parts.finalUser}\n${parts.context}` : parts.finalUser;
  const messages = [...parts.history, { role: 'user', content: finalText }];
  return { system, messages };
}

function promptChars(parts) {
  return parts.systemFixed.length
    + parts.systemTrimmable.length
    + parts.finalUser.length
    + parts.context.length
    + parts.history.reduce((n, m) => n + m.content.length, 0);
}

async function countPromptTokens(client, model, parts) {
  try {
    const { system, messages } = buildPrompt(parts);
    const result = await client.messages.countTokens({ model, system, messages });
    return result.input_tokens;
  } catch (err) {
    // If counting is unavailable, estimate on the safe side (about 2.5 characters per token).
    console.error('count_tokens failed, estimating instead:', err?.message);
    return Math.ceil(promptChars(parts) / 2.5);
  }
}

const TRIM_NOTE = '\n[Note: the rest of this text was cut to fit the size limit.]';

function cutTail(text, removeChars) {
  const keep = text.length - removeChars - TRIM_NOTE.length;
  return keep > 0 ? `${text.slice(0, keep)}${TRIM_NOTE}` : '';
}

// Removes about `chars` characters from the trimmable parts, least important first.
// Returns false when there was not enough trimmable text.
function trimParts(parts, chars) {
  let remaining = chars;

  if (remaining > 0 && parts.context) {
    const take = Math.min(remaining, parts.context.length);
    parts.context = cutTail(parts.context, take);
    remaining -= take;
  }

  // Oldest chat turns next, a user + assistant pair at a time.
  while (remaining > 0 && parts.history.length >= 2) {
    const dropped = parts.history.splice(0, 2);
    remaining -= dropped.reduce((n, m) => n + m.content.length, 0);
  }
  while (parts.history.length && parts.history[0].role !== 'user') parts.history.shift();

  if (remaining > 0 && parts.systemTrimmable) {
    const take = Math.min(remaining, parts.systemTrimmable.length);
    parts.systemTrimmable = cutTail(parts.systemTrimmable, take);
    remaining -= take;
  }

  return remaining <= 0;
}

async function fitToTokenBudget(client, model, parts) {
  if (promptChars(parts) < SKIP_COUNT_BELOW_CHARS) {
    return { inputTokens: null, trimmed: false };
  }

  let trimmed = false;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const tokens = await countPromptTokens(client, model, parts);
    if (tokens <= MAX_INPUT_TOKENS) {
      return { inputTokens: tokens, trimmed };
    }
    const charsPerToken = promptChars(parts) / Math.max(1, tokens);
    const excessTokens = tokens - MAX_INPUT_TOKENS;
    // Cut a little more than the exact excess so one pass is usually enough.
    const cutChars = Math.ceil(excessTokens * charsPerToken * 1.1) + 2000;
    const enough = trimParts(parts, cutChars);
    trimmed = true;
    if (!enough) {
      const after = await countPromptTokens(client, model, parts);
      if (after <= MAX_INPUT_TOKENS) return { inputTokens: after, trimmed };
      break;
    }
  }

  throw new ProxyError(
    413,
    'prompt_too_large',
    `The request is too large to process (limit ${MAX_INPUT_TOKENS} tokens). Please shorten it and try again.`
  );
}

// Returns Claude's answer in the response shapes the browser code already parses.
function toClientShape(message, meta) {
  const text = (message.content || [])
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('')
    .trim();
  const stop = message.stop_reason;
  const refusal = stop === 'refusal'
    ? (message.stop_details?.explanation || 'The AI declined to answer this request.')
    : null;
  const finishReason = stop === 'max_tokens' ? 'length' : (stop === 'refusal' ? 'content_filter' : 'stop');
  const usage = message.usage || {};

  return {
    id: message.id,
    object: 'response',
    provider: 'anthropic',
    model: message.model,
    task: meta.task,
    status: stop === 'max_tokens' ? 'incomplete' : 'completed',
    stop_reason: stop,
    input_trimmed: meta.trimmed,
    output_text: text,
    output: [{
      type: 'message',
      role: 'assistant',
      content: text ? [{ type: 'output_text', text }] : []
    }],
    choices: [{
      index: 0,
      message: { role: 'assistant', content: text, refusal },
      finish_reason: finishReason
    }],
    usage: {
      input_tokens: usage.input_tokens ?? 0,
      output_tokens: usage.output_tokens ?? 0,
      cache_read_input_tokens: usage.cache_read_input_tokens ?? 0,
      cache_creation_input_tokens: usage.cache_creation_input_tokens ?? 0
    }
  };
}

// ---------------------------------------------------------------------------
// OpenAI fallback (only when AI_PROVIDER=openai). Same behaviour as before the switch.
// ---------------------------------------------------------------------------

async function handleOpenAi(body, res) {
  const isResponsesApi = body.api === 'responses' || (!!body.input && !body.messages);
  const taskName = resolveTask(body, isResponsesApi);
  const requested = String(body.model || '');
  const model = /^gpt-|^o[0-9]/i.test(requested)
    ? requested
    : (taskName === 'chat' ? 'gpt-5-nano' : 'gpt-5-mini');

  const input = [textOf(body.input), textOf(body.context)].filter(Boolean).join('\n');
  const endpoint = isResponsesApi
    ? 'https://api.openai.com/v1/responses'
    : 'https://api.openai.com/v1/chat/completions';
  const payload = isResponsesApi
    ? { model, input, max_output_tokens: body.max_output_tokens ?? 1000 }
    : { model, messages: body.messages, max_completion_tokens: body.max_completion_tokens ?? body.max_tokens ?? 1000 };

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error?.message || 'OpenAI API error');
  }

  const data = await response.json();
  return res.status(response.status).json(data);
}
