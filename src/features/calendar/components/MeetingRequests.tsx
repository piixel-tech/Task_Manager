import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { addMinutes, format, parseISO } from 'date-fns';
import { CalendarPlus, Plus, X } from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/Card';
import { DateTimeInput } from '../../../components/ui/DateTimeInput';
import { Input, Textarea } from '../../../components/ui/Input';
import { Modal } from '../../../components/ui/Modal';
import { Select } from '../../../components/ui/Select';
import { StatusChip, type ChipTone } from '../../../components/ui/StatusChip';
import { useConfirm } from '../../../hooks/useConfirm';
import { useFieldErrors } from '../../../hooks/useFieldErrors';
import { meetingApi, type MeetingRequest, type MeetingRequestStatus } from '../../../services/http/meetingApi';
import type { Slot } from '../../../services/http/portalApi';
import { useClientData } from '../../client/useClientData';
import { MeetLink } from '../../google/MeetButtons';

const STATUS: Record<MeetingRequestStatus, { label: string; tone: ChipTone }> = {
  pending: { label: 'Waiting for the team', tone: 'warn' },
  suggested: { label: 'Another time suggested', tone: 'info' },
  accepted: { label: 'Booked', tone: 'ok' },
  cancelled: { label: 'Withdrawn', tone: 'neutral' }
};

const MAX_SLOTS = 3;
const LENGTHS = [30, 60, 90, 120];

export const slotText = (s: Slot) => `${format(parseISO(s.start), 'EEE d MMM, HH:mm')} - ${format(parseISO(s.end), 'HH:mm')}`;

/** Up to three times, each a date and a start, all of one length. */
const SlotFields: React.FC<{ times: string[]; onTimes: (t: string[]) => void; minutes: number; onMinutes: (m: number) => void; error?: string }> = ({
  times,
  onTimes,
  minutes,
  onMinutes,
  error
}) => (
  <div className="space-y-3" data-field="slots">
    <div className="sm:w-48">
      <Select label="How long" value={String(minutes)} onChange={(e) => onMinutes(Number(e.target.value))} options={LENGTHS.map((m) => ({ value: String(m), label: `${m} minutes` }))} />
    </div>
    {times.map((t, index) => (
      <div key={index} className="flex items-end gap-2">
        <DateTimeInput label={`Time ${index + 1}`} value={t} onChange={(v) => onTimes(times.map((x, n) => (n === index ? v : x)))} />
        {times.length > 1 && (
          <Button type="button" variant="ghost" size="sm" aria-label={`Remove time ${index + 1}`} onClick={() => onTimes(times.filter((_, n) => n !== index))}>
            <X className="h-4 w-4" />
          </Button>
        )}
      </div>
    ))}
    {times.length < MAX_SLOTS && (
      <Button type="button" variant="ghost" size="sm" onClick={() => onTimes([...times, ''])} leftIcon={<Plus className="h-4 w-4" />}>
        Add another time
      </Button>
    )}
    {error && <p className="text-[12px] font-medium text-[var(--tm-danger)]">{error}</p>}
  </div>
);

/** The filled-in times as slots, or what is wrong with them. */
function readSlots(times: string[], minutes: number): Slot[] | string {
  const filled = times.filter((t) => t.length >= 16);
  if (!filled.length) return 'Pick at least one date and time';
  const starts = filled.map((t) => new Date(t));
  if (starts.some((d) => d <= new Date())) return 'Pick times in the future';
  return starts.map((d) => ({ start: d.toISOString(), end: addMinutes(d, minutes).toISOString() }));
}

