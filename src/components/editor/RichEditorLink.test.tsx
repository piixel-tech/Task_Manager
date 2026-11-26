import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import { RichEditor as RichEditorImpl, type RichEditorHandle } from './RichEditorImpl';

// jsdom has no layout: ProseMirror asks ranges and elements for their rectangles when it scrolls the cursor into view.
const rects = () => ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} });
Range.prototype.getClientRects = rects as never;
Range.prototype.getBoundingClientRect = (() => new DOMRect()) as never;
Element.prototype.getClientRects = rects as never;

afterEach(cleanup);

/** The editor sits inside a form, like in New task: the link box must never submit or close it. */
const setup = (variant?: 'chat') => {
  const submit = vi.fn((e: React.FormEvent) => e.preventDefault());
  const outside = vi.fn();
  const ref = createRef<RichEditorHandle>();
  render(
    <div onMouseDown={outside} onClick={outside}>
      <form onSubmit={submit}>
        <RichEditorImpl ref={ref} variant={variant} label="Description" onChange={() => undefined} />
      </form>
    </div>
  );
  return { submit, outside, ref };
};

describe('RichEditor link box', () => {
  it.each([[undefined], ['chat' as const]])('Apply inserts the link and closes only the link box (%s)', async (variant) => {
    const { submit, outside, ref } = setup(variant);
    fireEvent.click(await screen.findByRole('button', { name: 'Link' }));
    const input = await screen.findByLabelText('Link address');
    fireEvent.change(input, { target: { value: 'example.com/page' } });
    outside.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(screen.queryByLabelText('Link address')).toBeNull());
    expect(submit).not.toHaveBeenCalled();
    expect(outside).not.toHaveBeenCalled();
    expect(ref.current?.html()).toContain('href="https://example.com/page"'); // https:// added; the URL itself is the text
  });

  it('Enter in the link field applies the link instead of submitting the form; Escape closes just the box', async () => {
    const { submit, ref } = setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Link' }));
    const input = await screen.findByLabelText('Link address');
    fireEvent.change(input, { target: { value: 'https://a.test' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(screen.queryByLabelText('Link address')).toBeNull());
    expect(submit).not.toHaveBeenCalled();
    expect(ref.current?.html()).toContain('https://a.test');

    fireEvent.click(await screen.findByRole('button', { name: 'Link' }));
    fireEvent.keyDown(await screen.findByLabelText('Link address'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByLabelText('Link address')).toBeNull());
    expect(submit).not.toHaveBeenCalled();
  });

  it('the Apply and Cancel buttons are plain buttons, not submit buttons', async () => {
    setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Link' }));
    await screen.findByLabelText('Link address');
    for (const name of ['Remove', 'Cancel']) expect(screen.getByRole('button', { name }).getAttribute('type')).toBe('button');
  });
});
