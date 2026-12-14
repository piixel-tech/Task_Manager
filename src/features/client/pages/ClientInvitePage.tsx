import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AlertCircle, Building2, LogOut } from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { Card, CardContent } from '../../../components/ui/Card';
import { Input } from '../../../components/ui/Input';
import { PasswordInput } from '../../../components/ui/PasswordInput';
import { PasswordRules } from '../../../components/ui/PasswordRules';
import { clientsApi, type ClientInvitePreview } from '../../../services/http/clientsApi';
import { useAuthStore } from '../../../store/authStore';
import { useClientProjectStore } from '../../../store/useClientProjectStore';
import { passwordIsValid } from '../../../utils/passwordRules';

const errorText = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

/** /client-invite/<token>: a client sets a password (or logs in), the project is added, and they land on its Overview. */
export const ClientInvitePage: React.FC = () => {
  const { token = '' } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const { user, initialized, loadCurrentUser, login, logout } = useAuthStore();

  const [preview, setPreview] = useState<ClientInvitePreview | null>(null);
  const [invalid, setInvalid] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The account was just made: from here on it is a log in, even if that step failed. */
  const [created, setCreated] = useState(false);

  useEffect(() => {
    if (!initialized) void loadCurrentUser();
  }, [initialized, loadCurrentUser]);

  useEffect(() => {
    clientsApi
      .preview(token)
      .then((p) => {
        setPreview(p);
        setName(p.name);
      })
      .catch((err) => setInvalid(errorText(err, 'This invite link is not valid')));
  }, [token]);

  const enter = (projectId: string) => {
    useClientProjectStore.getState().select(projectId);
    navigate('/client/home', { replace: true });
  };

  /** Run a step, showing its error on the form instead of throwing. */
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(errorText(err, 'Something went wrong'));
    } finally {
      setBusy(false);
    }
  };

  const hasAccount = created || !!preview?.has_account;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!preview) return;
    if (!hasAccount && (!name.trim() || !passwordIsValid(password))) return setError('Enter your name and a password that meets the rules below.');
    if (hasAccount && !password) return setError('Enter your password.');
    void run(async () => {
      if (hasAccount) {
        await login(preview.email, password);
        // A brand new account already has the project; an existing one takes up the invitation now.
        enter(created ? useClientProjectStore.getState().selectedId : (await clientsApi.join(token)).project_id);
        return;
      }
      const { project_id } = await clientsApi.accept(token, name.trim(), password);
      setCreated(true);
      useClientProjectStore.getState().select(project_id);
      await login(preview.email, password);
      enter(project_id);
    });
  };

  const joinAsCurrent = () => void run(async () => enter((await clientsApi.join(token)).project_id));

  const mine = !!user && !!preview && user.role === 'client' && user.loginId.toLowerCase() === preview.email;

  let body: React.ReactNode;
  if (invalid) {
    body = (
      <div className="space-y-4 text-center">
        <AlertCircle className="mx-auto h-10 w-10 text-[var(--tm-danger)]" />
        <h1 className="text-xl font-extrabold text-[var(--tm-ink)]">{invalid}</h1>
        <p className="text-[13.5px] text-[var(--tm-ink-muted)]">Ask the person who sent it for a new link.</p>
      </div>
    );
  } else if (!preview || !initialized) {
    body = <p className="py-10 text-center text-[13px] text-[var(--tm-ink-muted)]">Checking your invite…</p>;
  } else {
    body = (
      <div className="space-y-6">
        <div className="space-y-2 text-center">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-[var(--tm-radius-md)] bg-[var(--tm-primary-soft)] text-[var(--tm-primary-dark)]">
            <Building2 className="h-6 w-6" />
          </span>
          <h1 className="text-xl font-extrabold text-[var(--tm-ink)]">Join “{preview.project_name}”</h1>
          <p className="text-[13.5px] text-[var(--tm-ink-muted)]">{preview.invited_by ? `${preview.invited_by} invited you` : 'You are invited'} to follow this project.</p>
        </div>

        {error && <div className="tm-error px-4 py-3 text-xs font-semibold" role="alert">{error}</div>}

        {mine ? (
          <div className="space-y-3 text-center">
            <p className="text-[13.5px] text-[var(--tm-ink-soft)]">
              Signed in as <span className="font-bold">{user!.name}</span>.
            </p>
            <Button className="w-full" isLoading={busy} onClick={joinAsCurrent}>
              Add this project
            </Button>
          </div>
        ) : user && !busy && !created ? (
          <div className="space-y-3 text-center">
            <p className="text-[13.5px] text-[var(--tm-ink-soft)]">
              You are signed in as <span className="font-bold">{user.name}</span>. This invitation is for <span className="font-bold">{preview.email}</span>.
            </p>
            <Button variant="outline" className="w-full" onClick={() => void logout()} leftIcon={<LogOut className="h-4 w-4" />}>
              Log out
            </Button>
          </div>
        ) : (
          <form noValidate onSubmit={submit} className="space-y-4">
            {!hasAccount && <Input label="Your name" autoComplete="name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} required />}
            <Input label="Email" type="email" autoComplete="email" value={preview.email} readOnly disabled />
            <PasswordInput
              label={hasAccount ? 'Password' : 'Choose a password'}
              autoComplete={hasAccount ? 'current-password' : 'new-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            {!hasAccount && <PasswordRules password={password} />}
            <Button type="submit" className="w-full" isLoading={busy}>
              {hasAccount ? 'Log in and join' : 'Create account and join'}
            </Button>
          </form>
        )}
      </div>
    );
  }

  return (
    <div className="grid min-h-screen place-items-center bg-[var(--tm-bg)] px-4 py-10">
      <Card className="w-full max-w-md">
        <CardContent className="pt-6">{body}</CardContent>
      </Card>
    </div>
  );
};
