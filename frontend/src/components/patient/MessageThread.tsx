import type { Ticket, TicketMessage } from '../../lib/api';
import { cn } from '../../lib/cn';
import { formatTime } from '../../lib/format';

function sourceLabel(source: TicketMessage['source']): string {
  switch (source) {
    case 'typed':
      return 'Typed';
    case 'asl':
      return 'ASL video';
    case 'escalation':
      return 'Interpreter request';
    case 'staff_reply':
      return 'Update';
  }
}

export function MessageThread({ ticket }: { ticket: Ticket }) {
  const messages = ticket.messages ?? [];
  return (
    <section
      aria-labelledby="thread-heading"
      className="rounded-2xl border border-line bg-surface p-5 sm:p-6"
    >
      <h2 id="thread-heading" className="text-lg font-bold leading-snug text-ink">
        Conversation
      </h2>
      {messages.length === 0 ? (
        <p className="mt-2 text-[15px] leading-relaxed text-ink-secondary">
          No messages yet. Reception’s updates and your replies will appear here.
        </p>
      ) : (
        <ol className="mt-4 space-y-4">
          {messages.map((message) => {
            const fromStaff = message.sender === 'staff';
            const body =
              message.source === 'escalation' ? 'You asked for a human ASL interpreter.' : message.text;
            return (
              <li key={message.id} className={cn('flex', fromStaff ? 'justify-start' : 'justify-end')}>
                <div
                  className={cn(
                    'max-w-[92%] rounded-2xl border px-4 py-3 sm:max-w-[85%]',
                    fromStaff
                      ? 'border-line bg-sage-soft text-ink'
                      : 'border-primary/20 bg-primary-soft text-ink',
                  )}
                >
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-semibold text-ink-secondary">
                    <span>{fromStaff ? 'Reception' : 'You'}</span>
                    <span aria-hidden="true">·</span>
                    <span>{sourceLabel(message.source)}</span>
                    <span aria-hidden="true">·</span>
                    <time dateTime={message.created_at}>{formatTime(message.created_at)}</time>
                  </div>
                  <p className="mt-1.5 whitespace-pre-line text-[16px] leading-relaxed text-ink">
                    {body}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
