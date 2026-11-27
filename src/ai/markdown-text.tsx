/**
 * Markdown → React Native text. Pure display: maps the parser's blocks to
 * nested <Text> with the theme's colors. Design values are placeholders.
 */
import type { ComponentProps } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { readerAccent } from '@/theme/colors';
import { parseInline, parseMarkdown, positionLabel, type InlineSpan } from './markdown';

export interface MarkdownTheme {
  ink: string;
  inkDimmed: string;
  fontSize: number;
  fontFamily?: string;
}

export interface PositionLinkProps {
  /** resolves a chapter index to its label for the pill */
  chapterLabel?: (index: number) => string;
  /** tapped pill: open the book at (chapter, char offset) */
  onPosition?: (chapter: number, pos: number) => void;
}

function BlockText({ spans, theme, chapterLabel, onPosition, style, ...textProps }: ComponentProps<typeof Text> & { spans: InlineSpan[]; theme: MarkdownTheme } & PositionLinkProps) {
  // The block always carries text styles: an unstyled parent Text stops
  // rendering an interactive nested run on iOS.
  const base = { color: theme.ink, fontSize: theme.fontSize, fontFamily: theme.fontFamily };
  return (
    <Text {...textProps} style={[base, style]}>
      {renderSpans(spans, theme, chapterLabel, onPosition)}
    </Text>
  );
}

function renderSpans(spans: InlineSpan[], theme: MarkdownTheme, chapterLabel?: (index: number) => string, onPosition?: (chapter: number, pos: number) => void) {
  return spans.map((span, index) => {
        const position = span.position;
        if (position && onPosition) {
          // Inline text link: keeps the surrounding paragraph's line layout.
          return (
            <Text
              key={index}
              accessibilityRole="link"
              accessibilityLabel={`Open the book at ${positionLabel(chapterLabel, position.chapter)}`}
              onPress={() => onPosition(position.chapter, position.pos)}
              style={{ color: readerAccent, fontSize: theme.fontSize, textDecorationLine: 'underline' }}
            >
              {span.text || positionLabel(chapterLabel, position.chapter)}
            </Text>
          );
        }
        return (
        <Text
          key={index}
          style={[
            styles.base,
            {
              color: span.citation || span.link ? readerAccent : theme.ink,
              fontFamily: theme.fontFamily,
              fontSize: theme.fontSize,
            },
            span.bold ? { fontWeight: '600' } : null,
            span.italic ? { fontStyle: 'italic' } : null,
            span.code ? { fontFamily: 'Menlo', fontSize: theme.fontSize - 1, color: theme.inkDimmed } : null,
          ]}
        >
          {span.text}
        </Text>
        );
  });
}

export function MarkdownText({ text, theme, chapterLabel, onPosition }: { text: string; theme: MarkdownTheme } & PositionLinkProps) {
  const blocks = parseMarkdown(text);
  return (
    <View style={{ gap: 8 }}>
      {blocks.map((block, index) => {
        if (block.kind === 'rule') return <View key={index} style={[styles.rule, { backgroundColor: theme.inkDimmed }]} />;
        if (block.kind === 'code') {
          return (
            <Text key={index} style={[styles.code, { color: theme.ink, fontSize: theme.fontSize - 1 }]}>
              {block.text}
            </Text>
          );
        }
        if (block.kind === 'list') {
          return (
            <View key={index} style={{ gap: 4 }}>
              {block.items.map((item, itemIndex) => (
                <View key={itemIndex} style={{ flexDirection: 'row', gap: 8 }}>
                  <Text style={{ color: theme.inkDimmed, fontFamily: theme.fontFamily, fontSize: theme.fontSize }}>
                    {block.ordered ? `${itemIndex + 1}.` : '•'}
                  </Text>
                  <BlockText spans={item} theme={theme} chapterLabel={chapterLabel} onPosition={onPosition} style={{ flex: 1 }} />
                </View>
              ))}
            </View>
          );
        }
        if (block.kind === 'heading') {
          return (
            <BlockText key={index} spans={block.spans} theme={theme} chapterLabel={chapterLabel} onPosition={onPosition}
              style={{ fontWeight: '600', fontSize: theme.fontSize + ((block.level ?? 3) <= 2 ? 4 : 2) }} />
          );
        }
        if (block.kind === 'quote') {
          return (
            <View key={index} style={[styles.quote, { borderLeftColor: theme.inkDimmed }]}>
              <BlockText spans={block.spans} theme={theme} chapterLabel={chapterLabel} onPosition={onPosition} />
            </View>
          );
        }
        return (
          <BlockText key={index} spans={block.spans} theme={theme} chapterLabel={chapterLabel} onPosition={onPosition} />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  base: {},
  rule: { height: StyleSheet.hairlineWidth },
  code: { fontFamily: 'Menlo', paddingVertical: 2 },
  quote: { borderLeftWidth: 2, paddingLeft: 10 },
});
