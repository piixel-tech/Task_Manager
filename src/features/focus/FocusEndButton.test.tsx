import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { focusApi } from '../../services/http/focusApi';
import { useFocusStore } from '../../store/useFocusStore';
import { FocusEndButton } from './FocusEndButton';

const until = () => new Date(Date.now() + 3_600_000).toISOString();

beforeEach(() => {
  useFocusStore.setState({ mine: until(), now: Date.now() });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useFocusStore.getState().reset();
});

describe('End focus', () => {
  it('shows only while focus is on', () => {
    useFocusStore.setState({ mine: null });
    render(<FocusEndButton />);
    expect(screen.queryByRole('button', { name: /End focus/ })).toBeNull();
  });

  it('sits above the blur and ends focus on click', async () => {
    const end = vi.spyOn(focusApi, 'end').mockResolvedValue(null);
    render(<FocusEndButton />);
    expect(screen.getByRole('region', { name: 'Focus mode' }).className).toContain('z-[47]'); // above the veil (45) and top bar (46)
    fireEvent.click(screen.getByRole('button', { name: /End focus/ }));
    await waitFor(() => expect(end).toHaveBeenCalled());
    await waitFor(() => expect(useFocusStore.getState().mine).toBeNull());
  });

  it('Esc ends focus, unless a text field or a dialog is using the key', async () => {
    const end = vi.spyOn(focusApi, 'end').mockResolvedValue(null);
    render(
      <>
        <input aria-label="note" />
        <FocusEndButton />
      </>
    );
    fireEvent.keyDown(screen.getByLabelText('note'), { key: 'Escape' });
    expect(end).not.toHaveBeenCalled();
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.appendChild(dialog);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(end).not.toHaveBeenCalled();
    dialog.remove();
    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    await waitFor(() => expect(end).toHaveBeenCalledTimes(1));
  });
});
