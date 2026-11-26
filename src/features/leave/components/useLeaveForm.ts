import React, { useEffect, useState } from 'react';
import { useConfirm } from '../../../hooks/useConfirm';
import { leaveApi, type LeaveApprover, type LeaveDuration, type LeaveType } from '../../../services/http/leaveApi';
import { datesText, TYPE_LABEL } from '../leaveUtils';

/**
 * The request form's state and submit, shared by the "Request leave" modal and the summary card on the page.
 * Runs (resets the fields, loads the admins) whenever `active` turns on.
 */
export function useLeaveForm({ active, start, end, onSent }: { active: boolean; start: string | null; end: string | null; onSent: () => void }) {
  const confirm = useConfirm();
  const [type, setType] = useState<LeaveType>('leave');
  const [duration, setDuration] = useState<LeaveDuration>('full');
  const [reason, setReason] = useState('');
  const [adminIds, setAdminIds] = useState<string[]>([]);
  const [admins, setAdmins] = useState<LeaveApprover[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const oneDay = !!start && start === end;

  const reset = () => {
    setType('leave');
    setDuration('full');
    setReason('');
    setError(null);
  };

  useEffect(() => {
    if (!active) return;
    reset();
    setAdmins(null);
    leaveApi
      .admins()
      .then((list) => {
        setAdmins(list);
        setAdminIds(list.length === 1 ? [list[0].id] : []);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not load the admins'));
  }, [active]);

  // Several days are always full days.
  const effectiveDuration: LeaveDuration = oneDay ? duration : 'full';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!start || !end) return;
    if (!reason.trim()) return setError('Give a reason.');
    if (adminIds.length === 0) return setError('Choose who to send it to.');
    setError(null);
    const names = adminIds.map((id) => admins?.find((a) => a.id === id)?.name).filter(Boolean) as string[];
    const adminName = names.length === 0 ? 'your admin' : names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
    const ok = await confirm({
      title: 'Send for approval?',
      message: `${TYPE_LABEL[type]} for ${datesText({ start_date: start, end_date: end, duration: effectiveDuration })} goes to ${adminName}.`,
      confirmLabel: 'Send for approval',
      action: async () => {
        await leaveApi.create({ type, start_date: start, end_date: end, duration: effectiveDuration, reason: reason.trim(), admin_ids: adminIds });
      },
      successTitle: 'Request sent'
    });
    if (ok) {
      reset();
      onSent();
    }
    return ok;
  };

  return { type, setType, duration, setDuration, reason, setReason, adminIds, setAdminIds, admins, error, oneDay, submit };
}
