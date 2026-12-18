import type { Stage, Ticket } from '../../lib/api';
import { isInterpreterStage, messagesOf, ticketStage } from '../../lib/ticketState';
import { InterpreterSteps } from '../status/InterpreterSteps';
import { Button } from '../ui/Button';
import { Spinner } from '../ui/Feedback';
import { HandIcon } from '../ui/icons';

/**
 * Staff controls for the human interpreter flow. Uses the same tracker the
 * patient sees on the waiting screen.
 */
export function InterpreterPanel({
  ticket,
  onStage,
  busyStage,
}: {
  ticket: Ticket;
  onStage: (stage: Stage) => void;
  busyStage: Stage | null;
}) {
  const stage = ticketStage(ticket);
  const involved =
    isInterpreterStage(stage) ||
    ticket.mode === 'human' ||
    messagesOf(ticket).some((message) => message.source === 'escalation');
  const busy = busyStage !== null;

  // Completed requests are read-only (History view): show a summary only.
  if (stage === 'completed') {
    return (
      <section
        aria-labelledby="interpreter-heading"
        className="rounded-2xl border border-line bg-surface px-4 py-3.5 sm:px-5"
      >
        <h2 id="interpreter-heading" className="text-[15px] font-bold text-ink">
          Interpreter
        </h2>
        <p className="mt-0.5 text-sm leading-snug text-ink-secondary">
          {involved
            ? 'This request included a human interpreter request. The request is completed.'
            : 'No interpreter requested. The request is completed.'}
        </p>
      </section>
    );
  }

  if (!involved) {
    return (
      <section
        aria-labelledby="interpreter-heading"
        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-3.5 sm:px-5"
      >
        <div>
          <h2 id="interpreter-heading" className="text-[15px] font-bold text-ink">
            Interpreter
          </h2>
          <p className="mt-0.5 text-sm text-ink-secondary">No interpreter requested.</p>
        </div>
        <Button
          variant="human"
          size="md"
          onClick={() => onStage('interpreter_requested')}
          disabled={busy}
          icon={
            busyStage === 'interpreter_requested' ? (
              <Spinner className="h-4 w-4" />
            ) : (
              <HandIcon className="h-4 w-4" />
            )
          }
        >
          {busyStage === 'interpreter_requested' ? 'Updating…' : 'Patient needs an interpreter'}
        </Button>
      </section>
    );
  }

  const actions: Array<{
    stage: Stage;
    label: string;
    variant: 'primary' | 'secondary';
  }> =
    stage === 'interpreter_requested'
      ? [
          { stage: 'interpreter_arranged', label: 'Mark interpreter arranged', variant: 'primary' },
          { stage: 'interpreter_connected', label: 'Mark interpreter connected', variant: 'secondary' },
          { stage: 'completed', label: 'Mark complete', variant: 'secondary' },
        ]
      : stage === 'interpreter_arranged'
        ? [
            { stage: 'interpreter_connected', label: 'Mark interpreter connected', variant: 'primary' },
            { stage: 'interpreter_requested', label: 'Back to finding an interpreter', variant: 'secondary' },
            { stage: 'completed', label: 'Mark complete', variant: 'secondary' },
          ]
        : [
            { stage: 'completed', label: 'Mark complete', variant: 'primary' },
            { stage: 'interpreter_arranged', label: 'Back to interpreter arranged', variant: 'secondary' },
          ];

  return (
    <section
      aria-labelledby="interpreter-heading"
      className="rounded-2xl border-2 border-amber/50 bg-amber-soft/50 p-4 sm:p-5"
    >
      <div className="flex items-center gap-2">
        <HandIcon className="h-5 w-5 text-amber" />
        <h2 id="interpreter-heading" className="text-base font-bold text-ink">
          Interpreter request
        </h2>
      </div>
      <div className="mt-4 rounded-xl border border-line bg-surface p-4">
        <InterpreterSteps ticket={ticket} audience="staff" />
      </div>
      <div className="mt-4 flex flex-wrap gap-2.5">
        {actions.map((action) => (
          <Button
            key={action.stage}
            variant={action.variant}
            size="md"
            disabled={busy}
            onClick={() => onStage(action.stage)}
            icon={
              busyStage === action.stage ? <Spinner className="h-4 w-4" /> : undefined
            }
          >
            {busyStage === action.stage ? 'Updating…' : action.label}
          </Button>
        ))}
      </div>
    </section>
  );
}
