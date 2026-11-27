/**
 * AI page — one chat per book. (Route: "/ai")
 *
 * Simple v1 shell per the user's direction: a chat list, streaming answers,
 * and a spinner with a status line (thinking / reading …) while the model
 * works. Visual design is placeholder; every value is user-directed later.
 */
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  ActivityIndicator,
  Animated,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ScrollViewInstance,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import { useKeyboardPadding } from '@/lib/use-keyboard-padding';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { defaultReaderPreferences } from '@/reader/preferences';
import { useAppSettings } from '@/store/settings-store';
import { Check, ChevronLeft, Copy, SendHorizontal, Settings2, Trash2 } from 'lucide-react-native';
import { Icon } from '@/components/ui/icon';
import { AI_PROVIDER } from '@/ai/config';
import { runConversation, streamViaFetch, streamViaXhr, type ConversationItem, type RangeRequest } from '@/ai/client';
import { buildChapterDigest, digestImageDataUrl, type ChapterDigest } from '@/ai/digest';
import { buildReadingContext, buildSystemPrompt, buildUserContent, bookIdentity, isBeyondBoundary, splitUserContent, type OutlineChapter, type ReadingBoundary, type ReadingContext } from '@/ai/prompt';
import { aiBookId, aiDigests, getActiveFont, getActivePageTheme, getAiBook, getReadingProgressMark, setPendingJump, takePendingContext, type PendingContext } from '@/ai/session';
import { appendMessage, clearChat, getAiSetting, loadChat, setAiSetting, type ChatMessage } from '@/ai/store';
import { MarkdownText, type MarkdownTheme } from '@/ai/markdown-text';
import { errorDetail, useErrorDialog } from '@/components/error-dialog';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { spineChapters } from '@/reader/chapters';
import { chapterText } from '@/reader/content';
import { fontFamily } from '@/reader/fonts';
import { AiSettingsSheet, defaultAiAppearance, type AiAppearance } from '@/components/ai-settings-sheet';
import { pageThemes } from '@/theme/colors';

const STATUS_LABELS: Record<string, (detail?: string) => string> = {
  thinking: () => 'Thinking…',
  reading: (detail) => (detail ? `Reading ${detail}…` : 'Reading…'),
  images: () => 'Looking up images…',
  image: () => 'Loading image…',
};

/** Same weight as the reader's toolbar icons. */
const ICON_STROKE = 2.75;

