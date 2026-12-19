import { useEffect, useState, type ReactNode, type RefObject } from 'react';
import { isAbortError, type Ticket, type TicketMessage } from '../../lib/api';
import { cn } from '../../lib/cn';
import { formatTime } from '../../lib/format';
import { latestStaffMessage, ticketStage } from '../../lib/ticketState';
import { Button } from '../ui/Button';
import { Spinner } from '../ui/Feedback';
import {
  CheckCircleIcon,
  HandIcon,
  MessageIcon,
  SparklesIcon,
  VideoIcon,
} from '../ui/icons';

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
    <div className="mt-3 rounded-xl border border-line bg-surface p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-bold leading-snug text-ink">
          <span
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-white"
            aria-hidden="true"
          >
            <VideoIcon className="h-4 w-4" />
          </span>
          ASL video reply
        </p>
        <span className="inline-flex items-center gap-1 rounded-full border border-primary/25 bg-primary-soft px-2 py-0.5 text-xs font-semibold text-primary">
          <SparklesIcon className="h-3.5 w-3.5" aria-hidden="true" />
          AI-generated signing
        </span>
      </div>

      {loadState.status === 'loading' && (
        <p
          role="status"
          className="mt-2.5 flex min-h-20 items-center justify-center gap-2 rounded-xl border border-line bg-canvas px-3 py-4 text-sm font-medium text-ink-secondary"
        >
          <Spinner className="h-4 w-4 text-primary" />
          Loading ASL video reply…
        </p>
      )}

      {loadState.status === 'error' && (
        <div className="mt-2.5 space-y-2 rounded-xl border border-line bg-canvas p-3.5">
          <p className="text-sm leading-relaxed text-ink-secondary">
            The ASL video reply isn’t available right now. The written reply above is shown
            instead.
          </p>
          <Button variant="secondary" size="md" onClick={() => setAttempt((value) => value + 1)}>
            Try loading again
          </Button>
        </div>
      )}

      {loadState.status === 'ready' && (
        <figure className="mt-2.5 space-y-2">
          <video
            key={loadState.url}
            src={loadState.url}
            controls
            playsInline
            preload="metadata"
            aria-label={`ASL video reply: ${caption}`}
            className="block max-h-[min(55dvh,30rem)] w-full rounded-xl border border-line bg-black object-contain"
          >
            Your browser can’t play this video. The written reply above is the same message.
          </video>
          <figcaption className="text-xs leading-relaxed text-ink-muted">
            AI-generated signing may differ from the written reply. The written reply above is the
            exact message.
          </figcaption>
        </figure>
      )}
    </div>
  );
}

function isInterpreterUpdate(message: TicketMessage): boolean {
  return message.sender === 'staff' && /interpreter/i.test(message.text);
}

function messageSourceLabel(source: TicketMessage['source']): string {
  switch (source) {
    case 'typed':
      return 'Typed';
    case 'asl':
      return 'ASL video';
    case 'escalation':
      return 'Interpreter request';
    case 'staff_reply':
      return 'Reception reply';
  }
}

