import { useCallback } from 'react';
import { router, Stack, useFocusEffect } from 'expo-router';
import { LibraryHome, type LibraryHomeBook } from '@/components/library-home';
import { errorDetail, useErrorDialog } from '@/components/error-dialog';
import { useLibrary } from '@/store/library-store';
import { useAppSettings } from '@/store/settings-store';

export default function Home() {
  const { mode, disableAi, setMode, setDisableAi } = useAppSettings();
  const showError = useErrorDialog();
  const books = useLibrary((state) => state.books);
  const loading = useLibrary((state) => state.loading);
  const refresh = useLibrary((state) => state.refresh);
  const add = useLibrary((state) => state.add);
  const remove = useLibrary((state) => state.remove);
  const clearReadingData = useLibrary((state) => state.clearReadingData);
  const open = useLibrary((state) => state.open);

  const reload = useCallback(async () => {
    const error = await refresh();
    if (error) showError({ title: 'Could not load the library', message: `Try reopening the app.\n\n${errorDetail(error)}` });
  }, [refresh, showError]);

  useFocusEffect(useCallback(() => { void reload(); }, [reload]));

  const addBook = async () => {
    const error = await add();
    if (error) showError({ title: 'Could not add the book', message: `Choose a readable EPUB file and try again.\n\n${errorDetail(error)}` });
  };

  const deleteBooks = async (ids: string[]): Promise<boolean> => {
    const error = await remove(ids);
    if (error) showError({ title: 'Could not delete the book', message: `Try again.\n\n${errorDetail(error)}` });
    return !error;
  };

  const clearData = async (): Promise<boolean> => {
    const error = await clearReadingData();
    if (error) showError({ title: 'Could not clear reading data', message: `Try again.\n\n${errorDetail(error)}` });
    return !error;
  };

  const openBook = async (entry: LibraryHomeBook) => {
    const { book, error } = await open(entry.id);
    if (!book) {
      showError({ title: 'Could not open the book', message: `Try opening it again.\n\n${errorDetail(error)}` });
      return;
    }
    router.push({ pathname: '/reader', params: { id: book.id, uri: book.uri } });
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
      onClearReadingData={clearData}
      loading={loading}
    />
  </>;
}
