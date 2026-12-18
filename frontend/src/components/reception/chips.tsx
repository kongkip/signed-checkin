import type { Ticket } from '../../lib/api';
import { originInfo, ticketStage } from '../../lib/ticketState';
import { StatusChip } from '../ui/Feedback';
import {
  CheckCircleIcon,
  CircleIcon,
  ClockIcon,
  HandIcon,
  SparklesIcon,
} from '../ui/icons';

export function StageChip({ ticket }: { ticket: Ticket }) {
  const stage = ticketStage(ticket);
  switch (stage) {
    case 'awaiting':
      return (
        <StatusChip tone="info" icon={<CircleIcon className="h-3.5 w-3.5" />}>
          New
        </StatusChip>
      );
    case 'in_review':
      return (
        <StatusChip tone="neutral" icon={<ClockIcon className="h-3.5 w-3.5" />}>
          In progress
        </StatusChip>
      );
    case 'interpreter_requested':
      return (
        <StatusChip tone="warning" icon={<HandIcon className="h-3.5 w-3.5" />}>
          Interpreter requested
        </StatusChip>
      );
    case 'interpreter_arranged':
      return (
        <StatusChip tone="warning" icon={<HandIcon className="h-3.5 w-3.5" />}>
          Interpreter arranged
        </StatusChip>
      );
    case 'interpreter_connected':
      return (
        <StatusChip tone="success" icon={<HandIcon className="h-3.5 w-3.5" />}>
          Interpreter connected
        </StatusChip>
      );
    case 'completed':
      return (
        <StatusChip tone="success" icon={<CheckCircleIcon className="h-3.5 w-3.5" />}>
          Completed
        </StatusChip>
      );
  }
}

export function OriginChip({ ticket }: { ticket: Ticket }) {
  const info = originInfo(ticket);
  const tone = info.tone === 'human' ? 'warning' : info.tone === 'ai' ? 'info' : 'neutral';
  const icon =
    info.tone === 'human' ? (
      <HandIcon className="h-3.5 w-3.5" />
    ) : (
      <SparklesIcon className="h-3.5 w-3.5" />
    );
  return (
    <StatusChip tone={tone} icon={icon}>
      {info.label}
    </StatusChip>
  );
}
