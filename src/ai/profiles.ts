import * as SecureStore from 'expo-secure-store';
import { getAiSetting, setAiSetting } from './persistence';

export type AiProtocol = 'responses' | 'chat-completions' | 'anthropic-messages';
export type AiTemplate = 'openai' | 'opencode' | 'anthropic' | 'manual';
export interface AiProfile {
  id: string;
  name: string;
  template: AiTemplate;
  protocol: AiProtocol;
  baseUrl: string;
  model: string;
  /** Non-secret model choices. */
  models: string[];
}
export interface AiProfilesData { profiles: AiProfile[]; selectedId: string | null }
export interface AiProfileInput {
  template: AiTemplate;
  name?: string;
  baseUrl?: string;
  protocol?: AiProtocol;
  model?: string;
  /** Undefined retains the existing key when editing. */
  apiKey?: string;
}

const DATA_KEY = 'ai.profiles.v1';
const SECRET_PREFIX = 'antimony.ai.profile.';
const templates: Record<Exclude<AiTemplate, 'manual'>, Omit<AiProfile, 'id' | 'name' | 'model' | 'models' | 'template'>> = {
  openai: { protocol: 'responses', baseUrl: 'https://api.openai.com/v1' },
  opencode: { protocol: 'responses', baseUrl: 'https://opencode.ai/inference/go/openai/v1' },
  anthropic: { protocol: 'anthropic-messages', baseUrl: 'https://api.anthropic.com/v1' },
};

let profileSequence = 0;
export function createProfile(template: AiTemplate, name: string, id = `profile-${Date.now().toString(36)}-${(++profileSequence).toString(36)}-${Math.random().toString(36).slice(2, 8)}`): AiProfile {
  const preset = template === 'manual' ? { protocol: 'chat-completions' as const, baseUrl: '' } : templates[template];
  return { id, name, template, ...preset, model: '', models: [] };
}

const templatesSet = new Set<AiTemplate>(['openai', 'opencode', 'anthropic', 'manual']);
const protocolsSet = new Set<AiProtocol>(['responses', 'chat-completions', 'anthropic-messages']);
function validProfile(value: unknown): value is AiProfile {
  if (!value || typeof value !== 'object') return false;
  const profile = value as Partial<AiProfile>;
  return typeof profile.id === 'string' && /^[A-Za-z0-9._-]+$/.test(profile.id)
    && typeof profile.name === 'string' && templatesSet.has(profile.template as AiTemplate)
    && protocolsSet.has(profile.protocol as AiProtocol) && typeof profile.baseUrl === 'string'
    && typeof profile.model === 'string' && Array.isArray(profile.models)
    && profile.models.every((model) => typeof model === 'string');
}
export function loadProfiles(): AiProfilesData {
  const raw = getAiSetting(DATA_KEY);
  if (!raw) return { profiles: [], selectedId: null };
  try {
    const parsed = JSON.parse(raw) as Partial<AiProfilesData>;
    const profiles = Array.isArray(parsed.profiles) ? parsed.profiles.filter(validProfile) : [];
    const ids = new Set<string>();
    const unique = profiles.filter((profile) => !ids.has(profile.id) && Boolean(ids.add(profile.id)));
    return { profiles: unique, selectedId: unique.some((profile) => profile.id === parsed.selectedId) ? parsed.selectedId! : null };
  } catch { return { profiles: [], selectedId: null }; }
}

export function saveProfiles(data: AiProfilesData): void {
  if (!Array.isArray(data.profiles) || data.profiles.some((profile) => !validProfile(profile))) throw new Error('Invalid AI profile metadata');
  const ids = new Set(data.profiles.map((profile) => profile.id));
  if (data.selectedId !== null && !ids.has(data.selectedId)) throw new Error('Selected AI profile does not exist');
  setAiSetting(DATA_KEY, JSON.stringify({ profiles: data.profiles, selectedId: data.selectedId }));
}
function secureKey(id: string): string {
  if (!/^[A-Za-z0-9._-]+$/.test(id)) throw new Error('Invalid AI profile ID');
  return SECRET_PREFIX + id;
}
export const saveProfileKey = (id: string, key: string) => key.trim() ? SecureStore.setItemAsync(secureKey(id), key) : SecureStore.deleteItemAsync(secureKey(id));
export const loadProfileKey = (id: string) => SecureStore.getItemAsync(secureKey(id));
export const deleteProfileKey = (id: string) => SecureStore.deleteItemAsync(secureKey(id));

export async function fetchModels(profile: AiProfile, apiKey: string): Promise<string[]> {
  if (!profile.baseUrl.trim()) throw new Error('Base URL is required');
  const base = profile.baseUrl.replace(/\/+$/, '');
  const headers: Record<string, string> = {};
  let url = `${base}/models`;
  if (profile.protocol === 'anthropic-messages') {
    headers['x-api-key'] = apiKey;
    headers['anthropic-version'] = '2023-06-01';
    const models: string[] = [];
    let afterId: string | undefined;
    for (;;) {
      const query = new URLSearchParams({ limit: '100' });
      if (afterId) query.set('after_id', afterId);
      const response = await fetch(`${url}?${query}`, { headers });
      if (!response.ok) throw new Error(`Model list failed (HTTP ${response.status})`);
      const page = await response.json() as { data?: Array<{ id?: string }>; has_more?: boolean; last_id?: string };
      models.push(...(page.data ?? []).map((item) => item.id).filter((id): id is string => typeof id === 'string'));
      if (!page.has_more) break;
      const next = page.last_id ?? page.data?.at(-1)?.id;
      if (!next || next === afterId) throw new Error('Anthropic model list pagination returned no advancing cursor');
      afterId = next;
    }
    return models.sort();
  }
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const response = await fetch(url, { headers });
  if (!response.ok) throw new Error(`Model list failed (HTTP ${response.status})`);
  const payload = await response.json() as { data?: Array<{ id?: string }> };
  return (payload.data ?? []).map((item) => item.id).filter((id): id is string => typeof id === 'string').sort();
}
