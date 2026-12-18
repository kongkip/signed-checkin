import { useEffect, useState } from 'react';
import type { AppConfig, Ticket } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import {
  interpreterRequested,
  ticketStage,
} from '../../lib/ticketState';
import { InterpreterSteps } from '../status/InterpreterSteps';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Alert, Disclosure } from '../ui/Feedback';
import { CheckCircleIcon, HandIcon } from '../ui/icons';
import { FeedbackDisclosure } from './FeedbackDisclosure';
import { MessageThread } from './MessageThread';
import { PatientReplyComposer } from './PatientReplyComposer';
import { ReceptionUpdate } from './ReceptionUpdate';
import { RequestTracker } from './RequestTracker';

function CompletePanel() {
  return (
    <section
      aria-labelledby="complete-heading"
      className="rounded-2xl border border-success/30 bg-success-soft p-5 shadow-sm sm:p-6"
    >
      <span
        className="flex h-11 w-11 items-center justify-center rounded-full bg-success text-white"
        aria-hidden="true"
      >
        <CheckCircleIcon className="h-6 w-6" />
      </span>
      <h2 id="complete-heading" className="mt-3 text-xl font-bold leading-snug text-success-ink">
        You’re all set
      </h2>
      <p className="mt-1.5 text-[15px] leading-relaxed text-ink-secondary">
        Reception marked this request as complete. If you still need help, ask for an interpreter
        below or start a new check-in.
      </p>
    </section>
  );
}

function WhatYouSent({ ticket }: { ticket: Ticket }) {
  const direct = ticket.mode === 'human';
  const corrected = !direct && !!ticket.original_text && ticket.original_text !== ticket.text;
  return (
    <Disclosure summary="What you sent">
      <div className="space-y-3 text-[15px] leading-relaxed">
        {direct ? (
          <>
            <p className="font-medium text-ink">
              You asked for a human ASL interpreter. No video translation was sent.
            </p>
            <p className="text-ink-secondary">
              The reception team can see your request and will answer here.
            </p>
          </>
        ) : (
          <>
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-ink-muted">
                Confirmed message
              </p>
              <p className="mt-1 whitespace-pre-line text-lg font-semibold leading-snug text-ink">
                {ticket.text}
              </p>
            </div>
            {ticket.uncertain && (
              <p className="rounded-lg border border-amber/40 bg-amber-soft px-3 py-2 text-sm text-amber-ink">
                The translation was marked unclear when it was reviewed.
              </p>
            )}
            {corrected && (
              <div className="rounded-lg border border-line bg-canvas p-3">
                <p className="text-xs font-bold uppercase tracking-wider text-ink-muted">
                  Translation before your edits
                </p>
                <p className="mt-1 whitespace-pre-line text-ink-secondary">{ticket.original_text}</p>
              </div>
            )}
            <p className="text-sm text-ink-muted">
              Sent {formatDateTime(ticket.created)}
              {ticket.code ? ` · Appointment code ${ticket.code}` : ''}
            </p>
          </>
        )}
        {direct && (
          <p className="text-sm text-ink-muted">
            Sent {formatDateTime(ticket.created)}
            {ticket.code ? ` · Appointment code ${ticket.code}` : ''}
          </p>
        )}
      </div>
    </Disclosure>
  );
}

