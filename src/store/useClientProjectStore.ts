import { create } from 'zustand';
import { portalApi, type PortalProject } from '../services/http/portalApi';
import { socket } from '../services/socket';

const KEY = 'tm-client-project';

const remembered = (): string => {
  try {
    return localStorage.getItem(KEY) ?? '';
  } catch {
    return '';
  }
};

const remember = (id: string) => {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* per-viewer convenience only */
  }
};

/** What decides whether open screens must load again: which projects and subfolders there are. */
const shape = (projects: PortalProject[]) => projects.map((p) => `${p.id}:${p.subfolders.map((s) => s.id).join(',')}`).join('|');

interface ClientProjectState {
  /** null until the first answer. */
  projects: PortalProject[] | null;
  /** The project the switcher shows. */
  selectedId: string;
  /** Goes up when the client's access changed while they were looking. */
  version: number;
  error: string | null;
  load: () => Promise<void>;
  select: (id: string) => void;
  reset: () => void;
}

export const useClientProjectStore = create<ClientProjectState>((set, get) => ({
  projects: null,
  selectedId: remembered(),
  version: 0,
  error: null,

  load: async () => {
    try {
      const projects = await portalApi.projects();
      const before = get().projects;
      const wanted = get().selectedId;
      const selectedId = projects.some((p) => p.id === wanted) ? wanted : (projects[0]?.id ?? '');
      const changed = before !== null && shape(before) !== shape(projects);
      set((s) => ({ projects, selectedId, error: null, version: changed ? s.version + 1 : s.version }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Could not load your projects' });
    }
  },

  select: (id) => {
    remember(id);
    set({ selectedId: id });
  },

  reset: () => set({ projects: null, error: null })
}));

/** Keeps the client's projects current: loaded on arrival, and again whenever the team changes what they can see. */
export const watchClientProjects = (): (() => void) => {
  const load = () => void useClientProjectStore.getState().load();
  load();
  const offs = ['client:access', 'socket:reconnected'].map((e) => socket.on(e, load));
  return () => {
    offs.forEach((off) => off());
    useClientProjectStore.getState().reset();
  };
};

export const useSelectedClientProject = (): PortalProject | null => useClientProjectStore((s) => s.projects?.find((p) => p.id === s.selectedId) ?? null);
