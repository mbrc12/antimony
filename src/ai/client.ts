/**
 * OpenAI Responses client — pure TS, no React Native imports, so the whole
 * tool-call loop is testable under Bun. The app supplies a streaming
 * transport: `streamViaFetch` everywhere, or `streamViaXhr` on React Native
 * where `fetch` cannot stream incrementally.
 */
import { MAX_TOOL_ROUNDS, READ_RANGE_CAP } from './config';
import { dispatchBookTool, providerToolSchemas, statusForBookTool, type ToolCall } from './tools';

export interface ProviderConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Stable per conversation; the OpenCode gateway requires it. */
  sessionId: string;
  opencodeSession?: boolean;
  protocol?: 'responses' | 'chat-completions' | 'anthropic-messages';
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
        try {
          parser(xhr.responseText.slice(cursor));
          cursor = xhr.responseText.length;
        } catch (error) {
          if (!settled) { settled = true; xhr.abort(); reject(error); }
        }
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
  if (!config.apiKey.trim()) throw new Error('No API key is configured for the selected AI profile.');
  if (!config.model.trim()) throw new Error('Choose a model for the selected AI profile.');
  const safeTransport: StreamTransport = async (url, headers, body, onEvent) => {
    try { await options.transport(url, headers, body, onEvent); }
    catch (error) {
      const raw = error instanceof Error ? error.message : String(error);
      const safe = raw.split(config.apiKey).join('[redacted]').split(`Bearer ${config.apiKey}`).join('Bearer [redacted]');
      throw new Error(safe);
    }
  };
  const protocol = config.protocol ?? 'responses';
  const base = config.baseUrl.replace(/\/+$/, '');
  const url = protocol === 'responses' ? `${base}/responses`
    : protocol === 'chat-completions' ? `${base}/chat/completions` : `${base}/messages`;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (protocol === 'anthropic-messages') {
    headers['x-api-key'] = config.apiKey;
    headers['anthropic-version'] = '2023-06-01';
  } else headers.Authorization = `Bearer ${config.apiKey}`;
  if (config.opencodeSession) headers['x-opencode-session'] = config.sessionId;
  let text = '';
  if (protocol !== 'responses') {
    const { runCompatibleConversation } = await import('./compatible-client');
    return runCompatibleConversation({ ...options, config, protocol, url, headers, toolkit, items, transport: safeTransport });
  }

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    onStatus('thinking');
    const body = JSON.stringify({ model: config.model, instructions, input: items, tools: providerToolSchemas('responses'), stream: true });
    const calls: ToolCall[] = [];
    const outputItems: Record<string, unknown>[] = [];

    await safeTransport(url, headers, body, (event, data) => {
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
          if (item && typeof item === 'object' && typeof item.type === 'string') {
            outputItems.push(item);
            if (item.type === 'function_call' && item.call_id) {
              calls.push({ call_id: item.call_id, name: item.name, arguments: item.arguments ?? '' });
            }
          }
        } catch { /* ignore malformed frames */ }
      } else if (event === 'response.incomplete') {
        throw new Error('The AI response was incomplete.');
      } else if (event === 'response.failed' || event === 'error') {
        let message = event;
        try {
          const parsed = JSON.parse(data);
          message = parsed.error?.message ?? parsed.response?.error?.message ?? message;
        } catch { /* keep the event name */ }
        throw new Error(String(message));
      }
    });

    if (calls.length === 0) return { text };
    if (round === MAX_TOOL_ROUNDS) throw new Error('The AI exceeded the tool-call limit.');
    // Responses reasoning models require their output items in the next input.
    items.push(...outputItems as unknown as ConversationItem[]);
    const attachedImages: { dataUrl: string; note: string }[] = [];
    for (const call of calls) {
      const { status, detail } = statusForBookTool(call);
      onStatus(status, detail);
      const result = dispatchBookTool(call, toolkit);
      items.push({ type: 'function_call_output', call_id: call.call_id, output: result.output });
      if (result.image) attachedImages.push(result.image);
    }
    if (attachedImages.length) items.push({
      type: 'message', role: 'user',
      content: attachedImages.flatMap((image) => [
        { type: 'input_text' as const, text: image.note },
        { type: 'input_image' as const, image_url: image.dataUrl },
      ]),
    });
  }
  return { text };
}
