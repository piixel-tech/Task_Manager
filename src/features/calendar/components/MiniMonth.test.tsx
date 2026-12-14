import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MiniMonth } from './MiniMonth';

afterEach(cleanup);

const days = Array.from({ length: 7 }, (_, i) => new Date(2026, 11, 7 + i)); // Mon 7 Dec 2026 ...

const show = (extra = {}) => {
  const onPick = vi.fn();
  render(
    <MiniMonth
      month={new Date(2026, 11, 1)}
      days={days}
      selected={days[0]}
      onPick={onPick}
      onMonth={vi.fn()}
      onToday={vi.fn()}
      describe={(d) => ({ label: `day ${d.getDate()}`, detail: d.getDate() === 9 ? '2 items' : 'Nothing', dots: d.getDate() === 9 ? ['red', 'blue'] : [] })}
      {...extra}
    />
  );
  return onPick;
};

describe('MiniMonth', () => {
  it('opens the picked date and names what is on it', () => {
    const onPick = show();
    fireEvent.click(screen.getByRole('button', { name: 'day 9' }));
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick.mock.calls[0][0].getDate()).toBe(9);
    expect(screen.getAllByText(/2 items/).length).toBeGreaterThan(0);
  });

  it('steps months and shows the legend it is given', () => {
    show({ legend: <p>Legend here</p> });
    expect(screen.getByText('December 2026')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Previous month' })).toBeTruthy();
    expect(screen.getByText('Legend here')).toBeTruthy();
  });
});
