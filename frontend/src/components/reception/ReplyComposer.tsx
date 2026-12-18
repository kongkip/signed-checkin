import { useState, type FormEvent } from 'react';
import { errorMessage, REPLIES, type Ticket } from '../../lib/api';
import { cn } from '../../lib/cn';
import { Button } from '../ui/Button';
import { Alert, Spinner } from '../ui/Feedback';
import { Field, textareaClasses } from '../ui/Field';
import { SendIcon } from '../ui/icons';

const MAX_CUSTOM_REPLY_CHARS = 250;

/**
 * Staff update composer. Sends one of the fixed replies or a custom message.
 * In live avatar mode both fixed and custom updates create a signing avatar video.
 */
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
  const customText = custom.trim();
  const replyToSend = selected || customText;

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
      setStatus('Update sent to the patient.');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-labelledby="reply-composer-heading"
      className="rounded-2xl border border-line bg-surface p-4 sm:p-5"
    >
      <h2 id="reply-composer-heading" className="text-base font-bold text-ink">
        Send an update
      </h2>
      <p className="mt-1 text-sm leading-snug text-ink-secondary">
        Choose a fixed update or write a custom message. The patient sees the latest one as their
        update.
      </p>

      <form onSubmit={submit} className="mt-4 space-y-4">
        <fieldset disabled={busy}>
          <legend className="text-sm font-semibold text-ink">Choose a fixed update</legend>
          <div className="mt-2 space-y-2">
            {REPLIES.map((reply, index) => (
              <label
                key={reply}
                className={cn(
                  'flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border-2 px-3.5 py-2.5 transition-colors',
                  selected === reply
                    ? 'border-primary bg-primary-soft'
                    : 'border-line bg-surface hover:bg-sage-soft',
                )}
              >
                <input
                  type="radio"
                  name={`staff-reply-${ticket.id}`}
                  value={reply}
                  checked={selected === reply}
                  onChange={() => {
                    setSelected(reply);
                    setCustom('');
                    setStatus('');
                  }}
                  className="h-5 w-5 shrink-0"
                />
                <span className="text-[15px] font-medium leading-snug text-ink">
                  <span className="sr-only">Reply {index + 1}: </span>
                  {reply}
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <Field
          htmlFor={`custom-reply-${ticket.id}`}
          label="Or write a custom message"
          hint={
            liveAvatar
              ? 'Custom messages are also turned into a signing avatar video in live mode. Use synthetic, non-sensitive wording only.'
              : 'Custom messages are shown as text only in practice mode.'
          }
        >
          <textarea
            id={`custom-reply-${ticket.id}`}
            value={custom}
            onChange={(event) => {
              setCustom(event.target.value);
              if (event.target.value) setSelected('');
              setStatus('');
            }}
            rows={3}
            maxLength={MAX_CUSTOM_REPLY_CHARS}
            disabled={busy}
            placeholder="Type an update for the patient…"
            className={textareaClasses}
          />
        </Field>

        <p className="rounded-lg border border-line bg-canvas px-3 py-2.5 text-sm leading-snug text-ink-secondary">
          {liveAvatar
            ? 'Sending creates an AI-generated signing avatar video from this message, which may take a moment. Fixed updates reuse a saved video when available; custom messages are generated for this request.'
            : 'The patient sees this text as their latest update. Practice mode does not create a signing avatar video.'}
        </p>

        {error && (
          <Alert tone="error" live="alert" title="Update not sent">
            {error}
          </Alert>
        )}
        {status && (
          <Alert tone="success" live="status">
            {status}
          </Alert>
        )}

        <Button
          type="submit"
          size="md"
          fullWidth
          disabled={!replyToSend || busy}
          icon={busy ? <Spinner className="h-4 w-4" /> : <SendIcon className="h-4 w-4" />}
        >
          {busy ? (liveAvatar ? 'Creating ASL video…' : 'Sending update…') : 'Send update'}
        </Button>
      </form>
    </section>
  );
}
