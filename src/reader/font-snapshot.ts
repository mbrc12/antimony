export interface ReaderFontSnapshot {
  id: string;
  value: { stack: string; faces: string };
}

/** Resolve the selected web font before constructing a replacement document. */
export async function prepareDocumentFont<T>(
  id: string,
  load: () => Promise<ReaderFontSnapshot['value']>,
  build: (font: ReaderFontSnapshot) => T | null,
): Promise<T | null> {
  const value = await load();
  return build({ id, value });
}
