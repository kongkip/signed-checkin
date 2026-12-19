import { useState, type RefObject } from 'react';
import type { AppConfig } from '../../lib/api';
import { cn } from '../../lib/cn';
import { RouteLink } from '../../lib/routes';
import { useHeadingFocus } from '../../hooks/useUi';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Alert, Disclosure, StatusChip, Spinner } from '../ui/Feedback';
import { Field, inputClasses } from '../ui/Field';
import { HandIcon, ShieldIcon, VideoIcon } from '../ui/icons';
import { Brand } from '../ui/Brand';

const OPTION_BASE =
  'group flex w-full items-center gap-4 rounded-2xl p-4 text-left transition-colors duration-150 disabled:cursor-not-allowed sm:p-5';

export function WelcomeScreen({
  config,
  code,
  onCodeChange,
  consent,
  onConsentChange,
  consentError,
  consentRef,
  onStartVideo,
  onRequestInterpreter,
  directBusy,
  directError,
}: {
  config: AppConfig;
  code: string;
  onCodeChange: (value: string) => void;
  consent: boolean;
  onConsentChange: (value: boolean) => void;
  consentError: string;
  consentRef: RefObject<HTMLInputElement | null>;
  onStartVideo: () => void;
  onRequestInterpreter: () => void;
  directBusy: boolean;
  directError: string;
}) {
  const [aboutOpen, setAboutOpen] = useState(false);
  const headingRef = useHeadingFocus<HTMLHeadingElement>();
  const practice = config.recognition_mode === 'mock';

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 pb-5 pt-4 sm:px-6 sm:pb-6 lg:px-8">
      <div className="flex items-start justify-between gap-4">
        <Brand size="sm" />
        <StatusChip tone={practice ? 'neutral' : 'info'}>
          {practice ? 'Practice mode' : 'Live AI'}
        </StatusChip>
      </div>

      <div className="mt-5 max-w-2xl space-y-1.5">
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="text-balance text-3xl font-bold leading-[1.1] tracking-tight text-ink focus:outline-none sm:text-4xl"
        >
          Welcome to the clinic.
        </h1>
        <p className="text-lg leading-snug text-ink-secondary">
          How would you like to check in?
        </p>
      </div>

      {directError && (
        <Alert tone="error" live="alert" title="Request not sent" className="mt-4">
          {directError}
        </Alert>
      )}

      <div className="mt-5 rounded-2xl border border-line bg-surface p-4 sm:p-5">
        <label className="flex min-h-12 cursor-pointer items-start gap-3">
          <input
            ref={consentRef}
            type="checkbox"
            checked={consent}
            onChange={(event) => onConsentChange(event.target.checked)}
            aria-invalid={consentError ? true : undefined}
            aria-describedby={consentError ? 'consent-error' : undefined}
            className="mt-0.5 h-6 w-6 shrink-0 cursor-pointer"
          />
          <span className="text-[16px] font-medium leading-snug text-ink">
            This is a practice demo. Use made-up details only.
            <span className="mt-0.5 block text-sm font-normal text-ink-muted">
              Don’t use real medical or emergency information.
            </span>
          </span>
        </label>
        {consentError && (
          <div id="consent-error" className="mt-3">
            <Alert tone="error" live="alert">
              {consentError}
            </Alert>
          </div>
        )}
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <button
          type="button"
          onClick={onStartVideo}
          disabled={directBusy}
          className={cn(
            OPTION_BASE,
            'min-h-28 border-2 border-primary bg-primary text-white hover:bg-primary-hover disabled:border-line disabled:bg-sage disabled:text-ink-secondary sm:min-h-32',
          )}
        >
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-white/15">
            <VideoIcon className="h-7 w-7" />
          </span>
          <span className="min-w-0">
            <span className="block text-xl font-bold leading-snug">Check in with ASL</span>
            <span className="mt-1 block text-sm leading-snug text-white/85">
              Record or upload a video
            </span>
          </span>
        </button>

        <button
          type="button"
          onClick={onRequestInterpreter}
          disabled={directBusy}
          className={cn(
            OPTION_BASE,
            'min-h-28 border-2 border-primary/40 bg-primary-soft text-ink hover:border-primary hover:bg-primary hover:text-white disabled:border-line disabled:bg-canvas disabled:text-ink-muted sm:min-h-32',
          )}
        >
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary group-hover:bg-white/15 group-hover:text-white group-disabled:bg-line group-disabled:text-ink-muted">
            {directBusy ? <Spinner className="h-7 w-7" /> : <HandIcon className="h-7 w-7" />}
          </span>
          <span className="min-w-0">
            <span className="block text-xl font-bold leading-snug">
              {directBusy ? 'Asking…' : 'Request an interpreter'}
            </span>
            <span className="mt-1 block text-sm leading-snug text-ink-secondary group-hover:text-white/85 group-disabled:text-ink-muted">
              Connect with reception
            </span>
          </span>
        </button>
      </div>

      <div className="mt-3">
        <Disclosure
          summary={
            <span>
              Appointment code (optional)
              {code.trim() && (
                <span className="ml-2 rounded-full bg-sage px-2 py-0.5 text-xs font-bold text-ink-secondary">
                  Added
                </span>
              )}
            </span>
          }
        >
          <Field
            htmlFor="appointment-code"
            label="Appointment code"
            hint="If you have one, add it so reception can find your booking. Use a made-up code."
          >
            <input
              id="appointment-code"
              type="text"
              value={code}
              onChange={(event) => onCodeChange(event.target.value)}
              maxLength={80}
              autoComplete="off"
              placeholder="For example: A1"
              className={inputClasses}
            />
          </Field>
        </Disclosure>
      </div>

      <footer className="mt-auto pt-5 sm:pt-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line pt-4">
          <Button
            variant="ghost"
            size="md"
            onClick={() => setAboutOpen(true)}
            icon={<ShieldIcon className="h-5 w-5" />}
          >
            About this demo
          </Button>
          <RouteLink
            to="/reception"
            className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold text-ink-secondary underline decoration-line-strong underline-offset-4 hover:text-primary"
          >
            Staff sign in
          </RouteLink>
        </div>
      </footer>

      <Dialog
        open={aboutOpen}
        onClose={() => setAboutOpen(false)}
        title="About this demo"
        footer={
          <Button variant="primary" data-autofocus onClick={() => setAboutOpen(false)}>
            Close
          </Button>
        }
      >
        <div className="space-y-3">
          <p>
            Signed Check-In turns a short ASL video into text so reception can read your request.
            You always check and can correct the text before it is sent.
          </p>
          {practice ? (
            <p>
              This demo is in practice mode. No AI translation service is used; the practice
              translation is a sample chosen with “Practice options”. Feedback stays in this demo.
            </p>
          ) : (
            <p>
              This demo uses an AI translation service. Translation can be wrong, so you review
              and confirm the text first. Feedback you send is shared with the translation service
              for the selected part of your video.
            </p>
          )}
          <p>
            A human ASL interpreter is available at any time from the button at the bottom of the
            screen. You don’t need to finish a video to ask for one.
          </p>
          <p>
            Use made-up details only. This is not for real medical or emergency needs. Uploaded
            videos are stored for up to {config.retention_days} days as configured for this demo.
          </p>
        </div>
      </Dialog>
    </main>
  );
}
