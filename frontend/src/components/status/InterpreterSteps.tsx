import type { ReactNode } from 'react';
import type { Ticket } from '../../lib/api';
import { cn } from '../../lib/cn';
import { ticketStage } from '../../lib/ticketState';
import { CheckIcon, ClockIcon, CircleIcon } from '../ui/icons';

export type StepState = 'done' | 'active' | 'pending';

export type TrailStep = {
  title: string;
  detail?: string;
  state: StepState;
};

const STATE_WORD: Record<StepState, string> = {
  done: 'Done',
  active: 'Now',
  pending: 'Waiting',
};

const STATE_WORD_CLASS: Record<StepState, string> = {
  done: 'text-primary',
  active: 'text-amber-ink',
  pending: 'text-ink-muted',
};

function Indicator({ state }: { state: StepState }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2',
        state === 'done' && 'border-primary bg-primary text-white',
        state === 'active' && 'border-amber bg-amber-soft text-amber-ink',
        state === 'pending' && 'border-line-strong/50 bg-surface text-ink-muted',
      )}
    >
      {state === 'done' ? (
        <CheckIcon className="h-5 w-5" />
      ) : state === 'active' ? (
        <ClockIcon className="h-4 w-4" />
      ) : (
        <CircleIcon className="h-4 w-4" />
      )}
    </span>
  );
}

/** Vertical progress trail. State is conveyed with text and icons, not colour alone. */
export function ProgressTrail({ steps, label }: { steps: TrailStep[]; label: string }) {
  return (
    <ol aria-label={label} className="space-y-0">
      {steps.map((step, index) => (
        <li key={step.title} className="flex gap-3.5 pb-5 last:pb-0">
          <div className="flex flex-col items-center">
            <Indicator state={step.state} />
            {index < steps.length - 1 && (
              <span
                aria-hidden="true"
                className={cn(
                  'mt-1 w-0.5 flex-1 rounded-full',
                  step.state === 'done' ? 'bg-primary' : 'bg-line',
                )}
              />
            )}
          </div>
          <div className="min-w-0 flex-1 pb-0.5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <p
                className={cn(
                  'text-[15px] font-semibold leading-snug',
                  step.state === 'pending' ? 'text-ink-secondary' : 'text-ink',
                )}
              >
                <span className="sr-only">{STATE_WORD[step.state]}: </span>
                {step.title}
              </p>
              <span
                className={cn(
                  'text-xs font-bold uppercase tracking-wide',
                  STATE_WORD_CLASS[step.state],
                )}
              >
                {STATE_WORD[step.state]}
              </span>
            </div>
            {step.detail && (
              <p className="mt-0.5 text-sm leading-snug text-ink-secondary">{step.detail}</p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

/**
 * Shared interpreter tracker. "Interpreter with you" only becomes done when
 * reception explicitly marks the interpreter as connected.
 */
export function InterpreterSteps({
  ticket,
  audience = 'patient',
}: {
  ticket: Ticket;
  audience?: 'patient' | 'staff';
}): ReactNode {
  const stage = ticketStage(ticket);
  const requested = stage === 'interpreter_requested';
  const arranged = stage === 'interpreter_arranged' || stage === 'interpreter_connected';
  const connected = stage === 'interpreter_connected';

  const steps: TrailStep[] = [
    {
      title: audience === 'staff' ? 'Interpreter requested' : 'You asked for an interpreter',
      state: 'done',
      detail:
        audience === 'staff'
          ? 'Patient asked for a human ASL interpreter.'
          : 'Reception has your request for a human ASL interpreter.',
    },
    {
      title: 'Finding an interpreter',
      state: requested ? 'active' : 'done',
      detail: requested
        ? 'Reception is looking for an interpreter.'
        : arranged
          ? 'Reception has arranged an interpreter.'
          : 'Reception is looking for an interpreter.',
    },
    {
      title: audience === 'staff' ? 'Interpreter connected' : 'Interpreter with you',
      state: connected ? 'done' : 'pending',
      detail: connected
        ? audience === 'staff'
          ? 'Reception marked the interpreter as connected.'
          : 'Reception has connected the interpreter with you.'
        : audience === 'staff'
          ? 'Reception confirms when the interpreter is with the patient.'
          : 'Reception will confirm when the interpreter is with you.',
    },
  ];

  return <ProgressTrail steps={steps} label="Interpreter request progress" />;
}
