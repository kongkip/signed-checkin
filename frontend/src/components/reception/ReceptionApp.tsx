import { useCallback, useEffect, useState } from 'react';
import { api, type StaffMe } from '../../lib/api';
import { Spinner } from '../ui/Feedback';
import { LoginScreen } from './LoginScreen';
import { ReceptionWorkspace } from './ReceptionWorkspace';

type AuthState =
  | { status: 'checking' }
  | { status: 'signed-out' }
  | { status: 'signed-in'; username: string };

export function ReceptionApp() {
  const [auth, setAuth] = useState<AuthState>({ status: 'checking' });
  const [sessionMessage, setSessionMessage] = useState('');

  useEffect(() => {
    if (auth.status === 'checking') document.title = 'Reception · Signed Check-In';
  }, [auth.status]);

  useEffect(() => {
    let active = true;
    api<StaffMe>('auth/me/')
      .then((me) => {
        if (!active) return;
        if (me.authenticated && me.staff) {
          setAuth({ status: 'signed-in', username: me.username || 'reception' });
        } else {
          setAuth({ status: 'signed-out' });
        }
      })
      .catch(() => {
        if (active) setAuth({ status: 'signed-out' });
      });
    return () => {
      active = false;
    };
  }, []);

  const handleExpired = useCallback(() => {
    setSessionMessage('Staff session expired. Please sign in again.');
    setAuth({ status: 'signed-out' });
  }, []);

  const handleSignedIn = useCallback((username: string) => {
    setSessionMessage('');
    setAuth({ status: 'signed-in', username });
  }, []);

  async function handleSignOut() {
    try {
      await api('auth/logout/', { method: 'POST' });
    } catch {
      // Sign out locally even if the server session already ended.
    }
    setSessionMessage('');
    setAuth({ status: 'signed-out' });
  }

  if (auth.status === 'checking') {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-canvas px-4">
        <p role="status" className="flex items-center gap-3 text-[15px] font-medium text-ink-secondary">
          <Spinner className="h-5 w-5 text-primary" />
          Checking your session…
        </p>
      </main>
    );
  }

  if (auth.status === 'signed-out') {
    return <LoginScreen initialMessage={sessionMessage} onSignedIn={handleSignedIn} />;
  }

  return (
    <ReceptionWorkspace
      username={auth.username}
      onSignOut={() => {
        void handleSignOut();
      }}
      onAuthExpired={handleExpired}
    />
  );
}
