import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { RequirementsPanel } from './components/RequirementsPanel';
import { asHtml } from './components/requirementText';
import { requirementApi, type Requirement, type RequirementDetail, type RequirementList } from '../../services/http/requirementApi';

vi.mock('../../hooks/useConfirm', () => ({
  useConfirm: () => async (o: { action: () => Promise<void> }) => {
    await o.action();
    return true;
  }
}));

const one = (extra: Partial<Requirement> = {}): Requirement => ({
  id: 'r1', project_id: 'p1', subfolder: null, title: 'Dark logo', details: 'Navy please', details_html: false,
  priority: 'urgent', status: 'new', not_doing_reason: null, attachments: [], author: { id: 'k1', name: 'Cleo', avatar_url: null, role: 'client', company_id: null },
  author_badge: 'client', created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z', edited: false, version_count: 1,
  task: null, tasks: [], comment_count: 0, archived: false, can_edit: false, can_delete: false, can_set_status: false, can_convert: false,
  can_comment: true, can_restore: false, ...extra
});

const list = (item: Requirement, extra: Partial<RequirementList> = {}): RequirementList => ({
  total: 1, can_add: false, add_general: false, add_subfolders: [], can_see_archived: false, authors: [], items: [item], ...extra
});

const open = (item: Requirement, extra: Partial<RequirementList> = {}) => {
  vi.spyOn(requirementApi, 'list').mockResolvedValue(list(item, extra));
  vi.spyOn(requirementApi, 'get').mockResolvedValue({ ...item, versions: [], comments: [] } as RequirementDetail);
  return render(
    <MemoryRouter>
      <RequirementsPanel projectId="p1" subfolders={[{ id: 's1', name: 'Design' }]} />
    </MemoryRouter>
  );
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('requirements', () => {
  it('gives someone who can only read and comment no status, task or archive controls', async () => {
    open(one());
    await screen.findByRole('heading', { name: 'Dark logo' });
    expect(screen.queryByLabelText('Status')).toBeNull();
    expect(screen.queryByRole('button', { name: /Make task/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Show/ })).toBeNull();
    expect(screen.getByLabelText('Write a comment')).toBeTruthy();
  });

  it('posts a comment', async () => {
    const send = vi.spyOn(requirementApi, 'comment').mockResolvedValue({} as RequirementDetail);
    open(one());
    fireEvent.change(await screen.findByLabelText('Write a comment'), { target: { value: ' Looks good ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }));
    await waitFor(() => expect(send).toHaveBeenCalledWith('r1', 'Looks good'));
  });

  it('asks why before "Not doing"', async () => {
    const set = vi.spyOn(requirementApi, 'setStatus').mockResolvedValue({} as RequirementDetail);
    open(one({ can_set_status: true, can_convert: true }), { can_see_archived: true });
    fireEvent.change(await screen.findByLabelText('Status'), { target: { value: 'not_doing' } });
    expect(set).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Mark as not doing' }));
    expect(set).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Reason (required, the client can read it)'), { target: { value: 'Out of scope' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mark as not doing' }));
    await waitFor(() => expect(set).toHaveBeenCalledWith('r1', 'not_doing', 'Out of scope'));
    expect(screen.getByRole('button', { name: /^Show/ })).toBeTruthy();
  });

  it('reads an old plain description as HTML without letting markup through', () => {
    expect(asHtml('a <b>\nc', false)).toBe('<p>a &lt;b&gt;</p><p>c</p>');
    expect(asHtml('<p>x</p>', true)).toBe('<p>x</p>');
  });
});
