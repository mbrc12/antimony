import { useCallback, useState } from 'react';
import { router, Stack, useFocusEffect } from 'expo-router';
import { LibraryHome, type LibraryHomeBook } from '@/components/library-home';
import { listImportedBooks, markBookOpened, pickAndImportEpub, type LibraryBook } from '@/library';
import { useAppSettings } from '@/theme/app-settings';

export default function Home() {
  const { mode, disableAi, setMode, setDisableAi } = useAppSettings();
  const [books, setBooks] = useState<LibraryBook[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setBooks(await listImportedBooks());
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));

  const addBook = async () => {
    setLoading(true);
    try {
      await pickAndImportEpub();
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setLoading(false);
    }
  };

  const openBook = async (entry: LibraryHomeBook) => {
    try {
      const book = await markBookOpened(entry.id);
      router.push({ pathname: '/reader', params: { id: book.id, uri: book.uri } });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  return <>
    <Stack.Screen options={{ gestureEnabled: false }} />
    <LibraryHome
    books={books.map((book) => ({ id: book.id, title: book.title, author: book.authors.join(', '), cover: book.cover, percent: book.percent }))}
    appMode={mode}
    onAppModeChange={setMode}
    disableAI={disableAi}
    onDisableAIChange={setDisableAi}
    onAddBook={() => { void addBook(); }}
    onOpenBook={(book) => { void openBook(book); }}
    loading={loading}
    error={error}
  />
  </>;
}
