/**
 * Markdown → React Native text. Pure display: maps the parser's blocks to
 * nested <Text> with the theme's colors. Design values are placeholders.
 */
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

function SpanText({ spans, theme, chapterLabel, onPosition, selectable }: { spans: InlineSpan[]; theme: MarkdownTheme; selectable?: boolean } & PositionLinkProps) {
  return (
    <>
      {spans.map((span, index) => {
        const position = span.position;
        if (position && onPosition) {
          const label = positionLabel(chapterLabel, position.chapter);
          // Inline text link: keeps the surrounding paragraph's line layout.
          return (
            <Text
              key={index}
              accessibilityRole="link"
              accessibilityLabel={`Open the book at ${chapterLabel?.(position.chapter) ?? `chapter ${position.chapter}`}`}
              onPress={() => onPosition(position.chapter, position.pos)}
              // No `selectable` here: an interactive nested run inside a
              // selectable parent stops rendering on iOS.
              style={{ color: readerAccent, fontSize: theme.fontSize, textDecorationLine: 'underline' }}
            >
              ({label})
            </Text>
          );
        }
        return (
        <Text
          key={index}
          selectable={selectable}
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
      })}
    </>
  );
}

export function MarkdownText({ text, theme, chapterLabel, onPosition, selectable }: { text: string; theme: MarkdownTheme; selectable?: boolean } & PositionLinkProps) {
  const blocks = parseMarkdown(text);
  return (
    <View style={{ gap: 8 }}>
      {blocks.map((block, index) => {
        if (block.kind === 'rule') return <View key={index} style={[styles.rule, { backgroundColor: theme.inkDimmed }]} />;
        if (block.kind === 'code') {
          return (
            <Text key={index} selectable={selectable} style={[styles.code, { color: theme.ink, fontSize: theme.fontSize - 1 }]}>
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
                  <Text style={{ flex: 1 }} selectable={selectable}>
                    <SpanText spans={item} theme={theme} chapterLabel={chapterLabel} onPosition={onPosition} selectable={selectable} />
                  </Text>
                </View>
              ))}
            </View>
          );
        }
        if (block.kind === 'heading') {
          return (
            <Text key={index} selectable={selectable} style={{ fontWeight: '600', fontSize: theme.fontSize + ((block.level ?? 3) <= 2 ? 4 : 2) }}>
              <SpanText spans={block.spans} theme={theme} chapterLabel={chapterLabel} onPosition={onPosition} selectable={selectable} />
            </Text>
          );
        }
        if (block.kind === 'quote') {
          return (
            <View key={index} style={[styles.quote, { borderLeftColor: theme.inkDimmed }]}>
              <Text selectable={selectable}>
                <SpanText spans={block.spans} theme={theme} chapterLabel={chapterLabel} onPosition={onPosition} selectable={selectable} />
              </Text>
            </View>
          );
        }
        return (
          <Text key={index} selectable={selectable}>
            <SpanText spans={block.spans} theme={theme} chapterLabel={chapterLabel} onPosition={onPosition} selectable={selectable} />
          </Text>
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
