
import { useState, type FormEvent } from 'react';
import { errorMessage, REPLIES, type Ticket } from '../../lib/api';
import { Button } from '../ui/Button';
import { Alert, Spinner } from '../ui/Feedback';
import { Field, textareaClasses } from '../ui/Field';
import { SendIcon } from '../ui/icons';

const MAX_CUSTOM_REPLY_CHARS = 250;

export function ReplyComposer({
  ticket,
  avatarMode,
  onSendReply,
}: {
  ticket: Ticket;
  avatarMode: 'mock' | 'live';
  onSendReply: (ticketId: string, reply: string) => Promise<void>;
}) {
  const [selected, setSelected] = useState('');
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  const liveAvatar = avatarMode === 'live';
  const replyToSend = selected || custom.trim();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!replyToSend || busy) return;

    setBusy(true);
    setError('');
    setStatus('');

    try {
      await onSendReply(ticket.id, replyToSend);
      setSelected('');
      setCustom('');
      setStatus('Update sent.');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-labelledby="reply-composer-heading"
      className="rounded-xl border border-line bg-surface p-4"
    >
      <h2
        id="reply-composer-heading"
        className="text-base font-bold text-ink"
      >
        Reply to patient
      </h2>

      <form onSubmit={submit} className="mt-3 space-y-3">
        <div>
          <label
            htmlFor={`quick-reply-${ticket.id}`}
            className="sr-only"
          >
            Quick reply
          </label>

          <select
            id={`quick-reply-${ticket.id}`}
            value={selected}
            disabled={busy}
            onChange={(event) => {
              setSelected(event.target.value);
              if (event.target.value) setCustom('');
              setStatus('');
            }}
            className="min-h-11 w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-ink"
          >
            <option value="">Choose a quick reply</option>

            {REPLIES.map((reply) => (
              <option key={reply} value={reply}>
                {reply}
              </option>
            ))}
          </select>
        </div>

        <Field
          htmlFor={`custom-reply-${ticket.id}`}
          label="Custom message"
        >
          <textarea
            id={`custom-reply-${ticket.id}`}
            value={custom}
            onChange={(event) => {
              setCustom(event.target.value);
              if (event.target.value) setSelected('');
              setStatus('');
            }}
            rows={2}
            maxLength={MAX_CUSTOM_REPLY_CHARS}
            disabled={busy}
            placeholder="Write a message..."
            className={textareaClasses}
          />
        </Field>

        {error && (
          <Alert tone="error" live="alert" title="Update not sent">
            {error}
          </Alert>
        )}

        {status && (
          <p
            role="status"
            className="text-sm font-medium text-primary"
          >
            {status}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-sm text-xs leading-snug text-ink-muted">
            {liveAvatar
              ? 'An AI-generated ASL video accompanies the reply. Use made-up, non-sensitive details only.'
              : 'Practice mode · Text reply only. Use made-up details only.'}
          </p>

          <Button
            type="submit"
            size="md"
            disabled={!replyToSend || busy}
            icon={
              busy
                ? <Spinner className="h-4 w-4" />
                : <SendIcon className="h-4 w-4" />
            }
          >
            {busy ? 'Sending...' : 'Send reply'}
          </Button>
        </div>
      </form>
    </section>
  );
}
