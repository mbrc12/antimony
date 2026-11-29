/** AI session and conversation state. SQLite remains the persistence layer. */
import { create } from 'zustand';
import {
  createProfile,
  deleteProfileKey,
  fetchModels,
  loadProfileKey,
  loadProfiles,
  saveProfileKey,
  saveProfiles,
  type AiProfile,
  type AiProfileInput,
  type AiProfilesData,
} from '@/ai/profiles';
import {
  runConversation,
  type BookToolkit,
  type ConversationItem,
  type RangeRequest,
  type StreamTransport,
} from '@/ai/client';
import { buildChapterDigest, digestImageDataUrl, type ChapterDigest } from '@/ai/digest';
import { defaultAiAppearance, type AiAppearance } from '@/ai/appearance';
import {
  appendMessage,
  clearChat,
  getAiSetting,
  loadChat,
  setAiSetting,
  type ChatMessage,
} from '@/ai/persistence';
import {
  aiBookId,
  type AiBook,
  type PendingContext,
  type PendingJump,
  type ReadingProgressMark,
} from '@/ai/types';
import {
  buildReadingContext,
  buildSystemPrompt,
  buildUserContent,
  bookIdentity,
  isBeyondBoundary,
  type OutlineChapter,
  type ReadingBoundary,
  type ReadingContext,
} from '@/ai/prompt';
import { spineChapters } from '@/reader/chapters';
import { chapterText } from '@/reader/content';
import { useSettings } from '@/store/settings-store';

interface AiState {
  book: AiBook | null;
  bookId: string | null;
  loadedBookId: string | null;
  pendingContext: PendingContext | null;
  pendingJump: PendingJump | null;
  progressMark: ReadingProgressMark | null;
  digests: Map<number, ChapterDigest>;
  outline: OutlineChapter[];
  messages: ChatMessage[];
  streaming: string | null;
  status: { kind: string; detail?: string } | null;
  input: string;
  context: PendingContext | null;
  appearance: AiAppearance;
  inspect: { title: string; json: string } | null;
  copied: number | null;
  requestRevision: number;
  aiProfiles: AiProfilesData;
  saveAiProfile: (input: AiProfileInput, id?: string) => Promise<void>;
  addAiProfile: (template: import('@/ai/profiles').AiTemplate, name: string) => AiProfile;
  updateAiProfile: (profile: AiProfile) => void;
  removeAiProfile: (id: string) => Promise<void>;
  selectAiProfile: (id: string | null) => void;
  selectAiModel: (id: string, model: string) => void;
  setAiProfileKey: (id: string, key: string) => Promise<void>;
  getAiProfileKey: (id: string) => Promise<string | null>;
  fetchAiModels: (id: string) => Promise<string[]>;
  setBook: (book: AiBook) => void;
  setPendingContext: (context: PendingContext) => void;
  setPendingJump: (jump: PendingJump) => void;
  takePendingJump: () => PendingJump | null;
  setProgressMark: (mark: ReadingProgressMark) => void;
  /** Set spoiler cutoff to the logical end of the visible viewport, not its saved midpoint. */
  setVisibleEnd: (chapterIndex: number, charOffset: number) => void;
  open: (readerFont: string) => unknown | null;
  setInput: (input: string) => void;
  setInspect: (inspect: AiState['inspect']) => void;
  setCopied: (copied: number | null) => void;
  updateAppearance: (patch: Partial<AiAppearance>) => unknown | null;
  clearConversation: () => unknown | null;
  digestFor: (chapter: number) => ChapterDigest | null;
  buildOutline: () => void;
  boundary: () => ReadingBoundary | undefined;
  buildContext: () => ReadingContext | null;
  chapterLabel: (chapter: number) => string;
  send: (transport: StreamTransport) => Promise<unknown | null>;
}

