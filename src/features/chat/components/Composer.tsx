import { DateTimeInput } from '../../../components/ui/DateTimeInput';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { SendFlight } from '../../../components/ui/SendButton';
import { ArrowLeft, ArrowRight, ArrowUp, CalendarClock, FileText, Image as ImageIcon, Lock, Mic, Send, ShieldQuestion, Square, Trash2, Upload, X } from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { Modal } from '../../../components/ui/Modal';
import { FloatingMenu } from '../../../components/ui/FloatingMenu';
import { RichEditor, type MentionPerson, type RichEditorHandle } from '../../../components/editor/RichEditor';
import { useConfirm } from '../../../hooks/useConfirm';
import { toast } from '../../../store/useToastStore';
import { socket } from '../../../services/socket';
import { assetApi, type Asset } from '../../../services/http/taskApi';
import { isJobCancelled } from '../../../services/jobs';
import { AttachMenu } from '../../google/AttachMenu';
import { AuthImage } from '../../../components/ui/AuthImage';
import { useDraftStore } from '../../../store/useDraftStore';
import { plainText } from '../../reviews/reviewData';
import { isLocalId, localAsset, useOutboxStore } from '../../../store/useOutboxStore';
import { NetworkError } from '../../../services/api';
import { chatApi, type ChatGroup, type ChatMessage, type GifItem, type SendInput } from '../../../services/http/chatApi';
import { ChatPicker } from './ChatPicker';
import { Emojified } from '../../../utils/fluentEmoji';
import type { GifKind } from './GifPicker';
import { PollModal } from './PollModal';
import { mmss, previewOf, scheduleOptions, toLocalInput, whenLabel } from '../chatUtils';

const TYPING_EVERY_MS = 2500;
const MAX_VOICE_SECONDS = 300;
const MIN_VOICE_SECONDS = 1;
/** Hold the mic: slide left this far to cancel, up this far to lock (hands-free). A quick tap locks too. */
const CANCEL_PX = 90;
const LOCK_PX = 70;
const TAP_MS = 350;
const MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];

interface Props {
  group: ChatGroup;
  meId: string;
  replyTo: ChatMessage | null;
  onCancelReply: () => void;
  /** Team members only: open the "request client approval" form. */
  onRequestApproval?: () => void;
  /** A message was scheduled (so the Scheduled count can refresh). */
  onScheduled?: () => void;
  /** "Send later" (right-click or hold the send button). Off for clients. */
  canSchedule?: boolean;
}

