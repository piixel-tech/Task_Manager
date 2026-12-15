import { useLongPress } from '../../../hooks/useLongPress';
import React, { useEffect, useRef, useState } from 'react';
import { FloatingMenu } from '../../../components/ui/FloatingMenu';
import { BottomSheet } from '../../../components/ui/BottomSheet';
import { useIsPhone } from '../../../hooks/useBreakpoint';
import { Check, CheckSquare, Mic, Copy, CornerUpRight, ExternalLink, Eye, FileText, Forward, Info, ListPlus, MoreHorizontal, Pencil, Pin, PinOff, Reply, SmilePlus, Star, Trash2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../../store/authStore';
import { Avatar } from '../../../components/ui/Avatar';
import { PersonLink } from '../../../components/ui/PersonLink';
import { AuthImage } from '../../../components/ui/AuthImage';
import { RichText } from '../../../components/editor/RichText';
import { Emojified } from '../../../utils/fluentEmoji';
import { StarButton } from './GifPicker';
import { useGifPrefsStore } from '../../../store/useGifPrefsStore';
import { focusEndLabel, useFocusOf } from '../../../store/useFocusStore';
import { assetApi } from '../../../services/http/taskApi';
import { toast } from '../../../store/useToastStore';
import type { ChatGroup, ChatMessage } from '../../../services/http/chatApi';
import { clock, playedByAll, statusOf } from '../chatUtils';
import { myReaction, QuickReactions, ReactionList, ReactionPicker, ReactionPill } from './MessageReactions';
import { useOutboxStore } from '../../../store/useOutboxStore';
import { VoiceNote } from './VoiceNote';
import { isMedia, openChatGallery } from '../chatGallery';
import { useSwipeReply } from '../../../hooks/useSwipeReply';
import { ApprovalCard } from './ApprovalCard';
import { Ticks } from './Ticks';
import { PollCard } from './PollCard';
import { DriveFileViewer } from '../../google/DriveFileViewer';
import { DriveKindIcon } from '../../google/DriveKindIcon';
import { AssetDownloadButton } from '../../../components/ui/AssetDownloadButton';
import { KIND_LABEL } from '../../google/googleUtils';

interface Props {
  message: ChatMessage;
  group: ChatGroup;
  meId: string;
  /** Show the sender's name and avatar (first of a run from someone else). */
  showSender: boolean;
  onReply: (m: ChatMessage) => void;
  onReact: (m: ChatMessage, emoji: string) => void;
  onForward: (m: ChatMessage) => void;
  onDelete: (m: ChatMessage, scope: 'me' | 'everyone') => void;
  onInfo: (m: ChatMessage) => void;
  onPin: (m: ChatMessage) => void;
  /** Tapping a quoted reply: scroll to the original (loading it first if it is old). */
  onJump?: (messageId: string) => void;
  onEdit?: (m: ChatMessage) => void;
  /** Start selecting (or, while selecting, tick or untick this message). */
  onSelect?: (m: ChatMessage) => void;
  /** Selection mode is on: the row is a checkbox and nothing else. */
  selecting?: boolean;
  selected?: boolean;
  onStar?: (m: ChatMessage) => void;
  /** I starred this message. */
  starred?: boolean;
  /** Team members: turn this message into a task. */
  onCreateTask?: (m: ChatMessage) => void;
  /** Briefly highlighted after a jump to this message. */
  flash?: boolean;
  /** The pop-in on arrival. Off in a long conversation, where many bubbles appear at once. */
  animate?: boolean;
}

const EDIT_WINDOW_MS = 5 * 60 * 1000; // the server enforces it too: this only hides the button

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};

