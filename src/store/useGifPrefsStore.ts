import { create } from 'zustand';
import { chatApi, type GifEntry, type GifLists } from '../services/http/chatApi';
import { socket } from '../services/socket';
import { toast } from './useToastStore';

interface GifPrefsStore extends GifLists {
  loaded: boolean;
  load: () => Promise<void>;
  /** Star or un-star a sticker / GIF. */
  toggle: (entry: GifEntry) => Promise<void>;
  isFavourite: (kind: GifEntry['kind'], id: string) => boolean;
}

/** My recent and favourite stickers / GIFs. They live on the account, so another device's change arrives over the socket. */
export const useGifPrefsStore = create<GifPrefsStore>((set, get) => ({
  recent: [],
  favourites: [],
  loaded: false,
  load: async () => {
    try {
      set({ ...(await chatApi.gifLists()), loaded: true });
    } catch {
      /* the picker still works without them */
    }
  },
  toggle: async (entry) => {
    const was = get().isFavourite(entry.kind, entry.id);
    try {
      set({ ...(await (was ? chatApi.removeGifFavourite(entry.kind, entry.id) : chatApi.addGifFavourite(entry))), loaded: true });
    } catch (err) {
      toast.error('Could not update your favourites', err instanceof Error ? err.message : undefined);
    }
  },
  isFavourite: (kind, id) => get().favourites.some((f) => f.kind === kind && f.id === id)
}));

socket.on('chat:gifs', () => void useGifPrefsStore.getState().load());
