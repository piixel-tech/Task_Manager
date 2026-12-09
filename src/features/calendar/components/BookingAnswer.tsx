import React, { useEffect, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { Check, Clock, X } from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { Input, Textarea } from '../../../components/ui/Input';
import { Modal } from '../../../components/ui/Modal';
import { StatusChip } from '../../../components/ui/StatusChip';
import { toast } from '../../../store/useToastStore';
import { bookingApi, type Booking, type BookingResponse } from '../../../services/http/calendarApi';

const WORD = { accepted: 'Accepted', declined: 'Declined', suggested: 'Suggested another time' } as const;
const TONE = { accepted: 'ok', declined: 'bad', suggested: 'warn' } as const;

/** Who answered a booking and how; read by the people in the meeting (the client who booked it sees their team's answers here). */
export const BookingResponses: React.FC<{ bookingId: string; reloadKey?: number }> = ({ bookingId, reloadKey }) => {
  const [rows, setRows] = useState<BookingResponse[]>([]);
  useEffect(() => {
    let live = true;
    bookingApi.responses(bookingId).then((r) => live && setRows(r)).catch(() => live && setRows([]));
    return () => {
      live = false;
    };
  }, [bookingId, reloadKey]);
  if (rows.length === 0) return null;
  return (
    <ul className="mt-2 space-y-1" aria-label="Answers">
      {rows.map((r) => (
        <li key={r.user_id} className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--tm-ink-soft)]">
          <span className="font-semibold text-[var(--tm-ink)]">{r.name}</span>
          <StatusChip tone={TONE[r.response]} size="sm">
            {WORD[r.response]}
          </StatusChip>
          {r.suggested_start && r.suggested_end && (
            <span className="tabular-nums">
              {format(parseISO(r.suggested_start), 'EEE d MMM, HH:mm')} - {format(parseISO(r.suggested_end), 'HH:mm')}
            </span>
          )}
          {r.note && <span className="italic">“{r.note}”</span>}
        </li>
      ))}
    </ul>
  );
};

const local = (iso: string) => format(parseISO(iso), "yyyy-MM-dd'T'HH:mm");

/** Accept, decline or suggest another time for a booking I was put in. */
export const BookingAnswer: React.FC<{ booking: Booking; onAnswered?: () => void }> = ({ booking, onAnswered }) => {
  const [mode, setMode] = useState<'declined' | 'suggested' | null>(null);
  const [note, setNote] = useState('');
  const [start, setStart] = useState(() => local(booking.start));
  const [busy, setBusy] = useState(false);
  const length = parseISO(booking.end).getTime() - parseISO(booking.start).getTime();

  const send = async (response: 'accepted' | 'declined' | 'suggested') => {
    setBusy(true);
    try {
      const from = new Date(start);
      await bookingApi.respond(booking.id, {
        response,
        note: note.trim() || undefined,
        ...(response === 'suggested' ? { suggested_start: from.toISOString(), suggested_end: new Date(from.getTime() + length).toISOString() } : {})
      });
      toast.success(response === 'accepted' ? 'Accepted' : response === 'declined' ? 'Declined' : 'Suggestion sent', 'The person who booked is told.');
      setMode(null);
      setNote('');
      onAnswered?.();
    } catch (err) {
      toast.error('Could not send your answer', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <Button size="sm" variant="outline" isLoading={busy} onClick={() => void send('accepted')} leftIcon={<Check className="h-3.5 w-3.5" />}>
          Accept
        </Button>
        <Button size="sm" variant="outline" onClick={() => setMode('declined')} leftIcon={<X className="h-3.5 w-3.5" />}>
          Decline
        </Button>
        <Button size="sm" variant="outline" onClick={() => setMode('suggested')} leftIcon={<Clock className="h-3.5 w-3.5" />}>
          Suggest a time
        </Button>
      </div>
      <Modal isOpen={mode !== null} onClose={() => setMode(null)} title={mode === 'declined' ? 'Decline this meeting' : 'Suggest another time'} description={booking.title} maxWidth="md">
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (mode) void send(mode);
          }}
        >
          {mode === 'suggested' && <Input label="New start" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />}
          <Textarea label="Note (optional)" rows={3} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="flex justify-end gap-3 border-t border-[var(--tm-border)] pt-5">
            <Button type="button" variant="outline" onClick={() => setMode(null)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={busy} variant={mode === 'declined' ? 'danger' : 'primary'}>
              {mode === 'declined' ? 'Decline' : 'Send suggestion'}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
};
