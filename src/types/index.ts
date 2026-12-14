export type UserRole = 'admin' | 'employee' | 'client';
export type Company = 'piixel' | 'unwork';

export interface User {
  id: string;
  name: string;
  jobTitle: string;
  company: Company;
  role: UserRole;
  loginId: string;
  password?: string;
  mustChangePassword?: boolean;
  /** Joined by invitation with an address that is not a company email. */
  externalEmail?: boolean;
  active: boolean;
  leftJobDate?: string; // YYYY-MM-DD
  avatarUrl?: string;
  phone?: string;
  /** Clients only: the business they are from. */
  clientCompany?: string;
  bio?: string;
  /** Appearance, sound and notification preferences (saved on the account). */
  settings?: import('../services/http/accountApi').UserSettings;
  /** Focus mode: quiet until this ISO time (only meaningful while in the future). */
  focusUntil?: string;
  /** Sidebar: which nodes are open, and the order this person arranged. */
  sidebarState?: { open: string[]; order: Record<string, string[]> };
  birthday?: string; // MM-DD (the year is private)
  /** Optional and private: only the person and admins ever get it. */
  birthYear?: number;
  joiningDate?: string; // YYYY-MM-DD
  nickname?: string;
  /** Backend company id (set for users loaded from the API). */
  companyId?: string;
}

export type HolidayType = 'national' | 'company' | 'optional';

export interface Holiday {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD
  type: HolidayType;
}

export interface Project {
  id: string;
  name: string;
  clientName?: string;
  description: string;
  company: Company | 'both';
  status: 'planning' | 'in_progress' | 'completed' | 'on_hold' | 'active';
  assignedUserIds: string[];
  memberIds: string[];
  startDate?: string;
  deadline?: string;
  createdAt: string;
}

export type TaskStatus = 'todo' | 'in_progress' | 'review' | 'completed';
export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';

export interface TaskSession {
  id: string;
  taskId: string;
  userId: string;
  startTime: string;
  endTime?: string;
  durationMinutes?: number;
}

export interface TaskPauseReason {
  id: string;
  taskId: string;
  userId: string;
  reason: string;
  note?: string;
  timestamp: string;
}

export type SubmissionStatus = 'pending' | 'approved' | 'rejected' | 'needs_changes';

export interface AttachedFile {
  id?: string;
  name: string;
  size: number;
  type: string;
  url?: string;
  dataUrl?: string;
}

export interface Submission {
  id: string;
  taskId: string;
  userId: string;
  notes: string;
  submittedAt: string;
  status: SubmissionStatus;
  adminComment?: string;
  fileUrls?: string[];
  files?: AttachedFile[];
}

/** Review flow: submitted -> (changes requested -> resubmitted)* -> approved */
export type TaskReviewStatus = 'submitted' | 'changes_requested' | 'approved';

export type TaskReviewAction = 'submitted' | 'changes_requested' | 'resubmitted' | 'approved';

export interface TaskReviewEvent {
  id: string;
  action: TaskReviewAction;
  /** Who performed it: the employee for submit/resubmit, the reviewer for changes/approval. */
  byUserId: string;
  at: string;
  /** Only for changes_requested: what needs to change. */
  message?: string;
  submissionId?: string;
}

export interface ChangeRequest {
  message: string;
  requestedAt: string;
  requestedByUserId: string;
}

export interface Task {
  id: string;
  projectId: string;
  title: string;
  subHeading?: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  assignedUserId: string;
  assignedByUserId?: string;
  assignmentStatus?: 'pending' | 'accepted' | 'rejected';
  rejectionReason?: string;
  startDate?: string;
  dueDate?: string;
  sessions: TaskSession[];
  submissions: Submission[];
  estimatedHours?: number;
  loggedHours?: number;
  revisions?: number;
  pauseReasons?: TaskPauseReason[];
  createdAt: string;
  completedAt?: string;

  /** --- Review flow --- */
  reviewStatus?: TaskReviewStatus;
  /** Audit trail shown in the task detail view on both sides. */
  reviewHistory?: TaskReviewEvent[];
  /** Latest open change request. Cleared on resubmit. */
  changeRequest?: ChangeRequest;
  approvedAt?: string;
  approvedByUserId?: string;
}

/** Employee notifications (bell menu). */
export type NotificationType =
  | 'holiday'
  | 'task_assigned'
  | 'project_added'
  | 'group_added'
  | 'task_approved'
  | 'changes_requested'
  | 'birthday'
  | 'task_due'
  | 'office_post'
  | 'office_resolved'
  | 'office_reopened'
  | 'chat_group'
  | 'chat_client_joined'
  | 'client_approval'
  | 'approval_answered'
  | 'approval_reminder'
  | 'requirement_added'
  | 'requirement_updated'
  | 'requirement_deleted'
  | 'mention'
  | 'change_request'
  | 'activity_assigned'
  | 'activity_reply'
  | 'activity_resolved'
  | 'task_comment'
  | 'chat_scheduled_failed'
;

export interface AppNotification {
  id: string;
  /** The employee this notification belongs to. */
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  /** In-app route opened when the notification is clicked. */
  link: string;
  createdAt: string;
  read: boolean;
  /** Important (mentions, approvals, overdue tasks) has its own sound and ignores mutes. */
  priority?: 'normal' | 'important';
  /** The person who triggered it, when there is one (not for reminders and other system notifications). */
  actor?: { id: string; name: string; avatarUrl: string | null };
}

/** Payload accepted by notificationService.addNotification(). */
export interface NotificationInput {
  type: NotificationType;
  title: string;
  message: string;
  link: string;
  createdAt?: string;
  read?: boolean;
}

export interface ChatRoom {
  id: string;
  name: string;
  type: 'direct' | 'group' | 'project' | 'client';
  participantIds: string[];
  projectId?: string;
  lastMessage?: string;
  updatedAt: string;
  inviteCode?: string;
  clientPhone?: string;
  clientName?: string;
  revoked?: boolean;
}

export interface Message {
  id: string;
  roomId: string;
  senderId: string;
  content: string;
  timestamp: string;
  replyToId?: string;
  replyToContent?: string;
  replyToSenderId?: string;
  attachments?: AttachedFile[];
  mentions?: string[];
  seenBy?: string[];
}

export interface ClientInvite {
  code: string;
  projectId: string;
  clientName: string;
  company: string;
  phone: string;
  otp?: string;
  createdAt: string;
}

export type BadgeType = 'fastest_delivery' | 'client_favourite' | 'helped_teammate' | 'zero_revisions';

export interface Badge {
  id: string;
  userId: string;
  badgeType: BadgeType;
  title: string;
  description: string;
  awardedAt: string;
  awardedBy?: string;
  note?: string;
}

export interface Kudos {
  id: string;
  taskId: string;
  fromUserId: string;
  toUserId: string;
  createdAt: string;
}

export interface UserGamification {
  userId: string;
  points: number;
  streak: number;
  level: 'Rookie' | 'Pro' | 'Legend';
  badges: Badge[];
  kudosCount: number;
}

export interface WeeklyReport {
  projectId: string;
  startDate: string;
  endDate: string;
  completedTasksCount: number;
  totalHoursLogged: number;
  revisionsCount: number;
  completedTasks: { id: string; title: string; hours: number; assignedUserId: string }[];
  nextSteps: { id: string; title: string; assignedUserId: string; dueDate?: string }[];
  summaryMarkdown: string;
}

