import { useCallback, useEffect, useRef, useState } from 'react';
import {
  api,
  clearPatientSession,
  errorMessage,
  errorStatus,
  loadPatientSession,
  savePatientSession,
  type CreatedTicket,
  type StoredPatientSession,
  type Ticket,
} from '../../lib/api';
import { interpreterRequested } from '../../lib/ticketState';
import { useAppConfig } from '../../hooks/useAppConfig';
import { useTicketPolling } from '../../hooks/usePolling';
import { useDocumentTitle } from '../../hooks/useUi';
import { Brand } from '../ui/Brand';
import { CaptureScreen } from './CaptureScreen';
import { InterpreterBar } from './InterpreterBar';
import { WaitingScreen } from './WaitingScreen';
import { WelcomeScreen } from './WelcomeScreen';

type PatientStep = 'welcome' | 'checkin' | 'waiting';

const CONSENT_ERROR = 'Please tick the box to confirm you’ll use made-up details only.';

export function PatientApp() {
  const { config } = useAppConfig();
  const [restored] = useState<StoredPatientSession | null>(() => loadPatientSession());
  const [step, setStep] = useState<PatientStep>(restored ? 'waiting' : 'welcome');
  const [code, setCode] = useState('');
  const [consent, setConsent] = useState(false);
  const [consentError, setConsentError] = useState('');
  const [session, setSession] = useState<StoredPatientSession | null>(restored);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [notice, setNotice] = useState('');
  const [directBusy, setDirectBusy] = useState(false);
  const [directError, setDirectError] = useState('');
  const [barBusy, setBarBusy] = useState(false);
  const [barError, setBarError] = useState('');
  const consentRef = useRef<HTMLInputElement>(null);

  useDocumentTitle('Signed Check-In');

  const ticket = session?.ticket ?? null;
  const patientToken = session?.patientToken ?? '';
  const ticketId = session?.ticketId ?? null;

  const applyTicket = useCallback((fresh: Ticket) => {
    setSession((previous) => {
      if (!previous) return previous;
      const next: StoredPatientSession = { ...previous, ticket: fresh };
      savePatientSession(next);
      return next;
    });
  }, []);

  const markExpired = useCallback(() => {
    setSessionExpired(true);
  }, []);

  const { pollError, refreshNow } = useTicketPolling({
    ticketId,
    patientToken,
    enabled: step === 'waiting' && !!ticketId && !!patientToken && !sessionExpired,
    onTicket: applyTicket,
    onExpired: markExpired,
  });

  const refreshTicket = useCallback(() => {
    void refreshNow();
  }, [refreshNow]);

  const handleNotice = useCallback((message: string) => {
    setNotice(message);
  }, []);

  useEffect(() => {
    if (step === 'waiting') {
      setDirectError('');
      setBarError('');
    }
  }, [step]);

  function requireConsent(): boolean {
    if (consent) return true;
    setConsentError(CONSENT_ERROR);
    consentRef.current?.focus();
    return false;
  }

  function startSession(created: CreatedTicket) {
    const { patient_token: token, ...ticketData } = created;
    const next: StoredPatientSession = {
      ticketId: created.id,
      patientToken: token,
      ticket: ticketData,
    };
    savePatientSession(next);
    setSession(next);
    setSessionExpired(false);
    setNotice('');
    setBarError('');
    setDirectError('');
    setDirectBusy(false);
    setBarBusy(false);
    setStep('waiting');
  }

  function handleStartVideo() {
    if (!requireConsent()) return;
    setDirectError('');
    setStep('checkin');
  }

  async function requestDirectFromWelcome() {
    if (!requireConsent()) return;
    if (directBusy) return;
    setDirectBusy(true);
    setDirectError('');
    try {
      const created = await api<CreatedTicket>('queue/', {
        method: 'POST',
        body: { code: code.trim(), confirmed: false, text: '', consent: true },
      });
      startSession(created);
    } catch (caught) {
      setDirectError(errorMessage(caught));
    } finally {
      setDirectBusy(false);
    }
  }

  async function requestDirectFromBar() {
    if (barBusy) return;
    if (step === 'checkin' && !consent) {
      setStep('welcome');
      setConsentError(CONSENT_ERROR);
      consentRef.current?.focus();
      return;
    }
    if (step === 'checkin') {
      setBarBusy(true);
      setBarError('');
      try {
        const created = await api<CreatedTicket>('queue/', {
          method: 'POST',
          body: { code: code.trim(), confirmed: false, text: '', consent: true },
        });
        startSession(created);
      } catch (caught) {
        setBarError(errorMessage(caught));
      } finally {
        setBarBusy(false);
      }
      return;
    }
    if (step === 'waiting' && session) {
      if (sessionExpired) return;
      setBarBusy(true);
      setBarError('');
      try {
        const fresh = await api<Ticket>(`queue/${session.ticketId}/messages/`, {
          method: 'POST',
          patientToken: session.patientToken,
          body: { source: 'escalation' },
        });
        applyTicket(fresh);
        setNotice('Reception has been asked for a human ASL interpreter.');
      } catch (caught) {
        if (errorStatus(caught) === 403) {
          setSessionExpired(true);
          setBarError('This patient session has ended. Start a new check-in to ask again.');
        } else {
          setBarError(errorMessage(caught));
        }
      } finally {
        setBarBusy(false);
      }
    }
  }

  function newCheckIn() {
    clearPatientSession();
    setSession(null);
    setSessionExpired(false);
    setStep('welcome');
    setCode('');
    setConsent(false);
    setConsentError('');
    setNotice('');
    setDirectError('');
    setBarError('');
    setBarBusy(false);
    setDirectBusy(false);
  }

  const showBar = step !== 'welcome' && !(step === 'waiting' && !ticket);
  const interpreterAlreadyRequested =
    step === 'waiting' && ticket ? interpreterRequested(ticket) : false;
  const barLabel = interpreterAlreadyRequested
    ? 'Ask for an interpreter again'
    : 'Ask for an interpreter';

  // From tablet up the waiting view is an app-style viewport: each column
  // scrolls internally and the reply / start actions stay pinned in view.
  const shellClass =
    step === 'welcome'
      ? 'flex min-h-dvh flex-col bg-canvas'
      : step === 'waiting'
        ? 'flex min-h-dvh flex-col bg-canvas md:h-dvh md:overflow-hidden'
        : 'min-h-dvh bg-canvas';

  return (
    <div className={shellClass}>
      {step !== 'waiting' && step !== 'welcome' && (
        <header className="mx-auto w-full max-w-6xl shrink-0 px-4 pt-2 sm:px-6 sm:pt-3 lg:px-8">
          <Brand size="sm" />
        </header>
      )}

      {step === 'welcome' && (
        <WelcomeScreen
          config={config}
          code={code}
          onCodeChange={setCode}
          consent={consent}
          onConsentChange={(value) => {
            setConsent(value);
            if (value) setConsentError('');
          }}
          consentError={consentError}
          consentRef={consentRef}
          onStartVideo={handleStartVideo}
          onRequestInterpreter={() => {
            void requestDirectFromWelcome();
          }}
          directBusy={directBusy}
          directError={directError}
        />
      )}

      {step === 'checkin' && (
        <CaptureScreen
          config={config}
          code={code}
          onBack={() => {
            setStep('welcome');
            setBarError('');
          }}
          onSent={startSession}
        />
      )}

      {step === 'waiting' && session && ticket && (
        <WaitingScreen
          config={config}
          ticket={ticket}
          patientToken={patientToken}
          sessionExpired={sessionExpired}
          pollError={pollError}
          notice={notice}
          onNotice={handleNotice}
          onTicket={applyTicket}
          onRefresh={refreshTicket}
          onExpired={markExpired}
          onNewCheckIn={newCheckIn}
          onEscalate={() => {
            void requestDirectFromBar();
          }}
        />
      )}

      {showBar && (
        <InterpreterBar
          label={barLabel}
          busy={barBusy}
          disabled={step === 'waiting' && sessionExpired}
          error={barError}
          onAction={() => {
            void requestDirectFromBar();
          }}
        />
      )}
    </div>
  );
}
