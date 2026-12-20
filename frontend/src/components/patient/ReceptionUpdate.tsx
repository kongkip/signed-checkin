import type { ReactNode, RefObject } from 'react';
import type { Ticket, TicketMessage } from '../../lib/api';
import { cn } from '../../lib/cn';
import { formatTime } from '../../lib/format';
import { latestStaffMessage, ticketStage } from '../../lib/ticketState';
import { useASL } from '../asl/ASLProvider';
import { ASLTrigger } from '../asl/ASLTrigger';
import { Spinner } from '../ui/Feedback';
import {
  CheckCircleIcon,
  HandIcon,
  MessageIcon,
} from '../ui/icons';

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
  const { preference } = useASL();
  const signedFirst = preference === 'asl-first';
  const signedInline = preference === 'bilingual';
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
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <h3 className="text-[15px] font-bold leading-snug text-success-ink">
                    Request complete
                  </h3>
                  <ASLTrigger
                    contentIds={['status.request_complete', 'status.complete_no_message']}
                    sectionTitle="Request complete"
                    contextLabel="Request complete without a written update"
                    tooltipSide="bottom"
                  />
                </div>
                <p className="mt-0.5 text-sm leading-relaxed text-ink-secondary">
                  Reception marked this request as complete without sending a written update.
                </p>
              </div>
            </div>
          ) : (
            <div className="flex items-start gap-3 rounded-xl border border-line bg-canvas p-3.5">
              <MessageIcon className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
              <div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <h3 className="text-[15px] font-bold leading-snug text-ink">
                    Waiting for reception
                  </h3>
                  <ASLTrigger
                    contentIds={['status.waiting_reception', 'status.waiting_detail']}
                    sectionTitle="Waiting for reception"
                    contextLabel="Waiting for reception update"
                    tooltipSide="bottom"
                  />
                </div>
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
                    <div className="flex max-w-xl items-start gap-2.5 rounded-2xl border border-amber/40 bg-amber-soft/70 px-3.5 py-2.5 text-sm text-ink-secondary">
                      <HandIcon
                        className="mt-0.5 h-4 w-4 shrink-0 text-amber-ink"
                        aria-hidden="true"
                      />
                      <div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <p className="font-semibold text-ink">Interpreter request</p>
                          <ASLTrigger
                            contentIds={['interpreter.request_title', 'interpreter.requested_detail']}
                            sectionTitle="Interpreter request"
                            contextLabel="Human interpreter request"
                            tooltipSide="bottom"
                          />
                        </div>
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

              const signedReply = showReadyVideo ? (
                <ASLTrigger
                  key={refreshKey}
                  requestSource={async () => ({
                    url: avatar.video_url!,
                    patientToken,
                    refreshKey,
                    caption: avatar.caption || message.text,
                    label: `ASL video reply: ${avatar.caption || message.text}`,
                    title: 'Signed reception reply',
                    badge: 'AI-generated · Unreviewed',
                    badgeTone: 'info',
                  })}
                  sectionTitle="Signed reception reply"
                  contextLabel="Signed reception reply"
                />
              ) : null;
              const signedReplyBlock = signedReply ? (
                <div
                  data-signed-reply="true"
                  className={cn(
                    'mt-2 flex flex-wrap items-center gap-2',
                    !signedFirst && 'justify-end',
                  )}
                >
                  {signedReply}
                </div>
              ) : null;
              const signedReplyInline = signedInline ? signedReply : null;

              return (
                <li key={message.id} className="flex justify-start">
                  <div
                    className={cn(
                      'w-full max-w-2xl rounded-2xl border px-3.5 py-3 sm:px-4',
                      interpreterUpdate
                        ? 'border-amber/40 bg-amber-soft/70'
                        : 'border-primary/25 bg-primary-soft/60',
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <p className="flex items-center gap-2 text-sm font-bold leading-snug text-ink">
                          <span
                            className={cn(
                              'flex h-7 w-7 shrink-0 items-center justify-center rounded-full',
                              interpreterUpdate
                                ? 'bg-amber text-white'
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
                        {signedReplyInline}
                      </div>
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
                    {signedFirst && signedReplyBlock}
                    <p
                      className={cn(
                        'mt-2 whitespace-pre-line break-words font-medium leading-relaxed text-ink',
                        signedFirst ? 'text-[15px]' : 'text-[16px]',
                      )}
                    >
                      {message.text}
                    </p>
                    {!signedFirst && !signedInline && signedReplyBlock}

                    {isLatestStaff && avatarStatus === 'pending' && !sessionExpired && (
                      <p className="mt-3 flex items-start gap-2 border-t border-line pt-3 text-sm leading-relaxed text-ink-secondary">
                        <Spinner className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                        <span>
                          The ASL video reply is being made. The written reply above is shown now.
                        </span>
                      </p>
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