export const useAi = create<AiState>((set, get) => ({
  book: null,
  bookId: null,
  loadedBookId: null,
  pendingContext: null,
  pendingJump: null,
  progressMark: null,
  digests: new Map(),
  outline: [],
  messages: [],
  streaming: null,
  status: null,
  input: '',
  context: null,
  appearance: defaultAiAppearance,
  inspect: null,
  copied: null,
  requestRevision: 0,
  aiProfiles: loadProfiles(),
  async saveAiProfile(input, id) {
    const existing = id ? get().aiProfiles.profiles.find((profile) => profile.id === id) : undefined;
    if (id && !existing) throw new Error('AI profile not found.');
    const profile = existing ?? createProfile(input.template, input.name ?? input.template);
    const connectionChanged = input.apiKey !== undefined
      || (input.baseUrl !== undefined && input.baseUrl !== profile.baseUrl)
      || (input.protocol !== undefined && input.protocol !== profile.protocol);
    const next: AiProfile = { ...profile, name: input.name ?? profile.name,
      ...(input.baseUrl !== undefined ? { baseUrl: input.baseUrl } : {}),
      ...(input.model !== undefined ? { model: input.model } : {}),
      ...(input.protocol !== undefined ? { protocol: input.protocol } : {}),
      ...(connectionChanged ? { models: [] } : {}),
    };
    const previousKey = existing && input.apiKey !== undefined ? await loadProfileKey(profile.id) : null;
    if (input.apiKey !== undefined) await saveProfileKey(profile.id, input.apiKey);
    const current = get().aiProfiles;
    const aiProfiles = existing
      ? { ...current, profiles: current.profiles.map((item) => item.id === id ? next : item) }
      : { profiles: [...current.profiles, next], selectedId: next.id };
    try {
      saveProfiles(aiProfiles);
      set({ aiProfiles });
    } catch (error) {
      if (input.apiKey !== undefined) {
        if (previousKey === null) await deleteProfileKey(profile.id);
        else await saveProfileKey(profile.id, previousKey);
      }
      throw error;
    }
  },
  addAiProfile(template, name) {
    const profile = createProfile(template, name);
    const aiProfiles = { ...get().aiProfiles, profiles: [...get().aiProfiles.profiles, profile] };
    saveProfiles(aiProfiles);
    set({ aiProfiles });
    return profile;
  },
  updateAiProfile(profile) {
    const aiProfiles = { ...get().aiProfiles, profiles: get().aiProfiles.profiles.map((item) => item.id === profile.id ? profile : item) };
    saveProfiles(aiProfiles);
    set({ aiProfiles });
  },
  async removeAiProfile(id) {
    const previous = get().aiProfiles;
    const key = await loadProfileKey(id);
    const aiProfiles = {
      profiles: previous.profiles.filter((profile) => profile.id !== id),
      selectedId: previous.selectedId === id ? null : previous.selectedId,
    };
    saveProfiles(aiProfiles);
    set({ aiProfiles });
    try {
      await deleteProfileKey(id);
    } catch (error) {
      saveProfiles(previous);
      set({ aiProfiles: previous });
      if (key) await saveProfileKey(id, key);
      throw error;
    }
  },
  selectAiProfile(id) {
    const aiProfiles = { ...get().aiProfiles, selectedId: id };
    saveProfiles(aiProfiles);
    set({ aiProfiles });
  },
  selectAiModel(id, model) {
    const profile = get().aiProfiles.profiles.find((item) => item.id === id);
    if (!profile) throw new Error('AI profile not found.');
    get().updateAiProfile({ ...profile, model });
  },
  setAiProfileKey: saveProfileKey,
  getAiProfileKey: loadProfileKey,
  async fetchAiModels(id) {
    const profile = get().aiProfiles.profiles.find((item) => item.id === id);
    if (!profile) throw new Error('AI profile not found');
    const key = await loadProfileKey(id) ?? '';
    const models = await fetchModels(profile, key);
    const current = get().aiProfiles.profiles.find((item) => item.id === id);
    // A model-list request must not overwrite edits made while it was in flight.
    if (!current || current.baseUrl !== profile.baseUrl || current.protocol !== profile.protocol
      || (await loadProfileKey(id) ?? '') !== key) return [];
    get().updateAiProfile({ ...current, models });
    return models;
  },

  setBook(book) {
    if (get().book?.meta === book.meta) {
      set({ book });
      return;
    }
    set({
      book, bookId: aiBookId(book.meta), loadedBookId: null,
      pendingContext: null, pendingJump: null, progressMark: null,
      digests: new Map(), outline: [], messages: [], streaming: null,
      status: null, input: '', context: null, inspect: null, copied: null,
      requestRevision: get().requestRevision + 1,
    });
  },

  setPendingContext(pendingContext) { set({ pendingContext }); },
  setPendingJump(pendingJump) { set({ pendingJump }); },
  takePendingJump() {
    const jump = get().pendingJump;
    set({ pendingJump: null });
    return jump;
  },
  setProgressMark(mark) {
    set({ progressMark: { chapterIndex: mark.chapterIndex, chapterLimit: mark.chapterIndex, charOffset: mark.charOffset } });
  },
  setVisibleEnd(chapterIndex, charOffset) {
    if (!Number.isSafeInteger(chapterIndex) || chapterIndex < 0
      || !Number.isSafeInteger(charOffset) || charOffset < 0) return;
    set({ progressMark: { chapterIndex, chapterLimit: chapterIndex, charOffset } });
  },

  open(readerFont) {
    const { bookId, loadedBookId, pendingContext } = get();
    if (!bookId) return null;
    try {
      const storedFont = getAiSetting('font');
      const storedSize = getAiSetting('fontSize');
      const spoilers = getAiSetting('spoilerFree');
      const size = storedSize === null ? defaultAiAppearance.fontSize : Number(storedSize);
      set({
        appearance: {
          font: storedFont ?? readerFont,
          fontSize: Number.isFinite(size) ? size : defaultAiAppearance.fontSize,
          spoilerFree: spoilers === null ? true : spoilers === 'true',
        },
        ...(loadedBookId === bookId ? {} : { messages: loadChat(bookId), loadedBookId: bookId }),
        ...(pendingContext ? { context: pendingContext } : {}),
        pendingContext: null,
      });
      return null;
    } catch (error) {
      return error;
    }
  },

  setInput(input) { set({ input }); },
  setInspect(inspect) { set({ inspect }); },
  setCopied(copied) { set({ copied }); },
  updateAppearance(patch) {
    try {
      if (patch.font !== undefined) setAiSetting('font', patch.font);
      if (patch.fontSize !== undefined) setAiSetting('fontSize', String(patch.fontSize));
      if (patch.spoilerFree !== undefined) setAiSetting('spoilerFree', String(patch.spoilerFree));
      set({ appearance: { ...get().appearance, ...patch } });
      return null;
    } catch (error) {
      return error;
    }
  },
  clearConversation() {
    const { bookId } = get();
    if (!bookId) return null;
    try {
      clearChat(bookId);
      set({ messages: [] });
      return null;
    } catch (error) {
      return error;
    }
  },

  digestFor(spineIndex) {
    const { book, digests } = get();
    if (!book || !book.meta.spine[spineIndex]) return null;
    const cached = digests.get(spineIndex);
    if (cached) return cached;
    const text = book.texts?.get(spineIndex)
      ?? chapterText({ meta: book.meta, files: book.files, spineIndex }).bodyHtml;
    const digest = buildChapterDigest({
      bodyHtml: text, meta: book.meta, spineIndex, files: book.files, readImage: book.readImage,
    });
    const next = new Map(digests);
    next.set(spineIndex, digest);
    set({ digests: next });
    return digest;
  },
  buildOutline() {
    const { book, outline } = get();
    if (!book || outline.length) return;
    const chapters = spineChapters(book.meta, book.files);
    const entries = chapters.map((chapter) => {
      const digest = get().digestFor(chapter.index);
      return digest ? { index: chapter.index, label: chapter.label, charCount: digest.text.length } : null;
    }).filter((entry): entry is OutlineChapter => entry !== null);
    set({ outline: entries });
  },
  boundary() {
    const { appearance, progressMark } = get();
    if (!appearance.spoilerFree) return undefined;
    // Until the reader reports a position, do not expose unread book text.
    return progressMark ? { ...progressMark } : { chapterIndex: 0, chapterLimit: 0, charOffset: 0 };
  },
  buildContext() {
    const { context, outline } = get();
    if (!context) return null;
    const chapter = outline.find((entry) => entry.index === context.chapterIndex);
    const digest = get().digestFor(context.chapterIndex);
    if (!chapter || !digest) return null;
    const built = buildReadingContext({
      source: context.source, chapter, digest, charStart: context.charStart,
      charEnd: context.charEnd, charOffset: context.charOffset, fraction: context.fraction ?? 0,
    });
    const limit = get().boundary();
    if (limit) {
      const capped = limit.chapterLimit > chapter.index || limit.chapterIndex > chapter.index
        ? digest.text.length : limit.charOffset;
      if (built.window.charEnd > capped) {
        const start = Math.min(built.window.charStart, capped);
        built.window = { charStart: start, charEnd: Math.max(start, capped) };
      }
      if (built.selection && built.selection.charEnd > capped) {
        built.selection = { ...built.selection, charEnd: Math.max(built.selection.charStart, capped) };
      }
    }
    return built;
  },
  chapterLabel(chapter) {
    return get().outline.find((entry) => entry.index === chapter)?.label?.trim() || `chapter ${chapter}`;
  },

  async send(transport) {
    const { input, book, bookId, streaming, messages } = get();
    const question = input.trim();
    if (!question || !book || !bookId || useSettings.getState().disableAi || streaming !== null) return null;
    const revision = get().requestRevision + 1;
    const active = () => get().requestRevision === revision && get().book?.meta === book.meta;
    set({ streaming: '', status: { kind: 'thinking' }, requestRevision: revision });
    try {
      const selected = get().aiProfiles.profiles.find((profile) => profile.id === get().aiProfiles.selectedId);
      if (!selected) throw new Error('Select an AI profile before sending a message.');
      if (!selected.model.trim()) throw new Error('Choose a model for the selected AI profile.');
      const apiKey = await loadProfileKey(selected.id);
      if (!active()) return null;
      if (!apiKey?.trim()) throw new Error('This AI profile has no API key.');
      get().buildOutline();
      const context = get().buildContext();
      const userContent = buildUserContent(context, question);
      const user: ChatMessage = { role: 'user', content: userContent, contextJson: context ? JSON.stringify(context) : null };
      const history: ConversationItem[] = messages.map((message) => ({
        type: 'message', role: message.role,
        content: [{ type: message.role === 'user' ? 'input_text' : 'output_text', text: message.content }],
      }));
      set({ messages: [...messages, user], input: '', context: null });
      appendMessage(bookId, user);
      const toolkit: BookToolkit = {
        readRanges: (ranges: RangeRequest[]) => ranges.map((range) => {
          if (!active()) return { chapter: range.chapter, start: 0, end: 0, text: '', charCount: 0, error: 'session_changed' };
          const digest = get().digestFor(range.chapter);
          if (!digest) return { chapter: range.chapter, start: 0, end: 0, text: '', charCount: 0, error: 'no such chapter' };
          const limit = get().boundary();
          if (limit && isBeyondBoundary(limit, range.chapter, range.start)) {
            return { chapter: range.chapter, start: range.start, end: range.start, text: '', charCount: digest.text.length, error: 'spoiler_limit' };
          }
          const start = Math.max(0, Math.min(range.start, digest.text.length));
          const ceiling = limit && range.chapter === limit.chapterLimit ? limit.charOffset : digest.text.length;
          const end = Math.max(start, Math.min(range.end, start + 12_000, digest.text.length, ceiling));
          return { chapter: range.chapter, start, end, text: digest.text.slice(start, end), charCount: digest.text.length };
        }),
        listImages: (chapter) => active() ? get().digestFor(chapter)?.images ?? { error: 'no such chapter' } : { error: 'session_changed' },
        getImage: (chapter, index) => {
          if (!active()) return null;
          const digest = get().digestFor(chapter);
          const image = digest?.images[index];
          if (!image) return null;
          const dataUrl = digestImageDataUrl(book.meta, book.files, book.readImage, image.zipPath);
          return dataUrl ? { dataUrl, note: `Image ${index} from ${get().chapterLabel(chapter)}.` } : null;
        },
      };
      const limit = get().boundary();
      const result = await runConversation({
        config: {
          baseUrl: selected.baseUrl,
          model: selected.model,
          apiKey,
          sessionId: bookId,
          protocol: selected.protocol,
          opencodeSession: selected.template === 'opencode',
        },
        instructions: buildSystemPrompt(bookIdentity(book.meta), get().outline, limit),
        history, userContent, toolkit,
        spoilerLimit: limit ? { chapterLimit: limit.chapterLimit, charOffset: limit.charOffset } : undefined,
        transport,
        onDelta: (delta) => { if (active()) set({ streaming: (get().streaming ?? '') + delta }); },
        onStatus: (kind, detail) => { if (active()) set({ status: { kind, detail } }); },
      });
      if (result.text.trim()) {
        const answer: ChatMessage = { role: 'assistant', content: result.text, contextJson: null };
        appendMessage(bookId, answer);
        if (active()) set({ messages: [...get().messages, answer] });
      }
      if (active()) set({ streaming: null, status: null });
      return null;
    } catch (error) {
      if (active()) set({ streaming: null, status: null });
      return error;
    }
  },
}));
