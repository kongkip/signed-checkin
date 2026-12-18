import { useEffect, useState } from 'react';
import { isAbortError, type Ticket } from '../../lib/api';
import { formatTime } from '../../lib/format';
import { latestStaffMessage, ticketStage } from '../../lib/ticketState';
import { Button } from '../ui/Button';
import { Spinner } from '../ui/Feedback';
import { MessageIcon, SparklesIcon } from '../ui/icons';

type AvatarLoadState =
  | { status: 'loading' }
  | { status: 'ready'; url: string }
  | { status: 'error' };

function AvatarVideo({
  videoUrl,
  caption,
  token,
  refreshKey,
}: {
  videoUrl: string;
  caption: string;
  token: string;
  refreshKey: string;
}) {
  const [attempt, setAttempt] = useState(0);
  const [loadState, setLoadState] = useState<AvatarLoadState>({ status: 'loading' });

  useEffect(() => {
    let active = true;
    let objectUrl = '';
    const controller = new AbortController();
    setLoadState({ status: 'loading' });
    fetch(videoUrl, {
      headers: token ? { 'X-Patient-Token': token } : undefined,
      credentials: 'same-origin',
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error('Avatar video unavailable');
        const blob = await response.blob();
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setLoadState({ status: 'ready', url: objectUrl });
      })
      .catch((caught) => {
        if (!active || isAbortError(caught)) return;
        setLoadState({ status: 'error' });
      });
    return () => {
      active = false;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [videoUrl, token, refreshKey, attempt]);

  return (
    <div className="space-y-2.5 border-t border-line pt-4">
      {loadState.status === 'loading' && (
        <p className="flex items-center gap-2 text-sm text-ink-secondary">
          <Spinner className="h-4 w-4 text-primary" />
          Loading ASL video…
        </p>
      )}
      {loadState.status === 'error' && (
        <div className="space-y-2 rounded-xl border border-line bg-canvas p-3.5">
          <p className="text-sm leading-relaxed text-ink-secondary">
            The ASL video isn’t available right now. The written update above is shown instead.
          </p>
          <Button variant="secondary" size="md" onClick={() => setAttempt((value) => value + 1)}>
            Try loading again
          </Button>
        </div>
      )}
      {loadState.status === 'ready' && (
        <figure className="space-y-2">
          <video
            key={loadState.url}
            src={loadState.url}
            controls
            playsInline
            preload="metadata"
            aria-label={`Signing avatar video: ${caption}`}
            className="mx-auto block h-auto max-h-[min(60dvh,34rem)] w-full max-w-2xl rounded-2xl border border-line bg-black"
          >
            Your browser can’t play this video. The written update above has the same message.
          </video>
          <figcaption className="space-y-1.5">
            <p className="flex items-center gap-2 text-sm font-semibold text-ink-secondary">
              <SparklesIcon className="h-4 w-4 shrink-0 text-primary" />
              Signing avatar video · AI-generated
            </p>
            <p className="text-sm leading-relaxed text-ink-muted">
              AI-generated signing may differ from the written update. The written update above is
              the exact message.
            </p>
          </figcaption>
        </figure>
      )}
      {loadState.status !== 'ready' && (
        <p className="flex items-center gap-2 text-sm font-semibold text-ink-secondary">
          <SparklesIcon className="h-4 w-4 shrink-0 text-primary" />
          Signing avatar video · AI-generated
        </p>
      )}
    </div>
  );
}

/** Latest staff update hero, including the optional on-demand signed avatar video. */
export function ReceptionUpdate({
  ticket,
  patientToken,
  sessionExpired,
}: {
  ticket: Ticket;
  patientToken: string;
  sessionExpired: boolean;
}) {
  const staffMessage = latestStaffMessage(ticket);
  const avatar = ticket.avatar;
  const avatarStatus = avatar?.status ?? 'none';
  const showReadyVideo =
    !!staffMessage && avatarStatus === 'ready' && !!avatar.video_url && !sessionExpired;
  const refreshKey = [
    staffMessage?.id ?? '',
    avatarStatus,
    avatar.video_url ?? '',
    avatar.generated_at ?? '',
  ].join('|');

  return (
    <section
      aria-labelledby="latest-update-heading"
      className="rounded-2xl border border-line bg-surface p-5 shadow-sm sm:p-6"
    >
      <p className="text-xs font-bold uppercase tracking-wider text-ink-muted">Latest update</p>
      {staffMessage ? (
        <>
          <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h2 id="latest-update-heading" className="text-xl font-bold leading-snug text-ink">
              From reception
            </h2>
            <time
              dateTime={staffMessage.created_at}
              className="text-sm font-medium text-ink-muted"
            >
              {formatTime(staffMessage.created_at)}
            </time>
          </div>
          <p className="mt-3 whitespace-pre-line text-[22px] font-semibold leading-snug text-ink sm:text-2xl">
            {staffMessage.text}
          </p>

          {!sessionExpired && (avatarStatus === 'pending' || avatarStatus === 'ready') && (
            <div className="mt-4">
              {avatarStatus === 'pending' && (
                <p className="flex items-start gap-2.5 border-t border-line pt-4 text-sm leading-relaxed text-ink-secondary">
                  <Spinner className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                  <span>The ASL video is being made. The written update above is shown now.</span>
                </p>
              )}
              {avatarStatus === 'ready' && avatar.video_url && (
                <AvatarVideo
                  videoUrl={avatar.video_url}
                  caption={avatar.caption || staffMessage.text}
                  token={patientToken}
                  refreshKey={refreshKey}
                />
              )}
            </div>
          )}
          {!sessionExpired && avatarStatus === 'failed' && (
            <p className="mt-4 border-t border-line pt-4 text-sm leading-relaxed text-ink-secondary">
              The ASL video isn’t available right now. The written update above is shown instead.
            </p>
          )}
        </>
      ) : ticketStage(ticket) === 'completed' ? (
        <>
          <h2 id="latest-update-heading" className="mt-1.5 text-xl font-bold leading-snug text-ink">
            Request complete
          </h2>
          <div className="mt-3 flex items-start gap-3 rounded-xl border border-line bg-canvas p-4">
            <MessageIcon className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
            <p className="text-[15px] leading-relaxed text-ink-secondary">
              Reception marked this request as complete without sending a written update.
            </p>
          </div>
        </>
      ) : (
        <>
          <h2 id="latest-update-heading" className="mt-1.5 text-xl font-bold leading-snug text-ink">
            Waiting for reception
          </h2>
          <div className="mt-3 flex items-start gap-3 rounded-xl border border-line bg-canvas p-4">
            <MessageIcon className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
            <p className="text-[15px] leading-relaxed text-ink-secondary">
              Reception has your request. Their reply will appear here, and this page updates on
              its own.
            </p>
          </div>
        </>
      )}
    </section>
  );
}