export function WaitingScreen({
  config,
  ticket,
  patientToken,
  sessionExpired,
  pollError,
  notice,
  onNotice,
  onTicket,
  onRefresh,
  onExpired,
  onNewCheckIn,
  onEscalate,
}: {
  config: AppConfig;
  ticket: Ticket;
  patientToken: string;
  sessionExpired: boolean;
  pollError: string;
  notice: string;
  onNotice: (message: string) => void;
  onTicket: (fresh: Ticket) => void;
  onRefresh: () => void;
  onExpired: () => void;
  onNewCheckIn: () => void;
  onEscalate: () => void;
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const stage = ticketStage(ticket);
  const interpreterFlow = interpreterRequested(ticket);
  const reference = ticket.id.replace(/-/g, '').slice(0, 8).toUpperCase();

  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => onNotice(''), 8000);
    return () => window.clearTimeout(id);
  }, [notice, onNotice]);

  return (
    <main className="mx-auto w-full max-w-6xl px-4 pb-56 pt-4 sm:px-6 sm:pb-44 lg:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="flex items-center gap-1.5 text-sm font-bold text-primary">
            <CheckCircleIcon className="h-5 w-5" />
            Check-in sent
          </p>
          <h1 className="mt-1 text-balance text-3xl font-bold leading-tight tracking-tight text-ink sm:text-4xl">
            {stage === 'completed' ? 'This request is complete' : 'Request received'}
          </h1>
          <p className="mt-2 text-[15px] text-ink-secondary">
            Reference{' '}
            <span className="inline-block rounded-md border border-line bg-sage px-2 py-0.5 font-mono text-sm font-bold tracking-wider text-ink">
              {reference}
            </span>
          </p>
        </div>
        <p className="max-w-xs text-sm leading-snug text-ink-muted">
          This page updates on its own. Keep it open to see reception’s reply.
        </p>
      </div>

      <div className="mt-5 space-y-3">
        {sessionExpired && (
          <Alert tone="warning" title="This patient session has ended.">
            You can still read this page, but you can’t send new replies or feedback. Start a new
            check-in to contact reception again.
          </Alert>
        )}
        {pollError && (
          <Alert tone="warning" title="Updates paused">
            {pollError}
          </Alert>
        )}
        {notice && (
          <Alert tone="success" live="status">
            {notice}
          </Alert>
        )}
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-[5fr_7fr] lg:items-start">
        <div className="space-y-4">
          {stage === 'completed' ? (
            <CompletePanel />
          ) : interpreterFlow ? (
            <section
              aria-labelledby="tracker-heading"
              className="rounded-2xl border border-line bg-surface p-5 shadow-sm sm:p-6"
            >
              <div className="flex items-center gap-2">
                <HandIcon className="h-5 w-5 text-amber" />
                <h2 id="tracker-heading" className="text-lg font-bold leading-snug text-ink">
                  Interpreter request
                </h2>
              </div>
              <div className="mt-4">
                <InterpreterSteps ticket={ticket} audience="patient" />
              </div>
            </section>
          ) : (
            <section
              aria-labelledby="tracker-heading"
              className="rounded-2xl border border-line bg-surface p-5 shadow-sm sm:p-6"
            >
              <h2 id="tracker-heading" className="text-lg font-bold leading-snug text-ink">
                Progress
              </h2>
              <div className="mt-4">
                <RequestTracker ticket={ticket} />
              </div>
            </section>
          )}

          <WhatYouSent ticket={ticket} />

          <FeedbackDisclosure
            ticket={ticket}
            patientToken={patientToken}
            sessionExpired={sessionExpired}
            onRefresh={onRefresh}
            onExpired={onExpired}
          />

          <div className="pt-1">
            <Button
              variant="secondary"
              size="kiosk"
              fullWidth
              onClick={() => setConfirmOpen(true)}
            >
              Start a new check-in
            </Button>
          </div>
        </div>

        <div className="space-y-5">
          <ReceptionUpdate
            ticket={ticket}
            patientToken={patientToken}
            sessionExpired={sessionExpired}
          />
          <MessageThread ticket={ticket} />
          {!sessionExpired && (
            <PatientReplyComposer
              config={config}
              ticket={ticket}
              patientToken={patientToken}
              onTicket={onTicket}
              onNotice={onNotice}
              onExpired={onExpired}
              onEscalate={onEscalate}
            />
          )}
        </div>
      </div>

      <Dialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Start a new check-in?"
        footer={
          <>
            <Button variant="secondary" data-autofocus onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setConfirmOpen(false);
                onNewCheckIn();
              }}
            >
              Start new check-in
            </Button>
          </>
        }
      >
        <p>
          This clears the screen and ends this patient session. Reception can still see your
          current request. Start a new check-in only if you need to send a new request.
        </p>
      </Dialog>
    </main>
  );
}