/** A client offers times to the project's heads. */
export const RequestMeetingButton: React.FC<{ projectId: string; onSent: () => void }> = ({ projectId, onSent }) => {
  const confirm = useConfirm();
  const f = useFieldErrors<'title' | 'slots'>();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [minutes, setMinutes] = useState(30);
  const [times, setTimes] = useState(['']);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const slots = readSlots(times, minutes);
    if (!title.trim() || typeof slots === 'string')
      return f.fail({ ...(title.trim() ? {} : { title: 'Say what the meeting is about' }), ...(typeof slots === 'string' ? { slots } : {}) });
    f.reset();
    const ok = await confirm({
      title: 'Send this meeting request?',
      message: 'The project heads get it. One of them accepts a time or suggests another.',
      confirmLabel: 'Send request',
      send: true,
      action: async () => {
        await meetingApi.create({ project_id: projectId, title: title.trim(), note: note.trim(), slots });
      },
      successTitle: 'Request sent'
    });
    if (ok) {
      setOpen(false);
      setTitle('');
      setNote('');
      setTimes(['']);
      onSent();
    }
  };

  return (
    <>
      <Button onClick={() => setOpen(true)} leftIcon={<CalendarPlus className="h-4 w-4" />}>
        Request a meeting
      </Button>
      <Modal isOpen={open} onClose={() => setOpen(false)} title="Request a meeting" description="Offer the times that suit you." maxWidth="lg">
        <form noValidate onSubmit={submit} className="space-y-4">
          <div data-field="title">
            <Input
              label="What is it about?"
              maxLength={200}
              value={title}
              error={f.errors.title}
              onChange={(e) => {
                setTitle(e.target.value);
                f.clear('title');
              }}
            />
          </div>
          <SlotFields
            times={times}
            onTimes={(t) => {
              setTimes(t);
              f.clear('slots');
            }}
            minutes={minutes}
            onMinutes={setMinutes}
            error={f.errors.slots}
          />
          <Textarea label="Note (optional)" rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="flex justify-end gap-3 border-t border-[var(--tm-border)] pt-5">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Send request</Button>
          </div>
        </form>
      </Modal>
    </>
  );
};

const SuggestModal: React.FC<{ request: MeetingRequest | null; onClose: () => void; onSent: () => void }> = ({ request, onClose, onSent }) => {
  const confirm = useConfirm();
  const f = useFieldErrors<'slots'>();
  const [times, setTimes] = useState(['']);
  const [minutes, setMinutes] = useState(30);
  const [note, setNote] = useState('');
  useEffect(() => {
    setTimes(['']);
    setNote('');
  }, [request?.id]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!request) return;
    const slots = readSlots(times, minutes);
    if (typeof slots === 'string') return f.fail({ slots });
    f.reset();
    const ok = await confirm({
      title: 'Suggest these times?',
      message: `${request.client.name} is told and can accept one of them.`,
      confirmLabel: 'Send suggestion',
      send: true,
      action: async () => {
        await meetingApi.suggest(request.id, slots, note.trim());
      },
      successTitle: 'Suggestion sent'
    });
    if (ok) {
      onClose();
      onSent();
    }
  };

  return (
    <Modal isOpen={request !== null} onClose={onClose} title="Suggest another time" description={request?.title} maxWidth="lg">
      <form noValidate onSubmit={submit} className="space-y-4">
        <SlotFields
          times={times}
          onTimes={(t) => {
            setTimes(t);
            f.clear('slots');
          }}
          minutes={minutes}
          onMinutes={setMinutes}
          error={f.errors.slots}
        />
        <Textarea label="Note (optional, the client reads it)" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
        <div className="flex justify-end gap-3 border-t border-[var(--tm-border)] pt-5">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit">Send suggestion</Button>
        </div>
      </form>
    </Modal>
  );
};

