import axios from 'axios';
import { api, API_URL, getErrorMessage } from '../api';
import { runJob } from '../jobs';
import type { UserBrief } from './projectApi';

export type AssetGroup = 'video' | 'image' | 'audio' | 'document' | 'archive' | 'design' | 'link' | 'other';

/** One item in an Assets Dump: raw material that may be needed later. */
export interface DumpAsset {
  id: string;
  project_id: string;
  subfolder_id: string;
  subfolder_name: string;
  name: string;
  /** Where the bytes are: the uploader's Google Drive, the app's persistent storage, or nowhere (a link). */
  source: 'drive' | 'storage' | 'link';
  group: AssetGroup;
  mime: string;
  size: number;
  tags: string[];
  note: string;
  /** The folder it came from when a whole folder was dropped ("Shoot/Day 1"). */
  folder: string;
  url: string | null;
  uploaded_by: UserBrief | null;
  created_at: string;
  /** The uploader, a head of the subfolder or an admin. */
  can_delete: boolean;
  /** A short-lived address that opens the file (add the API base); null for a link. */
  file_url: string | null;
  previewable: boolean;
}

export interface AssetsPage {
  items: DumpAsset[];
  /** Matching the search and filters. */
  total: number;
  /** Everything in this place. */
  count: number;
  used_bytes: number;
  tags: string[];
  uploaders: UserBrief[];
  can_add: boolean;
  /** New files go to Google Drive (otherwise to the app's own storage). */
  drive: boolean;
}

export interface AssetQuery {
  subfolder_id?: string;
  project_id?: string;
  q?: string;
  type?: string;
  tag?: string;
  uploader?: string;
  sort?: 'new' | 'old' | 'name' | 'size';
  limit?: number;
  skip?: number;
}

export interface DumpFile {
  file: File;
  /** The folder it sits in when a whole folder was dropped, without the file name. */
  folder: string;
}

async function call<T>(fn: () => Promise<{ data: T }>, fallback: string): Promise<T> {
  try {
    return (await fn()).data;
  } catch (err) {
    throw new Error(getErrorMessage(err, fallback));
  }
}

/** The full address of a file or thumbnail the API gave as a path. */
export const assetUrl = (path: string | null): string => (path ? `${API_URL}${path}` : '');

