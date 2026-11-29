import type { BookToolkit, RangeRequest } from './client';

export interface JsonSchema {
  type: string;
  properties?: Record<string, JsonSchema | JsonSchema[]>;
  items?: JsonSchema;
  required?: string[];
}
export interface BookToolDefinition {
  name: string;
  description: string;
  parameters: JsonSchema;
}

/** Canonical definitions for every book-reading tool, independent of provider wire format. */
export const BOOK_TOOLS: readonly BookToolDefinition[] = [
  {
    name: 'read_ranges',
    description: 'Read the book’s text. Each range returns plain text from one chapter, capped at 12000 characters and clamped to the chapter bounds; the response echoes the effective range.',
    parameters: {
      type: 'object',
      properties: {
        ranges: {
          type: 'array',
          items: {
            type: 'object',
            properties: { chapter: { type: 'number' }, start: { type: 'number' }, end: { type: 'number' } },
            required: ['chapter', 'start', 'end'],
          },
        },
      },
      required: ['ranges'],
    },
  },
  {
    name: 'list_images',
    description: 'List a chapter’s images in document order with their positions and captions.',
    parameters: { type: 'object', properties: { chapter: { type: 'number' } }, required: ['chapter'] },
  },
  {
    name: 'get_image',
    description: 'Attach one chapter image to the conversation by its 0-based index.',
    parameters: { type: 'object', properties: { chapter: { type: 'number' }, index: { type: 'number' } }, required: ['chapter', 'index'] },
  },
];

export type BookToolProvider = 'responses' | 'chat-completions' | 'anthropic-messages';
export function providerToolSchemas(provider: BookToolProvider): unknown[] {
  if (provider === 'responses') return BOOK_TOOLS.map(({ name, description, parameters }) => ({ type: 'function', name, description, parameters }));
  if (provider === 'chat-completions') return BOOK_TOOLS.map(({ name, description, parameters }) => ({ type: 'function', function: { name, description, parameters } }));
  return BOOK_TOOLS.map(({ name, description, parameters }) => ({ name, description, input_schema: parameters }));
}

export interface ToolCall { call_id: string; name: string; arguments: string }
export interface ToolResult { output: string; image?: { dataUrl: string; note: string } }
export type ToolStatus = 'thinking' | 'reading' | 'images' | 'image';
export function dispatchBookTool(call: ToolCall, toolkit: BookToolkit): ToolResult {
  let args: Record<string, unknown>;
  try { args = JSON.parse(call.arguments || '{}'); }
  catch { return { output: JSON.stringify({ error: 'arguments are not valid JSON' }) }; }

  if (call.name === 'read_ranges') {
    const ranges = Array.isArray(args.ranges) ? args.ranges as RangeRequest[] : [];
    return { output: JSON.stringify(toolkit.readRanges(ranges)) };
  }
  if (call.name === 'list_images') return { output: JSON.stringify(toolkit.listImages(Number(args.chapter))) };
  if (call.name === 'get_image') {
    const image = toolkit.getImage(Number(args.chapter), Number(args.index));
    return image
      ? { output: JSON.stringify({ chapter: Number(args.chapter), index: Number(args.index), attached: true }), image }
      : { output: JSON.stringify({ error: 'no such image' }) };
  }
  return { output: JSON.stringify({ error: `unknown tool ${call.name}` }) };
}

export function statusForBookTool(call: ToolCall): { status: ToolStatus; detail?: string } {
  if (call.name === 'read_ranges') {
    let args: Record<string, unknown> = {};
    try { args = call.arguments ? JSON.parse(call.arguments) : {}; } catch { /* dispatch reports malformed arguments */ }
    const chapters = Array.isArray(args.ranges)
      ? (args.ranges as RangeRequest[]).map((range) => range.chapter).filter((chapter) => Number.isFinite(chapter))
      : [];
    return { status: 'reading', detail: chapters.length ? `chapter ${Math.min(...chapters)}` : undefined };
  }
  if (call.name === 'list_images') return { status: 'images' };
  if (call.name === 'get_image') return { status: 'image' };
  return { status: 'thinking' };
}
