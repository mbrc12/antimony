/**
 * Debug screen: parse the bundled sample EPUB, extract its images, and dump
 * the BookMeta + image report. Reuses the reader's exact pipeline
 * (useSampleBook) so the debug view can't drift from the real path.
 *
 * Intentionally unstyled — structural placeholder only.
 */
import { ScrollView, Text, View } from 'react-native';
import { Link } from 'expo-router';
import { Image } from 'expo-image';
import { useSampleBook } from '@/reader/use-sample-book';
import type { BookMeta, TocNode } from '@/epub/types';
import type { RawImageReport } from '@/images/import';

function tocLines(nodes: TocNode[], depth: number): string[] {
  const lines: string[] = [];
  for (const n of nodes) {
    lines.push(`${'  '.repeat(depth)}${n.label}  →  ${n.path}${n.fragment ? `#${n.fragment}` : ''}`);
    lines.push(...tocLines(n.children, depth + 1));
  }
  return lines;
}

export default function EpubDebug() {
  const { phase } = useSampleBook();

  return (
    <ScrollView>
      <View style={{ padding: 12 }}>
        {phase.status === 'loading' && <Text>loading alice… {phase.note}</Text>}
        {phase.status === 'error' && <Text>failed: {phase.message}</Text>}
        {phase.status === 'ready' && <Dump meta={phase.meta} images={phase.images} />}
        <View style={{ marginTop: 24 }}>
          <Text>← back: </Text>
          <Link href="/gallery">gallery</Link>
        </View>
      </View>
    </ScrollView>
  );
}

function Dump({ meta, images }: { meta: BookMeta; images: RawImageReport }) {
  const mainTitle = meta.titles.find((t) => t.type === 'main') ?? meta.titles[0];
  const c = images.counts;
  const lines: string[] = [
    `epub version    : ${meta.packageVersion}`,
    `title           : ${mainTitle?.value ?? '(none)'}`,
    `creator         : ${meta.creators.map((x) => `${x.name} [${x.role ?? '?'}]`).join(', ')}`,
    `languages       : ${meta.languages.join(', ')}`,
    `publisher       : ${meta.publisher ?? '(none)'}`,
    `word count      : ${meta.wordCount ?? '(none)'}`,
    `spine items     : ${meta.spine.length}`,
    `toc entries     : ${tocLines(meta.toc, 0).length}`,
    `meta warnings   : ${meta.warnings.length}`,
    '',
    '— images (raw extraction) —',
    `cache dir       : ${images.cacheDir}`,
    `written         : ${c.written}`,
    `cached          : ${c.cached}`,
    `failed          : ${c.failed}`,
    `tintable        : ${c.tintable}`,
  ];
  for (const f of Object.values(images.byId).filter((r) => r.status === 'failed').slice(0, 5)) {
    lines.push(`  ! ${f.cacheName}: ${f.error}`);
  }

  lines.push('', '— spine order —');
  for (const s of meta.spine.slice(0, 6)) lines.push(`${String(s.index).padStart(2)} ${s.path}`);
  if (meta.spine.length > 6) lines.push(`  … +${meta.spine.length - 6} more`);

  lines.push('', '— toc —');
  lines.push(...tocLines(meta.toc, 0));

  const shown = meta.cover ? images.byId[meta.cover.id] : undefined;
  const shownW = shown?.width ?? 1;
  const shownH = shown?.height ?? 1;

  return (
    <View>
      {lines.map((line, i) => (
        <Text key={i}>{line === '' ? ' ' : line}</Text>
      ))}
      {shown?.cacheUri && (
        <View style={{ marginTop: 12 }}>
          <Text>— sample: {shown.cacheName} ({shownW}×{shownH}) tintable={String(shown.tintable)} —</Text>
          <Image
            source={{ uri: shown.cacheUri }}
            style={{ width: 320, height: Math.round((320 * shownH) / shownW) }}
          />
        </View>
      )}
    </View>
  );
}
