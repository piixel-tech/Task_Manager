import React, { useEffect, useState } from 'react';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { Modal } from '../../../components/ui/Modal';
import { Select } from '../../../components/ui/Select';
import { useConfirm } from '../../../hooks/useConfirm';
import { useFieldErrors } from '../../../hooks/useFieldErrors';
import { useAuthStore } from '../../../store/authStore';
import { chatApi, type ChatGroup } from '../../../services/http/chatApi';
import { projectApi, type UserBrief } from '../../../services/http/projectApi';
import { PillTabs } from '../../../components/ui/PillTabs';
import { PeoplePickerList } from './PeoplePickerList';
import { useSubfolderOptions } from './useSubfolderOptions';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onCreated: (g: ChatGroup) => void;
  /** Start with this subfolder linked (when started from the sidebar). */
  defaultSubfolderId?: string;
}

/** Anyone can start a group: a name, some people, and optionally a subfolder to link it to. */
export const NewGroupModal: React.FC<Props> = ({ isOpen, onClose, onCreated, defaultSubfolderId }) => {
  const confirm = useConfirm();
  const meId = useAuthStore((s) => s.user?.id);
  const subfolders = useSubfolderOptions(isOpen);
  const [directory, setDirectory] = useState<UserBrief[]>([]);
  const [mode, setMode] = useState<'direct' | 'group'>('direct');
  const [name, setName] = useState('');
  const [members, setMembers] = useState<string[]>([]);
  const [subfolderId, setSubfolderId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const f = useFieldErrors<'name'>();

  useEffect(() => {
    if (!isOpen) return;
    setName('');
    setMembers([]);
    setMode(defaultSubfolderId ? 'group' : 'direct'); // started from a subfolder: a group linked to it
    setSubfolderId(defaultSubfolderId ?? '');
    setError(null);
    setDirectory([]);
    // The team, and the clients I work with: whichever answers first is listed at once.
    projectApi
      .directory()
      .then((team) => setDirectory((now) => [...team, ...now.filter((p) => p.role === 'client')]))
      .catch(() => setError('Could not load the team'));
    chatApi
      .clients()
      .then((clients) => setDirectory((now) => [...now.filter((p) => p.role !== 'client'), ...clients]))
      .catch(() => {});
  }, [isOpen, defaultSubfolderId]);

  const startDirect = async () => {
    if (members.length !== 1 || busy) return;
    setBusy(true);
    setError(null);
    try {
      onCreated(await chatApi.openDirect(members[0]));
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open the chat');
    } finally {
      setBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'direct') return void startDirect();
    const title = name.trim();
    if (!title) return f.fail({ name: 'Enter a group name' });
    f.reset();
    setError(null);
    let created: ChatGroup | null = null;
    const ok = await confirm({
      title: `Create “${title}”?`,
      message: `${members.length + 1} ${members.length ? 'people' : 'person'} (including you). Everyone you add is notified.${directory.some((p) => p.role === 'client' && members.includes(p.id)) ? ' A client in the group sees everything written in it.' : ''}`,
      confirmLabel: 'Create group',
      action: async () => {
        created = await chatApi.createGroup(title, members, subfolderId || null);
      },
      successTitle: 'Group created'
    });
    if (ok && created) {
      onCreated(created);
      onClose();
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="New chat" description={mode === 'direct' ? 'Pick one person to chat with.' : 'You are added automatically.'} maxWidth="lg">
      <form noValidate onSubmit={submit} className="space-y-4">
        <PillTabs
          size="sm"
          activeTab={mode}
          onChange={(id) => {
            setMode(id as 'direct' | 'group');
            setMembers([]);
            setError(null);
          }}
          tabs={[
            { id: 'direct', label: 'One to one' },
            { id: 'group', label: 'Group' }
          ]}
        />
        {error && <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>}
        {mode === 'direct' ? (
          <div>
            <p className="mb-1.5 text-[12.5px] font-bold text-[var(--tm-ink-soft)]">Who do you want to chat with?</p>
            <PeoplePickerList
              people={directory.filter((p) => p.id !== meId)}
              selected={members}
              onChange={(ids) => setMembers(ids.length > 1 ? [ids[ids.length - 1]] : ids)}
              emptyText="No one to chat with."
            />
          </div>
        ) : (
        <>
        <Input
          label="Group name"
          placeholder="e.g. Acme launch"
          maxLength={100}
          value={name}
          data-field="name"
          error={f.errors.name}
          onChange={(e) => {
            setName(e.target.value);
            f.clear('name');
          }}
          autoFocus
        />
        <div>
          <p className="mb-1.5 text-[12.5px] font-bold text-[var(--tm-ink-soft)]">Add people</p>
          <PeoplePickerList people={directory.filter((p) => p.id !== meId)} selected={members} onChange={setMembers} />
        </div>
        <Select
          label="Link to a subfolder (optional)"
          value={subfolderId}
          onChange={(e) => setSubfolderId(e.target.value)}
          options={[{ value: '', label: 'No link' }, ...subfolders]}
        />
        </>
        )}
        <div className="flex justify-end gap-3 border-t border-[var(--tm-border)] pt-5">
          <Button variant="outline" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={mode === 'direct' ? members.length !== 1 : !name.trim()} isLoading={busy}>
            {mode === 'direct' ? 'Start chat' : 'Create group'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
