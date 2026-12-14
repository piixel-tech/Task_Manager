import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ClientHeaderItems } from './ClientHeaderItems';
import { useAuthStore } from '../../store/authStore';
import { useClientProjectStore } from '../../store/useClientProjectStore';

afterEach(cleanup);

const project = (id: string, name: string) => ({ id, name, company_id: 'c', subfolders: [], team: [] });
const show = () => {
  useAuthStore.setState({ user: { id: 'c1', role: 'client', name: 'Cleo' } as never });
  return render(
    <MemoryRouter>
      <ClientHeaderItems />
    </MemoryRouter>
  );
};

describe('the client header', () => {
  it('has the date (to the calendar) and a chats shortcut, no search button, and no status or timer', () => {
    useClientProjectStore.setState({ projects: [project('a', 'Acme')], selectedId: 'a' });
    show();
    expect(screen.getByRole('link', { name: /Open the calendar/ }).getAttribute('href')).toBe('/client/calendar');
    expect(screen.getByRole('link', { name: 'Chats' }).getAttribute('href')).toBe('/client/chats');
    expect(screen.queryByRole('button', { name: 'Search' })).toBeNull();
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
