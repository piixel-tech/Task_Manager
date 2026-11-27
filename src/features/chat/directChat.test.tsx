import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatApi, type ChatGroup } from '../../services/http/chatApi';
import { projectApi } from '../../services/http/projectApi';
import { useAuthStore } from '../../store/authStore';
import { NewGroupModal } from './components/NewGroupModal';

vi.mock('./components/useSubfolderOptions', () => ({ useSubfolderOptions: () => [] }));

const person = (id: string, name: string) => ({ id, name, role: 'employee', avatar_url: null, company_id: null });
const chat = { id: 'g1', name: 'Max Employee', direct: true } as unknown as ChatGroup;

beforeEach(() => {
  useAuthStore.setState({ user: { id: 'u1', role: 'employee', name: 'Mia' } as never });
  vi.spyOn(projectApi, 'directory').mockResolvedValue([person('u1', 'Mia Employee'), person('u2', 'Max Employee'), person('u3', 'Hana Employee')] as never);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('new chat dialog', () => {
  it('starts on one-to-one, lets you pick exactly one person, and opens the chat with them', async () => {
    const open = vi.spyOn(chatApi, 'openDirect').mockResolvedValue(chat);
    const onCreated = vi.fn();
    const onClose = vi.fn();
    render(<NewGroupModal isOpen onClose={onClose} onCreated={onCreated} />);
    const start = (await screen.findByRole('button', { name: 'Start chat' })) as HTMLButtonElement;
    expect(start.disabled).toBe(true); // nobody picked yet
    expect(screen.queryByText('Mia Employee')).toBeNull(); // not yourself
    fireEvent.click(await screen.findByRole('checkbox', { name: /Max Employee/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Hana Employee/ })); // a second pick replaces the first
    expect((screen.getByRole('checkbox', { name: /Max Employee/ }) as HTMLInputElement).checked).toBe(false);
    expect(start.disabled).toBe(false);
    fireEvent.click(start);
    await waitFor(() => expect(open).toHaveBeenCalledWith('u3'));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(chat));
    expect(onClose).toHaveBeenCalled();
  });

  it('keeps the group option: a name and people, as before', async () => {
    const make = vi.spyOn(chatApi, 'createGroup').mockResolvedValue({ id: 'g2', name: 'Launch' } as ChatGroup);
    render(<NewGroupModal isOpen onClose={() => undefined} onCreated={() => undefined} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Group' }));
    expect(screen.getByLabelText('Group name')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start chat' })).toBeNull();
    expect((screen.getByRole('button', { name: 'Create group' }) as HTMLButtonElement).disabled).toBe(true);
    expect(make).not.toHaveBeenCalled();
  });

  it('opens straight on Group when started from a subfolder', async () => {
    render(<NewGroupModal isOpen onClose={() => undefined} onCreated={() => undefined} defaultSubfolderId="s1" />);
    expect(await screen.findByLabelText('Group name')).toBeTruthy();
  });
});
