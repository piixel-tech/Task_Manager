import axios from 'axios';
import { api, getErrorMessage, NetworkError } from '../api';
import type { UserBrief } from './projectApi';
import type { Asset } from './taskApi';

export type MessageType = 'text' | 'file' | 'image' | 'voice' | 'approval' | 'system' | 'poll';
export type MessageStatus = 'sent' | 'delivered' | 'seen';

export interface Receipt {
  user_id: string;
  at: string;
}

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

/** A question put to the client(s), answered with one of two custom buttons. */
export interface Approval {
  id: string;
  question: string;
  files: Asset[];
  approve_label: string;
  reject_label: string;
  status: ApprovalStatus;
  /** Why it was rejected. */
  reason: string | null;
  answered_by: UserBrief | null;
  answered_at: string | null;
  created_at: string;
  /** Only while pending. */
  next_reminder_at: string | null;
  /** Set on the card of a task submission (the same record as on the Approvals page). */
  review_id?: string | null;
  /** Which clients may answer; missing or null means any client in the chat. */
  answerable_by?: string[] | null;
}

export interface ApprovalItem {
  approval: Approval;
  group_id: string;
  group_name: string;
  message_id: string | null;
}

export interface Invite {
  id: string;
  group_id: string;
  token: string;
  expires_at: string;
  created_at: string;
  created_by: UserBrief | null;
  /** How many clients have joined with this link. */
  used_count: number;
}

export interface ChatMessage {
  id: string;
  group_id: string;
  sender: UserBrief | null;
  type: MessageType;
  /** HTML from the rich editor when `html`, otherwise plain text. */
  body: string;
  html: boolean;
  /** Always plain: previews and search hits. */
  text: string;
  /** People @mentioned (only those who could read it). */
  mentions: string[];
  links: string[];
  file: Asset | null;
  /** A sticker or GIF: shown straight from Giphy. */
  gif?: GifEntry | null;
  /** Two or more pictures sent as one message (`file` is the first of them), each with its own caption. */
  album?: { file: Asset; caption: string }[];
  /** Polls: the question, the options and who chose each. */
  poll?: { question: string; multiple: boolean; options: { id: string; text: string; voter_ids: string[] }[] } | null;
  /** Voice notes: seconds. */
  duration: number | null;
  reply: { id: string; sender: UserBrief | null; type: MessageType; preview: string; deleted: boolean } | null;
  forwarded_from: UserBrief | null;
  approval: Approval | null;
  /** A repeat of an approval card that is still waiting. */
  reminder: boolean;
  /** A task was created from this message. */
  task: { id: string; title: string } | null;
  reactions: { emoji: string; user_ids: string[] }[];
  delivered_to: Receipt[];
  seen_by: Receipt[];
  /** Voice notes: who has played it (never the sender). */
  played_by?: Receipt[];
  status: MessageStatus;
  /** Deleted for everyone. */
  deleted: boolean;
  /** The sender changed the text (possible for 5 minutes). */
  edited_at?: string | null;
  /** Echoed back to the sender: matches the message to the one waiting in the outbox. */
  client_id?: string | null;
  /** Only on a message of mine that the server has not accepted yet (never from the API). */
  local?: { state: 'sending' | 'failed'; error?: string };
  created_at: string;
}

