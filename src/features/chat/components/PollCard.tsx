import React, { useState } from 'react';
import { BarChart3, Check, Square, CheckSquare } from 'lucide-react';
import { Avatar } from '../../../components/ui/Avatar';
import { Modal } from '../../../components/ui/Modal';
import { chatApi, type ChatGroup, type ChatMessage } from '../../../services/http/chatApi';
import { useChatStore } from '../../../store/useChatStore';
import { toast } from '../../../store/useToastStore';

/** A poll in the conversation: each option with its count and a bar, tap to vote or change your vote, and who voted for what. */
export const PollCard: React.FC<{ message: ChatMessage; group: ChatGroup; meId: string }> = ({ message: m, group, meId }) => {
  const poll = m.poll;
  const [busy, setBusy] = useState(false);
  const [viewing, setViewing] = useState(false);
  if (!poll) return null;

  const total = new Set(poll.options.flatMap((o) => o.voter_ids)).size; // people who voted
  const mine = poll.options.filter((o) => o.voter_ids.includes(meId)).map((o) => o.id);
  const person = (id: string) => group.members.find((u) => u.id === id);

  const vote = async (optionId: string) => {
    if (busy || m.local) return;
    const next = poll.multiple ? (mine.includes(optionId) ? mine.filter((x) => x !== optionId) : [...mine, optionId]) : mine.includes(optionId) ? [] : [optionId];
    // Shown at once; the server's answer (and everyone else's live update) replaces it.
    const options = poll.options.map((o) => ({ ...o, voter_ids: next.includes(o.id) ? [...o.voter_ids.filter((v) => v !== meId), meId] : o.voter_ids.filter((v) => v !== meId) }));
    useChatStore.getState().upsertMessage({ ...m, poll: { ...poll, options } });
    setBusy(true);
    try {
      useChatStore.getState().upsertMessage(await chatApi.votePoll(m.id, next));
    } catch (err) {
      useChatStore.getState().upsertMessage(m);
      toast.error(err instanceof Error ? err.message : 'Could not save your vote');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="tc-card w-72 max-w-full" role="group" aria-label={`Poll: ${poll.question}`}>
      <p className="flex items-start gap-2 text-[14px] font-bold text-[var(--tm-ink)]">
        <BarChart3 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--tm-ink-soft)]" />
        <span className="min-w-0 break-words">{poll.question}</span>
      </p>
      <p className="mb-2 mt-0.5 text-[11.5px] text-[var(--tm-ink-muted)]">{poll.multiple ? 'Select one or more' : 'Select one'}</p>
      <ul className="space-y-1.5">
        {poll.options.map((o) => {
          const count = o.voter_ids.length;
          const chosen = mine.includes(o.id);
          const pct = total ? Math.round((count / total) * 100) : 0;
          return (
            <li key={o.id}>
              <button
                type="button"
                onClick={() => void vote(o.id)}
                aria-pressed={chosen}
                aria-label={`${o.text}, ${count} ${count === 1 ? 'vote' : 'votes'}${chosen ? ', your vote' : ''}`}
                className="relative block w-full overflow-hidden rounded-[var(--tm-radius-md)] bg-[var(--tm-bg-sunken)] px-3 py-2 text-left"
              >
                <span aria-hidden className={`absolute inset-y-0 left-0 transition-[width] duration-300 ${chosen ? 'bg-[var(--tm-ink)]/20' : 'bg-[var(--tm-ink)]/10'}`} style={{ width: `${pct}%` }} />
                <span className="relative flex items-center gap-2">
                  {poll.multiple ? (
                    chosen ? <CheckSquare className="h-4 w-4 shrink-0" /> : <Square className="h-4 w-4 shrink-0 text-[var(--tm-ink-muted)]" />
                  ) : (
                    <span className={`grid h-4 w-4 shrink-0 place-items-center rounded-full border-2 ${chosen ? 'border-[var(--tm-ink)] bg-[var(--tm-ink)] text-[var(--tm-card)]' : 'border-[var(--tm-border-strong)]'}`}>{chosen && <Check className="h-2.5 w-2.5" strokeWidth={4} />}</span>
                  )}
                  <span className="min-w-0 flex-1 break-words text-[13.5px] text-[var(--tm-ink)]">{o.text}</span>
                  <span className="shrink-0 text-[12px] font-semibold tabular-nums text-[var(--tm-ink-soft)]">{count}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mt-2 flex items-center justify-between text-[12px] text-[var(--tm-ink-muted)]">
        <span>
          {total} {total === 1 ? 'person' : 'people'} voted
        </span>
        <button type="button" onClick={() => setViewing(true)} className="font-semibold text-[var(--tm-ink-soft)] hover:text-[var(--tm-ink)] hover:underline">
          View votes
        </button>
      </div>

      <Modal isOpen={viewing} onClose={() => setViewing(false)} title="Poll votes" maxWidth="md">
        <p className="mb-3 text-[14px] font-bold text-[var(--tm-ink)]">{poll.question}</p>
        <div className="space-y-4">
          {poll.options.map((o) => (
            <section key={o.id}>
              <h3 className="flex items-center justify-between text-[13px] font-extrabold text-[var(--tm-ink)]">
                {o.text}
                <span className="font-semibold tabular-nums text-[var(--tm-ink-muted)]">{o.voter_ids.length}</span>
              </h3>
              <ul className="divide-y divide-[var(--tm-border)]">
                {o.voter_ids.length === 0 && <li className="py-1.5 text-[12.5px] text-[var(--tm-ink-muted)]">No votes</li>}
                {o.voter_ids.map((id) => (
                  <li key={id} className="flex items-center gap-2.5 py-1.5">
                    <Avatar name={person(id)?.name ?? '?'} src={person(id)?.avatar_url ?? undefined} size="xs" />
                    <span className="text-[13.5px] text-[var(--tm-ink)]">{id === meId ? 'You' : (person(id)?.name ?? 'Former member')}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </Modal>
    </div>
  );
};