/** Message box: rich text with @mentions, files and photos, voice notes, and "send later". */
export const Composer: React.FC<Props> = ({ group, meId, replyTo, onCancelReply, onRequestApproval, onScheduled, canSchedule = true }) => {
  const groupId = group.id;
  const confirm = useConfirm();
  const outbox = useOutboxStore.getState();
  const editor = useRef<RichEditorHandle>(null);
  const lastTyping = useRef(0);
  // An unsent message is kept per chat (and per person, in this browser): it comes back when you return to the chat or reload.
  const saved = useRef(useDraftStore.getState().drafts[groupId]);
  const latest = useRef({ html: saved.current?.html ?? '', text: saved.current?.text ?? '' });
  const draftTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const replyRef = useRef(replyTo);
  replyRef.current = replyTo;
  const keepDraft = () => useDraftStore.getState().save(groupId, { ...latest.current, reply: replyRef.current });
  const [empty, setEmpty] = useState(!(saved.current?.text ?? '').trim());
  const [busy, setBusy] = useState(false);
  const [attachments, setAttachments] = useState<Asset[]>([]);
  const [captions, setCaptions] = useState<Record<string, string>>({}); // a caption per picture (by file id)
  const [dragging, setDragging] = useState(false);
  const [menu, setMenu] = useState(false);
  const [polling, setPolling] = useState(false);
  const mediaInput = useRef<HTMLInputElement>(null);
  const sendBox = useRef<HTMLDivElement>(null); // the "send later" menu opens above it
  const [custom, setCustom] = useState(false);
  const [customWhen, setCustomWhen] = useState('');

  const people: MentionPerson[] = useMemo(() => group.members.filter((u) => u.id !== meId).map((u) => ({ id: u.id, name: u.name, role: u.role })), [group.members, meId]);

  // Voice recording
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const recorder = useRef<{ mr: MediaRecorder; stream: MediaStream; started: number; send: boolean } | null>(null);
  const [locked, setLocked] = useState(false); // hands-free: stop / send / discard buttons instead of holding
  const [hold, setHold] = useState<{ dx: number; dy: number } | null>(null); // while the mic is held: how far it has slid
  const afterStart = useRef<null | 'send' | 'cancel' | 'lock'>(null); // the finger was lifted before the microphone was ready

  // Uploaded but never sent: don't leave them behind when the box goes away.
  const leftovers = useRef<Asset[]>([]);
  leftovers.current = attachments;
  useEffect(
    () => () => {
      stopRecording(false);
      leftovers.current.filter((a) => !isLocalId(a.id)).forEach((a) => assetApi.remove(a.id).catch(() => {}));
    },
    [] // eslint-disable-line react-hooks/exhaustive-deps
  );

  useEffect(() => {
    if (replyTo) editor.current?.focus();
  }, [replyTo]);

  // The reply being written to is part of the draft; and what is in the box is saved when you leave.
  useEffect(() => {
    keepDraft();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replyTo?.id]);
  useEffect(
    () => () => {
      clearTimeout(draftTimer.current);
      keepDraft();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const canSend = !empty || attachments.length > 0;
  /** Counts sends, so the little plane flies once per message. */
  const [flights, setFlights] = useState(0);

  /**
   * Send one message. It shows at once (clock), the outbox posts it in order and keeps it if the connection is down;
   * a failure shows on the message itself with Try again / Delete.
   */
  const post = async (input: SendInput, assets: Asset[] = attachments) => {
    outbox.queue(groupId, { ...input, reply_to: replyTo?.id }, { assets, replyTo });
    onCancelReply();
  };

  /** A sticker or GIF was picked: it is sent by its Giphy address, so nothing is downloaded or uploaded and it shows in the chat at once
   *  (the outbox puts it on screen before the server answers). */
  const sendGif = async (item: GifItem, kind: GifKind): Promise<boolean> => {
    try {
      await post({ type: 'image', body: '', html: false, gif: { id: item.id, kind, title: item.title, preview_url: item.preview_url, url: item.url, width: item.width, height: item.height } }, []);
      return true;
    } finally {
      editor.current?.focus();
    }
  };

  const send = async () => {
    if (!canSend || busy) return;
    setBusy(true);
    setFlights((n) => n + 1);
    const html = editor.current?.isEmpty() ? '' : (editor.current?.html() ?? '');
    try {
      if (attachments.length === 0) {
        await post({ type: 'text', body: html, html: true });
      } else {
        // Pictures first, as one album when there are several (each with its own caption), then any other files one by one.
        // The text rides along on the first message. Sent files leave the tray, so a retry doesn't repeat them.
        const images = attachments.filter((a) => a.mime.startsWith('image/'));
        const rest = attachments.filter((a) => !a.mime.startsWith('image/'));
        let text = html;
        const taken = () => {
          const t = text;
          text = '';
          return t;
        };
        if (images.length >= 2) {
          await post({ type: 'image', album: images.map((a) => ({ file_id: a.id, caption: (captions[a.id] ?? '').trim() })), body: taken(), html: true });
          setAttachments((cur) => cur.filter((x) => !images.some((a) => a.id === x.id)));
        } else if (images.length === 1) {
          const a = images[0];
          const caption = (captions[a.id] ?? '').trim().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
          await post({ type: 'image', file_id: a.id, body: text || (caption ? `<p>${caption}</p>` : ''), html: true });
          text = '';
          setAttachments((cur) => cur.filter((x) => x.id !== a.id));
        }
        for (const a of rest) {
          await post({ type: 'file', file_id: a.id, body: taken(), html: true });
          setAttachments((cur) => cur.filter((x) => x.id !== a.id));
        }
      }
      clearTimeout(draftTimer.current);
      latest.current = { html: '', text: '' };
      useDraftStore.getState().clear(groupId);
      editor.current?.clear();
      setCaptions({});
    } catch {
      // What wasn't sent stays in the box.
    } finally {
      setBusy(false);
      editor.current?.focus();
    }
  };

  /** Move a file one place in the tray: the order they are sent in, and the order of the pictures in an album. */
  const move = (index: number, by: -1 | 1) =>
    setAttachments((cur) => {
      const to = index + by;
      if (to < 0 || to >= cur.length) return cur;
      const next = [...cur];
      [next[index], next[to]] = [next[to], next[index]];
      return next;
    });

  // Files pasted from the clipboard (a screenshot, a copied file) or dropped on the box. Pasted text is left to the editor.
  const onPaste = (e: React.ClipboardEvent) => {
    const files = Array.from(e.clipboardData?.files ?? []);
    if (!files.length || recording) return;
    e.preventDefault();
    e.stopPropagation();
    void attach(files);
  };
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
  const onDragOver = (e: React.DragEvent) => {
    if (!hasFiles(e) || recording) return;
    e.preventDefault();
    setDragging(true);
  };
  const onDrop = (e: React.DragEvent) => {
    if (!hasFiles(e) || recording) return;
    e.preventDefault();
    setDragging(false);
    void attach(Array.from(e.dataTransfer.files));
  };

  const attach = async (files: File[]) => {
    if (!files.length) return;
    setBusy(true);
    try {
      // Offline: keep the files on this device; they upload when the message goes out.
      if (!navigator.onLine) return setAttachments((cur) => [...cur, ...files.map(localAsset)]);
      const uploaded = await assetApi.upload(files);
      setAttachments((cur) => [...cur, ...uploaded]);
    } catch (err) {
      if (err instanceof NetworkError) setAttachments((cur) => [...cur, ...files.map(localAsset)]);
      else if (!isJobCancelled(err)) toast.error(err instanceof Error ? err.message : 'Could not upload the file');
    } finally {
      setBusy(false);
    }
  };

  const dropAttachment = (a: Asset) => {
    setAttachments((cur) => cur.filter((x) => x.id !== a.id));
    if (!isLocalId(a.id)) assetApi.remove(a.id).catch(() => {});
  };

  const schedule = async (when: Date) => {
    if (!canSend) return;
    if (attachments.some((a) => isLocalId(a.id))) return void toast.error('Files added offline can only be sent now', 'Connect, and attach them again to send them later.');
    const ok = await confirm({
      title: 'Schedule this message?',
      message: `It will be sent to “${group.name}” ${whenLabel(when)}, from you, like a normal message. You can edit or cancel it from Scheduled until then.`,
      confirmLabel: 'Schedule',
      action: async () => {
        const html = editor.current?.isEmpty() ? '' : (editor.current?.html() ?? '');
        await chatApi.schedule(groupId, { body: html, file_ids: attachments.map((a) => a.id), send_at: when.toISOString() });
      },
      successTitle: 'Message scheduled'
    });
    if (ok) {
      leftovers.current = []; // the scheduled message owns these files now
      setAttachments([]);
      editor.current?.clear();
      onScheduled?.();
    }
    return ok;
  };

  const hintTyping = () => {
    const now = Date.now();
    if (now - lastTyping.current > TYPING_EVERY_MS) {
      lastTyping.current = now;
      socket.send('typing', { group_id: groupId });
    }
  };

  // --- Voice notes ------------------------------------------------------------------------------
  const sendVoice = async (blob: Blob, seconds: number) => {
    const type = blob.type || 'audio/webm';
    const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
    // Goes through the outbox: it shows at once, uploads, then sends (and waits for the connection if it is down).
    const voice = localAsset(new File([blob], `voice-note.${ext}`, { type }));
    await post({ type: 'voice', file_id: voice.id, duration: seconds }, [voice]);
  };

  const startRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      toast.error('Voice notes are not supported in this browser');
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      toast.error('Microphone blocked', 'Allow microphone access in your browser to record voice notes.');
      return;
    }
    const mimeType = MIME_CANDIDATES.find((t) => MediaRecorder.isTypeSupported(t));
    const mr = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const chunks: Blob[] = [];
    const state = { mr, stream, started: Date.now(), send: true };
    recorder.current = state;

    mr.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
    mr.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      if (recorder.current === state) recorder.current = null;
      setRecording(false);
      setLocked(false);
      const seconds = Math.round((Date.now() - state.started) / 1000);
      if (!state.send) return;
      if (seconds < MIN_VOICE_SECONDS) return toast.info('Voice note too short', 'Hold on a little longer.');
      void sendVoice(new Blob(chunks, { type: (mr.mimeType || mimeType || 'audio/webm').split(';')[0] }), seconds);
    };
    mr.start();
    setElapsed(0);
    setRecording(true);
    const early = afterStart.current;
    afterStart.current = null;
    if (early) finishHold(early);
  };

  /** The finger came up (or slid): send, cancel, or keep recording hands-free. */
  function finishHold(action: 'send' | 'cancel' | 'lock') {
    if (!recorder.current) {
      afterStart.current = action; // still waiting for the microphone permission
      return;
    }
    if (action === 'lock') return setLocked(true);
    stopRecording(action === 'send');
  }

  /** Press the mic: recording starts at once. Release sends, slide left cancels, slide up (or a quick tap) locks it. */
  const onMicDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || recording || busy) return;
    e.preventDefault();
    const x0 = e.clientX;
    const y0 = e.clientY;
    const t0 = Date.now();
    let moved = false;
    let over = false;
    setHold({ dx: 0, dy: 0 });
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      setHold(null);
    };
    const move = (ev: PointerEvent) => {
      if (over) return;
      const dx = ev.clientX - x0;
      const dy = ev.clientY - y0;
      if (Math.abs(dx) > 8 || Math.abs(dy) > 8) moved = true;
      setHold({ dx: Math.min(0, dx), dy: Math.min(0, dy) });
      if (dy < -LOCK_PX && dx > -CANCEL_PX) {
        over = true;
        stop();
        finishHold('lock');
      }
    };
    const up = (ev: PointerEvent) => {
      if (over) return;
      over = true;
      const dx = ev.clientX - x0;
      stop();
      if (dx < -CANCEL_PX) finishHold('cancel');
      else if (!moved && Date.now() - t0 < TAP_MS) finishHold('lock'); // a click: hands-free, like on desktop
      else finishHold('send');
    };
    const cancel = () => {
      if (over) return;
      over = true;
      stop();
      finishHold('cancel');
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    void startRecording();
  };

  function stopRecording(send: boolean) {
    const r = recorder.current;
    if (!r) return;
    r.send = send;
    if (r.mr.state !== 'inactive') r.mr.stop();
  }

  // Others see "recording audio…" for as long as this goes on.
  useEffect(() => {
    if (!recording) return;
    socket.send('recording', { group_id: groupId, active: true });
    const t = setInterval(() => socket.send('recording', { group_id: groupId, active: true }), TYPING_EVERY_MS);
    return () => {
      clearInterval(t);
      socket.send('recording', { group_id: groupId, active: false });
    };
  }, [recording, groupId]);

  useEffect(() => {
    if (!recording) return;
    const t = setInterval(() => {
      const seconds = Math.floor((Date.now() - (recorder.current?.started ?? Date.now())) / 1000);
      setElapsed(seconds);
      if (seconds >= MAX_VOICE_SECONDS) stopRecording(true);
    }, 250);
    return () => clearInterval(t);
  }, [recording]);

  const presets = menu ? scheduleOptions() : [];
  const longPressed = useRef(false);
  const pressTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  return (
    <div
      onPasteCapture={onPaste}
      onDragOver={onDragOver}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDragging(false)}
      onDrop={onDrop}
      className={`relative bg-[var(--tc-area)] px-4 pb-4 pt-2 max-md:px-2 max-md:pb-[calc(0.75rem+env(safe-area-inset-bottom))] ${dragging ? 'ring-2 ring-inset ring-[var(--tm-ink)]' : ''}`}
    >
      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center bg-[var(--tm-card)]/85 text-[14px] font-semibold text-[var(--tm-ink)]" role="status">
          <span className="flex items-center gap-2">
            <Upload className="h-5 w-5" /> Drop files to attach them
          </span>
        </div>
      )}
      {replyTo && (
        <div className="mb-2 flex items-start gap-2 rounded-[var(--tm-radius-sm)] border-l-[3px] border-[var(--tm-ink)] bg-[var(--tc-other-bg)] px-3.5 py-2">
          <div className="min-w-0 flex-1 text-[12.5px]">
            <p className="font-semibold text-[var(--tm-ink)]">Replying to {replyTo.sender?.id === meId ? 'yourself' : (replyTo.sender?.name ?? 'a former member')}</p>
            <p className="line-clamp-1 text-[var(--tm-ink-soft)]"><Emojified text={previewOf(replyTo)} /></p>
          </div>
          <button type="button" aria-label="Cancel reply" onClick={onCancelReply} className="text-[var(--tm-ink-muted)] hover:text-[var(--tm-ink)]">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {attachments.length > 0 && (
        <ul className="mb-2 flex gap-2 overflow-x-auto pb-1" aria-label="Attachments">
          {attachments.map((a, i) => {
            const isImage = a.mime.startsWith('image/');
            return (
              <li key={a.id} className="relative w-32 shrink-0 rounded-[var(--tm-radius-md)] bg-[var(--tc-other-bg)] p-1.5">
                {isImage ? (
                  <AuthImage url={a.url} thumb={256} alt={a.name} className="h-20 w-full rounded-[var(--tm-radius-sm)] object-cover" placeholderClassName="h-20" eager />
                ) : (
                  <div className="grid h-20 place-items-center rounded-[var(--tm-radius-sm)] bg-[var(--tm-bg-sunken)] text-[var(--tm-ink-soft)]">
                    <FileText className="h-7 w-7" />
                  </div>
                )}
                <p className="mt-1 truncate text-[11px] font-semibold text-[var(--tm-ink)]" title={a.name}>
                  {a.name}
                </p>
                {isImage && (
                  <input
                    value={captions[a.id] ?? ''}
                    onChange={(e) => setCaptions((c) => ({ ...c, [a.id]: e.target.value }))}
                    maxLength={300}
                    placeholder="Add a caption"
                    aria-label={`Caption for ${a.name}`}
                    className="mt-1 w-full rounded-[var(--tm-radius-sm)] bg-[var(--tm-card)] px-2 py-1 text-[12px] text-[var(--tm-ink)] outline-none placeholder:text-[var(--tm-ink-muted)] focus:ring-1 focus:ring-[var(--tm-ink-muted)]"
                  />
                )}
                <div className="mt-1 flex items-center justify-between">
                  <button type="button" aria-label={`Move ${a.name} earlier`} disabled={i === 0} onClick={() => move(i, -1)} className="grid h-6 w-6 place-items-center rounded-full text-[var(--tm-ink-soft)] hover:bg-[var(--tm-bg-sunken)] disabled:opacity-30">
                    <ArrowLeft className="h-3.5 w-3.5" />
                  </button>
                  <button type="button" aria-label={`Move ${a.name} later`} disabled={i === attachments.length - 1} onClick={() => move(i, 1)} className="grid h-6 w-6 place-items-center rounded-full text-[var(--tm-ink-soft)] hover:bg-[var(--tm-bg-sunken)] disabled:opacity-30">
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
                <button type="button" aria-label={`Remove ${a.name}`} onClick={() => dropAttachment(a)} className="absolute right-1 top-1 grid h-5 w-5 place-items-center rounded-full bg-[var(--tm-card)] text-[var(--tm-ink)] shadow-soft-xs hover:bg-[var(--tm-bg-sunken)]">
                  <X className="h-3 w-3" />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {recording && !locked && hold ? (
        <div className="relative flex items-center gap-3" role="status" aria-label="Recording a voice note">
          <span className="h-3 w-3 animate-pulse rounded-full bg-[var(--tm-danger)]" />
          <span className="text-[14px] font-bold tabular-nums text-[var(--tm-ink)]">{mmss(elapsed)}</span>
          <span
            className={`flex-1 select-none text-center text-[13px] font-semibold transition-colors ${hold.dx < -CANCEL_PX ? 'text-[var(--tm-danger)]' : 'text-[var(--tm-ink-muted)]'}`}
            style={{ transform: `translateX(${Math.max(hold.dx, -CANCEL_PX) / 2}px)` }}
          >
            {hold.dx < -CANCEL_PX ? 'Release to cancel' : '‹ Slide left to cancel'}
          </span>
          <span className="pointer-events-none absolute -top-24 right-1 flex flex-col items-center gap-1 rounded-full bg-[var(--tm-card)] px-2 py-2 text-[var(--tm-ink-soft)] shadow-soft-md ring-1 ring-[var(--tm-border)]" aria-hidden>
            <Lock className="h-4 w-4" />
            <ArrowUp className="h-4 w-4" style={{ opacity: 1 - Math.min(1, Math.abs(hold.dy) / LOCK_PX) * 0.6 }} />
          </span>
          <span
            className="grid h-12 w-12 select-none place-items-center rounded-full bg-[var(--tm-danger)] text-white shadow-soft-md"
            style={{ transform: `translate(${hold.dx}px, ${hold.dy}px) scale(1.15)` }}
            aria-hidden
          >
            <Mic className="h-5 w-5" />
          </span>
        </div>
      ) : recording ? (
        <div className="flex items-center gap-3" role="status" aria-label="Recording a voice note">
          <span className="h-3 w-3 animate-pulse rounded-full bg-[var(--tm-danger)]" />
          <span className="flex-1 text-[14px] font-bold tabular-nums text-[var(--tm-ink)]">Recording… {mmss(elapsed)}</span>
          <Button type="button" variant="ghost" size="sm" aria-label="Discard recording" onClick={() => stopRecording(false)}>
            <Trash2 className="h-4 w-4 text-[var(--tm-danger)]" />
          </Button>
          <Button type="button" size="sm" onClick={() => stopRecording(true)} leftIcon={<Square className="h-4 w-4" />}>
            Send
          </Button>
        </div>
      ) : (
        <>
          <RichEditor
            ref={editor}
            variant="chat"
            people={people}
            emojiPanel={({ insertEmoji, close }) => (
              <ChatPicker
                onEmoji={insertEmoji}
                disabled={busy}
                onGif={async (g, k) => {
                  if (await sendGif(g, k)) close(); // closes after it is sent
                }}
              />
            )}
            onSubmit={send}
            initialHtml={saved.current?.html}
            onChange={({ html, empty: e }) => {
              setEmpty(e);
              if (!e) hintTyping();
              latest.current = { html: e ? '' : html, text: e ? '' : plainText(html, true) };
              clearTimeout(draftTimer.current);
              draftTimer.current = setTimeout(keepDraft, 400);
            }}
            leading={
              <>
                <AttachMenu
                  variant="icon"
                  direction="up"
                  busy={busy}
                  onUpload={attach}
                  onAdded={(files) => setAttachments((cur) => [...cur, ...files])}
                  onPoll={() => setPolling(true)}
                />
                {onRequestApproval && (
                  <Button type="button" variant="ghost" size="sm" aria-label="Request client approval" title="Request client approval" disabled={busy} onClick={onRequestApproval}>
                    <ShieldQuestion className="h-5 w-5" />
                  </Button>
                )}
              </>
            }
            trailing={
                <div ref={sendBox} className="relative flex items-center">
                  <span className="relative">
                    <SendFlight fire={flights} />
                    <button
                      type="button"
                      aria-label="Send"
                      title={canSchedule ? 'Send (right-click or press and hold to send later)' : 'Send'}
                      aria-haspopup={canSchedule ? 'menu' : undefined}
                      aria-expanded={canSchedule ? menu : undefined}
                      disabled={busy}
                      onClick={() => {
                        if (longPressed.current) {
                          longPressed.current = false;
                          return;
                        }
                        void send();
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        if (canSchedule && !busy) setMenu(true);
                      }}
                      onPointerDown={() => {
                        longPressed.current = false;
                        if (!canSchedule) return;
                        pressTimer.current = setTimeout(() => {
                          longPressed.current = true;
                          if (!busy) setMenu(true);
                        }, 550);
                      }}
                      onPointerUp={() => clearTimeout(pressTimer.current)}
                      onPointerLeave={() => clearTimeout(pressTimer.current)}
                      className="grid h-11 w-11 place-items-center rounded-full bg-[var(--tm-ink)] text-[var(--tm-card)] transition hover:brightness-110 disabled:opacity-60"
                    >
                      <Send className="h-4 w-4" />
                    </button>
                  </span>
                  <FloatingMenu open={menu} onClose={() => setMenu(false)} anchor={sendBox} placement="above" width={256}>
                        <p className="px-3 pb-1 pt-1.5 text-[11px] font-extrabold uppercase tracking-wide text-[var(--tm-ink-muted)]">Send later</p>
                        {presets.map((p) => (
                          <button
                            key={p.label}
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMenu(false);
                              void schedule(p.when);
                            }}
                            className="flex w-full items-center justify-between gap-2 rounded-full px-3.5 py-2 text-left text-[13px] font-semibold text-[var(--tm-ink)] hover:bg-[var(--tm-bg-sunken)]"
                          >
                            {p.label}
                            <span className="text-[11.5px] font-medium text-[var(--tm-ink-muted)]">{p.hint}</span>
                          </button>
                        ))}
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setMenu(false);
                            setCustomWhen(toLocalInput(new Date(Date.now() + 3_600_000)));
                            setCustom(true);
                          }}
                          className="flex w-full items-center gap-2 rounded-full px-3.5 py-2 text-left text-[13px] font-semibold text-[var(--tm-ink)] hover:bg-[var(--tm-bg-sunken)]"
                        >
                          <CalendarClock className="h-4 w-4" /> Custom date and time…
                        </button>
                  </FloatingMenu>
                </div>
            }
            inside={
              <>
                <input
                  ref={mediaInput}
                  type="file"
                  accept="image/*,video/*"
                  multiple
                  className="sr-only"
                  tabIndex={-1}
                  aria-label="Choose photos or videos"
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? []);
                    e.target.value = '';
                    if (files.length) void attach(files);
                  }}
                />
                <button
                  type="button"
                  aria-label="Attach photos or videos"
                  title="Photos and videos"
                  disabled={busy}
                  onClick={() => mediaInput.current?.click()}
                  className="grid h-8 w-8 select-none place-items-center rounded-full text-[var(--tm-ink-soft)] transition-colors hover:bg-[var(--tm-bg-sunken)] hover:text-[var(--tm-ink)] disabled:opacity-60"
                >
                  <ImageIcon className="h-[18px] w-[18px]" />
                </button>
                {!canSend && (
                <button
                  type="button"
                  aria-label="Record a voice note"
                  title="Hold to record, release to send. Slide left to cancel, up to lock. Click to record hands-free."
                  disabled={busy}
                  onPointerDown={onMicDown}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      afterStart.current = 'lock';
                      void startRecording(); // from the keyboard: hands-free
                    }
                  }}
                  onContextMenu={(e) => e.preventDefault()}
                  style={{ touchAction: 'none' }}
                  className="grid h-8 w-8 select-none place-items-center rounded-full text-[var(--tm-ink-soft)] transition-colors hover:bg-[var(--tm-bg-sunken)] hover:text-[var(--tm-ink)] disabled:opacity-60"
                >
                  <Mic className="h-[18px] w-[18px]" />
                </button>
                )}
              </>
            }
          />
        </>
      )}

      <PollModal groupId={groupId} isOpen={polling} onClose={() => setPolling(false)} />
      <Modal isOpen={custom} onClose={() => setCustom(false)} title="Send later" description="Pick when this message should go out." maxWidth="sm">
        <div className="space-y-4">
          <DateTimeInput label="Send at" value={customWhen} min={toLocalInput(new Date(Date.now() + 60_000))} onChange={setCustomWhen} />
          <div className="flex justify-end gap-3">
            <Button variant="outline" onClick={() => setCustom(false)}>
              Cancel
            </Button>
            <Button
              disabled={!customWhen || new Date(customWhen).getTime() < Date.now() + 30_000}
              onClick={async () => {
                if (await schedule(new Date(customWhen))) setCustom(false);
              }}
            >
              Schedule
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
