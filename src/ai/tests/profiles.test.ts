import assert from 'node:assert/strict';
// @ts-ignore Bun provides this test-only module.
import { mock, test } from 'bun:test';
const secure = new Map<string, string>();
const saved = new Map<string, string>();
mock.module('expo-secure-store', () => ({ setItemAsync: async (key: string, value: string) => { secure.set(key, value); }, getItemAsync: async (key: string) => secure.get(key) ?? null, deleteItemAsync: async (key: string) => { secure.delete(key); } }));
mock.module('../persistence', () => ({
  getAiSetting: (key: string) => saved.get(key) ?? null,
  setAiSetting: (key: string, value: string) => { saved.set(key, value); },
  loadChat: () => [], appendMessage: () => {}, clearChat: () => {},
}));
const { createProfile, loadProfiles, saveProfiles, saveProfileKey, loadProfileKey, deleteProfileKey, fetchModels } = await import('../profiles');

test('profile metadata persists without the key while key uses secure storage', async () => {
  const profile = { ...createProfile('manual', 'Private endpoint', 'one'), baseUrl: 'https://host/v1', model: 'model' };
  saveProfiles({ profiles: [profile], selectedId: profile.id });
  await saveProfileKey(profile.id, 'never-in-sqlite');
  assert.deepEqual(loadProfiles().profiles, [profile]);
  assert.ok(!saved.values().some((value) => value.includes('never-in-sqlite')));
  assert.equal(await loadProfileKey(profile.id), 'never-in-sqlite');
  await deleteProfileKey(profile.id);
  assert.equal(await loadProfileKey(profile.id), null);
});

test('profile IDs do not collide on quick successive creates and invalid metadata is rejected', () => {
  const first = createProfile('manual', 'First');
  const second = createProfile('manual', 'Second');
  assert.notEqual(first.id, second.id);
  assert.throws(() => saveProfiles({ profiles: [{ ...first, id: 'bad id' }], selectedId: null }), /Invalid AI profile metadata/);
});

test('Anthropic model listing follows after_id cursors and sends only Anthropic auth headers', async () => {
  const profile = createProfile('anthropic', 'Claude');
  const seen: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input); seen.push(url);
    assert.equal((init?.headers as Record<string, string>)['x-api-key'], 'key');
    assert.equal((init?.headers as Record<string, string>)['anthropic-version'], '2023-06-01');
    assert.equal((init?.headers as Record<string, string>).Authorization, undefined);
    return new Response(JSON.stringify(seen.length === 1 ? { data: [{ id: 'a' }], has_more: true, last_id: 'a' } : { data: [{ id: 'b' }], has_more: false }), { status: 200 });
  }) as typeof fetch;
  try { assert.deepEqual(await fetchModels(profile, 'key'), ['a', 'b']); assert.match(seen[1], /after_id=a/); }
  finally { globalThis.fetch = original; }
});
