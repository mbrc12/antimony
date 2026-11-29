import { useCallback, useEffect, useRef, useState } from 'react';
import type { BookMeta } from '@/epub/types';
import type { ReadEntry } from './content';
import { ImageBatchDelivery, type ImageBatchEntry } from './image-batch';

export type ImageDeliveryMessage =
  | { type: 'imagesApplied'; batchId: string; paths: string[] }
  | { type: 'imagesFailed'; batchId: string; paths: string[]; error: string };

export interface UseImageDeliveryArgs {
  meta: BookMeta;
  imageChapters: Map<string, Set<number>>;
  readImage: ReadEntry;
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
  onVisibleImages(paths: string[]): void;
} {
  const argsRef = useRef(args);
  argsRef.current = args;
  const deliveryRef = useRef(new ImageBatchDelivery());
  const documentIdRef = useRef<string | null>(null);
  const batchSequenceRef = useRef(0);
  const activeRef = useRef<{ id: string; entries: ImageBatchEntry[] } | null>(null);
  const visibleQueueRef = useRef<string[]>([]);
  const [imageBatch, setImageBatch] = useState<ImageDeliveryBatch>();
  const [completedChapter, setCompletedChapter] = useState<number>();
  const [unavailablePaths, setUnavailablePaths] = useState<string[]>([]);

  const pump = useCallback(() => {
    if (!documentIdRef.current || activeRef.current) return;
    const current = argsRef.current;
    const visiblePaths = visibleQueueRef.current.filter((path) => !deliveryRef.current.isComplete(path));
    visibleQueueRef.current = visiblePaths;
    const result = deliveryRef.current.nextBatch({ ...current, priorityPaths: visiblePaths });
    const consumed = new Set([...result.entries.map(({ path }) => path), ...result.unavailablePaths]);
    visibleQueueRef.current = visiblePaths.filter((path) => !consumed.has(path));
    if (result.unavailablePaths.length) {
      setUnavailablePaths((paths) => [...new Set([...paths, ...result.unavailablePaths])]);
    }
    const chapter = current.chapters[0];
    setCompletedChapter(deliveryRef.current.isChapterComplete(current.imageChapters, chapter) ? chapter : undefined);
    if (!result.entries.length) {
      setImageBatch(undefined);
      return;
    }
    const batch = {
      id: `${documentIdRef.current}:${++batchSequenceRef.current}`,
      entries: result.entries,
    };
    activeRef.current = batch;
    setImageBatch(batch);
  }, []);

  const onDocumentReady = useCallback((documentId: string) => {
    if (documentIdRef.current === documentId) return;
    documentIdRef.current = documentId;
    deliveryRef.current.resetForDocument();
    activeRef.current = null;
    visibleQueueRef.current = [];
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

  const onVisibleImages = useCallback((paths: string[]) => {
    const queued = new Set(visibleQueueRef.current);
    const activePaths = new Set(activeRef.current?.entries.map(({ path }) => path) ?? []);
    for (const path of paths) {
      if (!deliveryRef.current.isComplete(path) && !activePaths.has(path)) queued.add(path);
    }
    visibleQueueRef.current = [...queued];
    pump();
  }, [pump]);

  // When the visible neighborhood changes, continue delivery from its pending
  // paths once any in-flight batch has been acknowledged.
  useEffect(() => {
    pump();
  }, [args.meta, args.imageChapters, args.readImage, args.chapters, args.cap, pump]);

  return {
    imageBatch,
    currentChapterReady: completedChapter === args.chapters[0],
    unavailablePaths,
    onDocumentReady,
    onImagesMessage,
    onVisibleImages,
  };
}
