import { MAX_TOOL_ROUNDS } from './config';
import type { BookToolkit, ConversationItem, RunOptions } from './client';
import { dispatchBookTool, providerToolSchemas, statusForBookTool, type ToolCall } from './tools';
type Protocol = 'chat-completions' | 'anthropic-messages';

function chatHistory(items: ConversationItem[]) {
  const result: Record<string, unknown>[] = [];
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    if (item.type === 'message') {
      const content = item.content.map((part) => part.type === 'input_image' ? { type: 'image_url', image_url: { url: part.image_url } } : { type: 'text', text: part.text ?? '' });
      result.push({ role: item.role, content: content.length === 1 && content[0].type === 'text' ? content[0].text : content });
    } else if (item.type === 'function_call') {
      const calls = [];
      const outputs: Record<string, unknown>[] = [];
      while (index < items.length && items[index].type !== 'message') {
        const entry = items[index++];
        if (entry.type === 'function_call') calls.push({ id: entry.call_id, type: 'function', function: { name: entry.name, arguments: entry.arguments } });
        else if (entry.type === 'function_call_output') outputs.push({ role: 'tool', tool_call_id: entry.call_id, content: entry.output });
      }
      index--;
      if (calls.length) result.push({ role: 'assistant', tool_calls: calls });
      result.push(...outputs);
    } else result.push({ role: 'tool', tool_call_id: item.call_id, content: item.output });
  }
  return result;
}
function anthropicHistory(items: ConversationItem[]) {
  const result: { role: 'user' | 'assistant'; content: unknown[] }[] = [];
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    if (item.type === 'message') {
      const content = item.content.map((part) => {
        if (part.type === 'input_image') {
          const match = /^data:(image\/(?:png|jpeg|gif|webp));base64,(.*)$/s.exec(part.image_url ?? '');
          return match ? { type: 'image', source: { type: 'base64', media_type: match[1], data: match[2] } } : { type: 'text', text: '[unsupported image]' };
        }
        return { type: 'text', text: part.text ?? '' };
      });
      result.push({ role: item.role, content });
    } else if (item.type === 'function_call') {
      const content = [];
      const outputs = [];
      while (index < items.length && items[index].type !== 'message') {
        const entry = items[index++];
        if (entry.type === 'function_call') content.push({ type: 'tool_use', id: entry.call_id, name: entry.name, input: safeJson(entry.arguments) });
        else if (entry.type === 'function_call_output') outputs.push({ type: 'tool_result', tool_use_id: entry.call_id, content: entry.output });
      }
      index--;
      if (content.length) result.push({ role: 'assistant', content });
      if (outputs.length) result.push({ role: 'user', content: outputs });
    } else result.push({ role: 'user', content: [{ type: 'tool_result', tool_use_id: item.call_id, content: item.output }] });
  }
  return result;
}
function safeJson(value: string): unknown { try { return JSON.parse(value || '{}'); } catch { return {}; } }

export async function runCompatibleConversation(options: RunOptions & { protocol: Protocol; url: string; headers: Record<string, string>; toolkit: BookToolkit; items: ConversationItem[] }): Promise<{ text: string }> {
  const { config, protocol, url, headers, transport, onDelta, onStatus, instructions, toolkit } = options;
  const items = [...options.items];
  let text = '';
  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    onStatus('thinking');
    const calls = new Map<number, ToolCall>();
    let blockToCall = new Map<number, ToolCall>();
    const body = protocol === 'chat-completions'
      ? JSON.stringify({ model: config.model, messages: [{ role: 'system', content: instructions }, ...chatHistory(items)], tools: providerToolSchemas('chat-completions'), tool_choice: 'auto', stream: true })
      : JSON.stringify({ model: config.model, max_tokens: 4096, system: instructions, messages: anthropicHistory(items), tools: providerToolSchemas('anthropic-messages'), stream: true });
    await transport(url, headers, body, (event, data) => {
      let payload: Record<string, any>;
      try { payload = JSON.parse(data); } catch { return; }
      if (payload.error) throw new Error(payload.error.message ?? 'Provider error');
      if (protocol === 'chat-completions') {
        const reason = payload.choices?.[0]?.finish_reason;
        if (reason === 'length' || reason === 'content_filter') throw new Error('The AI response was incomplete.');
        const delta = payload.choices?.[0]?.delta;
        if (typeof delta?.content === 'string' && delta.content) { text += delta.content; onDelta(delta.content); }
        for (const tc of delta?.tool_calls ?? []) {
          const prior = calls.get(tc.index) ?? { call_id: tc.id ?? `call-${tc.index}`, name: '', arguments: '' };
          if (tc.id) prior.call_id = tc.id;
          if (tc.function?.name) prior.name += tc.function.name;
          if (tc.function?.arguments) prior.arguments += tc.function.arguments;
          calls.set(tc.index, prior);
        }
        if (event === 'error') throw new Error(payload.message ?? 'Provider error');
      } else {
        if (event === 'content_block_start') {
          const block = payload.content_block;
          if (block?.type === 'tool_use') {
            const initial = block.input && Object.keys(block.input).length ? JSON.stringify(block.input) : '';
            const call = { call_id: block.id, name: block.name, arguments: initial };
            calls.set(payload.index, call); blockToCall.set(payload.index, call);
          }
        } else if (event === 'message_delta' && payload.delta?.stop_reason === 'max_tokens') {
          throw new Error('The AI response was incomplete.');
        } else if (event === 'content_block_delta') {
          const delta = payload.delta;
          if (delta?.type === 'text_delta' && delta.text) { text += delta.text; onDelta(delta.text); }
          if (delta?.type === 'input_json_delta') { const call = blockToCall.get(payload.index); if (call) call.arguments += delta.partial_json ?? ''; }
        } else if (event === 'error') throw new Error(payload.error?.message ?? payload.message ?? 'Provider error');
      }
    });
    const completed = [...calls.values()].filter((call) => call.name);
    if (!completed.length) return { text };
    if (round === MAX_TOOL_ROUNDS) throw new Error('The AI exceeded the tool-call limit.');
    const attachedImages: { dataUrl: string; note: string }[] = [];
    for (const call of completed) {
      const { status, detail } = statusForBookTool(call);
      onStatus(status, detail);
      const result = dispatchBookTool(call, toolkit);
      items.push({ type: 'function_call', call_id: call.call_id, name: call.name, arguments: call.arguments });
      items.push({ type: 'function_call_output', call_id: call.call_id, output: result.output });
      if (result.image) attachedImages.push(result.image);
    }
    if (attachedImages.length) items.push({ type: 'message', role: 'user', content: attachedImages.flatMap((image) => [{ type: 'input_text' as const, text: image.note }, { type: 'input_image' as const, image_url: image.dataUrl }]) });
  }
  return { text };
}
