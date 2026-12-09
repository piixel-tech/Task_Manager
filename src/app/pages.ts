import type React from 'react';
/**
 * Every routed page, loaded on demand. The router uses these as lazy routes, and `prefetch.ts` calls the same loaders when the
 * pointer rests on a nav link, so the page's code is usually already there by the time it is clicked.
 */
export const pages = {
  ForgotPasswordPage: () => import('../features/auth/pages/ForgotPasswordPage'),
  JoinTeamPage: () => import('../features/auth/pages/JoinTeamPage'),
  ResetPasswordPage: () => import('../features/auth/pages/ResetPasswordPage'),
  ChangePasswordPage: () => import('../features/auth/pages/ChangePasswordPage'),
  LeavePage: () => import('../features/auth/pages/LeavePage'),
  AdminDashboardPage: () => import('../features/admin/pages/AdminDashboardPage'),
  AdminUsersPage: () => import('../features/admin/pages/AdminUsersPage'),
  AdminClientsPage: () => import('../features/admin/pages/AdminClientsPage'),
  MonthlyReportPage: () => import('../features/reports/pages/MonthlyReportPage'),
  SettingsPage: () => import('../features/settings/SettingsPage'),
  PersonProfilePage: () => import('../features/people/PersonProfilePage'),
  DashboardPage: () => import('../features/dashboard/pages/DashboardPage'),
  CalendarPage: () => import('../features/calendar/pages/CalendarPage'),
  ActivityPage: () => import('../features/notifications/pages/ActivityPage'),
  OfficePage: () => import('../features/office/pages/OfficePage'),
  ProjectsPage: () => import('../features/projects/pages/ProjectsPage'),
  ProjectDetailPage: () => import('../features/projects/pages/ProjectDetailPage'),
  SubfolderPage: () => import('../features/projects/pages/SubfolderPage'),
  TasksPage: () => import('../features/tasks/pages/TasksPage'),
  TaskDetailPage: () => import('../features/tasks/pages/TaskDetailPage'),
  LeaveRequestsPage: () => import('../features/leave/pages/LeaveRequestsPage'),
  AdminLeaveRequestsPage: () => import('../features/leave/admin/AdminLeaveRequestsPage'),
  ChatPage: () => import('../features/chat/pages/ChatPage'),
  ProfilePage: () => import('../features/employee/pages/ProfilePage'),
  ReviewsPage: () => import('../features/reviews/pages/ReviewsPage'),
  DailyTasksPage: () => import('../features/dailytasks/DailyTasksPage'),
  ClientJoinPage: () => import('../features/client/pages/ClientJoinPage'),
  ClientHomePage: () => import('../features/client/pages/ClientHomePage'),
  ClientChatsPage: () => import('../features/client/pages/ClientChatsPage'),
  PortalEntry: () => import('../features/client/pages/ClientChatsPage'),
  ClientApprovalsPage: () => import('../features/client/pages/ClientApprovalsPage'),
  ClientMeetingsPage: () => import('../features/client/pages/ClientMeetingsPage'),
  ClientInvitePage: () => import('../features/client/pages/ClientInvitePage'),
  ClientWorkPage: () => import('../features/client/pages/ClientWorkPage'),
  ClientTaskPage: () => import('../features/client/pages/ClientTaskPage'),
  ClientCalendarPage: () => import('../features/client/pages/ClientCalendarPage'),
  ClientProjectsPage: () => import('../features/client/pages/ClientProjectsPage'),
  ClientSubfoldersPage: () => import('../features/client/pages/ClientSubfoldersPage'),
  ClientSubfolderPage: () => import('../features/client/pages/ClientSubfolderPage')
} as const;

export type PageName = keyof typeof pages;

/** A route's `lazy`: loads the page's module and hands the router the named component. */
export const lazyPage = (name: PageName) => async () => {
  const mod = (await pages[name]()) as unknown as Record<string, React.ComponentType>;
  return { Component: mod[name] };
};

/** The first path segment after the role prefix → the page that opens there (what a nav link points at). */
export const pageForSegment: Record<string, PageName> = {
  dashboard: 'DashboardPage',
  tasks: 'TasksPage',
  projects: 'ProjectsPage',
  calendar: 'CalendarPage',
  chat: 'ChatPage',
  activity: 'ActivityPage',
  office: 'OfficePage',
  reviews: 'ReviewsPage',
  reports: 'MonthlyReportPage',
  settings: 'SettingsPage',
  profile: 'ProfilePage',
  users: 'AdminUsersPage',
  'leave-requests': 'LeaveRequestsPage',
  home: 'ClientHomePage',
  chats: 'ClientChatsPage',
  approvals: 'ClientApprovalsPage',
  meetings: 'ClientMeetingsPage',
  clients: 'AdminClientsPage',
  work: 'ClientWorkPage',
  subfolders: 'ClientSubfoldersPage'
};