export interface ChatGroup {
  id: string;
  name: string;
  members: UserBrief[];
  /** User id -> when they joined. */
  joined_at: Record<string, string>;
  created_by: string;
  /** A one-to-one chat: `name` is the other person's name, and there are no group settings. */
  direct?: boolean;
  /** One-to-one: their own name, when `name` is my rename. */
  real_name?: string;
  /** What the group is for (admins edit it). */
  description?: string;
  /** The group's photo; without one the initials show. */
  icon?: Asset | null;
  /** Who runs the group (the creator at first). */
  admin_ids?: string[];
  /** I am one of them. */
  is_admin?: boolean;
  /** My choice for this group: every message, or only @mentions and approvals. */
  notify_mode?: 'all' | 'mentions';
  subfolder: { id: string; name: string; project_id: string } | null;
  /** A client is in it: the team's list tags it. */
  has_client?: boolean;
  /** Team only: client user id -> their company. */
  client_companies?: Record<string, string>;
  /** Clients only: the projects it shows under; none means all of them. */
  project_ids?: string[];
  /** `kind: 'reaction'`: the whole line is in `preview` ("Rahul reacted 👍 to “…”"). */
  last_message: { id?: string; preview: string; kind?: 'message' | 'reaction'; sender: UserBrief | null; at: string; mine: boolean } | null;
  unread_count: number;
  /** The creator: rename, link, remove people, delete. */
  can_manage: boolean;
  /** Admins and heads of the linked subfolder: make client invite links. */
  can_invite: boolean;
  /** Team members: pin and unpin messages. */
  can_pin: boolean;
  /** Newest pin first. */
  pinned_ids: string[];
  /** I pinned this chat to the top of my list. */
  pinned?: boolean;
  /** I archived this chat (it returns when a new message arrives, unless it is muted). */
  archived?: boolean;
  /** I marked it unread by hand: a dot until I open it. */
  marked_unread?: boolean;
  /** Member id -> online now / when last seen. */
  presence?: Record<string, { online: boolean; last_seen: string | null }>;
  created_at: string;
}

/** One photo or video of a chat's gallery (an album contributes each of its pictures). */
export interface GalleryItem {
  message_id: string;
  file: Asset;
  caption: string;
}

/** A starred message with the chat it is in (the Starred page). */
export interface StarredItem {
  group_id: string;
  group_name: string;
  message: ChatMessage;
}

export interface MessagePage {
  items: ChatMessage[];
  has_more: boolean;
  /** Newer messages exist beyond this page (after jumping to an old message). */
  has_newer?: boolean;
}

export interface SharedPage {
  items: ChatMessage[];
  has_more: boolean;
}

export interface LinkItem {
  url: string;
  title: string | null;
  message_id: string;
  sender: UserBrief | null;
  created_at: string;
}

export interface LinkPage {
  items: LinkItem[];
  has_more: boolean;
  next_before: string | null;
}

export interface SearchHit {
  group_id: string;
  group_name: string;
  message: ChatMessage;
}

export interface SearchParams {
  q?: string;
  group_id?: string;
  sender_id?: string;
  date_from?: string;
  date_to?: string;
  mentions_me?: boolean;
  before?: string;
}

export interface Pin {
  message: ChatMessage;
  pinned_by: UserBrief | null;
  pinned_at: string;
}

export interface Scheduled {
  id: string;
  group_id: string;
  /** HTML. */
  body: string;
  text: string;
  files: Asset[];
  send_at: string;
  created_at: string;
}

export interface GifItem {
  id: string;
  title: string;
  preview_url: string;
  url: string;
  width: number;
  height: number;
}

/** A sticker / GIF kept in my Recent or Favourites (the GIPHY id and the addresses to show and send it again). */
export interface GifEntry extends GifItem {
  kind: 'gif' | 'sticker';
}

export interface GifLists {
  recent: GifEntry[];
  favourites: GifEntry[];
}

export interface GifPage {
  items: GifItem[];
  /** The offset of the next page, when there is more. */
  next: number | null;
}

export interface ChatBlocks {
  users: UserBrief[];
  groups: { id: string; name: string }[];
}

export interface SendInput {
  type?: MessageType;
  body?: string;
  file_id?: string;
  /** A sticker or GIF from the picker (type "image", no file): sent by its Giphy address, nothing is uploaded. */
  gif?: GifEntry;
  /** 2 to 10 pictures as one message (type "image"). */
  album?: { file_id: string; caption?: string }[];
  duration?: number;
  reply_to?: string;
  /** `body` is HTML from the rich editor. */
  html?: boolean;
  /** Made by this app for each send: the server never posts the same one twice. */
  client_id?: string;
}

