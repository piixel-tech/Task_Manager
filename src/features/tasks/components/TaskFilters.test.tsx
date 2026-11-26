import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FilterChips, FiltersPopover, type FilterField } from './TaskFilters';

afterEach(cleanup);

const fields = (over: Partial<FilterField> = {}): FilterField[] => [
  {
    key: 'project',
    label: 'Project',
    value: '',
    options: [
      { value: '', label: 'All projects' },
      { value: 'p1', label: 'Oxymed' }
    ],
    onChange: () => undefined,
    ...over
  }
];

const open = () => fireEvent.click(screen.getByRole('button', { name: /Filters/ }));

describe('FiltersPopover', () => {
  it('shows a count badge on the button', () => {
    render(<FiltersPopover fields={fields()} activeCount={2} resultCount={5} onClearAll={() => undefined} />);
    expect(screen.getByLabelText('2 active').textContent).toBe('2');
  });

  it('picking a value applies it and keeps the menu open, so several filters can be set in a row', () => {
    const onChange = vi.fn();
    render(<FiltersPopover fields={fields({ onChange })} activeCount={0} resultCount={5} onClearAll={() => undefined} />);
    open();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'p1' } });
    expect(onChange).toHaveBeenCalledWith('p1');
    expect(screen.getByRole('dialog', { name: 'Filters' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Show 5 tasks/ }));
    expect(screen.queryByRole('dialog', { name: 'Filters' })).toBeNull();
  });

  it('closes on Escape and on an outside click, and stays put when the page behind it scrolls', () => {
    render(
      <div>
        <button>outside</button>
        <FiltersPopover fields={fields()} activeCount={0} resultCount={5} onClearAll={() => undefined} />
      </div>
    );
    open();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Filters' })).toBeNull();
    open();
    fireEvent.mouseDown(screen.getByText('outside'));
    expect(screen.queryByRole('dialog', { name: 'Filters' })).toBeNull();
    open();
    fireEvent.scroll(screen.getByRole('combobox'));
    fireEvent.scroll(window); // the list behind re-rendering or scrolling must not close it
    expect(screen.getByRole('dialog', { name: 'Filters' })).toBeTruthy();
  });

  it('shows Loading… while the options load and No options when there are none', () => {
    const { rerender } = render(<FiltersPopover fields={fields({ loading: true })} activeCount={0} resultCount={0} onClearAll={() => undefined} />);
    open();
    expect((screen.getByRole('combobox') as HTMLSelectElement).disabled).toBe(true);
    expect(screen.getByText('Loading…')).toBeTruthy();
    rerender(<FiltersPopover fields={fields({ options: [{ value: '', label: 'All projects' }] })} activeCount={0} resultCount={0} onClearAll={() => undefined} />);
    expect(screen.getByText('No options')).toBeTruthy();
    expect((screen.getByRole('combobox') as HTMLSelectElement).disabled).toBe(true);
  });
});

describe('FilterChips', () => {
  it('lists chips with remove buttons and a Clear all link', () => {
    const remove = vi.fn();
    const clear = vi.fn();
    render(<FilterChips scroll chips={[{ key: 'project', label: 'Project: Oxymed', onRemove: remove }]} onClearAll={clear} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove filter Project: Oxymed' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(remove).toHaveBeenCalled();
    expect(clear).toHaveBeenCalled();
  });
});
