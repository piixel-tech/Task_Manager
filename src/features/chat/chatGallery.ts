import { chatApi, type GalleryItem } from '../../services/http/chatApi';
import { assetApi, type Asset } from '../../services/http/taskApi';
import { usePreviewStore } from '../../store/usePreviewStore';
import { toast } from '../../store/useToastStore';

/** Photos and videos are viewed as one gallery of everything the chat has (swipe, zoom, download in the shared viewer). */
export const isMedia = (file: Pick<Asset, 'mime'>): boolean => file.mime.startsWith('image/') || file.mime.startsWith('video/');

/** Open the chat's gallery on `fileId`. If the list can't be loaded, that one file still opens by itself. */
export async function openChatGallery(groupId: string, file: Asset): Promise<void> {
  try {
    const items: GalleryItem[] = await chatApi.gallery(groupId);
    const files = items.map((i) => i.file);
    const at = files.findIndex((f) => f.id === file.id);
    if (at < 0) return void (await assetApi.open(file));
    usePreviewStore.getState().show(files, at);
  } catch (err) {
    try {
      await assetApi.open(file);
    } catch {
      toast.error('Could not open the file', err instanceof Error ? err.message : undefined);
    }
  }
}
