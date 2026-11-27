/**
 * OpenAI Responses client — pure TS, no React Native imports, so the whole
 * tool-call loop is testable under Bun. The app supplies a streaming
 * transport: `streamViaFetch` everywhere, or `streamViaXhr` on React Native
 * where `fetch` cannot stream incrementally.
 */
import { MAX_TOOL_ROUNDS, READ_RANGE_CAP } from './config';

export interface ProviderConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** stable per conversation; the Go gateway requires it */
  sessionId: string;
}

export type ConversationItem =
  | { type: 'message'; role: 'user' | 'assistant'; content: ContentPart[] }
  | { type: 'function_call'; call_id: string; name: string; arguments: string }
  | { type: 'function_call_output'; call_id: string; output: string };

export interface ContentPart {
  type: 'input_text' | 'output_text' | 'input_image';
  text?: string;
  image_url?: string;
}

export interface RangeRequest { chapter: number; start: number; end: number }

export interface BookToolkit {
  readRanges(ranges: RangeRequest[]): { chapter: number; start: number; end: number; text: string; charCount: number; error?: string }[];
  listImages(chapter: number): unknown;
  getImage(chapter: number, index: number): { dataUrl: string; note: string } | null;
}

/**
 * Spoiler-free enforcement. The app builds the toolkit so it already clamps;
 * this guard is defence in depth so a toolkit bug cannot leak later text.
 */
export interface SpoilerLimit {
  chapterLimit: number;
  charOffset: number;
}

export function spoilerLimited<T>(toolkit: BookToolkit, limit: SpoilerLimit | undefined): BookToolkit {
  if (!limit) return toolkit;
  return {
    readRanges: (ranges) => toolkit.readRanges(ranges).map((result) => {
      if (result.error) return result;
      if (result.chapter > limit.chapterLimit) {
        return { chapter: result.chapter, start: 0, end: 0, text: '', charCount: 0, error: 'spoiler_limit' };
      }
      if (result.chapter === limit.chapterLimit && result.end > limit.charOffset) {
        const allowed = Math.max(0, limit.charOffset - result.start);
        return {
          chapter: result.chapter,
          start: result.start,
          end: limit.charOffset,
          text: result.text.slice(0, allowed),
          charCount: result.charCount,
          error: allowed > 0 ? undefined : 'spoiler_limit',
        };
      }
      return result;
    }),
    listImages: (chapter) => (chapter > limit.chapterLimit
      ? { error: 'spoiler_limit' }
      : toolkit.listImages(chapter)),
    getImage: (chapter, index) => (chapter > limit.chapterLimit ? null : toolkit.getImage(chapter, index)),
  };
}

type StatusKind = 'thinking' | 'reading' | 'images' | 'image';

export interface RunOptions {
  config: ProviderConfig;
  /** the system prompt (Responses `instructions`) */
  instructions: string;
  /** replayed conversation before this turn */
  history: ConversationItem[];
  userContent: string;
  toolkit: BookToolkit;
  /** spoiler-free: nothing at or past this point reaches the model */
  spoilerLimit?: SpoilerLimit;
  transport: StreamTransport;
  onDelta(delta: string): void;
  onStatus(status: StatusKind, detail?: string): void;
}

export type StreamTransport = (url: string, headers: Record<string, string>, body: string, onEvent: (event: string, data: string) => void) => Promise<void>;

// ─────────────────────────────────────── SSE parsing

export function createSseParser(onEvent: (event: string, data: string) => void): (chunk: string) => void {
  let buffer = '';
  return (chunk: string) => {
    buffer += chunk.replace(/\r\n/g, '\n');
    for (;;) {
      const boundary = buffer.indexOf('\n\n');
      if (boundary === -1) return;
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      let event = 'message';
      const data: string[] = [];
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
      }
      if (data.length > 0) onEvent(event, data.join('\n'));
    }
  };
}

