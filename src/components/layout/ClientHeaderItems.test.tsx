import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ClientHeaderItems } from './ClientHeaderItems';
import { useAuthStore } from '../../store/authStore';
import { useClientProjectStore } from '../../store/useClientProjectStore';

afterEach(cleanup);

const project = (id: string, name: string) => ({ id, name, company_id: 'c', subfolders: [], team: [] });
const show = (onSearch = () => {}) => {
  useAuthStore.setState({ user: { id: 'c1', role: 'client', name: 'Cleo' } as never });
  return render(
    <MemoryRouter>
      <ClientHeaderItems onSearch={onSearch} />
    </MemoryRouter>
  );
};

describe('the client header', () => {
  it('has the date (to the calendar), search and a chats shortcut, and no status or timer', () => {
    useClientProjectStore.setState({ projects: [project('a', 'Acme')], selectedId: 'a' });
    const onSearch = vi.fn();
    show(onSearch);
    expect(screen.getByRole('link', { name: /Open the calendar/ }).getAttribute('href')).toBe('/client/calendar');
    expect(screen.getByRole('link', { name: 'Chats' }).getAttribute('href')).toBe('/client/chats');
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(onSearch).toHaveBeenCalled();
    expect(screen.queryByText(/Set status/)).toBeNull();
  });

  it('shows the project switcher only with more than one project, and switches', () => {
    useClientProjectStore.setState({ projects: [project('a', 'Acme Site')], selectedId: 'a' });
    show();
    expect(screen.queryByLabelText(/Switch project/)).toBeNull();
    cleanup();
    useClientProjectStore.setState({ projects: [project('a', 'Acme Site'), project('b', 'Beta App')], selectedId: 'a' });
    show();
    fireEvent.click(screen.getByLabelText(/Switch project/));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Beta App' }));
    expect(useClientProjectStore.getState().selectedId).toBe('b');
  });
});
