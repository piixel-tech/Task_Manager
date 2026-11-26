import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { useAuthStore } from '../../../store/authStore';
import { useDailyStatusStore } from '../../../store/useDailyStatusStore';
import { BookMeetingButton } from './BookMeetingButton';

afterEach(cleanup);

const row = (id: string, name: string, title = '') => ({ user_id: id, name, avatar_url: null, company_id: 'c1', role: 'employee', title, status: null, is_head: false });
const Where = () => {
  const l = useLocation();
  return <output data-testid="where">{l.pathname + l.hash}</output>;
};

describe('Book a meeting', () => {
  it('picks a person (not me) and goes to their calendar at "Book a slot"', () => {
    useAuthStore.setState({ user: { id: 'me', role: 'employee', name: 'Me' } as never });
    useDailyStatusStore.setState({ overview: [row('me', 'Me Myself'), row('u2', 'Ana Designer', 'Designer'), row('u3', 'Bo Dev')], overviewLoaded: true });
    render(
      <MemoryRouter>
        <Routes>
          <Route path="*" element={<><BookMeetingButton /><Where /></>} />
        </Routes>
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Book a meeting' }));
    expect(screen.queryByText('Me Myself')).toBeNull();
    fireEvent.change(screen.getByLabelText('Search people'), { target: { value: 'ana' } });
    expect(screen.queryByText('Bo Dev')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Ana Designer/ }));
    expect(screen.getByTestId('where').textContent).toBe('/app/calendar/u2#book');
  });

  it('goes under /admin for an admin', () => {
    useAuthStore.setState({ user: { id: 'a1', role: 'admin', name: 'Ada' } as never });
    useDailyStatusStore.setState({ overview: [row('u2', 'Ana Designer')], overviewLoaded: true });
    render(
      <MemoryRouter>
        <Routes>
          <Route path="*" element={<><BookMeetingButton /><Where /></>} />
        </Routes>
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Book a meeting' }));
    fireEvent.click(screen.getByRole('button', { name: /Ana Designer/ }));
    expect(screen.getByTestId('where').textContent).toBe('/admin/calendar/u2#book');
  });
});
