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
import { ASLWorkspace } from '../asl/ASLPlayerHost';
import { ASLSection } from '../asl/ASLSection';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { StatusChip } from '../ui/Feedback';
import type { TranslatePhase } from '../translation/TranslateFlow';
import { CaptureScreen } from './CaptureScreen';
import { InterpreterBar } from './InterpreterBar';
import { PatientHeader } from './PatientHeader';
import { WaitingScreen } from './WaitingScreen';
import { WelcomeScreen } from './WelcomeScreen';

type PatientStep = 'welcome' | 'checkin' | 'waiting';

const CONSENT_ERROR = 'Please tick the box to confirm you’ll use made-up details only.';

export function PatientApp() {
  const { config } = useAppConfig();
  const [restored] = useState<StoredPatientSession | null>(() => loadPatientSession());
  const [step, setStep] = useState<PatientStep>(restored ? 'waiting' : 'welcome');
  const [capturePhase, setCapturePhase] = useState<TranslatePhase>('capture');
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
  const [confirmNewOpen, setConfirmNewOpen] = useState(false);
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
    setCapturePhase('capture');
    setStep('waiting');
  }

  function handleStartVideo() {
    if (!requireConsent()) return;
    setDirectError('');
    setCapturePhase('capture');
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
    setCapturePhase('capture');
    setStep('welcome');
    setCode('');
    setConsent(false);
    setConsentError('');
    setNotice('');
    setDirectError('');
    setBarError('');
    setBarBusy(false);
    setDirectBusy(false);
    setConfirmNewOpen(false);
  }

  const showBar = step !== 'welcome' && !(step === 'waiting' && !ticket);
  const interpreterAlreadyRequested =
    step === 'waiting' && ticket ? interpreterRequested(ticket) : false;
  const barLabel = interpreterAlreadyRequested
    ? 'Ask for an interpreter again'
    : 'Ask for an interpreter';
  const practice = config.recognition_mode === 'mock';
  const workspaceMode: 'auto' | 'review' =
    step === 'checkin' && capturePhase === 'review' ? 'review' : 'auto';

  // From tablet up the waiting view is an app-style viewport: each column
  // scrolls internally and the reply / start actions stay pinned in view.
  const shellClass =
    step === 'waiting'
      ? 'flex min-h-dvh flex-col bg-canvas md:h-dvh md:overflow-hidden'
      : 'flex min-h-dvh flex-col bg-canvas';

  return (
    <div className={shellClass}>
      <PatientHeader
        status={
          step === 'welcome' ? (
            <StatusChip tone={practice ? 'neutral' : 'info'}>
              {practice ? 'Practice mode' : 'Live AI'}
            </StatusChip>
          ) : undefined
        }
        actions={
          step === 'waiting' && session ? (
            <Button
              variant="ghost"
              size="md"
              onClick={() => setConfirmNewOpen(true)}
              className="shrink-0 px-2 underline decoration-line-strong underline-offset-4"
            >
              Start a new check-in
            </Button>
          ) : undefined
        }
      />

      <ASLWorkspace surface="app" mode={workspaceMode} variant="page" centered={step === 'welcome'}>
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
              setCapturePhase('capture');
              setStep('welcome');
              setBarError('');
            }}
            onSent={startSession}
            onPhaseChange={setCapturePhase}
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
            onEscalate={() => {
              void requestDirectFromBar();
            }}
          />
        )}
      </ASLWorkspace>

      {showBar && (
        <InterpreterBar
          label={barLabel}
          busy={barBusy}
          disabled={step === 'waiting' && sessionExpired}
          error={barError}
          aslContentId={interpreterAlreadyRequested ? 'interpreter.ask_again' : 'interpreter.ask'}
          onAction={() => {
            void requestDirectFromBar();
          }}
        />
      )}

      <Dialog
        open={confirmNewOpen}
        onClose={() => setConfirmNewOpen(false)}
        title="Start a new check-in?"
        footer={
          <>
            <Button variant="secondary" data-autofocus onClick={() => setConfirmNewOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={newCheckIn}>
              Start new check-in
            </Button>
          </>
        }
      >
        <ASLSection
          contentIds={['confirm.start_new', 'confirm.start_new_detail']}
          sectionTitle="Start a new check-in?"
          contextLabel="Start a new check-in confirmation"
        >
          <p>
            This clears the screen and ends this patient session. Reception can still see your
            current request. Start a new check-in only if you need to send a new request.
          </p>
        </ASLSection>
      </Dialog>
    </div>
  );
}
