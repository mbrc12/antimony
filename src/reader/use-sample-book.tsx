/** Loads the bundled sample EPUB and its parsed metadata. */
import { useEffect, useState } from 'react';
import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import { unzipSync } from 'fflate';
import { parseEpubFiles } from '@/epub';
import type { BookMeta } from '@/epub/types';

export type SampleBookPhase =
  | { status: 'loading'; note: string }
  | { status: 'error'; message: string }
  | {
      status: 'ready';
      meta: BookMeta;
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

        if (cancelled) return;
        setPhase({ status: 'loading', note: 'parsing…' });
        const files = unzipSync(zipBytes);
        const meta = parseEpubFiles(files, zipBytes.byteLength);

        setPhase({ status: 'ready', meta, files });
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
