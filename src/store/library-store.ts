/**
 * The imported-book library.
 *
 * Zustand holds the list and its load state; the storage layer stays in
 * `src/library` and is only called from these actions.
 */
import { create } from 'zustand';
import {
  clearAllReadingData,
  deleteImportedBook,
  listImportedBooks,
  markBookOpened,
  pickAndImportEpub,
  type LibraryBook,
} from '@/library';

interface LibraryState {
  books: LibraryBook[];
  loading: boolean;
  /** Reloads from storage. Returns an error instead of throwing. */
  refresh: () => Promise<unknown | null>;
  /** Imports a picked file and reloads. Returns an error instead of throwing. */
  add: () => Promise<unknown | null>;
  /** Deletes the given IDs. Returns an error instead of throwing. */
  remove: (ids: string[]) => Promise<unknown | null>;
  /** Clears only saved positions and progress percentages, then refreshes displayed books. */
  clearReadingData: () => Promise<unknown | null>;
  /** Marks a book as most recently opened. */
  open: (id: string) => Promise<{ book?: LibraryBook; error?: unknown }>;
}

export const useLibrary = create<LibraryState>((set, get) => ({
  books: [],
  loading: true,

  async refresh() {
    try {
      const books = await listImportedBooks();
      set({ books });
      return null;
    } catch (error) {
      return error;
    } finally {
      set({ loading: false });
    }
  },

  async add() {
    set({ loading: true });
    try {
      await pickAndImportEpub();
      return await get().refresh();
    } catch (error) {
      set({ loading: false });
      return error;
    }
  },

  async remove(ids) {
    try {
      for (const id of ids) {
        await deleteImportedBook(id);
      }
      return await get().refresh();
    } catch (error) {
      await get().refresh();
      return error;
    }
  },

  async clearReadingData() {
    try {
      await clearAllReadingData();
      return await get().refresh();
    } catch (error) {
      return error;
    }
  },

  async open(id) {
    try {
      return { book: await markBookOpened(id) };
    } catch (error) {
      return { error };
    }
  },
}));
