import assert from 'node:assert/strict';
// @ts-ignore Bun supplies this test-only module.
import { mock, test } from 'bun:test';
import type { BookMeta, SpineItem } from '@/epub/types';
import type { AiBook } from '@/ai/types';
import type { ChatMessage } from '@/ai/persistence';

const chats = new Map<string, ChatMessage[]>();
const settings = new Map<string, string>();
let disableAi = false;
mock.module('@/store/settings-store', () => ({ useSettings: { getState: () => ({ disableAi }) } }));
mock.module('@/ai/persistence', () => ({
  loadChat: (id: string) => [...(chats.get(id) ?? [])],
  appendMessage: (id: string, message: ChatMessage) => chats.set(id, [...(chats.get(id) ?? []), message]),
  clearChat: (id: string) => chats.delete(id),
  getAiSetting: (key: string) => settings.get(key) ?? null,
  setAiSetting: (key: string, value: string) => settings.set(key, value),
}));
const { useAi } = await import('../ai-store');
const { AI_PROVIDER } = await import('@/ai/config');

function book(title: string): AiBook {
  const item: SpineItem = {
    index: 0, id: 'ch', href: 'ch.xhtml', path: 'ch.xhtml', mediaType: 'application/xhtml+xml',
    properties: [], linear: true, resolved: true,
  };
  const meta = {
    spine: [item], languages: [], toc: [{ label: 'Chapter', path: 'ch.xhtml', href: 'ch.xhtml', children: [] }],
    titles: [{ value: title, type: 'main' }], creators: [{ name: 'Author' }], manifest: {},
  } as unknown as BookMeta;
  return { meta, files: { 'ch.xhtml': new TextEncoder().encode('<html><body><p>One two three four.</p></body></html>') }, readImage: () => undefined };
}

test('book hand-off, pending context, and spoiler boundary are store state', () => {
  const first = book('First');
  useAi.getState().setBook(first);
  useAi.getState().setPendingContext({ source: 'viewport', chapterIndex: 0, charOffset: 3, fraction: 0.2 });
  assert.equal(useAi.getState().open('reader-font'), null);
  assert.equal(useAi.getState().pendingContext, null);
  assert.equal(useAi.getState().context?.charOffset, 3);
  assert.equal(useAi.getState().appearance.font, 'reader-font');
  useAi.getState().setProgressMark({ chapterIndex: 6, chapterLimit: 6, charOffset: 7700 });
  useAi.getState().setProgressMark({ chapterIndex: 5, chapterLimit: 5, charOffset: 517 });
  assert.deepEqual(useAi.getState().boundary(), { chapterIndex: 5, chapterLimit: 5, charOffset: 517 });
  useAi.getState().setPendingJump({ chapterIndex: 0, charOffset: 4 });
  assert.deepEqual(useAi.getState().takePendingJump(), { chapterIndex: 0, charOffset: 4 });
  assert.equal(useAi.getState().takePendingJump(), null);
  useAi.getState().setBook(book('Second'));
  assert.equal(useAi.getState().progressMark, null);
  assert.equal(useAi.getState().context, null);
});

test('appearance and chat changes flow through store actions and persistence', () => {
  chats.clear(); settings.clear();
  useAi.getState().setBook(book('Persisted'));
  assert.equal(useAi.getState().open('literata'), null);
  assert.equal(useAi.getState().updateAppearance({ fontSize: 22, spoilerFree: false }), null);
  assert.equal(settings.get('fontSize'), '22');
  assert.equal(settings.get('spoilerFree'), 'false');
  useAi.getState().setInput('A draft');
  assert.equal(useAi.getState().input, 'A draft');
  assert.equal(useAi.getState().clearConversation(), null);
  assert.deepEqual(useAi.getState().messages, []);
});

test('send streams and persists a conversation through the store', async () => {
  chats.clear(); settings.clear();
  useAi.getState().setBook(book('Conversation'));
  useAi.getState().open('literata');
  useAi.getState().setInput('Question?');
  const provider = AI_PROVIDER as { apiKey: string };
  const oldKey = provider.apiKey;
  provider.apiKey = 'test-key';
  try {
    const error = await useAi.getState().send(async (_url, _headers, _body, onEvent) => {
      assert.equal(useAi.getState().streaming, '');
      onEvent('response.output_text.delta', JSON.stringify({ delta: 'Answer.' }));
      assert.equal(useAi.getState().streaming, 'Answer.');
    });
    assert.equal(error, null);
    assert.equal(useAi.getState().streaming, null);
    assert.deepEqual(useAi.getState().messages.map((message) => message.role), ['user', 'assistant']);
    assert.equal(chats.get(useAi.getState().bookId!)?.[1].content, 'Answer.');
  } finally {
    provider.apiKey = oldKey;
  }
});

