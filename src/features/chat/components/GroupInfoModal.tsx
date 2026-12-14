import React, { useEffect, useState } from 'react';
import { Ban, CalendarClock, Camera, Link2, LogOut, ShieldCheck, ShieldOff, Trash2, UserMinus, UserPlus } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Avatar } from '../../../components/ui/Avatar';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { Modal } from '../../../components/ui/Modal';
import { PillTabs } from '../../../components/ui/PillTabs';
import { Select } from '../../../components/ui/Select';
import { focusEndLabel, useFocusOf } from '../../../store/useFocusStore';
import { useConfirm } from '../../../hooks/useConfirm';
import { useAuthStore } from '../../../store/authStore';
import { useChatStore } from '../../../store/useChatStore';
import { chatApi, type ChatGroup } from '../../../services/http/chatApi';
import { assetApi } from '../../../services/http/taskApi';
import { GroupAvatar } from './GroupAvatar';
import { projectApi, type UserBrief } from '../../../services/http/projectApi';
import { InviteSection } from './InviteSection';
import { PeoplePickerList } from './PeoplePickerList';
import { SharedTabs } from './SharedTabs';
import { useSubfolderOptions } from './useSubfolderOptions';

interface Props {
  group: ChatGroup | null;
  onClose: () => void;
}

/** A member's avatar and name, with a moon and "In focus until..." while they are in Focus mode. */
const MemberIdentity: React.FC<{ user: UserBrief; isMe: boolean }> = ({ user, isMe }) => {
  const until = useFocusOf(user);
  return (
    <>
      <Avatar name={user.name} src={user.avatar_url ?? undefined} size="xs" focus={until != null} />
      <span className="text-[13.5px] font-semibold text-[var(--tm-ink)]">
        {user.name}
        {isMe && ' (you)'}
        {until && <span className="ml-2 text-[11.5px] font-medium text-[var(--tm-ink-muted)]">In focus until {focusEndLabel(until)}</span>}
      </span>
    </>
  );
};

