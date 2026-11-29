import { useCallback } from 'react';
import { router, Stack, useFocusEffect } from 'expo-router';
import {
  LibraryHome,
  type AIProfileInput,
  type AIProfileProtocol,
  type LibraryHomeBook,
} from '@/components/library-home';
import type { AiProtocol } from '@/ai/profiles';
import { errorDetail, useErrorDialog } from '@/components/error-dialog';
import { useLibrary } from '@/store/library-store';
import { useAppSettings } from '@/store/settings-store';
import { useAi } from '@/store/ai-store';

const toProviderProtocol = (protocol: AIProfileProtocol): AiProtocol => {
  if (protocol === 'openai-responses') return 'responses';
  if (protocol === 'openai-chat-completions') return 'chat-completions';
  return 'anthropic-messages';
};

const toUiProtocol = (protocol: AiProtocol): AIProfileProtocol => {
  if (protocol === 'responses') return 'openai-responses';
  if (protocol === 'chat-completions') return 'openai-chat-completions';
  return 'anthropic-messages';
};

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
  const aiProfiles = useAi((state) => state.aiProfiles);

  const addAiProfile = useCallback(async (input: AIProfileInput) => {
    await useAi
      .getState()
      .saveAiProfile({ ...input, protocol: input.protocol ? toProviderProtocol(input.protocol) : undefined });
  }, []);

  const editAiProfile = useCallback(async (id: string, input: AIProfileInput) => {
    await useAi
      .getState()
      .saveAiProfile(
        { ...input, protocol: input.protocol ? toProviderProtocol(input.protocol) : undefined },
        id,
      );
  }, []);

  const fetchAiModels = useCallback(async (id: string) => {
    const models = await useAi.getState().fetchAiModels(id);
    return models.map((model) => ({ id: model }));
  }, []);

  const selectAiProfile = useCallback(async (id: string) => {
    useAi.getState().selectAiProfile(id);
  }, []);
  const removeAiProfile = useCallback(async (id: string) => {
    await useAi.getState().removeAiProfile(id);
  }, []);
  const selectAiModel = useCallback(async (id: string, model: string) => {
    useAi.getState().selectAiModel(id, model);
  }, []);

  const reload = useCallback(async () => {
    const error = await refresh();
    if (error)
      showError({
        title: 'Could not load the library',
        message: `Try reopening the app.\n\n${errorDetail(error)}`,
      });
  }, [refresh, showError]);

  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );

  const addBook = async () => {
    const error = await add();
    if (error)
      showError({
        title: 'Could not add the book',
        message: `Choose a readable EPUB file and try again.\n\n${errorDetail(error)}`,
      });
  };

  const deleteBooks = async (ids: string[]): Promise<boolean> => {
    const error = await remove(ids);
    if (error)
      showError({ title: 'Could not delete the book', message: `Try again.\n\n${errorDetail(error)}` });
    return !error;
  };

  const clearData = async (): Promise<boolean> => {
    const error = await clearReadingData();
    if (error)
      showError({ title: 'Could not clear reading data', message: `Try again.\n\n${errorDetail(error)}` });
    return !error;
  };

  const openBook = async (entry: LibraryHomeBook) => {
    const { book, error } = await open(entry.id);
    if (!book) {
      showError({
        title: 'Could not open the book',
        message: `Try opening it again.\n\n${errorDetail(error)}`,
      });
      return;
    }
    router.push({ pathname: '/reader', params: { id: book.id, uri: book.uri } });
  };

  return (
    <>
      <Stack.Screen options={{ gestureEnabled: false }} />
      <LibraryHome
        books={books.map((book) => ({
          id: book.id,
          title: book.title,
          author: book.authors.join(', '),
          cover: book.cover,
          percent: book.percent,
        }))}
        appMode={mode}
        onAppModeChange={setMode}
        disableAI={disableAi}
        onDisableAIChange={setDisableAi}
        onAddBook={() => {
          void addBook();
        }}
        onOpenBook={(book) => {
          void openBook(book);
        }}
        onDeleteBooks={deleteBooks}
        onClearReadingData={clearData}
        aiProfiles={aiProfiles.profiles.map((profile) => ({
          ...profile,
          provider: profile.template,
          protocol: toUiProtocol(profile.protocol),
        }))}
        activeAIProfileId={aiProfiles.selectedId ?? undefined}
        onAddAIProfile={addAiProfile}
        onEditAIProfile={editAiProfile}
        onRemoveAIProfile={removeAiProfile}
        onSelectAIProfile={selectAiProfile}
        onFetchAIModels={fetchAiModels}
        onSelectAIModel={selectAiModel}
        loading={loading}
      />
    </>
  );
}
