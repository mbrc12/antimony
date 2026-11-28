import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSseParser, runConversation, type ConversationItem, type StreamTransport } from '../client';

function sse(event: string, data: string): string {
  return `event: ${event}\ndata: ${data}\n\n`;
}

function transportWith(frames: string[], seen: string[] = []): StreamTransport {
  return async (_url, _headers, body, onEvent) => {
    seen.push(body);
    const parser = createSseParser(onEvent);
    parser(frames.shift() ?? sse('response.completed', '{}'));
  };
}

const deltas = (text: string) =>
  text.split('').map((character) => sse('response.output_text.delta', JSON.stringify({ delta: character })));

test('a plain answer streams through', async () => {
  const frames = [...deltas('Hello'), sse('response.completed', '{}')].join('');
  const received: string[] = [];
  const result = await runConversation({
    config: { baseUrl: 'https://x/v1', apiKey: 'k', model: 'm', sessionId: 's' },
    instructions: 'system',
    history: [],
    userContent: 'hi',
    toolkit: { readRanges: () => [], listImages: () => [], getImage: () => null },
    transport: transportWith([frames]),
    onDelta: (delta) => received.push(delta),
    onStatus: () => {},
  });
  assert.equal(result.text, 'Hello');
  assert.equal(received.join(''), 'Hello');
});

test('tool calls execute against the toolkit and loop until the answer', async () => {
  const callFrame = sse(
    'response.output_item.done',
    JSON.stringify({ item: { type: 'function_call', call_id: 'c1', name: 'read_ranges', arguments: '{"ranges":[{"chapter":5,"start":10,"end":20}]}' } }),
  );
  const round1 = [...deltas('Let me check. '), callFrame, sse('response.completed', '{}')].join('');
  const round2 = [...deltas('The passage says: …'), sse('response.completed', '{}')].join('');

  const requests: string[] = [];
  const readRanges: unknown[] = [];
  const statuses: string[] = [];
  const result = await runConversation({
    config: { baseUrl: 'https://x/v1', apiKey: 'k', model: 'm', sessionId: 's' },
    instructions: 'system',
    history: [],
    userContent: 'question',
    toolkit: {
      readRanges: (ranges) => { readRanges.push(ranges); return [{ ...ranges[0], text: ' rabbit-hole ', charCount: 100 }]; },
      listImages: () => [],
      getImage: () => null,
    },
    transport: transportWith([round1, round2], requests),
    onDelta: () => {},
    onStatus: (kind, detail) => statuses.push(detail ? `${kind}:${detail}` : kind),
  });

  assert.equal(result.text, 'Let me check. The passage says: …');
  assert.deepEqual(readRanges[0], [{ chapter: 5, start: 10, end: 20 }]);
  assert.ok(statuses.includes('reading:chapter 5'), `statuses: ${statuses.join(',')}`);

  // The second request replays the function call and its output.
  const second = JSON.parse(requests[1]);
  const call = second.input.find((item: ConversationItem) => item.type === 'function_call');
  assert.equal((call as { call_id: string }).call_id, 'c1');
  const output = second.input.find((item: ConversationItem) => item.type === 'function_call_output');
  assert.match((output as { output: string }).output, /rabbit-hole/);
});

test('provider failures surface as errors', async () => {
  await assert.rejects(
    runConversation({
      config: { baseUrl: 'https://x/v1', apiKey: 'k', model: 'm', sessionId: 's' },
      instructions: 'system',
      history: [],
      userContent: 'hi',
      toolkit: { readRanges: () => [], listImages: () => [], getImage: () => null },
      transport: transportWith([sse('response.failed', JSON.stringify({ error: { message: 'quota' } }))]),
      onDelta: () => {},
      onStatus: () => {},
    }),
    /quota/,
  );
});

test('history items are replayed verbatim', async () => {
  const requests: string[] = [];
  const history: ConversationItem[] = [
    { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'earlier' }] },
    { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'reply' }] },
  ];
  await runConversation({
    config: { baseUrl: 'https://x/v1', apiKey: 'k', model: 'm', sessionId: 's' },
    instructions: 'system',
    history,
    userContent: 'next',
    toolkit: { readRanges: () => [], listImages: () => [], getImage: () => null },
    transport: transportWith([sse('response.completed', '{}')], requests),
    onDelta: () => {},
    onStatus: () => {},
  });
  const input = JSON.parse(requests[0]).input;
  assert.equal(input.length, 3);
  assert.equal(input[0].content[0].text, 'earlier');
  assert.equal(input[1].content[0].type, 'output_text');
  assert.equal(input[2].content[0].text, 'next');
});
