import React, { useEffect, useState } from 'react';
import { Check, Play, Plus } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/Card';
import { Switch } from '../../../components/ui/Switch';
import { Select } from '../../../components/ui/Select';
import { Button } from '../../../components/ui/Button';
import { StatusChip } from '../../../components/ui/StatusChip';
import { ChangePasswordCard } from '../../../components/settings/ChangePasswordCard';
import { PALETTE_GROUPS, type BuiltInPalette, type NotifPrefs, type UserSettings } from '../../../services/http/accountApi';
import { themeApi, type CustomTheme } from '../../../services/http/themeApi';
import { useCustomThemesStore } from '../../../store/useCustomThemesStore';
import { useConfirm } from '../../../hooks/useConfirm';
import { CustomThemeModal } from '../components/CustomThemeModal';
import { useSettingsStore } from '../../../store/useSettingsStore';
import { FocusControls } from '../../focus/FocusMenu';
import { HelpCenter } from '../../help/HelpCenter';
import { ShortcutList } from '../../shortcuts/ShortcutList';
import { desktopPermission, desktopSupported, playAlertSound, sendTestNotification, SOUND_OPTIONS } from '../../notifications/notificationAlerts';
import { pushState, sendTestPush, turnOnPush, type PushState } from '../../notifications/webPush';
import { toast } from '../../../store/useToastStore';
import type { AlertSound } from '../../../services/http/accountApi';

const KINDS: { key: keyof NotifPrefs; label: string; note: string }[] = [
  { key: 'tasks', label: 'Tasks and projects', note: 'Assignments, due dates, mid-way changes, comments, new subfolders and requirements.' },
  { key: 'reviews', label: 'Reviews', note: 'Work waiting for your approval, and decisions on yours.' },
  { key: 'chat', label: 'Chat', note: 'New messages, being added to a group, client approvals. Controls the message popups too.' },
  { key: 'mentions', label: 'Mentions', note: 'When someone @mentions you.' },
  { key: 'office', label: 'Office board', note: 'New posts and when issues are resolved.' },
  { key: 'bookings', label: 'Bookings', note: 'Meetings booked or cancelled on your calendar.' },
  { key: 'daily_email', label: 'Morning summary email', note: 'At 9:30 AM IST: what is due, overdue, waiting for you and on your calendar. Only sent when there is something.' }
];

const STYLES: { id: UserSettings['notif_style']; label: string; note: string }[] = [
  { id: 'stack', label: 'Stack', note: 'Piled by chat, task or topic' },
  { id: 'simple', label: 'Simple', note: 'One by one, grouped by day' }
];

export const NotificationsSection: React.FC = () => {
  const settings = useSettingsStore((s) => s.settings);
  const update = useSettingsStore((s) => s.update);
  return (
    <div className="space-y-6">
    <Card>
      <CardHeader>
        <CardTitle>Notifications and sound</CardTitle>
        <CardDescription>
          Choose which kinds of updates you get.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-1">
        {KINDS.map((k) => (
          <div key={k.key} className="flex items-center justify-between gap-4 rounded-[var(--tm-radius-sm)] px-1 py-3">
            <div className="min-w-0">
              <p className="text-[14px] font-bold text-[var(--tm-ink)]">{k.label}</p>
              <p className="text-[12.5px] text-[var(--tm-ink-muted)]">{k.note}</p>
            </div>
            <Switch label={k.label} checked={settings.notif_prefs[k.key]} onChange={(on) => void update({ notif_prefs: { [k.key]: on } })} />
          </div>
        ))}
        <div className="flex items-center justify-between gap-4 rounded-[var(--tm-radius-sm)] border-t border-[var(--tm-border)] px-1 pt-4">
          <div>
            <p className="text-[14px] font-bold text-[var(--tm-ink)]">Sound effects</p>
            <p className="text-[12.5px] text-[var(--tm-ink-muted)]">Soft sounds, for example when a task you worked on is approved.</p>
          </div>
          <Switch label="Sound effects" checked={settings.sound} onChange={(on) => void update({ sound: on })} />
        </div>
      </CardContent>
    </Card>
    <Card>
      <CardHeader>
        <CardTitle>Style</CardTitle>
        <CardDescription>How the bell and popups are laid out.</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-2 gap-3">
          {STYLES.map((o) => (
            <Choice key={o.id} selected={settings.notif_style === o.id} onClick={() => void update({ notif_style: o.id })}>
              <span className="text-[13px] font-bold">{o.label}</span>
              <span className="text-[12px] font-medium text-[var(--tm-ink-muted)]">{o.note}</span>
            </Choice>
          ))}
        </div>
      </CardContent>
    </Card>
    <AlertsCard />
    </div>
  );
};

