import React, { useState } from 'react';
import { Check, LayoutGrid } from 'lucide-react';
import { BottomSheet } from '../../components/ui/BottomSheet';
import { NavLink, Navigate, useParams } from 'react-router-dom';
import { PageHeader } from '../../components/ui/PageHeader';
import { useAuthStore } from '../../store/authStore';
import { homeForRole } from '../../app/roleHome';
import { ProfileSection } from './sections/ProfileSection';
import { basePath, settingsGroupsFor } from './settingsMenu';
import { ConnectedAppsSection } from './sections/ConnectedAppsSection';
import { AiSection } from './sections/AiSection';
import { AiAdminCards } from './sections/AiAdminCards';
import { BlockedSection } from './sections/BlockedSection';
import { AppearanceSection, FocusSection, HelpSection, NotificationsSection, PasswordSection, ShortcutsSection } from './sections/PreferenceSections';
import { FestivalSection } from './sections/FestivalSection';
import { EmailSection } from './sections/EmailSection';
import { FestivalGreetingsSection } from './sections/FestivalGreetingsSection';
import { CompaniesSection, PeopleSection, TrashSection, WorkspaceSection } from './sections/AdminSections';
import { SecuritySection } from './sections/SecuritySection';
import { WorkingHoursSection } from './sections/WorkingHoursSection';

const RENDER: Record<string, () => React.ReactNode> = {
  profile: () => <ProfileSection />,
  password: () => <PasswordSection />,
  notifications: () => <NotificationsSection />,
  focus: () => <FocusSection />,
  'working-hours': () => <WorkingHoursSection />,
  appearance: () => <AppearanceSection />,
  blocked: () => <BlockedSection />,
  'connected-apps': () => <ConnectedAppsSection />,
  ai: () => <AiSection />,
  shortcuts: () => <ShortcutsSection />,
  help: () => <HelpSection />,
  people: () => <PeopleSection />,
  companies: () => <CompaniesSection />,
  workspace: () => (
    <>
      <WorkspaceSection />
      <AiAdminCards />
    </>
  ),
  festival: () => <FestivalSection />,
  'festival-greetings': () => <FestivalGreetingsSection />,
  email: () => <EmailSection />,
  trash: () => <TrashSection />,
  security: () => <SecuritySection />
};

/**
 * Everything behind the avatar menu, the same page for every role: "Me" for everyone (shorter for clients), plus "Admin" for admins.
 * A section the person's role doesn't have simply isn't found, so typing its address sends them back to their profile.
 */
export const SettingsPage: React.FC = () => {
  const { section } = useParams<{ section?: string }>();
  const role = useAuthStore((s) => s.user?.role);
  const prefix = basePath(role);
  const groups = settingsGroupsFor(role);
  const [picking, setPicking] = useState(false);
  const all = groups.flatMap((g) => g.items);
  const current = all.find((s) => s.id === section);

  if (!section || !current) return <Navigate to={`${prefix}/settings/profile`} replace />;

  return (
    <>
      <PageHeader backTo={role ? homeForRole(role) : '/'} backPhoneOnly title="Settings" description={<span className="max-lg:hidden">{current.label}</span>} />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
        {/* Phones and tablets: one clear switcher showing where you are; tapping it lists every section in a sheet. */}
        <button
          type="button"
          onClick={() => setPicking(true)}
          aria-haspopup="dialog"
          aria-label={`${current.label}. Section ${all.indexOf(current) + 1} of ${all.length}. Choose another section`}
          className="flex w-full items-center gap-3 rounded-[22px] border border-[var(--tm-border)] bg-[var(--tm-card)] p-2.5 pr-3 text-left shadow-soft-xs active:bg-[var(--tm-bg-sunken)] lg:hidden"
        >
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--tm-primary-soft)] text-[var(--tm-primary-dark)]">
            <current.icon className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-extrabold text-[var(--tm-ink)]">{current.label}</span>
            <span className="block text-[12px] font-medium text-[var(--tm-ink-muted)]">
              {all.indexOf(current) + 1} of {all.length} sections
            </span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--tm-solid)] px-3.5 py-2 text-[12.5px] font-bold text-[var(--tm-solid-ink)]">
            <LayoutGrid className="h-4 w-4" /> All
          </span>
        </button>
        <BottomSheet isOpen={picking} onClose={() => setPicking(false)} title="Settings">
          <div className="space-y-4 pb-2">
            {groups.map((g) => (
              <div key={g.title}>
                <p className="mb-1.5 px-3 text-[10.5px] font-bold uppercase tracking-[0.14em] text-[var(--tm-ink-muted)]">{g.title}</p>
                <ul className="space-y-1">
                  {g.items.map((s) => {
                    const Icon = s.icon;
                    const on = s.id === current.id;
                    return (
                      <li key={s.id}>
                        <NavLink
                          to={`${prefix}/settings/${s.id}`}
                          onClick={() => setPicking(false)}
                          aria-current={on ? 'page' : undefined}
                          className={`flex min-h-12 items-center gap-3 rounded-full px-4 text-[14.5px] font-semibold ${
                            on ? 'bg-[var(--tm-primary-soft)] font-bold text-[var(--tm-primary-dark)]' : 'text-[var(--tm-ink-soft)] active:bg-[var(--tm-bg-sunken)]'
                          }`}
                        >
                          <Icon className="h-5 w-5 shrink-0" />
                          <span className="min-w-0 flex-1 truncate">{s.label}</span>
                          {on && <Check className="h-4 w-4 shrink-0" />}
                        </NavLink>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </BottomSheet>
        <nav aria-label="Settings sections" className="hidden min-w-0 space-y-5 lg:sticky lg:top-24 lg:block lg:self-start">
          {groups.map((g) => (
            <div key={g.title}>
              <p className="mb-1.5 px-3 text-[10.5px] font-bold uppercase tracking-[0.14em] text-[var(--tm-ink-muted)]">{g.title}</p>
              <ul className="flex gap-1 overflow-x-auto lg:flex-col lg:overflow-visible">
                {g.items.map((s) => {
                  const Icon = s.icon;
                  return (
                    <li key={s.id} className="shrink-0">
                      <NavLink
                        to={`${prefix}/settings/${s.id}`}
                        className={({ isActive }) =>
                          `flex items-center gap-2.5 whitespace-nowrap rounded-full px-3.5 py-2 text-[13px] font-semibold transition-colors ${
                            isActive ? 'bg-[var(--tm-primary-soft)] font-bold text-[var(--tm-primary-dark)]' : 'text-[var(--tm-ink-soft)] hover:bg-[var(--tm-bg-sunken)] hover:text-[var(--tm-ink)]'
                          }`
                        }
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        {s.label}
                      </NavLink>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
        <div className="min-w-0 space-y-6">{RENDER[current.id]()}</div>
      </div>
    </>
  );
};