/** One message: text, image, file or voice note, with reply quote, forward label, reactions, time and ticks. */
export const MessageBubble: React.FC<Props> = ({ message: m, group, meId, showSender, onReply, onReact, onForward, onDelete, onInfo, onPin, onJump, onEdit, onSelect, selecting = false, selected = false, onStar, starred, onCreateTask, flash, animate = true }) => {
  const navigate = useNavigate();
  const area = useAuthStore((s) => (s.user?.role === 'admin' ? '/admin' : '/app'));
  const mine = m.sender?.id === meId;
  const senderFocus = useFocusOf(m.sender);
  const mentionsMe = !m.deleted && m.mentions.includes(meId);
  const pinned = group.pinned_ids.includes(m.id);
  // Only clients answer approvals; everyone else just watches the status change.
  const isClient = group.members.find((u) => u.id === meId)?.role === 'client';
  const [menu, setMenu] = useState(false);
  const bubble = useRef<HTMLDivElement>(null); // the menu opens beside it
  const [picker, setPicker] = useState(false); // every emoji, for a reaction
  const [who, setWho] = useState(false); // the list of who reacted
  const pill = useRef<HTMLButtonElement>(null);
  const myEmoji = myReaction(m.reactions, meId);
  const failButton = useRef<HTMLButtonElement>(null);
  // A sticker or GIF from the picker can be starred right here (its GIPHY details travel with the file).
  const gif = m.type === 'image' && !m.deleted ? (m.gif ?? m.file?.giphy ?? null) : null;
  const gifFav = useGifPrefsStore((s) => !!gif && s.favourites.some((f) => f.kind === gif.kind && f.id === gif.id));
  useEffect(() => {
    if (gif && !useGifPrefsStore.getState().loaded) void useGifPrefsStore.getState().load();
  }, [gif]);
  // On a phone a long press starts selecting messages (where selecting is available); otherwise it opens the menu.
  const local = m.local; // not accepted by the server yet: sending, or failed with retry / delete
  const [failMenu, setFailMenu] = useState(false);
  const phone = useIsPhone();
  const press = useLongPress(() => !m.deleted && !selecting && !local && (onSelect ? onSelect(m) : setMenu(true)));
  const swipe = useSwipeReply(() => onReply(m), !m.deleted && !selecting && !local);
  const canEdit = !!onEdit && mine && !m.deleted && ['text', 'file', 'image'].includes(m.type) && Date.now() - new Date(m.created_at).getTime() < EDIT_WINDOW_MS;
  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(m.text || m.body);
      toast.success('Copied');
    } catch {
      toast.error('Could not copy');
    }
  };
  const firstLink = !m.deleted && m.type === 'text' ? m.links[0] : undefined;
  const status = local ? local.state : statusOf(m, group);

  const act = (fn: () => void) => () => {
    setMenu(false);
    fn();
  };

  const [previewDrive, setPreviewDrive] = useState(false);
  // Photos and videos open as one gallery of the whole chat's media; anything else opens by itself.
  const open = () => {
    if (!m.file || local) return;
    if (!m.file.drive && isMedia(m.file)) return void openChatGallery(group.id, m.file);
    assetApi.open(m.file).catch((err) => toast.error('Could not open the file', err.message));
  };

  return (
    <>
    <div
      id={`msg-${m.id}`}
      {...swipe.handlers}
      style={swipe.offset ? { transform: `translateX(${swipe.offset}px)` } : undefined}
      className={`group/msg relative flex items-end gap-2 ${swipe.offset ? '' : 'transition-transform'} ${mine ? 'flex-row-reverse' : ''} ${selecting ? `rounded-[var(--tm-radius-md)] pl-8 ${selected ? 'bg-[var(--tc-other-bg)]' : ''}` : ''}`}
    >
      {selecting && !m.deleted && !local && (
        <>
          <span aria-hidden className={`absolute left-1.5 top-1/2 grid h-5 w-5 -translate-y-1/2 place-items-center rounded-full border-2 ${selected ? 'border-[var(--tm-ink)] bg-[var(--tm-ink)] text-[var(--tm-card)]' : 'border-[var(--tm-border-strong)]'}`}>
            {selected && <Check className="h-3 w-3" strokeWidth={3} />}
          </span>
          <button type="button" aria-label={selected ? 'Unselect message' : 'Select message'} aria-pressed={selected} onClick={() => onSelect?.(m)} className="absolute inset-0 z-20 cursor-pointer" />
        </>
      )}
      {swipe.offset > 8 && <Reply aria-hidden className="absolute -left-8 top-1/2 h-5 w-5 -translate-y-1/2 text-[var(--tm-ink-muted)]" style={{ opacity: Math.min(1, swipe.offset / 64) }} />}
      {!mine && (
        <div className="w-8 shrink-0">
          {showSender && (
            <PersonLink userId={m.sender?.id} to="calendar">
              <Avatar name={m.sender?.name ?? '?'} src={m.sender?.avatar_url ?? undefined} size="sm" focus={senderFocus != null} />
            </PersonLink>
          )}
        </div>
      )}

      <div {...press} className={`relative flex max-w-[82%] flex-col sm:max-w-[70%] ${mine ? 'items-end' : 'items-start'}`}>
        <div
          ref={bubble}
          data-own={mine ? 'true' : undefined}
          className={`${animate ? 'tm-msg-in ' : ''}relative rounded-[18px] px-3.5 py-2 transition-shadow ${
            flash ? 'ring-2 ring-[var(--tm-ink)]' : mentionsMe ? 'ring-1 ring-[var(--tm-ink-muted)]' : ''
          } ${
            m.deleted
              ? 'border border-dashed border-[var(--tm-border-strong)] bg-transparent'
              : mine
                ? 'rounded-br-[6px] bg-[var(--tc-mine-bg)] text-[var(--tc-mine-ink)] [--tm-ink-muted:color-mix(in_srgb,var(--tm-ink)_76%,var(--tc-mine-bg))]'
                : 'rounded-bl-[6px] bg-[var(--tc-recv-bg)] text-[var(--tm-ink)] shadow-soft-xs'
          }`}
        >
          {showSender && !mine && !m.deleted && (
            <p className="mb-0.5 text-[12px] font-semibold text-[var(--tm-ink-soft)]">
              {m.sender?.name ?? 'Former member'}
              {m.sender && group.client_companies?.[m.sender.id] && (
                <span className="block text-[11px] font-medium text-[var(--tm-ink-muted)]">{group.client_companies[m.sender.id]}</span>
              )}
              {senderFocus && <span className="ml-2 text-[11px] font-semibold text-[var(--tm-ink-muted)]">🌙 In focus until {focusEndLabel(senderFocus)}</span>}
            </p>
          )}
          {mentionsMe && <p className="mb-0.5 text-[11px] font-semibold text-[var(--tm-ink-muted)]">@ You were mentioned</p>}

          {m.deleted ? (
            <p className="text-[13px] italic text-[var(--tm-ink-muted)]">🚫 This message was deleted</p>
          ) : (
            <>
              {m.forwarded_from && (
                <p className="mb-1 flex items-center gap-1 text-[11.5px] italic text-[var(--tm-ink-muted)]">
                  <CornerUpRight className="h-3 w-3" />
                  Forwarded from {m.forwarded_from.id === meId ? 'you' : m.forwarded_from.name}
                </p>
              )}
              {m.reply && (
                <button
                  type="button"
                  onClick={() => onJump?.(m.reply!.id)}
                  aria-label="Go to the original message"
                  className="mb-1.5 block w-full rounded-none border-l-[3px] border-[var(--tm-primary-dark)] bg-[color-mix(in_srgb,var(--tm-ink)_5%,transparent)] px-3 py-1.5 text-left text-[12px] hover:opacity-80"
                >
                  <span className="block font-semibold text-[var(--tm-ink)]">{m.reply.sender?.id === meId ? 'You' : (m.reply.sender?.name ?? 'Former member')}</span>
                  <span className={`line-clamp-2 ${m.reply.deleted ? 'italic' : ''} text-[var(--tm-ink-soft)]`}><Emojified text={m.reply.preview} /></span>
                </button>
              )}

              {m.type === 'image' && m.album && m.album.length > 1 && (
                <div className="mb-1 w-64 max-w-full">
                  <div className="grid grid-cols-2 gap-0.5 overflow-hidden rounded-[var(--tm-radius-md)]" role="group" aria-label={`${m.album.length} photos`}>
                    {m.album.slice(0, 4).map((a, i) => (
                      <button
                        key={a.file.id}
                        type="button"
                        onClick={() => void openChatGallery(group.id, a.file)}
                        aria-label={`Open photo ${i + 1} of ${m.album!.length}`}
                        className={`relative block aspect-square overflow-hidden ${m.album!.length === 3 && i === 0 ? 'col-span-2 aspect-[2/1]' : ''}`}
                      >
                        <AuthImage url={a.file.url} thumb={480} alt={a.caption || a.file.name} className="h-full w-full object-cover" placeholderClassName="aspect-square" />
                        {i === 3 && m.album!.length > 4 && (
                          <span className="absolute inset-0 grid place-items-center bg-black/55 text-[20px] font-bold text-white">+{m.album!.length - 4}</span>
                        )}
                      </button>
                    ))}
                  </div>
                  {m.album.some((a) => a.caption) && (
                    <ol className="mt-1.5 space-y-0.5 text-[12px] text-[var(--tm-ink-soft)]">
                      {m.album.map((a, i) => a.caption && (
                        <li key={a.file.id} className="truncate">
                          <span className="font-semibold tabular-nums">{i + 1}.</span> {a.caption}
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              )}
              {m.type === 'image' && m.gif && !m.deleted && (
                <div className="group relative mb-1">
                  {/* straight from Giphy: small, cached by the browser, loaded only when it scrolls into view */}
                  <img
                    src={m.gif.url}
                    alt={m.gif.title || (m.gif.kind === 'gif' ? 'GIF' : 'Sticker')}
                    loading="lazy"
                    decoding="async"
                    width={m.gif.width || undefined}
                    height={m.gif.height || undefined}
                    className={`max-h-60 max-w-[240px] rounded-[16px] ${m.gif.kind === 'sticker' ? 'bg-transparent object-contain' : 'bg-[var(--tm-card-muted)] object-cover'}`}
                  />
                  <StarButton entry={m.gif} label={m.gif.kind === 'gif' ? 'GIF' : 'sticker'} />
                </div>
              )}
              {m.type === 'image' && m.file && !m.gif && !(m.album && m.album.length > 1) && (
                <div className="group relative mb-1">
                  <button type="button" onClick={open} aria-label="Open photo" className="block overflow-hidden rounded-[16px]">
                    <AuthImage url={m.file.url} thumb={640} alt={m.body || 'Photo'} className="max-h-72 w-full max-w-xs object-cover" placeholderClassName="aspect-[4/3]" />
                  </button>
                  {gif && <StarButton entry={gif} label={gif.kind === 'gif' ? 'GIF' : 'sticker'} />}
                </div>
              )}
              {m.type === 'poll' && m.poll && !m.deleted && <PollCard message={m} group={group} meId={meId} />}
              {m.type === 'voice' && m.file && (
                <div className="py-1">
                  <VoiceNote item={{ id: m.id, groupId: group.id, url: m.file.url, seconds: m.duration, from: mine ? 'You' : (m.sender?.name ?? ''), mine }} />
                </div>
              )}
              {m.type === 'file' && m.file && (
                <div className="tc-card mb-1 flex w-full max-w-xs items-center gap-1.5">
                  {!m.file.drive ? (
                    <div className="flex min-w-0 flex-1 items-center gap-2.5 rounded-[var(--tm-radius-sm)] py-1">
                      <button type="button" onClick={open} aria-label={`Preview ${m.file.name}`} className="flex min-w-0 flex-1 items-center gap-2.5 text-left hover:opacity-80">
                        <FileText className="h-5 w-5 shrink-0 text-[var(--tm-ink-soft)]" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-bold">{m.file.name}</span>
                          <span className="text-[11px] text-[var(--tm-ink-muted)]">
                            {(m.file.size / 1024).toFixed(m.file.size > 1024 * 100 ? 0 : 1)} KB
                          </span>
                        </span>
                      </button>
                      <AssetDownloadButton asset={m.file} size="md" />
                    </div>
                  ) : (
                  <button
                    type="button"
                    onClick={open}
                    className="flex min-w-0 flex-1 items-center gap-2.5 rounded-[var(--tm-radius-sm)] py-1 text-left hover:opacity-80"
                  >
                    {m.file.drive ? (
                      <DriveKindIcon kind={m.file.drive.kind} className="h-5 w-5 shrink-0 text-[var(--tm-ink-soft)]" />
                    ) : (
                      <FileText className="h-5 w-5 shrink-0 text-[var(--tm-ink-soft)]" />
                    )}
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-bold">{m.file.name}</span>
                      <span className="text-[11px] text-[var(--tm-ink-muted)]">
                        {m.file.drive
                          ? `${KIND_LABEL[m.file.drive.kind]} · tap to open in Google`
                          : `${(m.file.size / 1024).toFixed(m.file.size > 1024 * 100 ? 0 : 1)} KB · tap to download`}
                      </span>
                    </span>
                  </button>
                  )}
                  {m.file.drive && (
                    <button
                      type="button"
                      aria-label={`Preview ${m.file.name}`}
                      title="Preview here"
                      onClick={() => setPreviewDrive(true)}
                      className="grid w-10 shrink-0 place-items-center rounded-[var(--tm-radius-sm)] text-[var(--tm-ink-soft)] hover:bg-[var(--tm-bg-sunken)]"
                    >
                      <Eye className="h-4 w-4" />
                    </button>
                  )}
                </div>
              )}
              {m.type === 'approval' && m.approval && (
                <ApprovalCard reminder={m.reminder} approval={m.approval} canAnswer={isClient && m.approval.status === 'pending'} />
              )}
              {m.body && m.type !== 'approval' && m.type !== 'poll' && (m.html ? <RichText html={m.body} meId={meId} fluentEmoji /> : <p className="whitespace-pre-wrap break-words text-[14px] leading-snug"><Emojified text={m.body} /></p>)}
            </>
          )}

          {firstLink && (
            <a
              href={firstLink}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="mt-1.5 flex max-w-xs items-center gap-2 rounded-[var(--tm-radius-sm)] border-l-[3px] border-current bg-[var(--tm-card-muted)] px-3 py-2 text-[12px] hover:opacity-80"
            >
              <ExternalLink className="h-4 w-4 shrink-0 text-[var(--tm-ink-soft)]" />
              <span className="min-w-0">
                <span className="block truncate font-bold text-[var(--tm-ink)]">{host(firstLink)}</span>
                <span className="block truncate text-[var(--tm-ink-muted)]">{firstLink}</span>
              </span>
            </a>
          )}

          {m.task && !m.deleted && (
            <button
              type="button"
              onClick={() => navigate(`${area}/tasks/${m.task!.id}`)}
              title={m.task.title}
              className="mt-1.5 inline-flex max-w-full items-center gap-1 text-[11.5px] font-medium text-[var(--tm-ink-muted)] hover:underline"
            >
              <CheckSquare className="h-3 w-3 shrink-0" />
              <span className="truncate">Task created</span>
            </button>
          )}

          <div className="mt-0.5 flex items-center justify-end gap-1 text-[10.5px] text-[var(--tm-ink-muted)]">
            {starred && <Star className="h-3 w-3" fill="currentColor" aria-label="Starred" />}
            {pinned && <Pin className="h-3 w-3" aria-label="Pinned" />}
            {m.edited_at && <span>Edited</span>}
            {clock(m.created_at)}
            {mine && m.type === 'voice' && !m.deleted && !local && (
              <Mic className={`h-3 w-3 ${playedByAll(m, group) ? 'text-sky-500' : ''}`} aria-label={playedByAll(m, group) ? 'Listened to' : 'Not listened to yet'} />
            )}
            {mine && !m.deleted && local?.state === 'failed' && (
              <span>
                <button ref={failButton} type="button" onClick={() => setFailMenu((v) => !v)} aria-label="Not sent. Retry or delete" aria-expanded={failMenu} className="rounded-full">
                  <Ticks status="failed" />
                </button>
                <FloatingMenu open={failMenu} onClose={() => setFailMenu(false)} anchor={failButton} placement="above" width={176} className="flex flex-col text-[12.5px] font-semibold text-[var(--tm-ink)]">
                  {local.error && <span className="block px-2.5 pb-1 pt-0.5 text-[11.5px] font-medium text-[var(--tm-danger)]">{local.error}</span>}
                  <button type="button" role="menuitem" className="block w-full rounded-full px-2.5 py-1.5 text-left hover:bg-[var(--tm-bg-sunken)]" onClick={() => (setFailMenu(false), useOutboxStore.getState().retry(m.client_id!))}>
                    Try again
                  </button>
                  <button type="button" role="menuitem" className="block w-full rounded-full px-2.5 py-1.5 text-left text-[var(--tm-danger)] hover:bg-[var(--tm-bg-sunken)]" onClick={() => (setFailMenu(false), useOutboxStore.getState().discard(m.client_id!))}>
                    Delete
                  </button>
                </FloatingMenu>
              </span>
            )}
            {mine && !m.deleted && local?.state === 'sending' && <Ticks status="sending" />}
            {mine && !m.deleted && !local && (
              <button type="button" onClick={() => onInfo(m)} aria-label="Message info" className="rounded-full hover:bg-[var(--tm-bg-sunken)]">
                <Ticks status={status} />
              </button>
            )}
          </div>

          {!m.deleted && !selecting && !local && (
            <button
              type="button"
              aria-label="Message actions"
              aria-expanded={menu}
              onClick={() => setMenu((v) => !v)}
              className={`absolute top-1 grid h-6 !min-h-0 w-6 !min-w-0 place-items-center rounded-full bg-[var(--tm-card)] text-[var(--tm-ink-muted)] shadow-soft-xs after:absolute after:-inset-2.5 after:content-[''] hover:text-[var(--tm-ink)] ${
                mine ? '-left-7' : '-right-7'
              } opacity-100 sm:opacity-0 sm:group-hover/msg:opacity-100 sm:focus:opacity-100`}
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
          )}
        </div>

        {m.reactions.length > 0 && (
          <div className={`relative z-10 -mt-2.5 flex ${mine ? 'justify-end pr-2' : 'pl-2'}`}>
            <ReactionPill ref={pill} reactions={m.reactions} meId={meId} open={who} onClick={() => setWho((v) => !v)} />
          </div>
        )}

      </div>

      {m.type === 'file' && m.file?.drive && <DriveFileViewer file={previewDrive ? m.file : null} onClose={() => setPreviewDrive(false)} />}

    </div>
    {/* Outside the row on purpose: touches in the menu must not reach the bubble's long-press and swipe handlers. */}
    {/* The actions, as one list: a small menu beside the bubble, or on a phone a bottom sheet with the actions two to a row (a long one-column menu fills the screen). */}
    {phone ? (
      <BottomSheet isOpen={menu && !m.deleted && !selecting} onClose={() => setMenu(false)} title="Message">
        <div role="menu" className="grid grid-cols-2 gap-2 pb-1">
          <div className="col-span-2 sm:col-span-1">
            <QuickReactions mine={myEmoji} onPick={(e) => act(() => onReact(m, e))()} onMore={act(() => setPicker(true))} />
          </div>
          {myEmoji && <MenuItem icon={<SmilePlus className="h-4 w-4" />} label="Remove reaction" onClick={act(() => onReact(m, myEmoji))} />}
          <MenuItem icon={<Reply className="h-4 w-4" />} label="Reply" onClick={act(() => onReply(m))} />
          {onSelect && <MenuItem icon={<CheckSquare className="h-4 w-4" />} label="Select" onClick={act(() => onSelect(m))} />}
          {m.type !== 'approval' && (m.text || m.body) && <MenuItem icon={<Copy className="h-4 w-4" />} label="Copy" onClick={act(() => void copyText())} />}
          {canEdit && <MenuItem icon={<Pencil className="h-4 w-4" />} label="Edit" onClick={act(() => onEdit!(m))} />}
          {gif && (
            <MenuItem
              icon={<Star className="h-4 w-4" fill={gifFav ? 'currentColor' : 'none'} />}
              label={gifFav ? 'Remove from favourites' : 'Add to favourites'}
              onClick={act(() => void useGifPrefsStore.getState().toggle(gif))}
            />
          )}
          {onStar && <MenuItem icon={<Star className="h-4 w-4" fill={starred ? 'currentColor' : 'none'} />} label={starred ? 'Unstar' : 'Star'} onClick={act(() => onStar(m))} />}
          {m.type !== 'approval' && m.type !== 'poll' && <MenuItem icon={<Forward className="h-4 w-4" />} label="Forward" onClick={act(() => onForward(m))} />}
          {onCreateTask && !m.task && m.type !== 'approval' && <MenuItem icon={<ListPlus className="h-4 w-4" />} label="Create task" onClick={act(() => onCreateTask(m))} />}
          {group.can_pin && <MenuItem icon={pinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />} label={pinned ? 'Unpin' : 'Pin to top'} onClick={act(() => onPin(m))} />}
          {mine && <MenuItem icon={<Info className="h-4 w-4" />} label="Message info" onClick={act(() => onInfo(m))} />}
          <MenuItem icon={<Trash2 className="h-4 w-4" />} label="Delete for me" danger onClick={act(() => onDelete(m, 'me'))} />
          {mine && <MenuItem icon={<Trash2 className="h-4 w-4" />} label="Delete for everyone" danger onClick={act(() => onDelete(m, 'everyone'))} />}
        </div>
      </BottomSheet>
    ) : (
    <FloatingMenu open={menu && !m.deleted && !selecting} onClose={() => setMenu(false)} anchor={bubble} placement={mine ? 'beside-left' : 'beside-right'}>
      <div className="col-span-2 sm:col-span-1">
        <QuickReactions mine={myEmoji} onPick={(e) => act(() => onReact(m, e))()} onMore={act(() => setPicker(true))} />
      </div>
      {myEmoji && <MenuItem icon={<SmilePlus className="h-4 w-4" />} label="Remove reaction" onClick={act(() => onReact(m, myEmoji))} />}
      <MenuItem icon={<Reply className="h-4 w-4" />} label="Reply" onClick={act(() => onReply(m))} />
      {onSelect && <MenuItem icon={<CheckSquare className="h-4 w-4" />} label="Select" onClick={act(() => onSelect(m))} />}
      {m.type !== 'approval' && (m.text || m.body) && <MenuItem icon={<Copy className="h-4 w-4" />} label="Copy" onClick={act(() => void copyText())} />}
      {canEdit && <MenuItem icon={<Pencil className="h-4 w-4" />} label="Edit" onClick={act(() => onEdit!(m))} />}
      {gif && (
        <MenuItem
          icon={<Star className="h-4 w-4" fill={gifFav ? 'currentColor' : 'none'} />}
          label={gifFav ? 'Remove from favourites' : 'Add to favourites'}
          onClick={act(() => void useGifPrefsStore.getState().toggle(gif))}
        />
      )}
      {onStar && <MenuItem icon={<Star className="h-4 w-4" fill={starred ? 'currentColor' : 'none'} />} label={starred ? 'Unstar' : 'Star'} onClick={act(() => onStar(m))} />}
      {m.type !== 'approval' && m.type !== 'poll' && <MenuItem icon={<Forward className="h-4 w-4" />} label="Forward" onClick={act(() => onForward(m))} />}
      {onCreateTask && !m.task && m.type !== 'approval' && <MenuItem icon={<ListPlus className="h-4 w-4" />} label="Create task" onClick={act(() => onCreateTask(m))} />}
      {group.can_pin && <MenuItem icon={pinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />} label={pinned ? 'Unpin' : 'Pin to top'} onClick={act(() => onPin(m))} />}
      {mine && <MenuItem icon={<Info className="h-4 w-4" />} label="Message info" onClick={act(() => onInfo(m))} />}
      <MenuItem icon={<Trash2 className="h-4 w-4" />} label="Delete for me" danger onClick={act(() => onDelete(m, 'me'))} />
      {mine && <MenuItem icon={<Trash2 className="h-4 w-4" />} label="Delete for everyone" danger onClick={act(() => onDelete(m, 'everyone'))} />}
    </FloatingMenu>
    )}
    <FloatingMenu open={picker && !m.deleted && !selecting} onClose={() => setPicker(false)} anchor={bubble} placement={mine ? 'beside-left' : 'beside-right'} width={320} role="dialog" label="Pick a reaction">
      {/* Picking the one already there keeps it: it is taken back from the list or the menu. */}
      <ReactionPicker
        onPick={(e) => {
          setPicker(false);
          if (e !== myEmoji) onReact(m, e);
        }}
      />
    </FloatingMenu>
    <FloatingMenu open={who && !m.deleted && !selecting && m.reactions.length > 0} onClose={() => setWho(false)} anchor={pill} width={248} role="dialog" label="Who reacted">
      <ReactionList
        reactions={m.reactions}
        group={group}
        meId={meId}
        onRemove={(e) => {
          setWho(false);
          onReact(m, e);
        }}
      />
    </FloatingMenu>
    </>
  );
};

const MenuItem: React.FC<{ icon: React.ReactNode; label: string; onClick: () => void; danger?: boolean }> = ({ icon, label, onClick, danger }) => (
  <button
    type="button"
    role="menuitem"
    onClick={onClick}
    className={`flex w-full items-center gap-2.5 rounded-full px-3 py-2 text-left text-[13px] font-semibold hover:bg-[var(--tm-bg-sunken)] max-md:min-w-0 max-md:gap-2 max-md:rounded-[14px] max-md:bg-[var(--tm-card-muted)] max-md:px-3 max-md:text-[12.5px] ${
      danger ? 'text-[var(--tm-danger)]' : 'text-[var(--tm-ink)]'
    }`}
  >
    <span className="shrink-0">{icon}</span>
    <span className="min-w-0 truncate">{label}</span>
  </button>
);
