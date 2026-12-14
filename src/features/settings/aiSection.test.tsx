import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiSection } from './sections/AiSection';
import { aiApi, mcpUrl } from '../../services/http/aiApi';

vi.mock('../../hooks/useConfirm', () => ({ useConfirm: () => (o: { action: () => Promise<void> }) => o.action().then(() => true) }));

const token = { id: 't1', name: 'Laptop', hint: 'wxyz', created_at: '2026-12-01T10:00:00Z', expires_at: null, last_used_at: null, expired: false };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Settings > AI & MCP', () => {
  it('points AI apps at /mcp on the API server', () => {
    expect(mcpUrl('https://example.test/api/v1')).toBe('https://example.test/mcp');
  });

  it('shows a new token once, and only after it is made', async () => {
    vi.spyOn(aiApi, 'mine').mockResolvedValue({ enabled: true, tokens: [] });
    const create = vi.spyOn(aiApi, 'create').mockResolvedValue({ ...token, token: 'tm_pat_secret' });
    render(<AiSection />);
    fireEvent.change(await screen.findByLabelText('Token name'), { target: { value: ' Laptop ' } });
    expect(screen.queryByText('tm_pat_secret')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Create token' }));
    expect(await screen.findByText('tm_pat_secret')).toBeTruthy();
    expect(create).toHaveBeenCalledWith('Laptop', '90');
    fireEvent.click(screen.getByRole('button', { name: 'I have copied it' }));
    expect(screen.queryByText('tm_pat_secret')).toBeNull();
  });

  it('lists tokens and revokes one', async () => {
    vi.spyOn(aiApi, 'mine').mockResolvedValue({ enabled: true, tokens: [token] });
    const revoke = vi.spyOn(aiApi, 'revoke').mockResolvedValue(undefined);
    render(<AiSection />);
    expect(await screen.findByText(/Ends in …wxyz · created .* · never used · never expires/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(revoke).toHaveBeenCalledWith('t1'));
  });

  it('offers no new token while AI apps are off, but still lets you revoke', async () => {
    vi.spyOn(aiApi, 'mine').mockResolvedValue({ enabled: false, tokens: [token] });
    render(<AiSection />);
    expect(await screen.findByText(/turned off for you/)).toBeTruthy();
    expect(screen.queryByLabelText('Token name')).toBeNull();
    expect(screen.getByRole('button', { name: 'Revoke' })).toBeTruthy();
  });
});