const AlertRow: React.FC<{ title: string; note: string; children: React.ReactNode }> = ({ title, note, children }) => (
  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-[var(--tm-radius-sm)] px-1 py-3">
    <div className="min-w-0">
      <p className="text-[14px] font-bold text-[var(--tm-ink)]">{title}</p>
      <p className="text-[12.5px] text-[var(--tm-ink-muted)]">{note}</p>
    </div>
    {children}
  </div>
);

/** The sounds as a dropdown, with a play button to hear the one shown. */
const SoundPicker: React.FC<{ label: string; value: AlertSound; volume: number; disabled?: boolean; onPick: (id: AlertSound) => void }> = ({ label, value, volume, disabled, onPick }) => (
  <div className="flex w-full items-center gap-2 sm:w-64">
    <Select
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => {
        const id = e.target.value as AlertSound;
        onPick(id);
        playAlertSound(id, volume);
      }}
      options={SOUND_OPTIONS.map((o) => ({ value: o.id, label: o.label }))}
    />
    <button
      type="button"
      aria-label={`Preview ${label}`}
      disabled={disabled}
      onClick={() => playAlertSound(value, volume)}
      className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-[var(--tm-border)] bg-[var(--tm-card)] text-[var(--tm-primary-dark)] transition-colors hover:bg-[var(--tm-bg-sunken)] disabled:cursor-not-allowed disabled:opacity-50"
    >
      <Play className="h-4 w-4" />
    </button>
  </div>
);

