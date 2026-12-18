import type { Ticket } from '../../lib/api';
import { latestStaffMessage, ticketStage } from '../../lib/ticketState';
import { ProgressTrail, type TrailStep } from '../status/InterpreterSteps';

/** Progress for a standard AI-translated check-in (no interpreter request). */
export function RequestTracker({ ticket }: { ticket: Ticket }) {
  const stage = ticketStage(ticket);
  const hasStaffReply = latestStaffMessage(ticket) !== null;
  const withReceptionDone = stage === 'in_review' || stage === 'completed' || hasStaffReply;

  const steps: TrailStep[] = [
    {
      title: 'Received',
      state: 'done',
      detail: 'Reception has your check-in.',
    },
    {
      title: 'With reception',
      state: withReceptionDone ? 'done' : 'active',
      detail: withReceptionDone
        ? 'Reception has opened your request.'
        : 'Reception is next to open your request.',
    },
    {
      title: 'Reception reply',
      state: hasStaffReply ? 'done' : stage === 'in_review' ? 'active' : 'pending',
      detail: hasStaffReply
        ? 'Reception has replied. Their latest update is on this page.'
        : stage === 'in_review'
          ? 'Reception is preparing an update.'
          : 'Reception’s reply will appear on this page.',
    },
  ];

  return (
    <section
      aria-labelledby="tracker-heading"
      className="rounded-2xl border border-line bg-surface p-5 shadow-sm sm:p-6"
    >
      <h2 id="tracker-heading" className="text-lg font-bold leading-snug text-ink">
        Progress
      </h2>
      <div className="mt-4">
        <ProgressTrail steps={steps} label="Request progress" />
      </div>
    </section>
  );
}