const RequestRow: React.FC<{ request: MeetingRequest; highlighted: boolean; onChanged: () => void; onSuggest: () => void }> = ({
  request: r,
  highlighted,
  onChanged,
  onSuggest
}) => {
  const confirm = useConfirm();
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (highlighted) row.current?.scrollIntoView?.({ block: 'center' });
  }, [highlighted]);
  const status = STATUS[r.status];
  const offered = r.status === 'suggested' ? r.suggested_slots : r.slots;

  const accept = async (slot: Slot) => {
    const ok = await confirm({
      title: 'Book this time?',
      message: `${slotText(slot)}. The meeting goes on both calendars, with a Google Meet link and invitation when Google is connected.`,
      confirmLabel: 'Book meeting',
      send: true,
      action: async () => {
        await meetingApi.accept(r.id, slot.start);
      },
      successTitle: 'Meeting booked'
    });
    if (ok) onChanged();
  };

  const withdraw = async () => {
    const ok = await confirm({
      title: 'Withdraw this request?',
      message: 'The team is told you no longer need this meeting.',
      confirmLabel: 'Withdraw',
      danger: true,
      action: async () => {
        await meetingApi.withdraw(r.id);
      },
      successTitle: 'Request withdrawn'
    });
    if (ok) onChanged();
  };

  return (
    <li
      ref={row}
      aria-label={r.title}
      className={`space-y-2 break-words rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] p-4 ${highlighted ? 'ring-2 ring-[var(--tm-primary)]' : ''}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13.5px] font-bold text-[var(--tm-ink)]">{r.title}</p>
        <StatusChip size="sm" tone={status.tone} status={status.label} />
      </div>
      <p className="text-[12px] text-[var(--tm-ink-muted)]">
        {r.client.name}
        {r.client_company && ` (${r.client_company})`} · {r.project.name}
      </p>
      {r.note && <p className="whitespace-pre-wrap break-words text-[13px] text-[var(--tm-ink)]">{r.note}</p>}
      {r.status === 'suggested' && r.suggested_by && (
        <p className="text-[12.5px] text-[var(--tm-ink-soft)]">
          {r.suggested_by.name} suggested another time{r.reply ? `: ${r.reply}` : '.'}
        </p>
      )}
      {r.meeting ? (
        <div className="flex flex-wrap items-center gap-3 text-[13px] font-semibold text-[var(--tm-ink)]">
          <span>
            {slotText(r.meeting)}
            {r.answered_by && ` · with ${r.answered_by.name}`}
          </span>
          <MeetLink url={r.meet_url} />
        </div>
      ) : (
        r.status !== 'cancelled' && (
          <ul className="space-y-1.5">
            {offered.map((s) => (
              <li key={s.start} className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13px] tabular-nums text-[var(--tm-ink)]">{slotText(s)}</span>
                {r.can_accept && (
                  <Button size="sm" aria-label={`Accept ${slotText(s)}`} onClick={() => void accept(s)}>
                    Accept
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )
      )}
      {(r.can_suggest || r.can_cancel) && (
        <div className="flex flex-wrap justify-end gap-2">
          {r.can_suggest && (
            <Button variant="outline" size="sm" onClick={onSuggest}>
              Suggest another time
            </Button>
          )}
          {r.can_cancel && (
            <Button variant="ghost" size="sm" onClick={() => void withdraw()}>
              Withdraw
            </Button>
          )}
        </div>
      )}
    </li>
  );
};

/**
 * Meeting requests, for both sides. A client sees their own for one project; the team sees the open ones of the projects they head
 * (admins: all). Nothing is drawn while there is nothing to show.
 */
export const MeetingRequests: React.FC<{ projectId?: string; openOnly?: boolean; reloadKey?: number; onChanged?: () => void }> = ({
  projectId,
  openOnly,
  reloadKey = 0,
  onChanged
}) => {
  const [params] = useSearchParams();
  const asked = params.get('request');
  const { data, error, reload } = useClientData(`meetings:${projectId ?? 'all'}:${reloadKey}`, () => meetingApi.list(projectId));
  const [suggesting, setSuggesting] = useState<MeetingRequest | null>(null);
  const rows = (data ?? []).filter((r) => !openOnly || r.status === 'pending' || r.status === 'suggested' || r.id === asked);

  const changed = () => {
    reload();
    onChanged?.();
  };

  if (error) return <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>;
  if (rows.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base font-extrabold">Meeting requests</CardTitle>
        <CardDescription>{openOnly ? 'Clients asking for a meeting.' : 'The meetings you have asked for.'}</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="space-y-3">
          {rows.map((r) => (
            <RequestRow key={r.id} request={r} highlighted={r.id === asked} onChanged={changed} onSuggest={() => setSuggesting(r)} />
          ))}
        </ul>
      </CardContent>
      <SuggestModal request={suggesting} onClose={() => setSuggesting(null)} onSent={changed} />
    </Card>
  );
};
