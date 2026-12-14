import { create } from 'zustand';
import { statusApi, type DayRestriction, type HalfOfDay, type PresentSlot, type TodayRow } from '../services/http/calendarApi';
import { fetchCompanies } from '../services/http/mappers';
import type { DayStatus } from '../features/status/statusMeta';
import { toast } from './useToastStore';

interface DailyStatusState {
  /** My status for today; `status` is null until I answer the popup. */
  today: ({ date: string; status: DayStatus | null; half?: HalfOfDay | null; restriction?: DayRestriction | null; locked?: boolean; from_request?: boolean; work_start?: string | null; work_end?: string | null } & PresentSlot) | null;
  mineLoaded: boolean;
  overview: TodayRow[];
  overviewLoaded: boolean;
  /** company id -> lowercase company name, for badges and filtering. */
  companyNames: Record<string, string>;
  /** Popup open because the user chose to change today's status. */
  editing: boolean;

  loadMine: () => Promise<void>;
  loadOverview: () => Promise<void>;
  setMine: (status: DayStatus, half?: HalfOfDay) => Promise<void>;
  /** Present for the remaining hours of a WFH / half day. */
  setSlot: (from: string, to: string) => Promise<void>;
  openEditor: () => void;
  closeEditor: () => void;
  reset: () => void;
}

/** What the person is told when they try to change a submitted day. */
export const LOCKED_MESSAGE = 'Your attendance has already been submitted. Please contact your administrator if you need to make any changes.';

export const ON_LEAVE_MESSAGE = 'You have approved leave today, so your status is Leave and can’t be changed.';

export const useDailyStatusStore = create<DailyStatusState>((set, get) => ({
  today: null,
  mineLoaded: false,
  overview: [],
  overviewLoaded: false,
  companyNames: {},
  editing: false,

  loadMine: async () => {
    try {
      set({ today: await statusApi.myToday(), mineLoaded: true });
    } catch (err) {
      console.error(err);
    }
  },

  loadOverview: async () => {
    try {
      const [overview, companies] = await Promise.all([
        statusApi.overview(),
        get().overviewLoaded ? Promise.resolve(null) : fetchCompanies()
      ]);
      set((state) => ({
        overview,
        overviewLoaded: true,
        companyNames: companies
          ? Object.fromEntries(companies.map((c) => [c.id, c.name.toLowerCase()]))
          : state.companyNames
      }));
    } catch (err) {
      console.error(err);
    }
  },

  setMine: async (status, half) => {
    const saved = await statusApi.setToday(status, half);
    set((state) => ({
      today: { work_start: state.today?.work_start, work_end: state.today?.work_end, locked: true, date: saved.date, status: saved.status, half: saved.half ?? null, present_from: saved.present_from, present_to: saved.present_to, present_minutes: saved.present_minutes },
      editing: false,
      overview: state.overview.map((row) =>
        row.user_id === saved.user_id ? { ...row, status: saved.status, half: saved.half ?? null, login_at: saved.login_at ?? row.login_at } : row
      )
    }));
    toast.success('Status updated');
    void get().loadMine(); // today's rules (WFH / leave / half day) come with the record
  },

  setSlot: async (from, to) => {
    const saved = await statusApi.setPresentSlot(from, to);
    set((state) => ({
      today: { ...(state.today ?? { date: saved.date }), locked: true, date: saved.date, status: saved.status, half: saved.half ?? null, present_from: saved.present_from, present_to: saved.present_to, present_minutes: saved.present_minutes, restriction: state.today?.restriction },
      editing: false,
      overview: state.overview.map((row) =>
        row.user_id === saved.user_id ? { ...row, status: saved.status, half: saved.half ?? null, present_from: saved.present_from, present_to: saved.present_to, present_minutes: saved.present_minutes } : row
      )
    }));
    toast.success('Hours saved');
    void get().loadMine(); // the rules for today may have changed (the day now has a status)
  },

  // A submitted day cannot be changed by the person: say so instead of opening the picker.
  openEditor: () => {
    const today = get().today;
    if (!today?.locked) set({ editing: true });
    else if (today.from_request) toast.info('You are on approved leave', ON_LEAVE_MESSAGE);
    else toast.info('Attendance already submitted', LOCKED_MESSAGE);
  },
  closeEditor: () => set({ editing: false }),
  reset: () =>
    set({ today: null, mineLoaded: false, overview: [], overviewLoaded: false, editing: false })
}));
