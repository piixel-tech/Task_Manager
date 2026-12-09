import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { BookWith, bookLink } from './components/BookWith';

afterEach(cleanup);

describe('Book a meeting from a team member', () => {
  it('opens the Calendar with those people picked', () => {
    expect(bookLink(['a'])).toBe('/client/calendar?people=a');
    expect(bookLink(['a', 'b'])).toBe('/client/calendar?people=a,b');
    expect(bookLink([])).toBe('/client/calendar');
  });

  it('is a link, not a separate page', () => {
    render(
      <MemoryRouter>
        <BookWith ids={['u1', 'u2']} />
      </MemoryRouter>
    );
    expect(screen.getByRole('link', { name: 'Book a meeting' }).getAttribute('href')).toBe('/client/calendar?people=u1,u2');
  });
});
