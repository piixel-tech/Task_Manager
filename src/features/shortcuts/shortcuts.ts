import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { create } from 'zustand';
import { useAuthStore } from '../../store/authStore';
import { basePath } from '../settings/settingsMenu';

export interface Shortcut {
  keys: string[];
  label: string;
}

/** Where "g" then a letter goes: [letter, route, name]. A client has their own pages. */
const TEAM_GO: [string, string, string][] = [
  ['h', 'dashboard', 'Home'],
  ['i', 'activity', 'Inbox'],
  ['c', 'chat', 'Chats'],
  ['t', 'tasks', 'Tasks'],
  ['p', 'projects', 'Projects'],
  ['k', 'calendar', 'Calendar'],
  ['o', 'office', 'Office board'],
  ['s', 'settings', 'Settings']
];

const CLIENT_GO: [string, string, string][] = [
  ['h', 'home', 'Overview'],
  ['i', 'activity', 'Inbox'],
  ['c', 'chats', 'Chats'],
  ['a', 'approvals', 'Approvals'],
  ['p', 'projects', 'Folders'],
  ['w', 'work', 'Work'],
  ['k', 'calendar', 'Calendar'],
  ['s', 'settings', 'Settings']
];

const goFor = (role: string | undefined) => (role === 'client' ? CLIENT_GO : TEAM_GO);

export const shortcutsFor = (role: string | undefined): Shortcut[] => [
  { keys: ['Ctrl', 'K'], label: 'Search and jump to anything' },
  { keys: ['?'], label: 'Show these shortcuts' },
  ...goFor(role).map(([key, , name]) => ({ keys: ['g', key], label: `Go to ${name}` })),
  { keys: ['Enter'], label: 'Send a chat message (Shift+Enter for a new line)' },
  { keys: ['Esc'], label: 'Close a dialog or menu' }
];

interface ShortcutsStore {
  open: boolean;
  setOpen: (open: boolean) => void;
}

export const useShortcutsStore = create<ShortcutsStore>((set) => ({ open: false, setOpen: (open) => set({ open }) }));

const CHORD_MS = 1200;

const typingIn = (el: EventTarget | null) => {
  const node = el as HTMLElement | null;
  return !!node && (node.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(node.tagName));
};

/** "?" opens the shortcut list; "g" then a letter jumps somewhere. Ignored while typing in a field. */
export function useShortcuts(): void {
  const navigate = useNavigate();
  const role = useAuthStore((s) => s.user?.role);

  useEffect(() => {
    if (!role) return;
    const prefix = basePath(role);
    let armed = 0; // when "g" was pressed
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || typingIn(e.target)) return;
      if (e.key === '?') {
        e.preventDefault();
        useShortcutsStore.getState().setOpen(true);
        return;
      }
      if (e.key === 'g') {
        armed = Date.now();
        return;
      }
      const target = goFor(role).find(([key]) => key === e.key)?.[1];
      if (target && Date.now() - armed < CHORD_MS) {
        armed = 0;
        e.preventDefault();
        navigate(`${prefix}/${target}`);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [navigate, role]);
}