/** Sound and desktop popups for new notifications. Saved on the account, so they follow the person across devices. */
const AlertsCard: React.FC = () => {
  const settings = useSettingsStore((s) => s.settings);
  const update = useSettingsStore((s) => s.update);
  const [volume, setVolume] = useState(settings.alert_volume);
  useEffect(() => setVolume(settings.alert_volume), [settings.alert_volume]);

  // Permission belongs to this browser, not to the account: the saved choice can be "on" while this browser has not allowed it yet.
  const [permission, setPermission] = useState(desktopPermission);
  const [push, setPush] = useState<PushState>('off');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const refresh = () => {
      setPermission(desktopPermission());
      void pushState().then(setPush);
    };
    refresh();
    window.addEventListener('focus', refresh); // it may have been changed in the browser's site settings
    return () => window.removeEventListener('focus', refresh);
  }, []);

  /** The browser asks only now, from this click. Also subscribes this browser so notifications arrive when the app is closed. */
  const enable = async () => {
    setBusy(true);
    const state = await turnOnPush();
    setBusy(false);
    setPermission(desktopPermission());
    setPush(state);
    if (desktopPermission() === 'granted') {
      void update({ desktop_popups: true });
      if (state === 'on') toast.success('Notifications are on', 'You will get them even when Task Manager is closed.');
      else toast.success('System notifications are on', 'You will see them when you are away from this tab.');
    } else {
      toast.error('Notifications are blocked', 'Allow notifications for this site in your browser settings (the lock icon next to the address), then press Turn on notifications again.');
    }
  };

  /** A real push through the server, so it proves the whole path works. Falls back to a local one where push is unavailable. */
  const sendTest = async () => {
    setBusy(true);
    try {
      if (push === 'on') {
        const r = await sendTestPush();
        if (r.sent > 0) toast.success('Test sent', 'It should appear in a moment.');
        else toast.error('The test did not arrive', 'Try Turn on notifications again, then retry.');
      } else if (!sendTestNotification()) {
        toast.error('Could not show a notification');
      }
    } catch {
      toast.error('Could not send the test', 'Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  const toggleDesktop = (on: boolean) => (on ? (permission === 'granted' ? void update({ desktop_popups: true }) : void enable()) : void update({ desktop_popups: false }));

  return (
    <Card>
      <CardHeader>
        <CardTitle>Alerts</CardTitle>
        <CardDescription>How new notifications sound and show up.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-1">
        <AlertRow title="Mute sounds" note="No sound for normal notifications. Important ones (mentions, approvals, overdue) still sound.">
          <Switch label="Mute sounds" checked={settings.alert_muted} onChange={(on) => void update({ alert_muted: on })} />
        </AlertRow>
        <AlertRow title="Normal sound" note="Played with each new notification. Silent when sounds are muted.">
          <SoundPicker label="Normal sound" value={settings.alert_sound} disabled={settings.alert_muted} volume={settings.alert_volume} onPick={(id) => void update({ alert_sound: id })} />
        </AlertRow>
        <AlertRow title="Important sound" note="For @mentions, approvals and overdue tasks. Plays even when sounds are muted.">
          <SoundPicker label="Important sound" value={settings.alert_sound_important} volume={Math.max(settings.alert_volume, 40)} onPick={(id) => void update({ alert_sound_important: id })} />
        </AlertRow>
        <AlertRow title="Volume" note={`${volume}%`}>
          <input
            type="range"
            aria-label="Volume"
            min={0}
            max={100}
            step={5}
            value={volume}
            disabled={settings.alert_muted}
            onChange={(e) => setVolume(Number(e.target.value))}
            onPointerUp={() => void update({ alert_volume: volume })}
            onKeyUp={() => void update({ alert_volume: volume })}
            className="w-40 accent-[var(--tm-primary)] disabled:opacity-50"
          />
        </AlertRow>
        <AlertRow
          title="Desktop popups"
          note={desktopSupported() ? 'Show a system notification when this tab is hidden or minimised. Your browser will ask for permission.' : 'This browser does not support desktop notifications.'}
        >
          <Switch label="Desktop popups" checked={settings.desktop_popups} onChange={toggleDesktop} />
        </AlertRow>
        {desktopSupported() && (
          <AlertRow
            title="System notifications on this browser"
            note={
              permission === 'denied'
                ? 'Blocked by this browser. Allow notifications for this site in the browser settings (the lock icon next to the address), then press Turn on notifications.'
                : permission !== 'granted'
                  ? 'Not enabled yet. Press the button and allow notifications when your browser asks.'
                  : push === 'on'
                    ? 'On. New notifications appear as a system notification with a sound, even when Task Manager is closed. Click one to open it.'
                    : push === 'server-off'
                      ? 'Allowed, but the server has no push keys yet, so they only appear while Task Manager is open.'
                      : 'Allowed by this browser. Press Turn on notifications to receive them while the app is closed.'
            }
          >
            <div className="flex items-center gap-2">
              <StatusChip tone={permission === 'granted' ? 'ok' : permission === 'denied' ? 'bad' : 'neutral'} size="sm" dot>
                {permission === 'denied' ? 'Blocked' : permission === 'granted' && push !== 'off' ? 'On' : permission === 'granted' ? 'Allowed' : 'Not enabled'}
              </StatusChip>
              {permission === 'granted' && push !== 'off' ? (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void sendTest()}>
                  Send test notification
                </Button>
              ) : (
                <Button size="sm" disabled={busy} onClick={() => void enable()}>
                  Turn on notifications
                </Button>
              )}
            </div>
          </AlertRow>
        )}
      </CardContent>
    </Card>
  );
};

const DENSITIES: { id: UserSettings['density']; label: string; note: string }[] = [
  { id: 'comfortable', label: 'Comfortable', note: 'More breathing room' },
  { id: 'compact', label: 'Compact', note: 'More on screen at once' }
];

const Choice: React.FC<{ selected: boolean; onClick: () => void; children: React.ReactNode }> = ({ selected, onClick, children }) => (
  <button
    type="button"
    aria-pressed={selected}
    onClick={onClick}
    className={`flex flex-col items-center gap-1.5 rounded-[var(--tm-radius-md)] border p-4 text-center transition-colors ${
      selected ? 'border-[var(--tm-primary)] bg-[var(--tm-primary-soft)] text-[var(--tm-primary-dark)]' : 'border-[var(--tm-border)] bg-[var(--tm-card)] text-[var(--tm-ink-soft)] hover:border-[var(--tm-border-strong)]'
    }`}
  >
    {children}
  </button>
);

const PALETTE_LABELS: Record<BuiltInPalette, string> = {
  purple: 'Purple',
  indigo: 'Indigo',
  blue: 'Blue',
  sky: 'Sky',
  teal: 'Teal',
  green: 'Green',
  red: 'Red',
  coral: 'Coral',
  pink: 'Pink',
  orange: 'Orange',
  gold: 'Gold',
  brown: 'Brown',
  olive: 'Olive',
  grey: 'Grey',
  monochrome: 'Monochrome'
};

/**
 * One swatch. `data-theme` on the button scopes that palette's variables to it, so it always shows its own colours.
 * `actions` (edit / delete for my own themes) sit under the name.
 */
const PaletteSwatch: React.FC<{
  themeAttr: string;
  label: string;
  note?: string;
  selected: boolean;
  onClick: () => void;
  actions?: React.ReactNode;
}> = ({ themeAttr, label, note, selected, onClick, actions }) => (
  <div className="flex flex-col items-center">
    <button
      type="button"
      data-theme={themeAttr}
      aria-pressed={selected}
      aria-label={`${label} theme`}
      onClick={onClick}
      className={`flex w-full flex-col items-center gap-2 rounded-[var(--tm-radius-md)] border-2 p-3 transition-colors ${
        selected ? 'border-[var(--tm-primary)]' : 'border-transparent hover:border-[var(--tm-border-strong)]'
      }`}
    >
      <span className="relative flex h-14 w-full items-end gap-1 overflow-hidden rounded-[var(--tm-radius-sm)] border border-[var(--border)] bg-[var(--bg)] p-1.5">
        <span className="h-full flex-1 rounded-lg bg-[var(--surface)]" />
        <span className="h-3/4 flex-1 rounded-lg bg-[var(--primary)]" />
        <span className="h-1/2 flex-1 rounded-lg bg-[var(--accent)]" />
        <span className="h-1/3 flex-1 rounded-lg bg-[var(--text)]" />
        {selected && (
          <span className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-[var(--text)] text-[var(--surface)]">
            <Check className="h-3 w-3" />
          </span>
        )}
      </span>
      <span className="w-full truncate text-center text-[12.5px] font-bold text-[var(--tm-ink-soft)]">{label}</span>
      {note && <span className="-mt-1.5 w-full truncate text-center text-[11px] font-medium text-[var(--tm-ink-muted)]">{note}</span>}
    </button>
    {actions}
  </div>
);

const GroupTitle: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <h3 className="mb-2 text-[11px] font-extrabold uppercase tracking-wider text-[var(--tm-ink-muted)]">{children}</h3>
);
const SWATCH_GRID = 'grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6';

