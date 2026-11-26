/**
 * Debug screen: parse the bundled sample EPUB, materialize its images, and
 * dump the BookMeta + image import report.
 *
 * Intentionally unstyled — structural placeholder only. All visual design
 * is user-directed; this screen exists to verify the Expo/Expo Go pipeline,
 * the parser, and image normalization on a real device.
 */
import { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import { Image } from 'expo-image';
import { Link } from 'expo-router';
import { parseEpub } from '@/epub';
import type { BookMeta, TocNode } from '@/epub';
import { materializeImages, type ImageImportReport } from '@/images/import';
import { SvgRasterizer, type RasterHandle } from '@/images/rasterizer';

interface Loaded {
  meta: BookMeta;
  images?: ImageImportReport;
}

type Phase =
  | { status: 'loading'; note?: string }
  | { status: 'error'; message: string }
  | { status: 'ok'; loaded: Loaded };

function tocLines(nodes: TocNode[], depth: number): string[] {
  const lines: string[] = [];
  for (const n of nodes) {
    lines.push(`${'  '.repeat(depth)}${n.label}  →  ${n.path}${n.fragment ? `#${n.fragment}` : ''}`);
    lines.push(...tocLines(n.children, depth + 1));
  }
  return lines;
}

export default function EpubDebug() {
  const [phase, setPhase] = useState<Phase>({ status: 'loading' });
  const rasterRef = useRef<RasterHandle>(null);

  useEffect(() => {
    let cancelled = false;

    const run = async (): Promise<void> => {
      try {
        const asset = Asset.fromModule(
          require('../../../sample_books/alice-in-wonderland.epub') as number,
        );
        await asset.downloadAsync();
        if (!asset.localUri) throw new Error('asset has no localUri after downloadAsync');
        const zipBytes = new Uint8Array(await new File(asset.localUri).arrayBuffer());

        setPhase({ status: 'loading', note: 'parsing…' });
        const meta = parseEpub(zipBytes);
        if (cancelled) return;
        setPhase({ status: 'ok', loaded: { meta } });

        setPhase({ status: 'loading', note: 'normalizing images…' });
        for (let i = 0; i < 100 && !rasterRef.current?.ready(); i++) {
          await new Promise((r) => setTimeout(r, 100));
        }
        if (!rasterRef.current?.ready()) throw new Error('rasterizer WebView never became ready');

        const images = await materializeImages({
          zipBytes,
          meta,
          rasterize: (req) => rasterRef.current!.rasterize(req),
        });
        if (!cancelled) setPhase({ status: 'ok', loaded: { meta, images } });
      } catch (e) {
        if (!cancelled) {
          setPhase({ status: 'error', message: e instanceof Error ? e.message : String(e) });
        }
      }
    };
    run();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <View style={{ flex: 1 }}>
      <SvgRasterizer ref={rasterRef} />
      {phase.status === 'loading' && (
        <Text>loading alice… {phase.note ?? ''}</Text>
      )}
      {phase.status === 'error' && <Text>failed: {phase.message}</Text>}
      {phase.status === 'ok' && <Dump loaded={phase.loaded} />}
    </View>
  );
}

function Dump({ loaded }: { loaded: Loaded }) {
  const m = loaded.meta;
  const mainTitle = m.titles.find((t) => t.type === 'main') ?? m.titles[0];
  const lines: string[] = [
    `epub version    : ${m.packageVersion}`,
    `title           : ${mainTitle?.value ?? '(none)'}`,
    `creator         : ${m.creators.map((c) => `${c.name} [${c.role ?? '?'}]`).join(', ')}`,
    `languages       : ${m.languages.join(', ')}`,
    `publisher       : ${m.publisher ?? '(none)'}`,
    `word count      : ${m.wordCount ?? '(none)'}`,
    `spine items     : ${m.spine.length}`,
    `toc entries     : ${tocLines(m.toc, 0).length}`,
    `warnings        : ${m.warnings.length}`,
  ];

  if (loaded.images) {
    const c = loaded.images.counts;
    lines.push(
      '',
      '— image import —',
      `cache dir       : ${loaded.images.cacheDir}`,
      `written         : ${c.written}`,
      `cached          : ${c.cached}`,
      `failed          : ${c.failed}`,
      `tintable        : ${c.tintable}`,
    );
    for (const f of loaded.images.results.filter((r) => r.status === 'failed').slice(0, 5)) {
      lines.push(`  ! ${f.cacheName}: ${f.error}`);
    }
    const sample =
      loaded.images.results.find((r) => r.id === m.cover?.id) ?? loaded.images.results[0];
    if (sample) {
      lines.push(
        `sample          : ${sample.cacheName} ${sample.width}×${sample.height} [${sample.action}] tintable=${sample.tintable}`,
      );
    }
  }

  lines.push('', '— spine order —');
  for (const s of m.spine.slice(0, 6)) lines.push(`${String(s.index).padStart(2)} ${s.path}`);
  if (m.spine.length > 6) lines.push(`  … +${m.spine.length - 6} more`);

  lines.push('', '— toc —');
  lines.push(...tocLines(m.toc, 0));

  const shown =
    (m.cover ? loaded.images?.byId[m.cover.id] : undefined) ??
    loaded.images?.results.find((r) => r.cacheUri && r.status !== 'failed');
  const shownW = shown?.width ?? 1;
  const shownH = shown?.height ?? 1;

  return (
    <ScrollView>
      <View style={{ padding: 12 }}>
        {lines.map((line, i) => (
          <Text key={i}>{line === '' ? ' ' : line}</Text>
        ))}
        {shown?.cacheUri && (
          <View style={{ marginTop: 12 }}>
            <Text>— sample: {shown.cacheName} ({shownW}×{shownH}) —</Text>
            <Image
              source={{ uri: shown.cacheUri }}
              style={{ width: 320, height: Math.round((320 * shownH) / shownW) }}
            />
          </View>
        )}
        <View style={{ marginTop: 24 }}>
          <Text>← back: </Text>
          <Link href="/">gallery</Link>
        </View>
      </View>
    </ScrollView>
  );
}
