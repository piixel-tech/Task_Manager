import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BookingAnswer, BookingResponses } from './BookingAnswer';
import { bookingApi, type Booking } from '../../../services/http/calendarApi';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const booking = { id: 'b1', host_user_id: 'h', booked_by: 'c', start: '2031-01-06T10:00:00Z', end: '2031-01-06T11:00:00Z', title: 'Kick-off', note: '' } as Booking;
const sent = () => vi.spyOn(bookingApi, 'respond').mockResolvedValue({} as never);

describe('answering a booking', () => {
  it('accepts with one click', async () => {
    const spy = sent();
    render(<BookingAnswer booking={booking} />);
    fireEvent.click(screen.getByRole('button', { name: /Accept/ }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith('b1', expect.objectContaining({ response: 'accepted' })));
  });

  it('declines with a note', async () => {
    const spy = sent();
    render(<BookingAnswer booking={booking} />);
    fireEvent.click(screen.getByRole('button', { name: /Decline/ }));
    fireEvent.change(screen.getByLabelText(/Note/), { target: { value: 'Away' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Decline' }).at(-1)!);
    await waitFor(() => expect(spy).toHaveBeenCalledWith('b1', { response: 'declined', note: 'Away' }));
  });

  it('suggests a time of the same length', async () => {
    const spy = sent();
    render(<BookingAnswer booking={booking} />);
    fireEvent.click(screen.getByRole('button', { name: /Suggest a time/ }));
    fireEvent.change(screen.getByLabelText('New start'), { target: { value: '2031-01-07T14:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send suggestion' }));
    await waitFor(() => expect(spy).toHaveBeenCalled());
    const body = spy.mock.calls[0][1];
    expect(body.response).toBe('suggested');
    expect(new Date(body.suggested_end!).getTime() - new Date(body.suggested_start!).getTime()).toBe(3600000);
  });

  it('lists the answers', async () => {
    vi.spyOn(bookingApi, 'responses').mockResolvedValue([{ user_id: 'u', name: 'Ann', response: 'declined', note: 'Away', suggested_start: null, suggested_end: null, created_at: '' }]);
    render(<BookingResponses bookingId="b1" />);
    expect(await screen.findByText('Declined')).toBeTruthy();
    expect(screen.getByText('Ann')).toBeTruthy();
  });
});