export const AppearanceSection: React.FC = () => {
  const settings = useSettingsStore((s) => s.settings);
  const update = useSettingsStore((s) => s.update);
  const mine = useCustomThemesStore((s) => s.mine);
  const team = useCustomThemesStore((s) => s.team);
  const max = useCustomThemesStore((s) => s.max);
  const confirm = useConfirm();
  const [builder, setBuilder] = useState<{ editing: CustomTheme | null } | null>(null);

  useEffect(() => {
    void useCustomThemesStore.getState().load();
  }, []);

  const remove = (t: CustomTheme) =>
    confirm({
      title: `Delete "${t.name}"?`,
      message: t.shared ? 'It disappears for everyone using it; they go back to Purple.' : 'This cannot be undone.',
      confirmLabel: 'Delete theme',
      danger: true,
      action: async () => {
        await themeApi.remove(t.id);
        await useCustomThemesStore.getState().load();
        if (settings.palette === `custom:${t.id}`) await update({ palette: 'purple' });
      },
      successTitle: 'Theme deleted'
    });

  const select = (palette: UserSettings['palette']) => void update({ palette });
  const small = 'rounded-full px-2.5 py-1 text-[11.5px] font-bold text-[var(--tm-ink-soft)] hover:bg-[var(--tm-bg-sunken)]';

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Colour theme</CardTitle>
          <CardDescription>Pick a colour theme, or build your own.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-5">
            {PALETTE_GROUPS.map((g) => (
              <div key={g.title}>
                <GroupTitle>{g.title}</GroupTitle>
                <div className={SWATCH_GRID}>
                  {g.items.map((p) => (
                    <PaletteSwatch key={p} themeAttr={p} label={PALETTE_LABELS[p]} selected={settings.palette === p} onClick={() => select(p)} />
                  ))}
                </div>
              </div>
            ))}

            <div>
              <GroupTitle>My themes</GroupTitle>
              <div className={SWATCH_GRID}>
                {mine.map((t) => (
                  <PaletteSwatch
                    key={t.id}
                    themeAttr={`custom-${t.id}`}
                    label={t.name}
                    note={t.shared ? 'Shared with team' : undefined}
                    selected={settings.palette === `custom:${t.id}`}
                    onClick={() => select(`custom:${t.id}`)}
                    actions={
                      <div className="flex items-center gap-0.5">
                        <button type="button" className={small} onClick={() => setBuilder({ editing: t })} aria-label={`Edit ${t.name}`}>
                          Edit
                        </button>
                        <button type="button" className={`${small} hover:!text-[var(--tm-danger)]`} onClick={() => void remove(t)} aria-label={`Delete ${t.name}`}>
                          Delete
                        </button>
                      </div>
                    }
                  />
                ))}
                {mine.length < max ? (
                  <button
                    type="button"
                    onClick={() => setBuilder({ editing: null })}
                    className="flex flex-col items-center gap-2 rounded-[var(--tm-radius-md)] border-2 border-transparent p-3 text-[var(--tm-ink-soft)] transition-colors hover:border-[var(--tm-border-strong)]"
                  >
                    <span className="grid h-14 w-full place-items-center rounded-[var(--tm-radius-sm)] border-2 border-dashed border-[var(--tm-border-strong)] text-[var(--tm-primary-dark)]">
                      <Plus className="h-5 w-5" />
                    </span>
                    <span className="text-[12.5px] font-bold">Create custom</span>
                  </button>
                ) : (
                  <p className="col-span-2 self-center text-[12px] font-medium text-[var(--tm-ink-muted)] sm:col-span-3">
                    You have {max} custom themes, the most you can keep. Delete one to make another.
                  </p>
                )}
              </div>
            </div>

            {team.length > 0 && (
              <div>
                <GroupTitle>Team themes</GroupTitle>
                <div className={SWATCH_GRID}>
                  {team.map((t) => (
                    <PaletteSwatch
                      key={t.id}
                      themeAttr={`custom-${t.id}`}
                      label={t.name}
                      note={`by ${t.owner_name}`}
                      selected={settings.palette === `custom:${t.id}`}
                      onClick={() => select(`custom:${t.id}`)}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {builder && (
        <CustomThemeModal
          editing={builder.editing}
          onClose={() => setBuilder(null)}
          onSaved={(t) => {
            setBuilder(null);
            if (!builder.editing) select(`custom:${t.id}`); // a new theme is applied straight away
          }}
        />
      )}

      <Card>
        <CardHeader>
          <CardTitle>Density</CardTitle>
          <CardDescription>How tightly the app is spaced.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 gap-3">
            {DENSITIES.map((d) => (
              <Choice key={d.id} selected={settings.density === d.id} onClick={() => void update({ density: d.id })}>
                <span className="text-[13px] font-bold">{d.label}</span>
                <span className="text-[12px] font-medium text-[var(--tm-ink-muted)]">{d.note}</span>
              </Choice>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Hints</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <Switch label="Show hints" checked={settings.hints} onChange={(on) => void update({ hints: on })} />
          {/* Always visible, even with hints off: it explains the switch itself */}
          <p className="text-[12.5px] text-[var(--tm-ink-muted)]">The short lines under headings and the “i” icons. Tooltips on buttons always stay.</p>
        </CardContent>
      </Card>
    </div>
  );
};

export const PasswordSection: React.FC = () => <ChangePasswordCard />;

export const FocusSection: React.FC = () => (
  <Card>
    <CardHeader>
      <CardTitle>Focus mode</CardTitle>
      <CardDescription>Heads-down time. Also in the moon button in the top bar.</CardDescription>
    </CardHeader>
    <CardContent className="max-w-sm">
      <FocusControls />
    </CardContent>
  </Card>
);

export const ShortcutsSection: React.FC = () => (
  <Card>
    <CardHeader>
      <CardTitle>Keyboard shortcuts</CardTitle>
      <CardDescription>Press ? anywhere to see this list.</CardDescription>
    </CardHeader>
    <CardContent>
      <ShortcutList />
    </CardContent>
  </Card>
);

export const HelpSection: React.FC = () => <HelpCenter />;