test('a response from a previous book cannot change the current session', async () => {
  chats.clear(); settings.clear();
  useAi.getState().setBook(book('Old'));
  useAi.getState().open('literata');
  useAi.getState().setInput('Question?');
  const provider = AI_PROVIDER as { apiKey: string };
  const oldKey = provider.apiKey;
  provider.apiKey = 'test-key';
  let release: (() => void) | undefined;
  try {
    const pending = useAi.getState().send(async (_url, _headers, _body, onEvent) => {
      await new Promise<void>((resolve) => { release = resolve; });
      onEvent('response.output_text.delta', JSON.stringify({ delta: 'Old answer' }));
    });
    assert.ok(release);
    useAi.getState().setBook(book('New'));
    release();
    await pending;
    assert.equal(useAi.getState().bookId, 'New — Author');
    assert.deepEqual(useAi.getState().messages, []);
    assert.equal(useAi.getState().streaming, null);
  } finally {
    provider.apiKey = oldKey;
  }
});

test('store-built reading context is clipped to the current spoiler boundary', () => {
  chats.clear(); settings.clear();
  useAi.getState().setBook(book('Spoilers'));
  useAi.getState().setPendingContext({ source: 'viewport', chapterIndex: 0, charOffset: 3, fraction: 0.1 });
  useAi.getState().open('literata');
  useAi.getState().setProgressMark({ chapterIndex: 0, chapterLimit: 0, charOffset: 5 });
  useAi.getState().buildOutline();
  const context = useAi.getState().buildContext();
  assert.ok(context);
  assert.equal(context.window.charEnd, 5);
});

test('reopening a book preserves in-memory conversation and consumes new context', () => {
  chats.clear(); settings.clear();
  useAi.getState().setBook(book('Reopen'));
  useAi.getState().open('literata');
  useAi.setState({ messages: [{ role: 'user', content: 'Unsaved draft', contextJson: null }] });
  useAi.getState().setPendingContext({ source: 'viewport', chapterIndex: 0, charOffset: 2 });
  useAi.getState().open('literata');
  assert.equal(useAi.getState().messages[0].content, 'Unsaved draft');
  assert.equal(useAi.getState().context?.charOffset, 2);
  assert.equal(useAi.getState().pendingContext, null);
});

test('the store refuses to send when AI is disabled in app settings', async () => {
  useAi.getState().setBook(book('Disabled'));
  useAi.getState().setInput('Question?');
  disableAi = true;
  let called = false;
  try {
    const error = await useAi.getState().send(async () => { called = true; });
    assert.equal(error, null);
    assert.equal(called, false);
    assert.equal(useAi.getState().input, 'Question?');
    assert.deepEqual(useAi.getState().messages, []);
  } finally {
    disableAi = false;
  }
});

test('visible logical end replaces the midpoint cutoff and supports chapter changes', () => {
  useAi.getState().setBook(book('Visible end'));
  useAi.getState().setVisibleEnd(2, 900);
  assert.deepEqual(useAi.getState().boundary(), { chapterIndex: 2, chapterLimit: 2, charOffset: 900 });
  useAi.getState().setVisibleEnd(3, 120);
  assert.deepEqual(useAi.getState().boundary(), { chapterIndex: 3, chapterLimit: 3, charOffset: 120 });
  useAi.getState().setVisibleEnd(3, -1);
  assert.deepEqual(useAi.getState().boundary(), { chapterIndex: 3, chapterLimit: 3, charOffset: 120 });
});

test('spoiler-free mode stays closed until a reading position is available', () => {
  useAi.getState().setBook(book('Unopened'));
  useAi.setState({ appearance: { ...useAi.getState().appearance, spoilerFree: true } });
  assert.deepEqual(useAi.getState().boundary(), { chapterIndex: 0, chapterLimit: 0, charOffset: 0 });
  useAi.getState().setProgressMark({ chapterIndex: 3, chapterLimit: 3, charOffset: 100 });
  assert.deepEqual(useAi.getState().boundary(), { chapterIndex: 3, chapterLimit: 3, charOffset: 100 });
});