async function call<T>(fn: () => Promise<{ data: T }>, fallback: string): Promise<T> {
  try {
    return (await fn()).data;
  } catch (err) {
    if (axios.isAxiosError(err) && !err.response) throw new NetworkError(getErrorMessage(err, fallback));
    throw new Error(getErrorMessage(err, fallback));
  }
}

export const chatApi = {
  groups: () => call<ChatGroup[]>(() => api.get('/chat/groups'), 'Could not load your chats'),
  group: (id: string) => call<ChatGroup>(() => api.get(`/chat/groups/${id}`), 'Could not load the group'),
  /** Open the one-to-one chat with this person (started if it does not exist yet). */
  openDirect: (user_id: string) => call<ChatGroup>(() => api.post('/chat/direct', { user_id }), 'Could not open the chat'),
  /** Clients I may message or add (with a group: those its linked project allows). */
  clients: (group_id?: string) => call<UserBrief[]>(() => api.get('/chat/clients', { params: { group_id } }), 'Could not load the clients'),
  createGroup: (name: string, member_ids: string[], subfolder_id: string | null) =>
    call<ChatGroup>(() => api.post('/chat/groups', { name, member_ids, subfolder_id }), 'Could not create the group'),
  updateGroup: (id: string, patch: { name?: string; description?: string; subfolder_id?: string | null }) =>
    call<ChatGroup>(() => api.patch(`/chat/groups/${id}`, patch), 'Could not update the group'),
  setIcon: (id: string, file_id: string) => call<ChatGroup>(() => api.put(`/chat/groups/${id}/icon`, { file_id }), 'Could not change the group photo'),
  removeIcon: (id: string) => call<ChatGroup>(() => api.delete(`/chat/groups/${id}/icon`), 'Could not remove the group photo'),
  makeAdmin: (id: string, userId: string) => call<ChatGroup>(() => api.put(`/chat/groups/${id}/admins/${userId}`), 'Could not make that person an admin'),
  removeAdmin: (id: string, userId: string) => call<ChatGroup>(() => api.delete(`/chat/groups/${id}/admins/${userId}`), 'Could not remove that admin'),
  /** What I call the other person of a one-to-one chat (only I see it); empty goes back to their name. */
  setNickname: (id: string, name: string) => call<ChatGroup>(() => api.put(`/chat/groups/${id}/nickname`, { name }), 'Could not rename the chat'),
  setNotifyMode: (id: string, mode: 'all' | 'mentions') => call<ChatGroup>(() => api.put(`/chat/groups/${id}/notify`, { mode }), 'Could not change the notification setting'),
  addMembers: (id: string, user_ids: string[]) =>
    call<ChatGroup>(() => api.post(`/chat/groups/${id}/members`, { user_ids }), 'Could not add people'),
  removeMember: (id: string, userId: string) =>
    call<ChatGroup | null>(() => api.delete(`/chat/groups/${id}/members/${userId}`), 'Could not remove that person'),
  deleteGroup: (id: string) => call<void>(() => api.delete(`/chat/groups/${id}`), 'Could not delete the group'),

  messages: (id: string, opts: { before?: string; after?: string; around?: string } = {}) =>
    call<MessagePage>(() => api.get(`/chat/groups/${id}/messages`, { params: { ...opts, limit: 30 } }), 'Could not load messages'),
  /** Stickers or GIFs for the chat box (empty `q` = trending). */
  gifs: (kind: 'gif' | 'sticker', q: string, offset = 0) =>
    call<GifPage>(() => api.get('/chat/gifs', { params: { kind, q, offset } }), 'Could not load stickers and GIFs'),
  /** Save a picked sticker / GIF as an image file, ready to be sent like a photo. */
  importGif: (item: GifItem, kind: 'gif' | 'sticker') =>
    call<Asset>(
      () => api.post('/chat/gifs/import', { url: item.url, kind, title: item.title, id: item.id, preview_url: item.preview_url, width: item.width, height: item.height }),
      'Could not add that one'
    ),
  /** My recently sent and favourite stickers / GIFs (the same on every device). */
  gifLists: () => call<GifLists>(() => api.get('/chat/gifs/mine'), 'Could not load your stickers and GIFs'),
  addGifFavourite: (entry: GifEntry) => call<GifLists>(() => api.put('/chat/gifs/favourites', entry), 'Could not add it to your favourites'),
  removeGifFavourite: (kind: 'gif' | 'sticker', id: string) =>
    call<GifLists>(() => api.delete(`/chat/gifs/favourites/${kind}/${id}`), 'Could not remove it from your favourites'),
  /** Blocked people and groups (Settings > Blocked). */
  blocks: () => call<ChatBlocks>(() => api.get('/chat/blocks'), 'Could not load your blocked list'),
  blockUser: (id: string) => call<ChatBlocks>(() => api.put(`/chat/blocks/users/${id}`), 'Could not block this person'),
  unblockUser: (id: string) => call<ChatBlocks>(() => api.delete(`/chat/blocks/users/${id}`), 'Could not unblock this person'),
  /** Leaves the group and refuses being added again until unblocked. */
  blockGroup: (id: string) => call<ChatBlocks>(() => api.put(`/chat/blocks/groups/${id}`), 'Could not block this group'),
  unblockGroup: (id: string) => call<ChatBlocks>(() => api.delete(`/chat/blocks/groups/${id}`), 'Could not unblock this group'),
  send: (id: string, input: SendInput) =>
    call<ChatMessage>(() => api.post(`/chat/groups/${id}/messages`, input), 'Could not send the message'),
  markRead: (id: string) => call<{ unread_count: number }>(() => api.post(`/chat/groups/${id}/read`), 'Could not mark as read'),
  createPoll: (groupId: string, input: { question: string; options: string[]; multiple: boolean }) =>
    call<ChatMessage>(() => api.post(`/chat/groups/${groupId}/polls`, input), 'Could not send the poll'),
  votePoll: (messageId: string, option_ids: string[]) =>
    call<ChatMessage>(() => api.put(`/chat/messages/${messageId}/poll/vote`, { option_ids }), 'Could not save your vote'),
  markPlayed: (messageId: string) => call<ChatMessage>(() => api.post(`/chat/messages/${messageId}/played`), 'Could not save that you listened'),
  react: (messageId: string, emoji: string) =>
    call<ChatMessage>(() => api.put(`/chat/messages/${messageId}/reactions`, { emoji }), 'Could not react'),
  deleteMessage: (messageId: string, scope: 'me' | 'everyone') =>
    call<void>(() => api.delete(`/chat/messages/${messageId}`, { params: { scope } }), 'Could not delete the message'),
  gallery: (groupId: string) => call<GalleryItem[]>(() => api.get(`/chat/groups/${groupId}/gallery`), 'Could not load the photos'),
  edit: (messageId: string, body: string, html: boolean) =>
    call<ChatMessage>(() => api.patch(`/chat/messages/${messageId}`, { body, html }), 'Could not edit the message'),
  starredMessages: () => call<StarredItem[]>(() => api.get('/chat/starred/messages'), 'Could not load starred messages'),
  archive: (id: string) => call<ChatGroup>(() => api.put(`/chat/groups/${id}/archive`), 'Could not archive the chat'),
  unarchive: (id: string) => call<ChatGroup>(() => api.delete(`/chat/groups/${id}/archive`), 'Could not unarchive the chat'),
  markUnread: (id: string) => call<ChatGroup>(() => api.put(`/chat/groups/${id}/unread`), 'Could not mark the chat unread'),
  clearUnread: (id: string) => call<ChatGroup>(() => api.delete(`/chat/groups/${id}/unread`), 'Could not mark the chat read'),
  starred: () => call<string[]>(() => api.get('/chat/starred'), 'Could not load starred messages'),
  star: (messageId: string) => call<void>(() => api.put(`/chat/messages/${messageId}/star`), 'Could not star the message'),
  unstar: (messageId: string) => call<void>(() => api.delete(`/chat/messages/${messageId}/star`), 'Could not unstar the message'),
  pinChat: (id: string) => call<ChatGroup>(() => api.put(`/chat/groups/${id}/pin-chat`), 'Could not pin the chat'),
  unpinChat: (id: string) => call<ChatGroup>(() => api.delete(`/chat/groups/${id}/pin-chat`), 'Could not unpin the chat'),
  forward: (messageId: string, group_ids: string[]) =>
    call<ChatMessage[]>(() => api.post(`/chat/messages/${messageId}/forward`, { group_ids }), 'Could not forward the message'),

  // Search, shared tabs, pins
  search: (params: SearchParams) => call<{ items: SearchHit[]; has_more: boolean }>(() => api.get('/chat/search', { params }), 'Search failed'),
  shared: (id: string, kind: 'media' | 'docs', before?: string) =>
    call<SharedPage>(() => api.get(`/chat/groups/${id}/shared`, { params: { kind, before } }), 'Could not load the files'),
  links: (id: string, before?: string) => call<LinkPage>(() => api.get(`/chat/groups/${id}/links`, { params: { before } }), 'Could not load the links'),
  pins: (id: string) => call<Pin[]>(() => api.get(`/chat/groups/${id}/pins`), 'Could not load pinned messages'),
  pin: (messageId: string) => call<ChatMessage>(() => api.put(`/chat/messages/${messageId}/pin`), 'Could not pin the message'),
  unpin: (messageId: string) => call<void>(() => api.delete(`/chat/messages/${messageId}/pin`), 'Could not unpin the message'),

  // Scheduled messages
  scheduled: (groupId: string) => call<Scheduled[]>(() => api.get(`/chat/groups/${groupId}/scheduled`), 'Could not load scheduled messages'),
  schedule: (groupId: string, input: { body: string; file_ids: string[]; send_at: string }) =>
    call<Scheduled>(() => api.post(`/chat/groups/${groupId}/scheduled`, input), 'Could not schedule the message'),
  editScheduled: (id: string, patch: { body?: string; file_ids?: string[]; send_at?: string }) =>
    call<Scheduled>(() => api.patch(`/chat/scheduled/${id}`, patch), 'Could not update the scheduled message'),
  cancelScheduled: (id: string) => call<void>(() => api.delete(`/chat/scheduled/${id}`), 'Could not cancel the scheduled message'),

  // Client invite links
  invites: (groupId: string) => call<Invite[]>(() => api.get(`/chat/groups/${groupId}/invites`), 'Could not load the invite links'),
  createInvite: (groupId: string) => call<Invite>(() => api.post(`/chat/groups/${groupId}/invites`), 'Could not create the invite link'),
  revokeInvite: (inviteId: string) => call<void>(() => api.delete(`/chat/invites/${inviteId}`), 'Could not revoke the link'),

  // Approvals
  requestApproval: (
    groupId: string,
    input: { question: string; file_ids: string[]; approve_label: string; reject_label: string }
  ) => call<ChatMessage>(() => api.post(`/chat/groups/${groupId}/approvals`, input), 'Could not send the approval request'),
  answerApproval: (approvalId: string, decision: 'approved' | 'rejected', reason?: string) =>
    call<ChatMessage>(() => api.post(`/chat/approvals/${approvalId}/answer`, { decision, reason }), 'Could not send your answer'),
  approvals: (status: 'pending' | 'all' = 'pending') =>
    call<ApprovalItem[]>(() => api.get('/chat/approvals', { params: { status } }), 'Could not load approvals')
};
