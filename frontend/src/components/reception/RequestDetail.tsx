import { useState, type ReactNode } from 'react';
import {
  errorMessage,
  type Stage,
  type Ticket,
  type TicketMessage,
} from '../../lib/api';
import { cn } from '../../lib/cn';
import { formatDateTime, shortRef } from '../../lib/format';
import {
  originInfo,
  ticketStage,
} from '../../lib/ticketState';
import { Button } from '../ui/Button';
import { Alert, Disclosure, EmptyState, Skeleton, Spinner } from '../ui/Feedback';
import {
  ArrowLeftIcon,
  HandIcon,
  MessageIcon,
  RefreshIcon,
} from '../ui/icons';
import { OriginChip, StageChip } from './chips';
import { FeedbackDetails } from './FeedbackDetails';
import { InterpreterPanel } from './InterpreterPanel';
import { ReplyComposer } from './ReplyComposer';

export function DetailSkeleton() {
  return (
    <div className="mx-auto w-full max-w-4xl space-y-5 p-5 sm:p-6 lg:p-8" aria-busy="true">
      <span className="sr-only" role="status">
        Loading request…
      </span>
      <div className="space-y-2.5">
        <Skeleton className="h-7 w-56" />
        <Skeleton className="h-4 w-72" />
        <div className="flex gap-2 pt-1">
          <Skeleton className="h-6 w-24 rounded-full" />
          <Skeleton className="h-6 w-32 rounded-full" />
        </div>
      </div>
      <Skeleton className="h-20 w-full rounded-2xl" />
      <Skeleton className="h-36 w-full rounded-2xl" />
      <Skeleton className="h-48 w-full rounded-2xl" />
    </div>
  );
}

export function DetailEmpty({
  title,
  children,
  action,
}: {
  title?: string;
  children?: string;
  action?: ReactNode;
}) {
  return (
    <div className="p-5 sm:p-6 lg:p-8">
      <EmptyState
        icon={<MessageIcon className="h-7 w-7" />}
        title={title ?? 'Select a request'}
        action={action}
      >
        {children ?? 'Choose a request from the list to see what the patient sent and reply.'}
      </EmptyState>
    </div>
  );
}

function StageActions({
  ticket,
  onStage,
  busyStage,
}: {
  ticket: Ticket;
  onStage: (stage: Stage) => void;
  busyStage: Stage | null;
}) {
  const stage = ticketStage(ticket);
  const busy = busyStage !== null;

  if (stage === 'completed') {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-3.5 sm:px-5">
        <p className="text-sm leading-snug text-ink-secondary">
          This request is completed. Reopen it to send a new update or change the stage.
        </p>
        <Button
          variant="secondary"
          size="md"
          onClick={() => onStage('in_review')}
          disabled={busy}
          icon={
            busyStage === 'in_review' ? (
              <Spinner className="h-4 w-4" />
            ) : (
              <RefreshIcon className="h-4 w-4" />
            )
          }
        >
          {busyStage === 'in_review' ? 'Reopening…' : 'Reopen request'}
        </Button>
      </div>
    );
  }

  if (stage === 'awaiting') {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-3.5 sm:px-5">
        <div>
          <p className="text-sm font-bold text-ink">New request</p>
          <p className="mt-0.5 text-sm leading-snug text-ink-secondary">
            Start the review to show the patient reception is looking at it, or mark it complete.
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Button
            size="md"
            onClick={() => onStage('in_review')}
            disabled={busy}
            icon={busyStage === 'in_review' ? <Spinner className="h-4 w-4" /> : undefined}
          >
            {busyStage === 'in_review' ? 'Starting…' : 'Start review'}
          </Button>
          <Button
            variant="secondary"
            size="md"
            onClick={() => onStage('completed')}
            disabled={busy}
            icon={busyStage === 'completed' ? <Spinner className="h-4 w-4" /> : undefined}
          >
            {busyStage === 'completed' ? 'Completing…' : 'Mark complete'}
          </Button>
        </div>
      </div>
    );
  }

  if (stage === 'in_review') {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-3.5 sm:px-5">
        <div>
          <p className="text-sm font-bold text-ink">In progress</p>
          <p className="mt-0.5 text-sm leading-snug text-ink-secondary">
            The patient sees that reception has opened this request.
          </p>
        </div>
        <Button
          variant="secondary"
          size="md"
          onClick={() => onStage('completed')}
          disabled={busy}
          icon={busyStage === 'completed' ? <Spinner className="h-4 w-4" /> : undefined}
        >
          {busyStage === 'completed' ? 'Completing…' : 'Mark complete'}
        </Button>
      </div>
    );
  }

  return null;
}