export default function AiPage() {
  const showError = useErrorDialog();
  const { disableAi } = useAppSettings();
  // Match the book: the AI page uses the reader's current page theme.
  const theme = pageThemes[getActivePageTheme(defaultReaderPreferences.theme)];
  const insets = useSafeAreaInsets();
  // Composer padding follows the keyboard animation instead of snapping after it.
  const keyboardPadding = useKeyboardPadding(insets.bottom + 8);
  const book = getAiBook();

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [streaming, setStreaming] = useState<string | null>(null);
  const [status, setStatus] = useState<{ kind: string; detail?: string } | null>(null);
  const [input, setInput] = useState('');
  const [context, setContext] = useState<PendingContext | null>(null);
  // Tapping a context pill shows exactly what was sent, as JSON.
  const [inspect, setInspect] = useState<{ title: string; json: string } | null>(null);
  // Index of the answer whose copy button was just pressed.
  const [copied, setCopied] = useState<number | null>(null);
  const [appearance, setAppearance] = useState<AiAppearance>(() => ({
    ...defaultAiAppearance,
    font: getActiveFont(defaultAiAppearance.font),
  }));
  const settingsRef = useRef<ComponentRef<typeof AiSettingsSheet>>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);

  // Digests live on the session so reopening the page is instant.
  const outline = useRef<OutlineChapter[]>([]);
  const outlineBuilding = useRef(false);
  // Re-render once the outline exists so link labels resolve to chapter titles.
  const [, setOutlineReady] = useState(0);

  const bookId = useMemo(() => (book ? aiBookId(book.meta) : 'no-book'), [book]);

  const digestFor = (spineIndex: number): ChapterDigest | null => {
    if (!book) return null;
    const cached = aiDigests.get(spineIndex);
    if (cached) return cached;
    const text = book.texts?.get(spineIndex)
      ?? chapterText({ meta: book.meta, files: book.files, spineIndex }).bodyHtml;
    const digest = buildChapterDigest({
      bodyHtml: text, meta: book.meta, spineIndex, files: book.files, readImage: book.readImage,
    });
    aiDigests.set(spineIndex, digest);
    return digest;
  };

  const buildOutline = () => {
    if (!book || outline.current.length) return;
    const chapters = spineChapters(book.meta, book.files);
    outline.current = chapters
      .map((chapter) => {
        const digest = digestFor(chapter.index);
        return digest ? { index: chapter.index, label: chapter.label, charCount: digest.text.length } : null;
      })
      .filter((entry): entry is OutlineChapter => entry !== null);
    setOutlineReady((count) => count + 1);
  };

  useEffect(() => {
    const storedSpoilers = getAiSettingSafe('spoilerFree');
    if (storedSpoilers !== null) setAppearance((previous) => ({ ...previous, spoilerFree: storedSpoilers === 'true' }));
    const storedFont = getAiSettingSafe('font');
    const storedSize = getAiSettingSafe('fontSize');
    setAppearance((previous) => ({
      ...previous,
      font: storedFont ?? getActiveFont(previous.font),
      fontSize: storedSize ? Number(storedSize) : previous.fontSize,
    }));
    // Hand-off from the reader: a selection or the current reading position.
    const pending = takePendingContext();
    if (pending) setContext(pending);
    if (book) loadChatSafe(bookId, setMessages);
    // The outline walks every chapter digest; keep it off the open path.
    // A send that arrives first builds it synchronously instead.
    if (book) setTimeout(() => buildOutline(), 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookId]);

  const send = async () => {
    const question = input.trim();
    if (!question || !book || disableAi || streaming !== null) return;
    if (!outline.current.length) buildOutline();
    const readingContext = buildContext();
    const userContent = buildUserContent(readingContext, question);
    const history: ConversationItem[] = messages.map((message) => ({
      type: 'message' as const,
      role: message.role,
      content: [{ type: message.role === 'user' ? 'input_text' as const : 'output_text' as const, text: message.content }],
    }));

    setMessages((previous) => [...previous, { role: 'user', content: userContent, contextJson: readingContext ? JSON.stringify(readingContext) : null }]);
    setInput('');
    setContext(null);
    setStreaming('');
    setStatus({ kind: 'thinking' });

    try {
      appendMessage(bookId, { role: 'user', content: userContent, contextJson: readingContext ? JSON.stringify(readingContext) : null });
      const result = await runConversation({
        config: { ...AI_PROVIDER, sessionId: bookId },
        instructions: systemPrompt(),
        history,
        userContent,
        toolkit,
        spoilerLimit: (() => {
          const limit = boundary();
          return limit ? { chapterLimit: limit.chapterLimit, charOffset: limit.charOffset } : undefined;
        })(),
        transport: Platform.OS === 'web' ? streamViaFetch : streamViaXhr,
        onDelta: (delta) => setStreaming((previous) => (previous ?? '') + delta),
        onStatus: (kind, detail) => setStatus({ kind, detail }),
      });
      setStreaming(null);
      if (result.text.trim()) {
        setMessages((previous) => [...previous, { role: 'assistant', content: result.text, contextJson: null }]);
        appendMessage(bookId, { role: 'assistant', content: result.text, contextJson: null });
      }
    } catch (error) {
      setStreaming(null);
      showError({ title: 'AI request failed', message: `Try sending your question again.\n\n${errorDetail(error)}` });
    } finally {
      setStatus(null);
    }
  };

  /** The furthest place the reader has seen, or undefined outside spoiler mode. */
  const boundary = (): ReadingBoundary | undefined => {
    if (!appearance.spoilerFree) return undefined;
    const mark = getReadingProgressMark();
    return mark
      ? { chapterIndex: mark.chapterIndex, chapterLimit: mark.chapterLimit, charOffset: mark.charOffset }
      : undefined;
  };

  /** The reading context for the pending position, or null without one. */
  const buildContext = (): ReadingContext | null => {
    if (!context) return null;
    const outlineChapter = outline.current.find((entry) => entry.index === context.chapterIndex);
    const digest = digestFor(context.chapterIndex);
    if (!outlineChapter || !digest) return null;
    const built = buildReadingContext({
      source: context.source,
      chapter: outlineChapter,
      digest,
      charStart: context.charStart,
      charEnd: context.charEnd,
      charOffset: context.charOffset,
      fraction: context.fraction ?? 0,
    });
    // Spoiler-free: never hand the model a window past the reader's place.
    const limit = boundary();
    if (limit) {
      const capped = limit.chapterLimit > outlineChapter.index
        ? digest.text.length
        : (limit.chapterIndex > outlineChapter.index ? digest.text.length : limit.charOffset);
      if (built.window.charEnd > capped) {
        const start = Math.min(built.window.charStart, capped);
        built.window = { charStart: start, charEnd: Math.max(start, capped) };
      }
      if (built.selection && built.selection.charEnd > capped) {
        built.selection = { ...built.selection, charEnd: Math.max(built.selection.charStart, capped) };
      }
    }
    return built;
  };

  const previewContext = () => JSON.stringify(buildContext(), null, 2);

  const markdownTheme = {
    ink: theme.ink,
    inkDimmed: theme.inkDimmed,
    fontSize: appearance.fontSize,
    fontFamily: fontFamily(appearance.font),
  };

  const copyAnswer = async (index: number, text: string) => {
    try {
      await Clipboard.setStringAsync(text);
      setCopied(index);
      setTimeout(() => setCopied((current) => (current === index ? null : current)), 1500);
    } catch (error) {
      showError({ title: 'Could not copy the answer', message: `Try again.\n\n${errorDetail(error)}` });
    }
  };

  const openPosition = (chapter: number, pos: number) => {
    setPendingJump({ chapterIndex: chapter, charOffset: pos });
    router.back();
  };

  const chapterLabel = (index: number) =>
    outline.current.find((entry) => entry.index === index)?.label?.trim() || `chapter ${index}`;

  const updateAppearance = (patch: Partial<AiAppearance>) => {
    setAppearance((previous) => {
      const next = { ...previous, ...patch };
      if (patch.font !== undefined) setAiSettingSafe('font', patch.font);
      if (patch.fontSize !== undefined) setAiSettingSafe('fontSize', String(patch.fontSize));
      if (patch.spoilerFree !== undefined) setAiSettingSafe('spoilerFree', String(patch.spoilerFree));
      return next;
    });
  };

  const systemPrompt = () => {
    if (!book) return '';
    return buildSystemPrompt(bookIdentity(book.meta), outline.current, boundary());
  };

  const toolkit = {
    readRanges: (ranges: RangeRequest[]) => ranges.map((range) => {
      const digest = digestFor(range.chapter);
      if (!digest) return { chapter: range.chapter, start: 0, end: 0, text: '', charCount: 0, error: 'no such chapter' };
      const limit = boundary();
      if (limit && isBeyondBoundary({ chapterIndex: limit.chapterIndex, chapterLimit: limit.chapterLimit, charOffset: limit.charOffset }, range.chapter, range.start)) {
        return { chapter: range.chapter, start: range.start, end: range.start, text: '', charCount: digest.text.length, error: 'spoiler_limit' };
      }
      const start = Math.max(0, Math.min(range.start, digest.text.length));
      const ceiling = limit && range.chapter === limit.chapterLimit ? limit.charOffset : digest.text.length;
      const end = Math.max(start, Math.min(range.end, start + 12_000, digest.text.length, ceiling));
      return { chapter: range.chapter, start, end, text: digest.text.slice(start, end), charCount: digest.text.length };
    }),
    listImages: (chapter: number) => digestFor(chapter)?.images ?? { error: 'no such chapter' },
    getImage: (chapter: number, index: number) => {
      const digest = digestFor(chapter);
      const image = digest?.images[index];
      if (!book || !image) return null;
      const dataUrl = digestImageDataUrl(book.meta, book.files, book.readImage, image.zipPath);
      if (!dataUrl) return null;
      const label = outline.current.find((entry) => entry.index === chapter)?.label?.trim() || `chapter ${chapter}`;
      return { dataUrl, note: `Image ${index} from ${label}.` };
    },
  };

  useEffect(() => {
    scrollRef.current?.scrollToEnd({ animated: false });
  }, [messages.length, streaming, status]);

  return (
    <View className="flex-1" style={{ backgroundColor: theme.background, paddingTop: insets.top }}>
      {/* header — placeholder design */}
      <View style={styles.header}>
        <View style={styles.headerSide}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back to the book" onPress={() => router.back()} hitSlop={12}>
            <Icon as={ChevronLeft} color={theme.ink} size={26} strokeWidth={ICON_STROKE} />
          </Pressable>
        </View>
        {/* Centred across the whole header, not between the two side groups. */}
        <View pointerEvents="none" style={styles.headerTitle}>
          <Text style={{ color: theme.ink, fontSize: 16, fontWeight: '600' }}>Ask AI</Text>
        </View>
        <View style={[styles.headerSide, styles.headerActions]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="AI settings"
            onPress={() => settingsRef.current?.present()}
            hitSlop={12}
          >
            <Icon as={Settings2} color={theme.ink} size={22} strokeWidth={ICON_STROKE} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear chat"
            onPress={() => {
              try {
                clearChat(bookId);
                setMessages([]);
              } catch (error) {
                showError({ title: 'Could not clear the chat', message: `Try again.\n\n${errorDetail(error)}` });
              }
            }}
            hitSlop={12}
          >
            <Icon as={Trash2} color={theme.ink} size={22} strokeWidth={ICON_STROKE} />
          </Pressable>
        </View>
      </View>

      <View style={{ flex: 1 }}>
        <ScrollView ref={scrollRef} style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 12 }}>
          {messages.length === 0 && streaming === null && !context && (
            <Text style={{ color: theme.inkDimmed, textAlign: 'center', paddingTop: 48 }}>
              Ask anything about the book.
            </Text>
          )}
          {messages.map((message, index) => {
            const split = splitUserContent(message.content);
            const live = message.contextJson ?? split.contextJson;
            const parsed = live ? (JSON.parse(live) as ReadingContext) : null;
            return (
              <View
                key={index}
                style={message.role === 'user'
                  ? [styles.bubble, { backgroundColor: theme.pressed, alignSelf: 'flex-end' }]
                  : styles.answerBubble}
              >
                {parsed && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Show the context sent with this message"
                    onPress={() => setInspect({ title: 'Sent with this message', json: JSON.stringify(parsed, null, 2) })}
                    style={({ pressed }) => [styles.contextPill, {
                      backgroundColor: theme.background,
                      borderColor: theme.border,
                      opacity: pressed ? 0.6 : 1,
                    }]}
                  >
                    <Text numberOfLines={2} style={{ color: theme.ink, fontSize: 11 }}>
                      {parsed.selection ? 'Selected passage' : `From ${parsed.chapter.label}`}
                    </Text>
                  </Pressable>
                )}
                {message.role === 'user' ? (
                  <Text style={{ color: theme.ink, fontSize: appearance.fontSize, fontFamily: fontFamily(appearance.font) }}>
                    {split.question}
                  </Text>
                ) : (
                  <>
                    <MarkdownText text={message.content} theme={markdownTheme} chapterLabel={chapterLabel} onPosition={openPosition} />
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Copy this answer"
                      hitSlop={10}
                      onPress={() => copyAnswer(index, message.content)}
                      style={styles.copyButton}
                    >
                      <Icon as={copied === index ? Check : Copy} color={theme.inkDimmed} size={14} strokeWidth={ICON_STROKE} />
                    </Pressable>
                  </>
                )}
              </View>
            );
          })}
          {streaming !== null && (
            <View style={styles.answerBubble}>
              {streaming ? <MarkdownText text={streaming} theme={markdownTheme} chapterLabel={chapterLabel} onPosition={openPosition} /> : <Text style={{ color: theme.ink }}>…</Text>}
            </View>
          )}
          {status && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start' }}>
              <ActivityIndicator size="small" color={theme.inkDimmed} />
              <Text style={{ color: theme.inkDimmed }}>{(STATUS_LABELS[status.kind] ?? STATUS_LABELS.thinking)(status.detail)}</Text>
            </View>
          )}
        </ScrollView>

        {context && (
          <View style={styles.contextBar}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Show the context that will be sent"
              onPress={() => setInspect({ title: 'Will be sent', json: previewContext() })}
              style={({ pressed }) => [
                styles.contextCard,
                { backgroundColor: theme.pressed, borderColor: theme.border, opacity: pressed ? 0.6 : 1 },
              ]}
            >
              <Text style={{ color: theme.inkDimmed, fontSize: 11, fontWeight: '600' }}>
                {context.source === 'selection' ? 'SELECTED PASSAGE' : 'CURRENT POSITION'}
              </Text>
              <Text numberOfLines={2} style={{ color: theme.ink, fontSize: appearance.fontSize }}>
                {context.source === 'selection' ? 'Selected passage' : 'From your current position'}
              </Text>
            </Pressable>
          </View>
        )}

        <Animated.View style={[styles.composer, { paddingBottom: keyboardPadding, borderColor: theme.border }]}>
          <TextInput
            accessibilityLabel="Question"
            value={input}
            onChangeText={setInput}
            multiline
            placeholder="Ask about the book…"
            placeholderTextColor={theme.inkDimmed}
            editable={streaming === null}
            style={{
              color: theme.ink,
              flex: 1,
              minHeight: 72,
              maxHeight: 160,
              paddingTop: 10,
              fontSize: appearance.fontSize,
              fontFamily: fontFamily(appearance.font),
            }}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send"
            disabled={!input.trim() || streaming !== null}
            onPress={send}
            style={{ opacity: !input.trim() || streaming !== null ? 0.4 : 1, alignSelf: 'flex-end', paddingBottom: 8 }}
            hitSlop={8}
          >
            <Icon as={SendHorizontal} color={theme.ink} size={22} strokeWidth={ICON_STROKE} />
          </Pressable>
        </Animated.View>
      </View>

      <Dialog open={inspect !== null} onOpenChange={(open) => { if (!open) setInspect(null); }}>
        <DialogContent style={{ backgroundColor: theme.background, borderColor: theme.border }}>
          <DialogTitle style={{ color: theme.ink }}>{inspect?.title ?? ''}</DialogTitle>
          <ScrollView
            style={{ maxHeight: 460 }}
            contentContainerStyle={{ paddingVertical: 8 }}
            nestedScrollEnabled
            showsVerticalScrollIndicator
          >
            <Text selectable style={{ color: theme.ink, fontFamily: 'Menlo', fontSize: 11 }}>
              {inspect?.json ?? ''}
            </Text>
          </ScrollView>
        </DialogContent>
      </Dialog>

      <AiSettingsSheet ref={settingsRef} value={appearance} onChange={updateAppearance} />
    </View>
  );
}

function getAiSettingSafe(key: string): string | null {
  try {
    return getAiSetting(key);
  } catch {
    return null;
  }
}

function setAiSettingSafe(key: string, value: string): void {
  try {
    setAiSetting(key, value);
  } catch {
    // Settings persist when the database is available; ignore here.
  }
}

function loadChatSafe(bookId: string, set: (messages: ChatMessage[]) => void): void {
  try {
    set(loadChat(bookId));
  } catch {
    // A fresh install may not have the database row yet; start empty.
  }
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 10 },
  headerSide: { flexDirection: 'row', alignItems: 'center', minWidth: 40 },
  headerActions: { gap: 16, justifyContent: 'flex-end' },
  headerTitle: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  contextBar: { paddingHorizontal: 12, paddingBottom: 8 },
  contextCard: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 8, gap: 2 },
  answerBubble: { alignSelf: 'stretch', gap: 6 },
  bubble: { borderRadius: 16, paddingHorizontal: 12, paddingVertical: 8, maxWidth: '85%', gap: 6 },
  contextPill: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, padding: 6 },
  copyButton: { alignSelf: 'flex-start', paddingVertical: 2, paddingRight: 8 },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingHorizontal: 12, borderTopWidth: StyleSheet.hairlineWidth },
});
