import React from 'react';
import { createBrowserRouter, Navigate } from 'react-router-dom';
import { AuthGuard } from './AuthGuard';
import { AdminGuard } from './AdminGuard';
import { AdminLayout } from '../components/layout/AdminLayout';
import { EmployeeLayout } from '../components/layout/EmployeeLayout';
import { ClientLayout } from '../components/layout/ClientLayout';

import { LoginPage } from '../features/auth/pages/LoginPage';





import { useAuthStore } from '../store/authStore';
import { PageSkeleton } from '../components/ui/Skeleton';
import { lazyPage, pages, type PageName } from './pages';
import { homeForRole } from './roleHome';

/** A standalone page (no layout around it) loaded on demand. */
const lazyElement = (name: PageName) => {
  const Page = React.lazy(async () => ({ default: ((await pages[name]()) as unknown as Record<string, React.ComponentType>)[name] }));
  return (
    <React.Suspense fallback={<PageSkeleton />}>
      <Page />
    </React.Suspense>
  );
};

const RootRedirect: React.FC = () => {
  const { user, initialized, loadCurrentUser } = useAuthStore();
  React.useEffect(() => {
    if (!initialized) loadCurrentUser();
  }, [initialized, loadCurrentUser]);
  if (!initialized) return null;
  if (!user) return <Navigate to="/login" replace />;
  if (user.mustChangePassword) return <Navigate to="/change-password" replace />;
  return <Navigate to={homeForRole(user.role)} replace />;
};