export const streamViaFetch: StreamTransport = async (url, headers, body, onEvent) => {
  const response = await fetch(url, { method: 'POST', headers, body });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`HTTP ${response.status}${detail ? `: ${detail.slice(0, 400)}` : ''}`);
  }
  if (!response.body) throw new Error('response has no stream body');
  const parser = createSseParser(onEvent);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) parser(decoder.decode(value, { stream: true }));
  }
  parser(decoder.decode());
};

/** React Native's fetch cannot stream; its XHR emits incremental text. */
export const streamViaXhr: StreamTransport = (url, headers, body, onEvent) =>
  new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    for (const [key, value] of Object.entries(headers)) xhr.setRequestHeader(key, value);
    const parser = createSseParser(onEvent);
    let cursor = 0;
    let settled = false;
    const pump = () => {
      if (typeof xhr.responseText !== 'string') return;
      if (xhr.responseText.length > cursor) {
        parser(xhr.responseText.slice(cursor));
        cursor = xhr.responseText.length;
      }
    };
    xhr.onreadystatechange = () => {
      if (xhr.readyState === 3 || xhr.readyState === 4) pump();
    };
    xhr.onerror = () => {
      if (!settled) { settled = true; reject(new Error(`network error (status ${xhr.status})`)); }
    };
    xhr.onloadend = () => {
      pump();
      if (settled) return;
      settled = true;
      if (xhr.status >= 400) {
        reject(new Error(`HTTP ${xhr.status}${xhr.responseText ? `: ${xhr.responseText.slice(0, 400)}` : ''}`));
      } else {
        resolve();
      }
    };
    xhr.send(body);
  });

// ─────────────────────────────────────── tool definitions

const TOOL_DEFINITIONS = [
  {
    type: 'function',
    name: 'read_ranges',
    description: 'Read the book\u2019s text. Each range returns plain text from one chapter, capped at 12000 characters and clamped to the chapter bounds; the response echoes the effective range.',
    parameters: {
      type: 'object',
      properties: {
        ranges: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              chapter: { type: 'number' },
              start: { type: 'number' },
              end: { type: 'number' },
            },
            required: ['chapter', 'start', 'end'],
          },
        },
      },
      required: ['ranges'],
    },
  },
  {
    type: 'function',
    name: 'list_images',
    description: 'List a chapter\u2019s images in document order with their positions and captions.',
    parameters: {
      type: 'object',
      properties: { chapter: { type: 'number' } },
      required: ['chapter'],
    },
  },
  {
    type: 'function',
    name: 'get_image',
    description: 'Attach one chapter image to the conversation by its 0-based index.',
    parameters: {
      type: 'object',
      properties: { chapter: { type: 'number' }, index: { type: 'number' } },
      required: ['chapter', 'index'],
    },
  },
] as const;

interface ToolCall { call_id: string; name: string; arguments: string }

function runTool(call: ToolCall, toolkit: BookToolkit): { output: string; image?: { dataUrl: string; note: string } } {
  let args: Record<string, unknown> = {};
  try {
    args = call.arguments ? JSON.parse(call.arguments) : {};
  } catch {
    return { output: JSON.stringify({ error: 'arguments are not valid JSON' }) };
  }
  if (call.name === 'read_ranges') {
    const ranges = Array.isArray(args.ranges) ? (args.ranges as RangeRequest[]) : [];
    return { output: JSON.stringify(toolkit.readRanges(ranges)) };
  }
  if (call.name === 'list_images') {
    return { output: JSON.stringify(toolkit.listImages(Number(args.chapter))) };
  }
  if (call.name === 'get_image') {
    const image = toolkit.getImage(Number(args.chapter), Number(args.index));
    if (!image) return { output: JSON.stringify({ error: 'no such image' }) };
    return {
      output: JSON.stringify({ chapter: Number(args.chapter), index: Number(args.index), attached: true }),
      image,
    };
  }
  return { output: JSON.stringify({ error: `unknown tool ${call.name}` }) };
}

