import { beforeEach, describe, expect, it } from 'vitest';
import { presenceLabel } from './chatUtils';
import { useChatStore } from '../../store/useChatStore';
import type { ChatGroup } from '../../services/http/chatApi';

const group = (over: Partial<ChatGroup>): ChatGroup =>
  ({ id: 'g', name: 'G', members: [], joined_at: {}, created_by: 'u', subfolder: null, last_message: null, unread_count: 0, can_manage: false, can_invite: false, can_pin: false, pinned_ids: [], created_at: '2026-01-01T00:00:00Z', ...over }) as ChatGroup;

describe('chat presence and pinned chats', () => {
  beforeEach(() => useChatStore.getState().reset());

  it('says online, or when someone was last seen', () => {
    expect(presenceLabel({ online: true, last_seen: null })).toBe('Online');
    expect(presenceLabel(undefined)).toBe('');
    expect(presenceLabel({ online: false, last_seen: null })).toBe('');
    expect(presenceLabel({ online: false, last_seen: new Date().toISOString() })).toMatch(/^last seen today at /);
    expect(presenceLabel({ online: false, last_seen: new Date(Date.now() - 86_400_000).toISOString() })).toMatch(/^last seen yesterday at /);
  });

  it('keeps pinned chats on top whatever their activity', () => {
    const { upsertGroup } = useChatStore.getState();
    upsertGroup(group({ id: 'old', pinned: true, last_message: { preview: 'x', sender: null, at: '2026-01-02T00:00:00Z', mine: false } }));
    upsertGroup(group({ id: 'new', last_message: { preview: 'y', sender: null, at: '2026-06-01T00:00:00Z', mine: false } }));
    expect(useChatStore.getState().groups.map((g) => g.id)).toEqual(['old', 'new']);
  });

  it('tracks who is online and what is starred', () => {
    const s = useChatStore.getState();
    s.setPresence('u1', true, null);
    s.setPresence('u1', false, '2026-11-27T10:00:00Z');
    expect(useChatStore.getState().presence.u1).toEqual({ online: false, last_seen: '2026-11-27T10:00:00Z' });
    s.setStarred('m1', true);
    expect(useChatStore.getState().starred.m1).toBe(true);
    s.setStarred('m1', false);
    expect(useChatStore.getState().starred.m1).toBeUndefined();
  });
});