export const router = createBrowserRouter([
  {
    path: '/',
    element: <RootRedirect />
  },
  {
    path: '/login',
    element: <LoginPage />
  },
  {
    path: '/forgot-password',
    element: lazyElement('ForgotPasswordPage')
  },
  {
    path: '/join-team/:token',
    element: lazyElement('JoinTeamPage')
  },
  {
    path: '/reset-password/:token',
    element: lazyElement('ResetPasswordPage')
  },
  {
    path: '/join/:code',
    element: lazyElement('ClientJoinPage')
  },
  {
    path: '/change-password',
    element: (
      <AuthGuard>
        {lazyElement('ChangePasswordPage')}
      </AuthGuard>
    )
  },
  {
    path: '/app/leave',
    element: (
      <AuthGuard>
        {lazyElement('LeavePage')}
      </AuthGuard>
    )
  },
  {
    path: '/admin',
    HydrateFallback: PageSkeleton,
    element: (
      <AuthGuard>
        <AdminGuard>
          <AdminLayout />
        </AdminGuard>
      </AuthGuard>
    ),
    children: [
      { path: 'dashboard', lazy: lazyPage('AdminDashboardPage') },
      { path: 'liveboard', element: <Navigate to="/admin/dashboard" replace /> },
      { path: 'attendance', element: <Navigate to="/admin/dashboard" replace /> },
      { path: 'workload', element: <Navigate to="/admin/dashboard" replace /> },
      { path: 'users', lazy: lazyPage('AdminUsersPage') },
      { path: 'reports', lazy: lazyPage('MonthlyReportPage') },
      { path: 'projects', lazy: lazyPage('ProjectsPage') },
      { path: 'projects/:id', lazy: lazyPage('ProjectDetailPage') },
      { path: 'projects/:projectId/subfolders/:id', lazy: lazyPage('SubfolderPage') },
      { path: 'tasks', lazy: lazyPage('TasksPage') },
      { path: 'tasks/:id', lazy: lazyPage('TaskDetailPage') },
      { path: 'reviews', lazy: lazyPage('ReviewsPage') },
      { path: 'daily-tasks', lazy: lazyPage('DailyTasksPage') },
      { path: 'submissions', element: <Navigate to="/admin/reviews" replace /> },
      { path: 'calendar', lazy: lazyPage('CalendarPage') },
      { path: 'calendar/:userId', lazy: lazyPage('CalendarPage') },
      { path: 'leave-requests', lazy: lazyPage('AdminLeaveRequestsPage') },
      { path: 'office', lazy: lazyPage('OfficePage') },
      { path: 'activity', lazy: lazyPage('ActivityPage') },
      { path: 'inbox', element: <Navigate to="../activity" replace /> },
      { path: 'chat', lazy: lazyPage('ChatPage') },
      { path: 'settings', lazy: lazyPage('SettingsPage') },
      { path: 'settings/:section', lazy: lazyPage('SettingsPage') },
      { path: 'people/:userId', lazy: lazyPage('PersonProfilePage') },
      { path: 'gamification', element: <Navigate to="/admin/dashboard" replace /> },
      { path: '*', element: <Navigate to="/admin/dashboard" replace /> }
    ]
  },
  {
    path: '/app',
    HydrateFallback: PageSkeleton,
    element: (
      <AuthGuard roles={['employee']}>
        <EmployeeLayout />
      </AuthGuard>
    ),
    children: [
      { path: 'dashboard', lazy: lazyPage('DashboardPage') },
      { path: 'attendance', element: <Navigate to="/app/dashboard" replace /> },
      { path: 'reports', lazy: lazyPage('MonthlyReportPage') },
      { path: 'tasks', lazy: lazyPage('TasksPage') },
      { path: 'tasks/:id', lazy: lazyPage('TaskDetailPage') },
      { path: 'reviews', lazy: lazyPage('ReviewsPage') },
      { path: 'daily-tasks', lazy: lazyPage('DailyTasksPage') },
      { path: 'projects', lazy: lazyPage('ProjectsPage') },
      { path: 'projects/:id', lazy: lazyPage('ProjectDetailPage') },
      { path: 'projects/:projectId/subfolders/:id', lazy: lazyPage('SubfolderPage') },
      { path: 'calendar', lazy: lazyPage('CalendarPage') },
      { path: 'calendar/:userId', lazy: lazyPage('CalendarPage') },
      { path: 'leave-requests', lazy: lazyPage('LeaveRequestsPage') },
      { path: 'office', lazy: lazyPage('OfficePage') },
      { path: 'activity', lazy: lazyPage('ActivityPage') },
      { path: 'inbox', element: <Navigate to="../activity" replace /> },
      { path: 'chat', lazy: lazyPage('ChatPage') },
      { path: 'profile', lazy: lazyPage('ProfilePage') },
      { path: 'settings', lazy: lazyPage('SettingsPage') },
      { path: 'settings/:section', lazy: lazyPage('SettingsPage') },
      { path: 'people/:userId', lazy: lazyPage('PersonProfilePage') },
      { path: 'gamification', element: <Navigate to="/app/dashboard" replace /> },
      { path: '*', element: <Navigate to="/app/dashboard" replace /> }
    ]
  },
  {
    path: '/client',
    HydrateFallback: PageSkeleton,
    element: (
      <AuthGuard roles={['client']}>
        <ClientLayout />
      </AuthGuard>
    ),
    children: [
      { path: 'portal', lazy: lazyPage('PortalEntry') },
      { path: 'home', lazy: lazyPage('ClientHomePage') },
      { path: 'chats', lazy: lazyPage('ClientChatsPage') },
      { path: 'approvals', lazy: lazyPage('ClientApprovalsPage') },
      { path: 'deliverables', lazy: lazyPage('ClientDeliverablesPage') },
      { path: 'requirements', lazy: lazyPage('ClientRequirementsPage') },
      { path: 'meetings', lazy: lazyPage('ClientMeetingsPage') },
      { path: 'settings', lazy: lazyPage('SettingsPage') },
      { path: 'settings/:section', lazy: lazyPage('SettingsPage') },
      { path: 'people/:userId', lazy: lazyPage('PersonProfilePage') },
      { path: '*', element: <Navigate to="/client/home" replace /> }
    ]
  },
  {
    path: '*',
    element: <Navigate to="/" replace />
  }
]);

