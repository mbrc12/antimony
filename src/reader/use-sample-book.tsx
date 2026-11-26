/**
 * Loads the bundled sample book (Alice) end to end for the READER path:
 * asset → bytes → unzip → BookMeta → raw image extraction (no rasterizer —
 * the reading WebView renders SVG natively).
 */
import { useEffect, useState } from 'react';
import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import { unzipSync } from 'fflate';
import { parseEpub } from '@/epub';
import type { BookMeta } from '@/epub/types';
import { extractImages, type RawImageReport } from '@/images/import';

export type SampleBookPhase =
  | { status: 'loading'; note: string }
  | { status: 'error'; message: string }
  | {
      status: 'ready';
      meta: BookMeta;
      images: RawImageReport;
      /** unzipped epub entries — chapter rendering reuses them */
      files: Record<string, Uint8Array>;
    };

export function useSampleBook(): { phase: SampleBookPhase } {
  const [phase, setPhase] = useState<SampleBookPhase>({
    status: 'loading',
    note: 'loading book…',
  });

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const asset = Asset.fromModule(
          require('../../sample_books/alice-in-wonderland.epub') as number,
        );
        await asset.downloadAsync();
        if (!asset.localUri) throw new Error('asset has no localUri after downloadAsync');
        const zipBytes = new Uint8Array(await new File(asset.localUri).arrayBuffer());

        setPhase({ status: 'loading', note: 'parsing…' });
        const meta = parseEpub(zipBytes);
        const files = unzipSync(zipBytes);

        setPhase({ status: 'loading', note: 'extracting images…' });
        const images = await extractImages({ files, meta });

        if (!cancelled) setPhase({ status: 'ready', meta, images, files });
      } catch (e) {
        if (!cancelled) {
          setPhase({
            status: 'error',
            message: e instanceof Error ? e.message : String(e),
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  return { phase };
}
