import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ClientTeamPanel } from './components/ClientTeamPanel';
import { portalApi, type PortalProject } from '../../services/http/portalApi';

vi.mock('../../hooks/useConfirm', () => ({ useConfirm: () => async () => true }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const day = new Date(2031, 0, 6);
const user = (id: string, name: string) => ({ id, name, avatar_url: null, role: 'employee', company_id: null });
const project = { id: 'p', name: 'Acme', company_id: 'c', subfolders: [], team: [{ user: user('a', 'Ann Lee'), is_head: true }, { user: user('b', 'Bo Kim'), is_head: false }] } as PortalProject;
const when = (h: number) => new Date(2031, 0, 6, h).toISOString();
const avail = [
  { id: 'a', name: 'Ann Lee', avatar_url: null, days: [{ date: '2031-01-06', work_start: '09:00', work_end: '12:00', off: false, blocks: [{ start: when(10), end: when(11), kind: 'busy' as const }] }] },
  { id: 'b', name: 'Bo Kim', avatar_url: null, days: [{ date: '2031-01-06', work_start: '09:00', work_end: '12:00', off: true, blocks: [] }] },
  { id: 'x', name: 'Not On Project', avatar_url: null, days: [] }
];

const show = () =>
  render(
    <MemoryRouter>
      <ClientTeamPanel project={project} day={day} onDay={() => {}} meetings={[]} initial={[]} onBooked={() => {}} />
    </MemoryRouter>
  );

describe('the client team calendar', () => {
  it('lists only the project team and asks for a person first', async () => {
    vi.spyOn(portalApi, 'teamAvailability').mockResolvedValue(avail);
    show();
    await waitFor(() => expect(screen.getByRole('button', { name: /Ann Lee/ })).toBeTruthy());
    expect(screen.queryByText('Not On Project')).toBeNull();
    expect(screen.getByText(/Pick at least one person/)).toBeTruthy();
  });

  it('shows free times around a busy hour, and none when someone is off', async () => {
    vi.spyOn(portalApi, 'teamAvailability').mockResolvedValue(avail);
    show();
    fireEvent.click(await screen.findByRole('button', { name: /Ann Lee/ }));
    const times = screen.getByRole('list', { name: 'Free times' });
    expect(times.textContent).toContain('09:00');
    expect(times.textContent).not.toContain('10:00');
    fireEvent.click(screen.getByRole('button', { name: /Bo Kim/ }));
    expect(screen.getByText(/No time this day/)).toBeTruthy();
  });

  it('starts with the people from a link', async () => {
    vi.spyOn(portalApi, 'teamAvailability').mockResolvedValue(avail);
    render(
      <MemoryRouter>
        <ClientTeamPanel project={project} day={day} onDay={() => {}} meetings={[]} initial={['a']} onBooked={() => {}} />
      </MemoryRouter>
    );
    await waitFor(() => expect(screen.getByRole('list', { name: 'Free times' })).toBeTruthy());
  });
});
