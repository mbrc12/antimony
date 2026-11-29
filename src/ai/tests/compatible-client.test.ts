import assert from 'node:assert/strict';
// @ts-ignore Bun provides this test-only module.
import { test } from 'bun:test';
import { runCompatibleConversation } from '../compatible-client';
import type { RunOptions, StreamTransport } from '../client';

const toolkit = { readRanges: (ranges: any[]) => ranges.map((range) => ({ ...range, text: 'book text', charCount: 9 })), listImages: () => [], getImage: () => null };
function options(protocol: 'chat-completions' | 'anthropic-messages', transport: StreamTransport) {
  const received: string[] = [];
  const base: RunOptions = { config: { baseUrl: 'https://api.test/v1', apiKey: 'secret', model: 'model', sessionId: 'session' }, instructions: 'system', history: [], userContent: 'question', toolkit, transport, onDelta: (value) => received.push(value), onStatus: () => {} };
  return { value: { ...base, items: [{ type: 'message' as const, role: 'user' as const, content: [{ type: 'input_text' as const, text: 'question' }] }], protocol, url: protocol === 'chat-completions' ? 'https://api.test/v1/chat/completions' : 'https://api.test/v1/messages', headers: {} }, received };
}
const chat = (delta: unknown) => ({ choices: [{ delta }] });

test('Chat Completions streams text and executes tool calls in a subsequent round', async () => {
  const requests: any[] = [];
  let round = 0;
  const transport: StreamTransport = async (_url, _headers, body, emit) => {
    requests.push(JSON.parse(body));
    if (!round++) {
      emit('message', JSON.stringify(chat({ content: 'Checking. ' })));
      emit('message', JSON.stringify(chat({ tool_calls: [{ index: 0, id: 't1', function: { name: 'read_ranges', arguments: '{"ranges":[{"chapter":0,"start":0,"end":4}]}' } }] })));
    } else emit('message', JSON.stringify(chat({ content: 'Found it.' })));
  };
  const { value, received } = options('chat-completions', transport);
  const result = await runCompatibleConversation(value);
  assert.equal(result.text, 'Checking. Found it.');
  assert.deepEqual(received, ['Checking. ', 'Found it.']);
  assert.match(requests[1].messages.at(-1).content, /book text/);
  assert.equal(requests[0].messages[0].role, 'system');
});

test('Anthropic streams text, advertises tools, and converts tool results', async () => {
  let round = 0;
  let secondBody: any;
  const transport: StreamTransport = async (_url, _headers, body, emit) => {
    if (!round++) {
      const sent = JSON.parse(body);
      assert.equal(sent.tools[0].input_schema.type, 'object');
      emit('content_block_start', JSON.stringify({ index: 0, content_block: { type: 'text', text: '' } }));
      emit('content_block_delta', JSON.stringify({ index: 0, delta: { type: 'text_delta', text: 'Reading.' } }));
      emit('content_block_start', JSON.stringify({ index: 1, content_block: { type: 'tool_use', id: 'tool1', name: 'list_images', input: {} } }));
      emit('content_block_stop', JSON.stringify({ index: 1 }));
    } else {
      secondBody = JSON.parse(body);
      emit('content_block_delta', JSON.stringify({ index: 0, delta: { type: 'text_delta', text: 'Done.' } }));
    }
  };
  const { value, received } = options('anthropic-messages', transport);
  const result = await runCompatibleConversation(value);
  assert.equal(result.text, 'Reading.Done.');
  assert.equal(secondBody.messages[1].content[0].type, 'tool_use');
  assert.equal(secondBody.messages[2].content[0].type, 'tool_result');
  assert.deepEqual(received, ['Reading.', 'Done.']);
});

test('both adapters group parallel tool calls before tool results', async () => {
  for (const protocol of ['chat-completions', 'anthropic-messages'] as const) {
    let round = 0;
    let continuation: any;
    const transport: StreamTransport = async (_url, _headers, body, emit) => {
      if (round++ === 0) {
        if (protocol === 'chat-completions') {
          emit('message', JSON.stringify(chat({ tool_calls: [
            { index: 0, id: 'a', function: { name: 'list_images', arguments: '{"chapter":0}' } },
            { index: 1, id: 'b', function: { name: 'list_images', arguments: '{"chapter":1}' } },
          ] })));
        } else {
          for (const [index, id] of [[0, 'a'], [1, 'b']] as const) emit('content_block_start', JSON.stringify({ index, content_block: { type: 'tool_use', id, name: 'list_images', input: { chapter: index } } }));
        }
      } else {
        continuation = JSON.parse(body);
        if (protocol === 'chat-completions') {
          const assistant = continuation.messages.find((message: any) => message.tool_calls);
          assert.equal(assistant.tool_calls.length, 2);
          assert.equal(continuation.messages.filter((message: any) => message.role === 'tool').length, 2);
        } else {
          const assistant = continuation.messages.find((message: any) => message.role === 'assistant');
          const results = continuation.messages.filter((message: any) => message.role === 'user').at(-1);
          assert.equal(assistant.content.length, 2);
          assert.equal(results.content.length, 2);
        }
      }
    };
    await runCompatibleConversation(options(protocol, transport).value);
    assert.ok(continuation);
  }
});

test('provider stream errors are surfaced', async () => {
  const transport: StreamTransport = async (_url, _headers, _body, emit) => emit('error', JSON.stringify({ error: { message: 'bad key' } }));
  await assert.rejects(runCompatibleConversation(options('anthropic-messages', transport).value), /bad key/);
});

test('Anthropic reconstructs fragmented tool arguments before dispatch', async () => {
  const chapters: number[] = [];
  let round = 0;
  const transport: StreamTransport = async (_url, _headers, _body, emit) => {
    if (round++ !== 0) return;
    emit('content_block_start', JSON.stringify({ index: 1, content_block: { type: 'tool_use', id: 'one', name: 'list_images', input: {} } }));
    emit('content_block_delta', JSON.stringify({ index: 1, delta: { type: 'input_json_delta', partial_json: '{"chap' } }));
    emit('content_block_delta', JSON.stringify({ index: 1, delta: { type: 'input_json_delta', partial_json: 'ter":4}' } }));
  };
  const { value } = options('anthropic-messages', transport);
  value.toolkit = { ...value.toolkit, listImages: (chapter: number) => { chapters.push(chapter); return []; } };
  await runCompatibleConversation(value);
  assert.deepEqual(chapters, [4]);
});

test('truncated Chat Completions and Anthropic responses fail', async () => {
  const chatTransport: StreamTransport = async (_url, _headers, _body, emit) => emit('message', JSON.stringify({ choices: [{ delta: {}, finish_reason: 'length' }] }));
  const anthropicTransport: StreamTransport = async (_url, _headers, _body, emit) => emit('message_delta', JSON.stringify({ delta: { stop_reason: 'max_tokens' } }));
  await assert.rejects(runCompatibleConversation(options('chat-completions', chatTransport).value), /incomplete/);
  await assert.rejects(runCompatibleConversation(options('anthropic-messages', anthropicTransport).value), /incomplete/);
});
