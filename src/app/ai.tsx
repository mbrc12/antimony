/**
 * AI page — one chat per book. (Route: "/ai")
 *
 * Simple v1 shell per the user's direction: a chat list, streaming answers,
 * and a spinner with a status line (thinking / reading …) while the model
 * works. Visual design is placeholder; every value is user-directed later.
 */
import { useCallback, useEffect, useRef, type ComponentRef } from 'react';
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
import { router, useFocusEffect } from 'expo-router';
import { useKeyboardPadding } from '@/lib/use-keyboard-padding';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Check, ChevronLeft, Copy, SendHorizontal, Settings2, Trash2 } from 'lucide-react-native';
import { Icon } from '@/components/ui/icon';
import { streamViaFetch, streamViaXhr } from '@/ai/client';
import { splitUserContent, type ReadingContext } from '@/ai/prompt';
import type { AiAppearance } from '@/ai/appearance';
import { useAi } from '@/store/ai-store';
import { useReader } from '@/store/reader-store';
import { MarkdownText, type MarkdownTheme } from '@/ai/markdown-text';
import { errorDetail, useErrorDialog } from '@/components/error-dialog';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { fontFamily } from '@/reader/fonts';
import { AiSettingsSheet } from '@/components/ai-settings-sheet';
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
  const themeName = useReader((state) => state.preferences.theme);
  const readerFont = useReader((state) => state.preferences.font);
  const theme = pageThemes[themeName];
  const insets = useSafeAreaInsets();
  const keyboardPadding = useKeyboardPadding(insets.bottom + 8);
  const book = useAi((state) => state.book);
  const messages = useAi((state) => state.messages);
  const streaming = useAi((state) => state.streaming);
  const status = useAi((state) => state.status);
  const input = useAi((state) => state.input);
  const context = useAi((state) => state.context);
  const inspect = useAi((state) => state.inspect);
  const copied = useAi((state) => state.copied);
  const appearance = useAi((state) => state.appearance);
  const outline = useAi((state) => state.outline);
  const setInput = useAi((state) => state.setInput);
  const setInspect = useAi((state) => state.setInspect);
  const setCopied = useAi((state) => state.setCopied);
  const settingsRef = useRef<ComponentRef<typeof AiSettingsSheet>>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);

  useFocusEffect(useCallback(() => {
    if (!book) return;
    const error = useAi.getState().open(readerFont);
    if (error) showError({ title: 'Could not load the AI chat', message: `Try opening it again.\n\n${errorDetail(error)}` });
    const timer = setTimeout(() => {
      try {
        useAi.getState().buildOutline();
      } catch (cause) {
        showError({ title: 'Could not prepare the book', message: `Try opening the chat again.\n\n${errorDetail(cause)}` });
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [book, readerFont, showError]));

  const send = async () => {
    const error = await useAi.getState().send(Platform.OS === 'web' ? streamViaFetch : streamViaXhr);
    if (error) showError({ title: 'AI request failed', message: `Try sending your question again.\n\n${errorDetail(error)}` });
  };

  const previewContext = () => JSON.stringify(useAi.getState().buildContext(), null, 2);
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
      setTimeout(() => {
        if (useAi.getState().copied === index) setCopied(null);
      }, 1500);
    } catch (error) {
      showError({ title: 'Could not copy the answer', message: `Try again.\n\n${errorDetail(error)}` });
    }
  };

  const openPosition = (chapter: number, pos: number) => {
    useAi.getState().setPendingJump({ chapterIndex: chapter, charOffset: pos });
    router.back();
  };

  const chapterLabel = (index: number) =>
    outline.find((entry) => entry.index === index)?.label?.trim() || `chapter ${index}`;

  const updateAppearance = (patch: Partial<AiAppearance>) => {
    const error = useAi.getState().updateAppearance(patch);
    if (error) showError({ title: 'Could not save AI settings', message: `Try again.\n\n${errorDetail(error)}` });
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
              const error = useAi.getState().clearConversation();
              if (error) showError({ title: 'Could not clear the chat', message: `Try again.\n\n${errorDetail(error)}` });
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
