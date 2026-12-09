import React from 'react';
import { Link } from 'react-router-dom';
import { MessageCircleMore, Search } from 'lucide-react';
import { useNavCounts } from '../../hooks/useNavCounts';
import { formatDate } from '../../utils/time';
import { ProjectSwitcher } from './ProjectSwitcher';

/** Round header button: the same look as the Topbar's own icon buttons. */
const ICON_BTN =
  'relative grid h-9 w-9 shrink-0 place-items-center sm:h-11 sm:w-11 rounded-full border border-[var(--tm-border)] bg-[var(--tm-card)] ' +
  'text-[var(--tm-ink)] shadow-soft-xs transition-colors hover:border-transparent hover:bg-[var(--tm-solid)] hover:text-[var(--tm-solid-ink)]';

/**
 * What a client's header has where a team member's has the daily-status chip and timer: today's date (opens the Calendar), the project
 * switcher, search and a shortcut to Chats. There is no status or timer for a client.
 */
export const ClientHeaderItems: React.FC<{ onSearch: () => void }> = ({ onSearch }) => {
  const { unreadChats } = useNavCounts();
  return (
    <>
      <Link
        to="/client/calendar"
        title="Open the calendar"
        aria-label={`Today, ${formatDate(new Date().toISOString(), 'd MMM')}. Open the calendar`}
        className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--tm-solid)] px-3.5 py-2 text-[11.5px] font-bold text-[var(--tm-solid-ink)] shadow-soft-xs transition-all hover:-translate-y-px max-md:hidden"
      >
        {formatDate(new Date().toISOString(), 'EEE, d MMM')}
      </Link>
      <ProjectSwitcher variant="header" />
      <div className="flex shrink-0 items-center gap-2">
        <button type="button" onClick={onSearch} aria-label="Search" title="Search" className={ICON_BTN}>
          <Search className="h-4 w-4" />
        </button>
        <Link to="/client/chats" aria-label="Chats" title="Chats" className={`${ICON_BTN} hidden sm:grid`}>
          <MessageCircleMore className="h-4 w-4" />
          {unreadChats > 0 && (
            <span className="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-[var(--tm-accent)] px-1 text-[10px] font-bold text-[var(--tm-accent-ink)]">
              {unreadChats > 9 ? '9+' : unreadChats}
            </span>
          )}
        </Link>
      </div>
    </>
  );
};
