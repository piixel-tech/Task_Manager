import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Eye, EyeOff } from 'lucide-react';
import { AuthShell } from '../components/AuthShell';
import { PasswordRules } from '../../../components/ui/PasswordRules';
import { InviteGoneError, teamInviteApi, type InvitePreview } from '../../../services/http/teamInviteApi';
import { toast } from '../../../store/useToastStore';
import { passwordIsValid } from '../../../utils/passwordRules';
import './login.css';

const GONE_COPY = {
  expired: { line: 'This invitation has expired.', text: 'Invitations work for 7 days.' },
  used: { line: 'This invitation is no longer open.', text: 'It was already used or was cancelled.' },
  invalid: { line: "This link isn't valid.", text: 'It may have been copied incompletely.' }
} as const;

/** A password field in the sign-in style with its own Show / Hide button. */
const SecretField: React.FC<{ id: string; label: string; value: string; onChange: (v: string) => void }> = ({ id, label, value, onChange }) => {
  const [shown, setShown] = useState(false);
  return (
    <div>
      <label htmlFor={id} className="z1-label">
        {label}
      </label>
      <div className="z1-field">
        <input id={id} className="z1-input z1-input-eye" type={shown ? 'text' : 'password'} autoComplete="new-password" value={value} onChange={(e) => onChange(e.target.value)} required />
        <button type="button" className="z1-eye" onClick={() => setShown((v) => !v)} aria-label={shown ? 'Hide password' : 'Show password'} aria-pressed={shown}>
          {shown ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      </div>
    </div>
  );
};

/** The page the emailed "Join Task Manager" button opens: confirm your name, choose a password, then sign in. */
export const JoinTeamPage: React.FC = () => {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const [invite, setInvite] = useState<InvitePreview | null>(null);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    teamInviteApi
      .preview(token)
      .then((p) => {
        if (!alive) return;
        setInvite(p);
        if (p.valid) setName(p.name);
      })
      .catch((err) => alive && setError(err instanceof Error ? err.message : 'Could not check this link.'));
    return () => {
      alive = false;
    };
  }, [token]);

  const ready = name.trim().length > 0 && passwordIsValid(password) && password === confirm;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || saving) return;
    setSaving(true);
    setError(null);
    try {
      await teamInviteApi.accept(token, name.trim(), password);
      toast.success('Welcome aboard', 'Your account is ready. Sign in with your email and password.');
      navigate('/login', { replace: true });
    } catch (err) {
      if (err instanceof InviteGoneError) setInvite({ valid: false, reason: 'used' });
      else setError(err instanceof Error ? err.message : 'Could not join. Try again.');
    } finally {
      setSaving(false);
    }
  };

  if (!invite && !error) {
    return (
      <AuthShell eyebrow="Join Task Manager" title={['One moment,', 'checking your link.']}>
        <span className="z1-spin z1-spin-dark" role="status" aria-label="Checking your link" />
      </AuthShell>
    );
  }

  if (!invite?.valid) {
    const copy = GONE_COPY[invite && !invite.valid ? invite.reason : 'invalid'];
    return (
      <AuthShell eyebrow="Join Task Manager" title={['This invitation', "doesn't work."]}>
        <div role="alert" className="z1-error">
          {error ?? copy.line}
        </div>
        <p className="z1-help">{error ? 'Try again in a moment.' : `${copy.text} Ask the person who invited you to send a new one.`}</p>
        <Link to="/login" className="z1-link z1-link-center">
          Back to sign in
        </Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell eyebrow="Join Task Manager" title={['Join', `${invite.company}.`]}>
      <form noValidate onSubmit={submit}>
        {error && (
          <div role="alert" className="z1-error">
            {error}
          </div>
        )}
        <p className="z1-help">
          You are joining {invite.company} as {invite.role === 'admin' ? 'an admin' : 'a team member'}
          {invite.title ? ` (${invite.title})` : ''}. You will sign in with {invite.email}.
        </p>
        <div className="z1-fields">
          <div>
            <label htmlFor="join-name" className="z1-label">
              Your name
            </label>
            <div className="z1-field">
              <input id="join-name" className="z1-input" type="text" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />
            </div>
          </div>
          <SecretField id="join-password" label="Password" value={password} onChange={setPassword} />
          <SecretField id="join-confirm" label="Confirm password" value={confirm} onChange={setConfirm} />
          <PasswordRules password={password} confirm={confirm} />
        </div>
        <button type="submit" className="z1-btn" disabled={!ready || saving} aria-busy={saving}>
          {saving && <span className="z1-spin" aria-hidden="true" />}
          Join Task Manager
        </button>
      </form>
    </AuthShell>
  );
};
