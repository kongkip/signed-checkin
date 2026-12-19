import { useEffect, useRef, useState } from 'react';
import type { AppConfig, Ticket } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import {
  interpreterRequested,
  latestStaffMessage,
  ticketStage,
} from '../../lib/ticketState';
import { InterpreterSteps } from '../status/InterpreterSteps';
import { Brand } from '../ui/Brand';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Alert, Disclosure, StatusChip } from '../ui/Feedback';
import { CheckCircleIcon, HandIcon } from '../ui/icons';
import { FeedbackDisclosure } from './FeedbackDisclosure';
import { PatientReplyComposer } from './PatientReplyComposer';
import { ReceptionUpdate } from './ReceptionUpdate';
import { RequestTracker } from './RequestTracker';

function CompletePanel() {
  return (
    <section
      aria-labelledby="complete-heading"
      className="rounded-2xl border border-success/30 bg-success-soft p-4 shadow-sm"
    >
      <div className="flex items-center gap-2.5">
        <span
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-success text-white"
          aria-hidden="true"
        >
          <CheckCircleIcon className="h-5 w-5" />
        </span>
        <h2 id="complete-heading" className="text-base font-bold leading-snug text-success-ink">
          You’re all set
        </h2>
      </div>
      <p className="mt-2 text-sm leading-snug text-ink-secondary">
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
    <Disclosure summary="Submitted request">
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
              <p className="mt-1 whitespace-pre-line break-words text-base font-semibold leading-snug text-ink">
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
  const hasStaffReply = latestStaffMessage(ticket) !== null;
  const statusLabel =
    stage === 'completed'
      ? 'Complete'
      : hasStaffReply
        ? 'Reception replied'
        : interpreterFlow
          ? 'Interpreter requested'
          : 'Request received';
  const feedRef = useRef<HTMLDivElement>(null);
  const firstFeedScroll = useRef(true);
  const stickToBottom = useRef(false);
  const messages = ticket.messages ?? [];
  const lastMessageId = messages[messages.length - 1]?.id ?? '';
  const messageCount = messages.length;

  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => onNotice(''), 8000);
    return () => window.clearTimeout(id);
  }, [notice, onNotice]);

  // On the app-style waiting layout the conversation pane scrolls inside the
  // viewport; keep the newest message in view as replies arrive.
  useEffect(() => {
    const element = feedRef.current;
    if (!element) return;
    if (firstFeedScroll.current) {
      firstFeedScroll.current = false;
      return;
    }
    stickToBottom.current = true;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const behavior: ScrollBehavior = reduceMotion ? 'auto' : 'smooth';
    element.scrollTo({ top: element.scrollHeight, behavior });
  }, [lastMessageId, messageCount]);

  // When the feed is resized (for example, the typed reply form opens), keep
  // the newest message in view if the reader was already at the bottom.
  useEffect(() => {
    const element = feedRef.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      if (stickToBottom.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  function handleFeedScroll() {
    const element = feedRef.current;
    if (!element) return;
    stickToBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight <= 24;
  }

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 pb-56 pt-3 sm:px-6 sm:pb-44 md:min-h-0 md:pb-[calc(var(--interpreter-bar-h,4.75rem)+1rem)] lg:px-8">
      <div className="shrink-0">
        <div className="flex items-center justify-between gap-3">
          <Brand size="sm" />
          <Button
            variant="ghost"
            size="md"
            onClick={() => setConfirmOpen(true)}
            className="shrink-0 px-2 underline decoration-line-strong underline-offset-4"
          >
            Start a new check-in
          </Button>
        </div>
        <h1 className="sr-only">
          {stage === 'completed' ? 'This request is complete' : 'Request received'}
        </h1>

        {(sessionExpired || pollError || notice) && (
          <div className="mt-3 space-y-2">
            {sessionExpired && (
              <Alert tone="warning" title="This patient session has ended.">
                You can still read this page, but you can’t send new replies or feedback. Start a
                new check-in to contact reception again.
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
        )}
      </div>

      <div className="mt-3 grid gap-3 md:min-h-0 md:flex-1 md:grid-cols-[minmax(230px,280px)_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)] md:gap-4">
        <aside
          aria-label="Request details"
          className="scrollbar-none flex min-h-0 min-w-0 flex-col gap-3 md:overflow-y-auto md:overscroll-contain"
        >
          <section
            aria-labelledby="reference-heading"
            className="rounded-2xl border border-line bg-surface p-4 shadow-sm"
          >
            <p
              id="reference-heading"
              className="text-xs font-bold uppercase tracking-wider text-ink-muted"
            >
              Reference
            </p>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <p className="font-mono text-base font-bold tracking-wider text-ink">{reference}</p>
              <StatusChip
                tone={stage === 'completed' || hasStaffReply ? 'success' : 'info'}
                icon={<CheckCircleIcon className="h-3.5 w-3.5" />}
              >
                {statusLabel}
              </StatusChip>
            </div>
            <p className="mt-2 text-xs leading-snug text-ink-muted">
              This page updates on its own. Keep it open for reception’s reply.
            </p>
          </section>

          {stage === 'completed' ? (
            <CompletePanel />
          ) : interpreterFlow ? (
            <section
              aria-labelledby="tracker-heading"
              className="rounded-2xl border border-line bg-surface p-4 shadow-sm"
            >
              <div className="flex items-center gap-2">
                <HandIcon className="h-4 w-4 text-primary" aria-hidden="true" />
                <h2 id="tracker-heading" className="text-base font-bold leading-snug text-ink">
                  Interpreter request
                </h2>
              </div>
              <div className="mt-3">
                <InterpreterSteps ticket={ticket} audience="patient" />
              </div>
            </section>
          ) : (
            <RequestTracker ticket={ticket} />
          )}

          <WhatYouSent ticket={ticket} />
          <FeedbackDisclosure
            ticket={ticket}
            patientToken={patientToken}
            sessionExpired={sessionExpired}
            onRefresh={onRefresh}
            onExpired={onExpired}
          />
        </aside>

        <div className="flex min-h-0 min-w-0 flex-col">
          <ReceptionUpdate
            ticket={ticket}
            patientToken={patientToken}
            sessionExpired={sessionExpired}
            feedRef={feedRef}
            onFeedScroll={handleFeedScroll}
            footer={
              !sessionExpired ? (
                <PatientReplyComposer
                  config={config}
                  ticket={ticket}
                  patientToken={patientToken}
                  onTicket={onTicket}
                  onNotice={onNotice}
                  onExpired={onExpired}
                  onEscalate={onEscalate}
                />
              ) : undefined
            }
          />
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
