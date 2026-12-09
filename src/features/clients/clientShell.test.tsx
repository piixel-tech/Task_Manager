import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SideNav } from '../../components/layout/SideNav';
import { ProjectDetailPage } from '../projects/pages/ProjectDetailPage';
import { useAuthStore } from '../../store/authStore';
import { useClientProjectStore } from '../../store/useClientProjectStore';
import type { User, UserRole } from '../../types';

const get = vi.fn();

vi.mock('../../hooks/useNavCounts', () => ({ useNavCounts: () => ({ unreadChats: 2 }) }));
vi.mock('../client/usePendingApprovals', () => ({ usePendingApprovals: () => ({ items: [{}], reload: () => {} }) }));
vi.mock('../../services/http/projectApi', () => ({ projectApi: { get: (id: string) => get(id) } }));
vi.mock('../../services/http/requirementApi', () => ({ requirementApi: { list: () => Promise.resolve({ total: 0 }) } }));
vi.mock('../../services/http/mappers', async (original) => ({ ...(await original<object>()), fetchCompanies: () => Promise.resolve([]) }));

const user = (role: UserRole) => ({ id: `${role}-1`, name: 'Sam', role, loginId: 'sam@x.com', active: true }) as unknown as User;
const project = (id: string, name: string) => ({ id, name, company_id: 'c', subfolders: [], team: [] });

/** A screen tall enough for the whole rail (jsdom has no layout of its own). */
const tall = () => vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(1000);

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  tall();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useClientProjectStore.setState({ projects: null, selectedId: '' });
  useAuthStore.setState({ user: null });
});

const rail = () => {
  useAuthStore.setState({ user: user('client') });
  render(
    <MemoryRouter initialEntries={['/client/home']}>
      <SideNav />
    </MemoryRouter>
  );
};

describe('the client rail', () => {
  it('lists the places in order, with Book a meeting under More', () => {
    rail();
    expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(
      ['home', 'approvals', 'chats', 'work', 'calendar', 'projects', 'settings/profile'].map((p) => `/client/${p}`)
    );
    expect(screen.getByTitle('More')).toBeTruthy();
  });

  it('has a project switcher only with more than one project', () => {
    useClientProjectStore.setState({ projects: [project('a', 'Acme Site')], selectedId: 'a' });
    rail();
    expect(screen.queryByLabelText(/Switch project/)).toBeNull();
    cleanup();
    useClientProjectStore.setState({ projects: [project('a', 'Acme Site'), project('b', 'Beta App')], selectedId: 'b' });
    rail();
    expect(screen.getByLabelText('Project: Beta App. Switch project').textContent).toBe('BA');
  });
});

describe('the Clients tab', () => {
  const open = (canManage: boolean) => {
    useAuthStore.setState({ user: user('employee') });
    get.mockResolvedValue({
      id: `p-${canManage}`, name: 'Acme', description: '', start_date: null, company_ids: [], clients: [], subfolders: [],
      can_edit: false, can_create_subfolder: false, can_manage_clients: canManage
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={[`/app/projects/p-${canManage}`]}>
          <Routes>
            <Route path="/app/projects/:id" element={<ProjectDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );
  };

  it('is there for whoever may manage clients', async () => {
    open(true);
    expect(await screen.findByRole('tab', { name: 'Clients' })).toBeTruthy();
  });

  it('is absent for everyone else', async () => {
    open(false);
    await screen.findByRole('tab', { name: /Subfolders/ });
    expect(screen.queryByRole('tab', { name: 'Clients' })).toBeNull();
  });
});