/** Photo, description, members, subfolder link and housekeeping. Anyone can add people or leave; group admins manage the rest. */
export const GroupInfoModal: React.FC<Props> = ({ group, onClose }) => {
  const confirm = useConfirm();
  const navigate = useNavigate();
  const me = useAuthStore((s) => s.user);
  const { upsertGroup, dropGroup } = useChatStore.getState();
  const subfolders = useSubfolderOptions(!!group);
  const [directory, setDirectory] = useState<UserBrief[]>([]);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const photoInput = React.useRef<HTMLInputElement>(null);
  const [subfolderId, setSubfolderId] = useState('');
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [tab, setTab] = useState<'info' | 'shared'>('info');

  useEffect(() => {
    if (!group) return;
    setName(group.name);
    setDescription(group.description ?? '');
    setSubfolderId(group.subfolder?.id ?? '');
    setAdding(false);
    setPicked([]);
    setTab('info');
    setDirectory([]);
    if (useAuthStore.getState().user?.role !== 'client') {
      // clients can't browse the team
      projectApi.directory().then((team) => setDirectory((now) => [...team, ...now.filter((p) => p.role === 'client')])).catch(() => {});
      chatApi.clients(group.id).then((clients) => setDirectory((now) => [...now.filter((p) => p.role !== 'client'), ...clients])).catch(() => {});
    }
    // Reset only when a different group is opened, not on every live update of the same one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group?.id]);

  if (!group || !me) return null;
  const isClient = me.role === 'client';
  const prefix = me.role === 'admin' ? '/admin' : '/app';
  const outside = directory.filter((p) => !group.members.some((m) => m.id === p.id));
  const admins = group.admin_ids ?? [group.created_by];
  const dirty = name.trim() !== group.name || description.trim() !== (group.description ?? '') || subfolderId !== (group.subfolder?.id ?? '');

  const save = () =>
    confirm({
      title: 'Save group changes?',
      message: 'Members are notified of the change.',
      confirmLabel: 'Save',
      action: async () => {
        const patch: { name?: string; description?: string; subfolder_id?: string | null } = {};
        if (name.trim() !== group.name) patch.name = name.trim();
        if (description.trim() !== (group.description ?? '')) patch.description = description.trim();
        if (subfolderId !== (group.subfolder?.id ?? '')) patch.subfolder_id = subfolderId || null;
        upsertGroup(await chatApi.updateGroup(group.id, patch));
      },
      successTitle: 'Group updated'
    });

  const changePhoto = (file: File) =>
    confirm({
      title: 'Use this photo for the group?',
      message: 'Everyone in the group sees it, and a line in the chat says it changed.',
      confirmLabel: 'Use photo',
      action: async () => {
        const [asset] = await assetApi.upload([file]);
        upsertGroup(await chatApi.setIcon(group.id, asset.id));
      },
      successTitle: 'Group photo updated'
    });

  const removePhoto = () =>
    confirm({
      title: 'Remove the group photo?',
      message: 'The group goes back to showing its initials.',
      confirmLabel: 'Remove',
      danger: true,
      action: async () => {
        upsertGroup(await chatApi.removeIcon(group.id));
      },
      successTitle: 'Group photo removed'
    });

  const setAdmin = (u: UserBrief, on: boolean) =>
    confirm({
      title: on ? `Make ${u.name} an admin?` : `Remove ${u.name} as admin?`,
      message: on ? 'Admins can change the group, add and remove people, make other admins and delete the group.' : `${u.name} stays in the group but can no longer manage it.`,
      confirmLabel: on ? 'Make admin' : 'Remove admin',
      danger: !on,
      action: async () => {
        upsertGroup(on ? await chatApi.makeAdmin(group.id, u.id) : await chatApi.removeAdmin(group.id, u.id));
      },
      successTitle: on ? 'Admin added' : 'Admin removed'
    });

  const rename = (next: string) =>
    confirm({
      title: next ? `Show this chat as “${next}”?` : 'Go back to their own name?',
      message: 'Only you see this. Nobody is told.',
      confirmLabel: next ? 'Rename' : 'Reset',
      action: async () => {
        const g = await chatApi.setNickname(group.id, next);
        upsertGroup(g);
        setName(g.name);
      },
      successTitle: next ? 'Renamed' : 'Name reset'
    });

  const add = () =>
    confirm({
      title: `Add ${picked.length} ${picked.length === 1 ? 'person' : 'people'}?`,
      message: directory.some((p) => p.role === 'client' && picked.includes(p.id))
        ? 'You are adding a client. They can read all earlier messages in this chat, including team-only talk.'
        : 'They can read the earlier messages and are notified.',
      confirmLabel: 'Add',
      action: async () => {
        upsertGroup(await chatApi.addMembers(group.id, picked));
      },
      successTitle: 'People added'
    }).then((ok) => {
      if (ok) {
        setAdding(false);
        setPicked([]);
      }
    });

  const remove = (u: UserBrief) =>
    confirm({
      title: `Remove ${u.name}?`,
      message: 'They lose access to this group and are notified.',
      confirmLabel: 'Remove',
      danger: true,
      action: async () => {
        const g = await chatApi.removeMember(group.id, u.id);
        if (g) upsertGroup(g);
      },
      successTitle: 'Person removed'
    });

  const leave = () =>
    confirm({
      title: `Leave “${group.name}”?`,
      message: admins.length === 1 && admins[0] === me.id ? 'You will no longer see this group or its messages. You are its only admin, so the member who has been here longest becomes the admin.' : 'You will no longer see this group or its messages.',
      confirmLabel: 'Leave group',
      danger: true,
      action: async () => {
        await chatApi.removeMember(group.id, me.id);
        dropGroup(group.id);
      },
      successTitle: 'You left the group'
    }).then((ok) => ok && onClose());

  const other = group.direct ? group.members.find((u) => u.id !== me?.id) : undefined;
  /** Chat only: their messages stop reaching me. Tasks and projects are not touched. An admin cannot be blocked. */
  const blockPerson = () =>
    other &&
    confirm({
      title: `Block ${other.name}?`,
      message: `You will not receive messages from ${other.name}, and neither of you can write in this chat. Tasks and projects are not affected. Undo it any time in Settings > Blocked.`,
      confirmLabel: 'Block',
      danger: true,
      action: async () => {
        await chatApi.blockUser(other.id);
      },
      successTitle: `${other.name} blocked`
    }).then((ok) => ok && onClose());
  const blockGroup = () =>
    confirm({
      title: `Block “${group.name}”?`,
      message: 'You leave the group and nobody can add you back until you unblock it in Settings > Blocked. Tasks and projects are not affected.',
      confirmLabel: 'Block group',
      danger: true,
      action: async () => {
        await chatApi.blockGroup(group.id);
        dropGroup(group.id);
      },
      successTitle: 'Group blocked'
    }).then((ok) => ok && onClose());

  const destroy = () =>
    confirm({
      title: `Delete “${group.name}”?`,
      message: 'The group, all its messages and their files are deleted for everyone. This cannot be undone.',
      confirmLabel: 'Delete group',
      danger: true,
      action: async () => {
        await chatApi.deleteGroup(group.id);
        dropGroup(group.id);
      },
      successTitle: 'Group deleted'
    }).then((ok) => ok && onClose());

  return (
    <Modal isOpen onClose={onClose} title="Group info" maxWidth="lg">
      <PillTabs
        size="sm"
        className="mb-5"
        activeTab={tab}
        onChange={(id) => setTab(id as 'info' | 'shared')}
        tabs={[
          { id: 'info', label: 'Info' },
          { id: 'shared', label: 'Media, docs & links' }
        ]}
      />
      {tab === 'shared' ? (
        <SharedTabs
          groupId={group.id}
          onOpenMessage={(messageId) => {
            onClose();
            void useChatStore.getState().jumpTo(group.id, messageId);
          }}
        />
      ) : (
      <div className="space-y-6">
        <div className="flex items-center gap-4">
          <GroupAvatar group={group} size="xl" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[17px] font-bold text-[var(--tm-ink)]">{group.name}</p>
            {!group.can_manage && group.description && <p className="mt-0.5 whitespace-pre-wrap text-[13px] text-[var(--tm-ink-soft)]">{group.description}</p>}
            {group.can_manage && (
              <div className="mt-2 flex flex-wrap gap-2">
                <input
                  ref={photoInput}
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  aria-label="Choose a group photo"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) void changePhoto(file);
                  }}
                />
                <Button size="sm" variant="outline" leftIcon={<Camera className="h-4 w-4" />} onClick={() => photoInput.current?.click()}>
                  {group.icon ? 'Change photo' : 'Add photo'}
                </Button>
                {group.icon && (
                  <Button size="sm" variant="ghost" onClick={() => void removePhoto()}>
                    Remove photo
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>
        {group.direct && !isClient && (
          <div className="space-y-2">
            <Input label="Rename for yourself" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
            <p className="text-[12px] text-[var(--tm-ink-muted)]">
              Only you see this name.{group.real_name ? ` Their name is ${group.real_name}.` : ''}
            </p>
            <div className="flex justify-end gap-2">
              {group.real_name && (
                <Button size="sm" variant="ghost" onClick={() => void rename('')}>
                  Use their name
                </Button>
              )}
              <Button size="sm" disabled={!name.trim() || name.trim() === group.name} onClick={() => void rename(name.trim())}>
                Save name
              </Button>
            </div>
          </div>
        )}
        {group.can_manage ? (
          <div className="space-y-3">
            <Input label="Group name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
            <div>
              <label htmlFor="group-description" className="mb-1.5 block text-[13px] font-semibold text-[var(--tm-ink)]">
                Description
              </label>
              <textarea
                id="group-description"
                value={description}
                maxLength={500}
                rows={3}
                placeholder="What is this group for?"
                onChange={(e) => setDescription(e.target.value)}
                className="w-full resize-none rounded-[var(--tm-radius-md)] border border-[var(--tm-border)] bg-[var(--tm-card)] px-3.5 py-2.5 text-[14px] text-[var(--tm-ink)] outline-none placeholder:text-[var(--tm-ink-muted)] focus:border-[var(--tm-ink-muted)]"
              />
            </div>
            <Select
              label="Linked subfolder"
              value={subfolderId}
              onChange={(e) => setSubfolderId(e.target.value)}
              options={[
                { value: '', label: 'No link' },
                // keep showing a link the creator can no longer pick (e.g. left that subfolder)
                ...(group.subfolder && !subfolders.some((s) => s.value === group.subfolder!.id) ? [{ value: group.subfolder.id, label: group.subfolder.name }] : []),
                ...subfolders
              ]}
            />
            <div className="flex justify-end">
              <Button size="sm" disabled={!dirty || !name.trim()} onClick={save}>
                Save changes
              </Button>
            </div>
          </div>
        ) : (
          group.subfolder && (
            <button
              type="button"
              onClick={() => navigate(`${prefix}/projects/${group.subfolder!.project_id}/subfolders/${group.subfolder!.id}`)}
              className="flex items-center gap-2 text-[13px] font-semibold text-[var(--tm-primary-dark)] hover:underline"
            >
              <Link2 className="h-4 w-4" />
              Linked to {group.subfolder.name}
            </button>
          )
        )}

        <section>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-[13px] font-extrabold text-[var(--tm-ink)]">{group.members.length} members</h3>
            {!isClient && !group.direct && group.can_manage && (
              <Button size="sm" variant="outline" onClick={() => setAdding((v) => !v)} leftIcon={<UserPlus className="h-4 w-4" />}>
                Add people
              </Button>
            )}
          </div>
          {adding && (
            <div className="mb-3 space-y-2">
              <PeoplePickerList people={outside} selected={picked} onChange={setPicked} emptyText="Everyone is already in this group." />
              <div className="flex justify-end">
                <Button size="sm" disabled={picked.length === 0} onClick={add}>
                  Add {picked.length || ''}
                </Button>
              </div>
            </div>
          )}
          <ul className="divide-y divide-[var(--tm-border)] rounded-[var(--tm-radius-md)] border border-[var(--tm-border)]">
            {group.members.map((u) => (
              <li key={u.id} className="flex items-center gap-3 px-3 py-2">
                <MemberIdentity user={u} isMe={u.id === me.id} />
                {u.id === group.created_by && (
                  <span className="rounded-full bg-[var(--tm-primary-soft)] px-2 py-0.5 text-[10.5px] font-bold text-[var(--tm-primary-dark)]">Creator</span>
                )}
                {admins.includes(u.id) && (
                  <span className="rounded-full bg-[var(--tm-success-bg)] px-2 py-0.5 text-[10.5px] font-bold text-[var(--tm-success)]">Admin</span>
                )}
                {u.role === 'client' && (
                  <span className="rounded-full bg-[var(--tm-info-bg)] px-2 py-0.5 text-[10.5px] font-bold text-[var(--tm-info)]">Client</span>
                )}
                {isClient && u.id !== me.id && u.role !== 'client' && (
                  <Link to={`/client/calendar?people=${u.id}`} className="ml-auto inline-flex" onClick={onClose}>
                    <Button type="button" variant="ghost" size="sm" aria-label={`Book a meeting with ${u.name}`} title="Book a meeting" leftIcon={<CalendarClock className="h-4 w-4" />}>
                      Book a meeting
                    </Button>
                  </Link>
                )}
                {group.can_manage && u.id !== me.id && (
                  <span className="ml-auto flex items-center">
                    {u.role !== 'client' &&
                      (admins.includes(u.id) ? (
                        <Button variant="ghost" size="sm" aria-label={`Remove ${u.name} as admin`} title="Remove as admin" onClick={() => void setAdmin(u, false)}>
                          <ShieldOff className="h-4 w-4 text-[var(--tm-ink-soft)]" />
                        </Button>
                      ) : (
                        <Button variant="ghost" size="sm" aria-label={`Make ${u.name} an admin`} title="Make admin" onClick={() => void setAdmin(u, true)}>
                          <ShieldCheck className="h-4 w-4 text-[var(--tm-ink-soft)]" />
                        </Button>
                      ))}
                    <Button variant="ghost" size="sm" aria-label={`Remove ${u.name}`} onClick={() => remove(u)}>
                      <UserMinus className="h-4 w-4 text-[var(--tm-danger)]" />
                    </Button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>

        {group.can_invite && <InviteSection group={group} />}

        <div className="flex flex-wrap justify-end gap-3 border-t border-[var(--tm-border)] pt-5">
          {!group.direct && (
            <Button variant="outline" onClick={leave} leftIcon={<LogOut className="h-4 w-4" />}>
              Leave group
            </Button>
          )}
          {!group.direct && (
            <Button variant="outline" onClick={blockGroup} leftIcon={<Ban className="h-4 w-4" />}>
              Block group
            </Button>
          )}
          {other && other.role !== 'admin' && (
            <Button variant="outline" onClick={blockPerson} leftIcon={<Ban className="h-4 w-4" />}>
              Block {other.name.split(' ')[0]}
            </Button>
          )}
          {group.can_manage && (
            <Button variant="danger" onClick={destroy} leftIcon={<Trash2 className="h-4 w-4" />}>
              Delete group
            </Button>
          )}
        </div>
      </div>
      )}
    </Modal>
  );
};
