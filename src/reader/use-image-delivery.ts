import { useCallback, useEffect, useRef, useState } from 'react';
import type { BookMeta } from '@/epub/types';
import type { ReadEntry } from './content';
import { ImageBatchDelivery, type ImageBatchEntry } from './image-batch';
import { prepareNextImageChapter } from './chapter-image-scheduler';

export type ImageDeliveryMessage =
  | { type: 'imagesApplied'; batchId: string; paths: string[] }
  | { type: 'imagesFailed'; batchId: string; paths: string[]; error: string };

export interface UseImageDeliveryArgs {
  meta: BookMeta;
  imageChapters: Map<string, Set<number>>;
  readImage: ReadEntry;
  prepareChapterImages(chapters: readonly number[], imageChapters: ReadonlyMap<string, ReadonlySet<number>>, shouldContinue?: () => boolean): Promise<void>;
  chapters: number[];
  cap?: number;
}

export interface ImageDeliveryBatch {
  id: string;
  entries: ImageBatchEntry[];
}

/**
 * Produces sequential bounded batches for one WebView document. Call
 * onDocumentReady with ReaderHtml's ready message documentId, and pass the
 * returned imageBatch and onImagesMessage callback to ReaderHtml.
 */
export function useImageDelivery(args: UseImageDeliveryArgs): {
  imageBatch: ImageDeliveryBatch | undefined;
  currentChapterReady: boolean;
  unavailablePaths: string[];
  onDocumentReady(documentId: string): void;
  onImagesMessage(message: ImageDeliveryMessage): void;
} {
  const argsRef = useRef(args);
  argsRef.current = args;
  const deliveryRef = useRef(new ImageBatchDelivery());
  const documentIdRef = useRef<string | null>(null);
  const batchSequenceRef = useRef(0);
  const activeRef = useRef<{ id: string; entries: ImageBatchEntry[] } | null>(null);
  const preparingRef = useRef(false);
  const priorityGenerationRef = useRef(0);
  const priorChaptersRef = useRef<number[]>(args.chapters);
  if (priorChaptersRef.current.length !== args.chapters.length || priorChaptersRef.current.some((chapter, index) => chapter !== args.chapters[index])) {
    priorChaptersRef.current = args.chapters;
    priorityGenerationRef.current++;
  }
  const [imageBatch, setImageBatch] = useState<ImageDeliveryBatch>();
  const [completedChapter, setCompletedChapter] = useState<number>();
  const [unavailablePaths, setUnavailablePaths] = useState<string[]>([]);

  const pump = useCallback(() => {
    if (!documentIdRef.current || activeRef.current || preparingRef.current) return;
    const documentId = documentIdRef.current;
    preparingRef.current = true;
    const current = argsRef.current;
    const priorityGeneration = priorityGenerationRef.current;
    setCompletedChapter(deliveryRef.current.isChapterComplete(current.imageChapters, current.chapters[0])
      ? current.chapters[0] : undefined);
    const finish = (chapter: number | undefined) => {
      preparingRef.current = false;
      if (documentIdRef.current !== documentId) {
        pump();
        return;
      }
      if (activeRef.current) return;
      const latest = argsRef.current;
      const latestChapter = latest.chapters.find((index) => !deliveryRef.current.isChapterComplete(latest.imageChapters, index));
      if (latestChapter !== chapter) {
        pump();
        return;
      }
      if (chapter === undefined) {
        setCompletedChapter(latest.chapters[0]);
        setImageBatch(undefined);
        return;
      }
      const result = deliveryRef.current.nextBatch({ ...latest, chapters: [chapter] });
      if (result.unavailablePaths.length) {
        setUnavailablePaths((paths) => [...new Set([...paths, ...result.unavailablePaths])]);
      }
      setCompletedChapter(deliveryRef.current.isChapterComplete(latest.imageChapters, latest.chapters[0]) ? latest.chapters[0] : undefined);
      if (!result.entries.length) {
        setImageBatch(undefined);
        pump();
        return;
      }
      const batch = { id: `${documentId}:${++batchSequenceRef.current}`, entries: result.entries };
      activeRef.current = batch;
      setImageBatch(batch);
    };
    void prepareNextImageChapter({
      chapters: current.chapters,
      imageChapters: current.imageChapters,
      delivery: deliveryRef.current,
      prepareChapterImages: current.prepareChapterImages,
      shouldContinue: () => documentIdRef.current === documentId && priorityGenerationRef.current === priorityGeneration,
    }).then(finish).catch((error: unknown) => {
      console.warn(`Chapter image preparation failed: ${error instanceof Error ? error.message : String(error)}`);
      const fallbackChapter = current.chapters.find((index) => !deliveryRef.current.isChapterComplete(current.imageChapters, index));
      finish(fallbackChapter);
    });
  }, []);

  const onDocumentReady = useCallback((documentId: string) => {
    if (documentIdRef.current === documentId) return;
    documentIdRef.current = documentId;
    priorityGenerationRef.current++;
    deliveryRef.current.resetForDocument();
    activeRef.current = null;
    setUnavailablePaths([]);
    batchSequenceRef.current = 0;
    setImageBatch(undefined);
    pump();
  }, [pump]);

  const onImagesMessage = useCallback((message: ImageDeliveryMessage) => {
    const active = activeRef.current;
    if (!active || message.batchId !== active.id) return;
    const expected = new Set(active.entries.map(({ path }) => path));
    const acknowledged = new Set(message.paths);
    if (expected.size !== acknowledged.size || [...expected].some((path) => !acknowledged.has(path))) return;

    if (message.type === 'imagesApplied') deliveryRef.current.markDelivered(active.entries);
    else {
      deliveryRef.current.markUnavailable(message.paths);
      setUnavailablePaths((paths) => [...new Set([...paths, ...message.paths])]);
    }
    activeRef.current = null;
    setImageBatch(undefined);
    pump();
  }, [pump]);

  // When the chapter neighborhood changes, continue delivery from its pending
  // paths once any in-flight batch has been acknowledged.
  useEffect(() => {
    pump();
  }, [args.meta, args.imageChapters, args.readImage, args.prepareChapterImages, args.chapters, args.cap, pump]);

  return {
    imageBatch,
    currentChapterReady: completedChapter === args.chapters[0],
    unavailablePaths,
    onDocumentReady,
    onImagesMessage,
  };
}
