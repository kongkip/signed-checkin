import { useState, type FormEvent } from 'react';
import {
  api,
  errorMessage,
  errorStatus,
  type Ticket,
  type TicketFeedback,
} from '../../lib/api';
import { cn } from '../../lib/cn';
import { formatDateTime } from '../../lib/format';
import { feedbackStatusLabel } from '../../lib/ticketState';
import { ASLTrigger } from '../asl/ASLTrigger';
import { Button } from '../ui/Button';
import { Alert, Disclosure, Spinner } from '../ui/Feedback';
import { Field, selectClasses, textareaClasses } from '../ui/Field';

type Rating = 'good' | 'bad';

const RATING_OPTIONS: Array<{ value: Rating; label: string; description: string }> = [
  {
    value: 'good',
    label: 'Yes, it was right',
    description: 'The text matched what I signed.',
  },
  {
    value: 'bad',
    label: 'No, it needs changes',
    description: 'Some words were wrong or missing.',
  },
];

/**
 * Collapsed feedback form for AI-translated requests. Direct interpreter
 * requests never show feedback because no translation was shared.
 */
export function FeedbackDisclosure({
  ticket,
  patientToken,
  sessionExpired,
  onRefresh,
  onExpired,
}: {
  ticket: Ticket;
  patientToken: string;
  sessionExpired: boolean;
  onRefresh: () => void;
  onExpired: () => void;
}) {
  const live = ticket.mode === 'live';
  const [rating, setRating] = useState<Rating | ''>('');
  const [correction, setCorrection] = useState('');
  const [comment, setComment] = useState('');
  const [segmentId, setSegmentId] = useState(() => ticket.segments[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  if (!ticket.feedback_available) return null;

  const liveWithoutSegments = live && ticket.segments.length === 0;
  const needsSegmentChoice = live && ticket.segments.length > 1;
  const disabled = busy || sessionExpired;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!rating || disabled) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await api<TicketFeedback>(`queue/${ticket.id}/feedback/`, {
        method: 'POST',
        patientToken,
        body: {
          segment_id: live ? segmentId || ticket.segments[0]?.id || '' : '',
          rating,
          correction: correction.trim(),
          comment: comment.trim(),
        },
      });
      setNotice(response.message ?? 'Feedback saved.');
      setRating('');
      setCorrection('');
      setComment('');
      onRefresh();
    } catch (caught) {
      if (errorStatus(caught) === 403) onExpired();
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Disclosure
      summary={
        <span className="flex flex-wrap items-center gap-2">
          <span>Feedback on this translation</span>
          {ticket.feedback.length > 0 && (
            <span className="rounded-full bg-sage px-2 py-0.5 text-xs font-bold text-ink-secondary">
              {ticket.feedback.length} saved
            </span>
          )}
        </span>
      }
    >
      {liveWithoutSegments ? (
        <p className="text-[15px] leading-relaxed text-ink-secondary">
          Feedback about the translation service isn’t available for this request because no parts
          of the video were returned. You can still reply to reception.
        </p>
      ) : (
        <form onSubmit={submit} className="space-y-5">
          <fieldset disabled={disabled}>
            <legend className="text-[15px] font-semibold leading-snug text-ink">
              Was the translation right?
            </legend>
            <div className="mt-2.5 space-y-2.5">
              {RATING_OPTIONS.map((option) => (
                <label
                  key={option.value}
                  className={cn(
                    'flex min-h-14 cursor-pointer items-start gap-3 rounded-xl border-2 px-4 py-3 transition-colors',
                    rating === option.value
                      ? 'border-primary bg-primary-soft'
                      : 'border-line bg-surface hover:bg-sage-soft',
                  )}
                >
                  <input
                    type="radio"
                    name="feedback-rating"
                    value={option.value}
                    checked={rating === option.value}
                    onChange={() => {
                      setRating(option.value);
                      setNotice('');
                    }}
                    className="mt-0.5 h-5 w-5 shrink-0"
                  />
                  <span>
                    <span className="block text-[15px] font-semibold leading-snug text-ink">
                      {option.label}
                    </span>
                    <span className="mt-0.5 block text-sm leading-snug text-ink-secondary">
                      {option.description}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          {needsSegmentChoice && (
            <Field htmlFor="feedback-segment" label="Which part of your video?">
              <select
                id="feedback-segment"
                value={segmentId || ticket.segments[0]?.id || ''}
                onChange={(event) => setSegmentId(event.target.value)}
                disabled={disabled}
                className={selectClasses}
              >
                {ticket.segments.map((segment, index) => (
                  <option key={segment.id} value={segment.id}>
                    {segment.text ? segment.text : `Part ${index + 1} (no words returned)`}
                  </option>
                ))}
              </select>
            </Field>
          )}

          <Field
            htmlFor="feedback-correction"
            label="Correction (optional)"
            hint="If something was wrong, write what it should say."
          >
            <textarea
              id="feedback-correction"
              value={correction}
              onChange={(event) => setCorrection(event.target.value)}
              maxLength={2000}
              rows={2}
              disabled={disabled}
              className={textareaClasses}
            />
          </Field>

          <Field
            htmlFor="feedback-comment"
            label="Note (optional)"
            hint="For example: hands left the frame, or the sign was cut short."
          >
            <textarea
              id="feedback-comment"
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              maxLength={2000}
              rows={2}
              disabled={disabled}
              className={textareaClasses}
            />
          </Field>

          {live && (
            <p className="text-sm leading-relaxed text-ink-muted">
              Your feedback is sent to the translation service along with the selected part of the
              video. Use made-up details only.
            </p>
          )}
          {!live && (
            <p className="text-sm leading-relaxed text-ink-muted">
              Practice mode saves this feedback with the practice request only. Nothing is sent to
              a translation service.
            </p>
          )}

          {sessionExpired && (
            <p className="text-sm font-medium leading-snug text-amber-ink">
              Start a new check-in to send feedback. This session has ended.
            </p>
          )}
          {error && (
            <Alert
              tone="error"
              live="alert"
              title={
                <span className="inline-flex flex-wrap items-center gap-2">
                  Feedback not saved
                  <ASLTrigger
                    contentId="error.feedback_not_saved"
                    sectionTitle="Feedback not saved"
                    contextLabel="Feedback not saved error"
                  />
                </span>
              }
            >
              {error}
            </Alert>
          )}
          {notice && (
            <Alert tone="success" live="status">
              {notice}
            </Alert>
          )}

          <Button
            type="submit"
            size="kiosk"
            fullWidth
            disabled={disabled || !rating}
            icon={busy ? <Spinner className="h-5 w-5" /> : undefined}
          >
            {busy ? 'Saving feedback…' : 'Send feedback'}
          </Button>
        </form>
      )}

      {ticket.feedback.length > 0 && (
        <div className="mt-5 border-t border-line pt-4">
          <h3 className="text-sm font-bold text-ink">Saved feedback</h3>
          <ul className="mt-2.5 space-y-3">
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
                  {feedbackStatusLabel(item, 'patient')}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Disclosure>
  );
}
