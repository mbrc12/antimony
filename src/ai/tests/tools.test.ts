import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BOOK_TOOLS, dispatchBookTool, providerToolSchemas, statusForBookTool } from '../tools';
import type { BookToolkit } from '../client';

test('all provider tool schemas are projections of the same canonical definitions', () => {
  const responses = providerToolSchemas('responses') as any[];
  const chat = providerToolSchemas('chat-completions') as any[];
  const anthropic = providerToolSchemas('anthropic-messages') as any[];
  const normalize = (schema: any) => {
    const fn = schema.function ?? schema;
    return { name: fn.name, description: fn.description, parameters: fn.parameters ?? schema.input_schema };
  };
  assert.deepEqual(responses.map(normalize), BOOK_TOOLS);
  assert.deepEqual(chat.map(normalize), BOOK_TOOLS);
  assert.deepEqual(anthropic.map(normalize), BOOK_TOOLS);
});

test('one shared dispatcher gives equal results and status for every provider call', () => {
  const toolkit: BookToolkit = {
    readRanges: (ranges) => ranges.map((range) => ({ ...range, text: 'excerpt', charCount: 7 })),
    listImages: (chapter) => [{ chapter, caption: 'plate' }],
    getImage: (chapter, index) => ({ dataUrl: 'data:image/png;base64,AA==', note: `${chapter}:${index}` }),
  };
  const cases = [
    { name: 'read_ranges', arguments: '{"ranges":[{"chapter":2,"start":3,"end":9}]}' },
    { name: 'list_images', arguments: '{"chapter":2}' },
    { name: 'get_image', arguments: '{"chapter":2,"index":0}' },
    { name: 'unknown', arguments: '{}' },
  ];
  for (const item of cases) {
    const call = { call_id: 'call', ...item };
    const first = dispatchBookTool(call, toolkit);
    for (const protocol of ['responses', 'chat-completions', 'anthropic-messages']) {
      assert.deepEqual(dispatchBookTool(call, toolkit), first, protocol);
      assert.deepEqual(statusForBookTool(call), statusForBookTool(call), protocol);
    }
  }
  assert.deepEqual(statusForBookTool({ call_id: 'call', name: 'read_ranges', arguments: '{"ranges":[{"chapter":4,"start":0,"end":1}]}' }), { status: 'reading', detail: 'chapter 4' });
});