export const assetApi = {
  list: (query: AssetQuery) => call<AssetsPage>(() => api.get('/assets', { params: query }), 'Could not load the Assets Dump'),
  addLink: (input: { subfolder_id: string; url: string; name?: string; tags?: string[]; note?: string }) =>
    call<DumpAsset>(() => api.post('/assets/links', input), 'Could not add the link'),
  edit: (id: string, input: { name?: string; tags?: string[]; note?: string }) => call<DumpAsset>(() => api.patch(`/assets/${id}`, input), 'Could not save the changes'),
  remove: (id: string) => call<void>(() => api.delete(`/assets/${id}`), 'Could not delete it'),

  /**
   * Upload files (or a whole dropped folder) in pieces: each file is sent 8 MB at a time, with a progress card that can pause, resume
   * and cancel. A piece that fails is asked about again and the file carries on from where the server has it. Returns the saved items.
   */
  upload: async (files: DumpFile[], subfolderId: string, meta: { tags?: string[]; note?: string } = {}): Promise<DumpAsset[]> => {
    const saved: DumpAsset[] = [];
    const ids: (string | undefined)[] = [];
    const chunk: number[] = [];
    try {
      await runJob({
        title: files.length === 1 ? `Uploading ${files[0].file.name}` : `Uploading ${files.length} files`,
        items: files.map((f) => ({ name: f.file.name, size: f.file.size })),
        pausable: true,
        run: async (ctl) => {
          for (let i = 0; i < files.length; i++) {
            const { file, folder } = files[i];
            if (saved.some((s) => s.name === file.name && s.size === file.size && s.folder === folder.replace(/^\/+|\/+$/g, ''))) continue; // done before a retry
            if (!ids[i]) {
              await ctl.checkpoint();
              try {
                const { data } = await api.post<{ upload_id: string; chunk_size: number }>('/assets/uploads', {
                  subfolder_id: subfolderId, name: file.name, size: file.size, mime: file.type, folder, tags: meta.tags ?? [], note: meta.note ?? ''
                }, { signal: ctl.signal });
                ids[i] = data.upload_id;
                chunk[i] = data.chunk_size;
              } catch (err) {
                if (ctl.interrupted(err)) {
                  i--;
                  continue;
                }
                throw new Error(getErrorMessage(err, `Could not start uploading ${file.name}`));
              }
            }
            let offset = 0;
            try {
              offset = (await api.get<{ received: number }>(`/assets/uploads/${ids[i]}`)).data.received;
            } catch {
              offset = 0;
            }
            while (offset < file.size) {
              await ctl.checkpoint();
              const piece = file.slice(offset, offset + chunk[i]);
              try {
                const { data } = await api.put<{ received: number; done: boolean; asset?: DumpAsset }>(`/assets/uploads/${ids[i]}`, piece, {
                  params: { offset },
                  headers: { 'Content-Type': 'application/octet-stream' },
                  signal: ctl.signal,
                  onUploadProgress: (e) => ctl.progress(i, offset + e.loaded)
                });
                offset = data.received;
                if (data.done && data.asset) saved.push(data.asset);
              } catch (err) {
                if (ctl.interrupted(err)) {
                  offset = (await api.get<{ received: number }>(`/assets/uploads/${ids[i]}`).then((r) => r.data.received).catch(() => offset)); // paused: carry on from what arrived
                  continue;
                }
                if (axios.isAxiosError(err) && !err.response) throw new Error(`Lost the connection while uploading ${file.name}. Retry to carry on.`);
                throw new Error(getErrorMessage(err, `Could not upload ${file.name}`));
              }
            }
            ctl.finish(i);
          }
        }
      });
    } catch (err) {
      // Cancelled or given up: the file that was part-way is dropped on the server.
      await Promise.all(ids.map((id, i) => (id && !saved.some((s) => s.name === files[i].file.name && s.size === files[i].file.size) ? api.delete(`/assets/uploads/${id}`).catch(() => undefined) : undefined)));
      throw err;
    }
    return saved;
  }
};

/** What a drop (or a folder picker) held: every file with the folder it was in. Folders are walked all the way down. */
export async function collectDropped(items: DataTransferItemList | null, fallback: FileList | null): Promise<DumpFile[]> {
  const out: DumpFile[] = [];
  type Entry = { isFile: boolean; isDirectory: boolean; name: string; file?: (ok: (f: File) => void, no: (e: unknown) => void) => void; createReader?: () => { readEntries: (ok: (e: Entry[]) => void, no: (e: unknown) => void) => void } };
  const readAll = (dir: Entry): Promise<Entry[]> =>
    new Promise((resolve) => {
      const reader = dir.createReader!();
      const all: Entry[] = [];
      const next = () =>
        reader.readEntries(
          (batch) => {
            if (batch.length === 0) resolve(all);
            else {
              all.push(...batch);
              next();
            }
          },
          () => resolve(all)
        );
      next();
    });
  const walk = async (entry: Entry, path: string): Promise<void> => {
    if (entry.isFile && entry.file) {
      const file = await new Promise<File | null>((ok) => entry.file!(ok, () => ok(null)));
      if (file) out.push({ file, folder: path });
    } else if (entry.isDirectory) {
      for (const child of await readAll(entry)) await walk(child, path ? `${path}/${entry.name}` : entry.name);
    }
  };
  if (items && items.length > 0 && typeof items[0].webkitGetAsEntry === 'function') {
    const entries = Array.from(items).map((i) => i.webkitGetAsEntry() as unknown as Entry | null).filter((e): e is Entry => !!e);
    for (const e of entries) await walk(e, '');
    return out;
  }
  // A folder picked with the folder button (or a browser without entries): the path is on each file.
  for (const file of Array.from(fallback ?? [])) {
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath ?? '';
    out.push({ file, folder: rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '' });
  }
  return out;
}
