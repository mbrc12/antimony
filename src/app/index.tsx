import { useCallback, useState } from 'react';
import { router, Stack, useFocusEffect } from 'expo-router';
import { LibraryHome, type LibraryHomeBook } from '@/components/library-home';
import { errorDetail, useErrorDialog } from '@/components/error-dialog';
import { deleteImportedBook, listImportedBooks, markBookOpened, pickAndImportEpub, type LibraryBook } from '@/library';
import { useAppSettings } from '@/theme/app-settings';

export default function Home() {
  const { mode, disableAi, setMode, setDisableAi } = useAppSettings();
  const showError = useErrorDialog();
  const [books, setBooks] = useState<LibraryBook[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      setBooks(await listImportedBooks());
    } catch (cause) {
      showError({ title: 'Could not load the library', message: `Try reopening the app.\n\n${errorDetail(cause)}` });
    } finally {
      setLoading(false);
    }
  }, [showError]);

  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));

  const addBook = async () => {
    setLoading(true);
    try {
      await pickAndImportEpub();
      await refresh();
    } catch (cause) {
      showError({ title: 'Could not add the book', message: `Choose a readable EPUB file and try again.\n\n${errorDetail(cause)}` });
      setLoading(false);
    }
  };

  const deleteBooks = async (ids: string[]): Promise<boolean> => {
    try {
      for (const id of ids) await deleteImportedBook(id);
      await refresh();
      return true;
    } catch (cause) {
      await refresh();
      showError({ title: 'Could not delete the book', message: `Try again.\n\n${errorDetail(cause)}` });
      return false;
    }
  };

  const openBook = async (entry: LibraryHomeBook) => {
    try {
      const book = await markBookOpened(entry.id);
      router.push({ pathname: '/reader', params: { id: book.id, uri: book.uri } });
    } catch (cause) {
      showError({ title: 'Could not open the book', message: `Try opening it again.\n\n${errorDetail(cause)}` });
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
      onDeleteBooks={deleteBooks}
      loading={loading}
    />
  </>;
}
