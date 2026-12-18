import { useState, type FormEvent } from 'react';
import { api, errorMessage } from '../../lib/api';
import { RouteLink } from '../../lib/routes';
import { useDocumentTitle } from '../../hooks/useUi';
import { Brand } from '../ui/Brand';
import { Button } from '../ui/Button';
import { Alert, Spinner } from '../ui/Feedback';
import { Field, inputClasses } from '../ui/Field';
import { ArrowLeftIcon, LockIcon } from '../ui/icons';

export function LoginScreen({
  initialMessage,
  onSignedIn,
}: {
  initialMessage: string;
  onSignedIn: (username: string) => void;
}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useDocumentTitle('Reception sign in · Signed Check-In');

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await api<{ username?: string }>('auth/login/', {
        method: 'POST',
        body: { username, password },
      });
      onSignedIn(response.username || username.trim() || 'reception');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 flex justify-center">
          <Brand size="lg" subtitle="Reception workspace" />
        </div>
        <div className="rounded-2xl border border-line bg-surface p-6 shadow-sm sm:p-7">
          <h1 className="text-2xl font-bold leading-tight tracking-tight text-ink">
            Reception sign in
          </h1>
          <p className="mt-1.5 text-[15px] leading-relaxed text-ink-secondary">
            Sign in to see patient requests and send updates.
          </p>

          {initialMessage && (
            <Alert tone="warning" className="mt-4">
              {initialMessage}
            </Alert>
          )}

          <form onSubmit={submit} className="mt-5 space-y-4" noValidate>
            <Field htmlFor="staff-username" label="Username">
              <input
                id="staff-username"
                type="text"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                disabled={busy}
                required
                className={inputClasses}
              />
            </Field>
            <Field htmlFor="staff-password" label="Password">
              <input
                id="staff-password"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="current-password"
                disabled={busy}
                required
                className={inputClasses}
              />
            </Field>

            {error && (
              <Alert tone="error" live="alert" title="Couldn’t sign in">
                {error}
              </Alert>
            )}

            <Button
              type="submit"
              size="kiosk"
              fullWidth
              disabled={busy || !username.trim() || !password}
              icon={busy ? <Spinner className="h-5 w-5" /> : <LockIcon className="h-5 w-5" />}
            >
              {busy ? 'Signing in…' : 'Sign in'}
            </Button>
          </form>
        </div>

        <div className="mt-5 flex justify-center">
          <RouteLink
            to="/kiosk"
            className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-ink-secondary underline decoration-line-strong underline-offset-4 hover:text-primary"
          >
            <ArrowLeftIcon className="h-4 w-4" />
            Back to patient kiosk
          </RouteLink>
        </div>
      </div>
    </main>
  );
}
