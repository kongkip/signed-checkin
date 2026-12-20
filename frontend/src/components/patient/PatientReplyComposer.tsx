import { useState, type FormEvent } from 'react';
import {
  api,
  errorMessage,
  errorStatus,
  type AppConfig,
  type Ticket,
} from '../../lib/api';
import { cn } from '../../lib/cn';
import { ASLSection } from '../asl/ASLSection';
import { ASLTrigger } from '../asl/ASLTrigger';
import { TranslateFlow, type TranslatePhase } from '../translation/TranslateFlow';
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
  const [sheetPhase, setSheetPhase] = useState<TranslatePhase>('capture');

  function closeSheet() {
    if (sheetBusy) return;
    setSheetOpen(false);
    setSheetPhase('capture');
  }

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
      <section aria-labelledby="reply-heading" className="space-y-3">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <h2 id="reply-heading" className="text-base font-bold leading-snug text-ink">
                Reply to reception
              </h2>
              <ASLTrigger
                contentId="instruction.reply_to_reception"
                sectionTitle="Reply to reception"
                contextLabel="Reply to reception instructions"
                tooltipSide="bottom"
              />
            </div>
            <p className="text-xs leading-snug text-ink-muted">
              Use made-up details only. Replies go to reception and appear in the conversation.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
            <Button
              size="md"
              className="min-h-12 flex-1 px-4 text-base sm:flex-none"
              onClick={() => {
                setSheetPhase('capture');
                setSheetOpen(true);
              }}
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
              className="shrink-0 px-2 underline decoration-line-strong underline-offset-4 hover:bg-primary-soft"
            >
              Type a reply
            </Button>
          </div>
        </div>

        {typedOpen && (
          <form id="typed-reply-form" onSubmit={sendTyped} className="space-y-3 border-t border-line pt-3">
            {typedError && (
              <Alert
                tone="error"
                live="alert"
                title={
                  <span className="inline-flex flex-wrap items-center gap-2">
                    Reply not sent
                    <ASLTrigger
                      contentId="error.reply_not_sent"
                      sectionTitle="Reply not sent"
                      contextLabel="Reply not sent error"
                    />
                  </span>
                }
              >
                {typedError}
              </Alert>
            )}
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end">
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
                {typedBusy ? 'Sending…' : 'Send reply'}
              </Button>
            </div>
          </form>
        )}
      </section>

      <Sheet
        open={sheetOpen}
        onClose={closeSheet}
        title="Reply with ASL video"
        busy={sheetBusy}
        workspaceMode={sheetPhase === 'review' ? 'review' : 'auto'}
      >
        <TranslateFlow
          config={config}
          submitLabel="Send ASL reply"
          intro="Record or upload a short reply. Check the text, then send it to reception."
          introContentId="instruction.reply_intro"
          onPhaseChange={setSheetPhase}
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
              setSheetPhase('capture');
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
          <ASLSection
            contentId="interpreter.help_reply"
            sectionTitle="Human interpreter help"
            contextLabel="Human interpreter help from the reply sheet"
            className="min-w-0 flex-1"
            contentClassName="min-w-0"
          >
            <p className="text-sm leading-snug text-ink-secondary">
              Need a person instead? You can ask reception for a human ASL interpreter at any time.
            </p>
          </ASLSection>
          <Button
            variant="humanSolid"
            size="md"
            icon={<HandIcon className="h-4 w-4" />}
            onClick={() => {
              if (sheetBusy) return;
              setSheetOpen(false);
              setSheetPhase('capture');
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
