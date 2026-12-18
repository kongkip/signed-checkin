import { useState, type FormEvent } from 'react';
import {
  api,
  errorMessage,
  errorStatus,
  type AppConfig,
  type Ticket,
} from '../../lib/api';
import { cn } from '../../lib/cn';
import { TranslateFlow } from '../translation/TranslateFlow';
import { Button } from '../ui/Button';
import { Sheet } from '../ui/Dialog';
import { Alert, Spinner } from '../ui/Feedback';
import { Field, inputClasses } from '../ui/Field';
import { HandIcon, SendIcon } from '../ui/icons';

/**
 * Patient reply controls: an ASL video reply (translated, reviewed, then sent)
 * and a typed reply kept behind a disclosure.
 */
export function PatientReplyComposer({
  config,
  ticket,
  patientToken,
  onTicket,
  onNotice,
  onExpired,
  onEscalate,
}: {
  config: AppConfig;
  ticket: Ticket;
  patientToken: string;
  onTicket: (fresh: Ticket) => void;
  onNotice: (message: string) => void;
  onExpired: () => void;
  onEscalate: () => void;
}) {
  const [typedText, setTypedText] = useState('');
  const [typedBusy, setTypedBusy] = useState(false);
  const [typedError, setTypedError] = useState('');
  const [typedOpen, setTypedOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetBusy, setSheetBusy] = useState(false);

  async function sendTyped(event: FormEvent) {
    event.preventDefault();
    if (!typedText.trim() || typedBusy) return;
    setTypedBusy(true);
    setTypedError('');
    try {
      const fresh = await api<Ticket>(`queue/${ticket.id}/messages/`, {
        method: 'POST',
        patientToken,
        body: { source: 'typed', text: typedText.trim() },
      });
      onTicket(fresh);
      setTypedText('');
      onNotice('Reply sent to reception.');
    } catch (caught) {
      if (errorStatus(caught) === 403) onExpired();
      setTypedError(errorMessage(caught));
    } finally {
      setTypedBusy(false);
    }
  }

  return (
    <>
      <p className="mb-2 px-1 text-xs leading-snug text-ink-muted">
        Use made-up details only. Replies go to reception and appear in the conversation.
      </p>
      <section
        aria-labelledby="reply-heading"
        className="rounded-2xl border border-line bg-surface p-4"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <div className="min-w-0">
            <h2 id="reply-heading" className="text-lg font-bold leading-snug text-ink">
              Reply to reception
            </h2>
            <p className="mt-1 text-sm leading-snug text-ink-muted">
              Record a short reply. You’ll check the text before it is sent.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 sm:shrink-0">
            <Button
              size="md"
              className="min-h-14! flex-1 px-5 text-base sm:flex-none"
              onClick={() => setSheetOpen(true)}
              icon={<HandIcon className="h-5 w-5" />}
            >
              Reply with ASL video
            </Button>
            <Button
              variant="ghost"
              size="md"
              aria-expanded={typedOpen}
              aria-controls="typed-reply-form"
              onClick={() => setTypedOpen((open) => !open)}
              className="shrink-0 px-2 text-primary underline decoration-line-strong underline-offset-4"
            >
              Type a reply
            </Button>
          </div>
        </div>

        {typedOpen && (
          <form id="typed-reply-form" onSubmit={sendTyped} className="mt-3 space-y-3">
            {typedError && (
              <Alert tone="error" live="alert" title="Reply not sent">
                {typedError}
              </Alert>
            )}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <Field
                htmlFor="typed-reply"
                label="Your reply"
                hint="Type what you want reception to read."
                className="min-w-0 flex-1"
              >
                <textarea
                  id="typed-reply"
                  value={typedText}
                  onChange={(event) => setTypedText(event.target.value)}
                  maxLength={2000}
                  rows={2}
                  disabled={typedBusy}
                  className={cn(inputClasses, 'min-h-20 resize-y leading-relaxed')}
                />
              </Field>
              <Button
                type="submit"
                variant="secondary"
                size="md"
                className="w-full shrink-0 sm:w-auto"
                disabled={typedBusy || !typedText.trim()}
                icon={
                  typedBusy ? <Spinner className="h-4 w-4" /> : <SendIcon className="h-4 w-4" />
                }
              >
                {typedBusy ? 'Sending…' : 'Send typed reply'}
              </Button>
            </div>
          </form>
        )}
      </section>

      <Sheet
        open={sheetOpen}
        onClose={() => {
          if (!sheetBusy) setSheetOpen(false);
        }}
        title="Reply with ASL video"
        busy={sheetBusy}
      >
        <TranslateFlow
          config={config}
          submitLabel="Send ASL reply"
          intro="Record or upload a short reply. Check the text, then send it to reception."
          onSend={async (result, text) => {
            setSheetBusy(true);
            try {
              const fresh = await api<Ticket>(`queue/${ticket.id}/messages/`, {
                method: 'POST',
                patientToken,
                body: {
                  source: 'asl',
                  text,
                  confirmed: true,
                  recognition_id: result.recognition_id,
                  recognition_token: result.recognition_token,
                },
              });
              onTicket(fresh);
              setSheetOpen(false);
              onNotice('ASL reply sent to reception.');
            } catch (caught) {
              if (errorStatus(caught) === 403) onExpired();
              throw caught;
            } finally {
              setSheetBusy(false);
            }
          }}
        />
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <p className="text-sm leading-snug text-ink-secondary">
            Need a person instead? You can ask reception for a human ASL interpreter at any time.
          </p>
          <Button
            variant="human"
            size="md"
            icon={<HandIcon className="h-4 w-4" />}
            onClick={() => {
              if (sheetBusy) return;
              setSheetOpen(false);
              onEscalate();
            }}
          >
            Ask for an interpreter
          </Button>
        </div>
      </Sheet>
    </>
  );
}