function staffSourceLabel(message: TicketMessage): string {
  switch (message.source) {
    case 'typed':
      return 'Typed reply';
    case 'asl':
      return message.mode === 'mock' ? 'ASL video · practice' : 'ASL video · live';
    case 'escalation':
      return 'Interpreter request';
    case 'staff_reply':
      return 'Staff update';
  }
}

function StaffThread({ ticket }: { ticket: Ticket }) {
  const messages = ticket.messages ?? [];
  return (
    <section
      aria-labelledby="staff-thread-heading"
      className="rounded-2xl border border-line bg-surface p-4 sm:p-5"
    >
      <h2 id="staff-thread-heading" className="text-base font-bold text-ink">
        Conversation
      </h2>
      {messages.length === 0 ? (
        <p className="mt-2 text-sm leading-snug text-ink-secondary">
          No follow-up messages yet. Replies from the patient and your updates appear here.
        </p>
      ) : (
        <ol className="mt-3.5 space-y-3">
          {messages.map((message) => {
            const fromStaff = message.sender === 'staff';
            return (
              <li
                key={message.id}
                className={cn(
                  'rounded-xl border px-3.5 py-3',
                  fromStaff ? 'border-primary/25 bg-primary-soft' : 'border-line bg-canvas',
                )}
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-semibold text-ink-secondary">
                  <span>{fromStaff ? 'Reception' : 'Patient'}</span>
                  <span aria-hidden="true">·</span>
                  <span>{staffSourceLabel(message)}</span>
                  <span aria-hidden="true">·</span>
                  <time dateTime={message.created_at}>{formatDateTime(message.created_at)}</time>
                </div>
                <p className="mt-1.5 whitespace-pre-line text-[15px] leading-relaxed text-ink">
                  {message.text}
                </p>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

function PatientRequest({ ticket }: { ticket: Ticket }) {
  const direct = ticket.mode === 'human';
  const corrected = !direct && !!ticket.original_text && ticket.original_text !== ticket.text;
  const origin = originInfo(ticket);

  return (
    <section
      aria-labelledby="patient-request-heading"
      className="rounded-2xl border border-line bg-surface p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="patient-request-heading" className="text-base font-bold text-ink">
          Patient request
        </h2>
        <span className="text-xs font-medium text-ink-muted">{origin.detail}</span>
      </div>

      {direct ? (
        <div className="mt-3.5 flex items-start gap-3 rounded-xl border border-amber/50 bg-amber-soft p-4">
          <HandIcon className="mt-0.5 h-5 w-5 shrink-0 text-amber" />
          <div>
            <p className="text-base font-bold text-amber-ink">No AI translation was shared</p>
            <p className="mt-1 text-sm leading-relaxed text-ink-secondary">
              The patient asked for a human ASL interpreter directly. No video or translated
              message was sent. Use the interpreter panel above to respond.
            </p>
          </div>
        </div>
      ) : (
        <>
          <blockquote className="mt-3.5 rounded-xl border-l-4 border-primary bg-canvas px-4 py-3.5">
            <p className="whitespace-pre-line text-lg font-semibold leading-snug text-ink sm:text-xl">
              {ticket.text}
            </p>
          </blockquote>
          <p className="mt-2.5 text-sm text-ink-secondary">
            Confirmed by the patient before sending · {origin.label}
          </p>
          {corrected && (
            <Disclosure
              summary="Original translation before the patient’s edits"
              className="mt-3.5"
            >
              <p className="whitespace-pre-line text-[15px] leading-relaxed text-ink-secondary">
                {ticket.original_text}
              </p>
            </Disclosure>
          )}
        </>
      )}
    </section>
  );
}

/** Right-hand request detail pane used by both Requests and History. */
export function RequestDetail({
  ticket,
  onBack,
  backLabel = 'Back to requests',
  onStage,
  onReply,
  avatarMode,
}: {
  ticket: Ticket;
  onBack: () => void;
  backLabel?: string;
  onStage: (ticketId: string, stage: Stage) => Promise<void>;
  onReply: (ticketId: string, reply: string) => Promise<void>;
  avatarMode: 'mock' | 'live';
}) {
  const [busyStage, setBusyStage] = useState<Stage | null>(null);
  const [stageError, setStageError] = useState('');
  const stage = ticketStage(ticket);
  const origin = originInfo(ticket);

  async function changeStage(next: Stage) {
    if (busyStage) return;
    setBusyStage(next);
    setStageError('');
    try {
      await onStage(ticket.id, next);
    } catch (caught) {
      setStageError(errorMessage(caught));
    } finally {
      setBusyStage(null);
    }
  }

  return (
    <div className="mx-auto w-full max-w-4xl space-y-5 p-5 sm:p-6 lg:p-8">
      <div>
        <Button
          variant="ghost"
          size="sm"
          onClick={onBack}
          icon={<ArrowLeftIcon className="h-4 w-4" />}
          className="-ml-2 mb-1 md:hidden"
        >
          {backLabel}
        </Button>
        <h2 className="text-2xl font-bold leading-tight tracking-tight text-ink">
          Anonymous visitor
        </h2>
        <p className="mt-1.5 text-sm text-ink-secondary">
          Reference{' '}
          <span className="font-mono font-semibold tracking-wider text-ink">
            {shortRef(ticket.id)}
          </span>
          {ticket.code && (
            <>
              {' '}
              · Code <span className="font-semibold text-ink">{ticket.code}</span>
            </>
          )}{' '}
          ·{' '}
          <time dateTime={ticket.created}>{formatDateTime(ticket.created)}</time>
        </p>
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <StageChip ticket={ticket} />
          <OriginChip ticket={ticket} />
        </div>
      </div>

      {stageError && (
        <Alert tone="error" live="alert" title="Stage not updated">
          {stageError}
        </Alert>
      )}

      <StageActions ticket={ticket} onStage={changeStage} busyStage={busyStage} />

      <InterpreterPanel ticket={ticket} onStage={changeStage} busyStage={busyStage} />

      <PatientRequest ticket={ticket} />

      <StaffThread ticket={ticket} />

      {stage !== 'completed' && (
        <ReplyComposer ticket={ticket} avatarMode={avatarMode} onSendReply={onReply} />
      )}

      <Disclosure summary="Details & feedback">
        <div className="space-y-5">
          <dl className="grid gap-x-6 gap-y-2.5 text-sm sm:grid-cols-[10rem_1fr]">
            <div className="contents">
              <dt className="font-semibold text-ink-secondary">Reference</dt>
              <dd className="break-all font-mono text-xs leading-relaxed text-ink">{ticket.id}</dd>
            </div>
            <div className="contents">
              <dt className="font-semibold text-ink-secondary">Appointment code</dt>
              <dd className="text-ink">{ticket.code || 'Not provided'}</dd>
            </div>
            <div className="contents">
              <dt className="font-semibold text-ink-secondary">Check-in sent</dt>
              <dd className="text-ink">{formatDateTime(ticket.created)}</dd>
            </div>
            <div className="contents">
              <dt className="font-semibold text-ink-secondary">Translation origin</dt>
              <dd className="text-ink">{origin.label}</dd>
            </div>
            <div className="contents">
              <dt className="font-semibold text-ink-secondary">Stage updated</dt>
              <dd className="text-ink">
                {formatDateTime(ticket.stage_updated_at ?? ticket.created)}
              </dd>
            </div>
            {ticket.mode !== 'human' && (
              <div className="contents">
                <dt className="font-semibold text-ink-secondary">Patient reviewed text</dt>
                <dd className="text-ink">
                  {ticket.original_text && ticket.original_text !== ticket.text
                    ? 'Yes, with edits'
                    : 'Yes, as translated'}
                </dd>
              </div>
            )}
          </dl>

          <div className="border-t border-line pt-4">
            <FeedbackDetails ticket={ticket} />
          </div>
        </div>
      </Disclosure>
    </div>
  );
}
