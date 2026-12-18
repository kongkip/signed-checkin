import type { Ticket } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { feedbackStatusLabel } from '../../lib/ticketState';

/** Read-only feedback list shown in the staff "Details & feedback" disclosure. */
export function FeedbackDetails({ ticket }: { ticket: Ticket }) {
  if (!ticket.feedback_available) {
    return (
      <div>
        <h3 className="text-sm font-bold text-ink">Feedback</h3>
        <p className="mt-1.5 text-sm leading-snug text-ink-secondary">
          Feedback is not collected for direct interpreter requests because no translation was
          shared.
        </p>
      </div>
    );
  }

  return (
    <div>
      <h3 className="text-sm font-bold text-ink">Feedback</h3>
      {ticket.feedback.length === 0 ? (
        <p className="mt-1.5 text-sm leading-snug text-ink-secondary">
          No feedback from the patient yet.
        </p>
      ) : (
        <ul className="mt-2.5 space-y-2.5">
          {ticket.feedback.map((item) => (
            <li key={item.id} className="rounded-xl border border-line bg-canvas p-3.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                <p className="text-sm font-semibold text-ink">
                  {item.rating === 'good' ? 'Translation was right' : 'Needed changes'}
                </p>
                <time dateTime={item.created_at} className="text-xs text-ink-muted">
                  {formatDateTime(item.created_at)}
                </time>
              </div>
              {item.correction && (
                <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
                  <span className="font-semibold text-ink">Correction:</span> {item.correction}
                </p>
              )}
              {item.comment && (
                <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
                  <span className="font-semibold text-ink">Note:</span> {item.comment}
                </p>
              )}
              <p className="mt-1.5 text-xs font-medium text-ink-muted">
                {feedbackStatusLabel(item, 'staff')}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
