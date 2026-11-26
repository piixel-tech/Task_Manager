import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TimePicker } from './TimePicker';

const Harness = ({ start = '' }: { start?: string }) => {
  const [v, setV] = useState(start);
  return (
    <>
      <TimePicker label="Start" value={v} onChange={setV} />
      <output data-testid="value">{v}</output>
    </>
  );
};
const value = () => screen.getByTestId('value').textContent;
const hour = () => screen.getByRole('textbox', { name: 'hour' }) as HTMLInputElement;
const minute = () => screen.getByRole('textbox', { name: 'minute' }) as HTMLInputElement;

describe('TimePicker', () => {
  afterEach(cleanup);

  it('shows a 24-hour value as hour, minute and AM / PM', () => {
    render(<Harness start="14:05" />);
    expect(hour().value).toBe('02');
    expect(minute().value).toBe('05');
    expect(screen.getByRole('radio', { name: 'PM' }).getAttribute('aria-checked')).toBe('true');
  });

  it('accepts typed numbers and the AM / PM switch', () => {
    render(<Harness start="09:00" />);
    fireEvent.change(hour(), { target: { value: '7' } });
    fireEvent.change(minute(), { target: { value: '45' } });
    expect(value()).toBe('07:45');
    fireEvent.click(screen.getByRole('radio', { name: 'PM' }));
    expect(value()).toBe('19:45');
    fireEvent.change(hour(), { target: { value: '12' } });
    expect(value()).toBe('12:45'); // 12 PM is noon
    fireEvent.click(screen.getByRole('radio', { name: 'AM' }));
    expect(value()).toBe('00:45'); // 12 AM is just after midnight
  });

  it('ignores hours and minutes that do not exist', () => {
    render(<Harness start="09:30" />);
    fireEvent.change(hour(), { target: { value: '13' } });
    fireEvent.change(minute(), { target: { value: '75' } });
    expect(value()).toBe('09:30');
  });

  it('moves the minutes in 5-minute steps with the arrows', () => {
    render(<Harness start="09:07" />);
    fireEvent.click(screen.getByRole('button', { name: 'More minute' }));
    expect(value()).toBe('09:10');
    fireEvent.click(screen.getByRole('button', { name: 'Less minute' }));
    expect(value()).toBe('09:05');
    fireEvent.keyDown(minute(), { key: 'ArrowUp' });
    expect(value()).toBe('09:10');
    fireEvent.click(screen.getByRole('button', { name: 'More hour' }));
    expect(value()).toBe('10:10');
  });

  it('starts from 9:00 AM when nothing was picked yet', () => {
    render(<Harness />);
    expect(value()).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'More hour' }));
    expect(value()).toBe('10:00');
  });
});