/** Unified chronological conversation panel with the latest reply and optional ASL video. */
export function ReceptionUpdate({
  ticket,
  patientToken,
  sessionExpired,
  feedRef,
  onFeedScroll,
  footer,
}: {
  ticket: Ticket;
  patientToken: string;
  sessionExpired: boolean;
  feedRef?: RefObject<HTMLDivElement | null>;
  onFeedScroll?: () => void;
  footer?: ReactNode;
}) {
  const staffMessage = latestStaffMessage(ticket);
  const avatar = ticket.avatar;
  const avatarStatus = avatar?.status ?? 'none';
  const stage = ticketStage(ticket);
  const refreshKey = [
    staffMessage?.id ?? '',
    avatarStatus,
    avatar.video_url ?? '',
    avatar.generated_at ?? '',
  ].join('|');
  const messages = [...(ticket.messages ?? [])].sort((a, b) => {
    const aTime = new Date(a.created_at).getTime();
    const bTime = new Date(b.created_at).getTime();
    return (Number.isNaN(aTime) ? 0 : aTime) - (Number.isNaN(bTime) ? 0 : bTime);
  });

  return (
    <section
      aria-labelledby="conversation-heading"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-sm"
    >
      <div className="shrink-0 border-b border-line px-4 py-3 sm:px-5">
        <h2 id="conversation-heading" className="text-base font-bold leading-snug text-ink sm:text-lg">
          Updates and conversation
        </h2>
        <p className="text-xs leading-snug text-ink-muted">
          Updates automatically as reception replies.
        </p>
      </div>

      <div
        ref={feedRef}
        onScroll={onFeedScroll}
        className="scrollbar-none min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-4 sm:p-5"
      >
        {messages.length === 0 ? (
          stage === 'completed' ? (
            <div className="flex items-start gap-3 rounded-xl border border-success/30 bg-success-soft p-3.5">
              <CheckCircleIcon
                className="mt-0.5 h-5 w-5 shrink-0 text-success"
                aria-hidden="true"
              />
              <div>
                <h3 className="text-[15px] font-bold leading-snug text-success-ink">
                  Request complete
                </h3>
                <p className="mt-0.5 text-sm leading-relaxed text-ink-secondary">
                  Reception marked this request as complete without sending a written update.
                </p>
              </div>
            </div>
          ) : (
            <div className="flex items-start gap-3 rounded-xl border border-line bg-canvas p-3.5">
              <MessageIcon className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
              <div>
                <h3 className="text-[15px] font-bold leading-snug text-ink">
                  Waiting for reception
                </h3>
                <p className="mt-0.5 text-sm leading-relaxed text-ink-secondary">
                  Reception has your request. Their reply will appear here automatically.
                </p>
              </div>
            </div>
          )
        ) : (
          <ol className="space-y-3">
            {messages.map((message) => {
              if (message.source === 'escalation') {
                return (
                  <li key={message.id} className="flex justify-center">
                    <div className="flex max-w-xl items-start gap-2.5 rounded-2xl border border-primary/20 bg-sage-soft px-3.5 py-2.5 text-sm text-ink-secondary">
                      <HandIcon
                        className="mt-0.5 h-4 w-4 shrink-0 text-primary"
                        aria-hidden="true"
                      />
                      <div>
                        <p className="font-semibold text-ink">Interpreter request</p>
                        <p className="mt-0.5">You asked for a human ASL interpreter.</p>
                        <time
                          dateTime={message.created_at}
                          className="mt-1 block text-xs text-ink-muted"
                        >
                          {formatTime(message.created_at)}
                        </time>
                      </div>
                    </div>
                  </li>
                );
              }

              if (message.sender === 'patient') {
                return (
                  <li key={message.id} className="flex justify-end">
                    <div className="max-w-[92%] rounded-2xl border border-primary/25 bg-primary-soft px-3.5 py-2.5 sm:max-w-[85%]">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-semibold text-ink-secondary">
                        <span>You</span>
                        <span aria-hidden="true">·</span>
                        <span>{messageSourceLabel(message.source)}</span>
                        <span aria-hidden="true">·</span>
                        <time dateTime={message.created_at}>
                          {formatTime(message.created_at)}
                        </time>
                      </div>
                      <p className="mt-1 whitespace-pre-line break-words text-[15px] leading-relaxed text-ink">
                        {message.text}
                      </p>
                    </div>
                  </li>
                );
              }

              const interpreterUpdate = isInterpreterUpdate(message);
              const isLatestStaff = message.id === staffMessage?.id;
              const showPendingAvatar =
                isLatestStaff &&
                !sessionExpired &&
                (avatarStatus === 'pending' || avatarStatus === 'ready');
              const showReadyVideo =
                showPendingAvatar && avatarStatus === 'ready' && !!avatar.video_url;
              const showFailedAvatar =
                isLatestStaff && !sessionExpired && avatarStatus === 'failed';

              return (
                <li key={message.id} className="flex justify-start">
                  <div
                    className={cn(
                      'w-full max-w-2xl rounded-2xl border px-3.5 py-3 sm:px-4',
                      interpreterUpdate
                        ? 'border-line bg-sage-soft'
                        : 'border-primary/25 bg-primary-soft/60',
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="flex items-center gap-2 text-sm font-bold leading-snug text-ink">
                        <span
                          className={cn(
                            'flex h-7 w-7 shrink-0 items-center justify-center rounded-full',
                            interpreterUpdate
                              ? 'bg-primary text-white'
                              : 'bg-primary-soft text-primary',
                          )}
                          aria-hidden="true"
                        >
                          {interpreterUpdate ? (
                            <HandIcon className="h-4 w-4" />
                          ) : (
                            <MessageIcon className="h-4 w-4" />
                          )}
                        </span>
                        {interpreterUpdate ? 'Interpreter availability' : 'Reception reply'}
                      </p>
                      <div className="flex items-center gap-2">
                        {isLatestStaff && (
                          <span className="rounded-full border border-line bg-surface px-2 py-0.5 text-xs font-semibold text-ink-secondary">
                            Latest update
                          </span>
                        )}
                        <time
                          dateTime={message.created_at}
                          className="text-xs font-medium text-ink-muted"
                        >
                          {formatTime(message.created_at)}
                        </time>
                      </div>
                    </div>
                    <p className="mt-2 whitespace-pre-line break-words text-[16px] font-medium leading-relaxed text-ink">
                      {message.text}
                    </p>

                    {isLatestStaff && avatarStatus === 'pending' && !sessionExpired && (
                      <p className="mt-3 flex items-start gap-2 border-t border-line pt-3 text-sm leading-relaxed text-ink-secondary">
                        <Spinner className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                        <span>
                          The ASL video reply is being made. The written reply above is shown now.
                        </span>
                      </p>
                    )}
                    {showReadyVideo && (
                      <AvatarVideo
                        videoUrl={avatar.video_url!}
                        caption={avatar.caption || message.text}
                        token={patientToken}
                        refreshKey={refreshKey}
                      />
                    )}
                    {showFailedAvatar && (
                      <p className="mt-3 border-t border-line pt-3 text-sm leading-relaxed text-ink-secondary">
                        The ASL video reply isn’t available right now. The written reply above is
                        shown instead.
                      </p>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>

      {footer && (
        <div className="shrink-0 border-t border-line bg-surface p-3 sm:px-4 sm:py-3.5">
          {footer}
        </div>
      )}
    </section>
  );
}