function statusForCall(call: ToolCall): { status: StatusKind; detail?: string } {
  let args: Record<string, unknown> = {};
  try { args = call.arguments ? JSON.parse(call.arguments) : {}; } catch { /* reported by runTool */ }
  if (call.name === 'read_ranges') {
    const chapters = Array.isArray(args.ranges)
      ? (args.ranges as RangeRequest[]).map((range) => range.chapter).filter((chapter) => Number.isFinite(chapter))
      : [];
    return { status: 'reading', detail: chapters.length ? `chapter ${Math.min(...chapters)}` : undefined };
  }
  if (call.name === 'list_images') return { status: 'images' };
  if (call.name === 'get_image') return { status: 'image' };
  return { status: 'thinking' };
}

/** Clamp and cap one range against the toolkit's digest text. */
export function executeRange(request: RangeRequest, textOf: (chapter: number) => { text: string } | undefined) {
  const digest = textOf(request.chapter);
  if (!digest) return { chapter: request.chapter, start: 0, end: 0, text: '', charCount: 0, error: 'no such chapter' };
  const start = Math.max(0, Math.min(request.start, digest.text.length));
  const end = Math.max(start, Math.min(request.end, start + READ_RANGE_CAP, digest.text.length));
  return { chapter: request.chapter, start, end, text: digest.text.slice(start, end), charCount: digest.text.length };
}

// ─────────────────────────────────────── the conversation loop

export async function runConversation(options: RunOptions): Promise<{ text: string }> {
  const { config, instructions, history, userContent, transport, onDelta, onStatus } = options;
  const toolkit = spoilerLimited(options.toolkit, options.spoilerLimit);
  const items: ConversationItem[] = [
    ...history,
    { type: 'message', role: 'user', content: [{ type: 'input_text', text: userContent }] },
  ];
  if (!config.apiKey.trim()) {
    throw new Error('No API key. Set EXPO_PUBLIC_AI_API_KEY in .env, then restart the dev server.');
  }
  const url = `${config.baseUrl}/responses`;
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${config.apiKey}`,
    'x-opencode-session': config.sessionId,
  };
  let text = '';

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    onStatus('thinking');
    const body = JSON.stringify({ model: config.model, instructions, input: items, tools: TOOL_DEFINITIONS, stream: true });
    const calls: ToolCall[] = [];

    await transport(url, headers, body, (event, data) => {
      if (event === 'response.output_text.delta') {
        try {
          const delta = JSON.parse(data).delta;
          if (typeof delta === 'string' && delta) {
            text += delta;
            onDelta(delta);
          }
        } catch { /* ignore malformed frames */ }
      } else if (event === 'response.output_item.done') {
        try {
          const item = JSON.parse(data).item;
          if (item?.type === 'function_call' && item.call_id) {
            calls.push({ call_id: item.call_id, name: item.name, arguments: item.arguments ?? '' });
          }
        } catch { /* ignore malformed frames */ }
      } else if (event === 'response.failed' || event === 'error') {
        let message = event;
        try {
          const parsed = JSON.parse(data);
          message = parsed.error?.message ?? parsed.response?.error?.message ?? message;
        } catch { /* keep the event name */ }
        throw new Error(String(message));
      }
    });

    if (calls.length === 0 || round === MAX_TOOL_ROUNDS) return { text };

    for (const call of calls) {
      const { status, detail } = statusForCall(call);
      onStatus(status, detail);
      const result = runTool(call, toolkit);
      items.push({ type: 'function_call', call_id: call.call_id, name: call.name, arguments: call.arguments });
      items.push({ type: 'function_call_output', call_id: call.call_id, output: result.output });
      if (result.image) {
        items.push({
          type: 'message',
          role: 'user',
          content: [
            { type: 'input_text', text: result.image.note },
            { type: 'input_image', image_url: result.image.dataUrl },
          ],
        });
      }
    }
  }
  return { text };
}
