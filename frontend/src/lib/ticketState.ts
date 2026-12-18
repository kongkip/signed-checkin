import type { Stage, Ticket, TicketFeedback, TicketMessage } from './api';
import { parseDate } from './format';

const KNOWN_STAGES: Stage[] = [
  'awaiting',
  'in_review',
  'interpreter_requested',
  'interpreter_arranged',
  'interpreter_connected',
  'completed',
];

/**
 * Returns the explicit staff/patient-driven stage. Falls back to a cautious
 * derivation for responses from a backend that does not send `stage` yet.
 */
export function ticketStage(ticket: Ticket): Stage {
  if (ticket.stage && KNOWN_STAGES.includes(ticket.stage)) return ticket.stage;
  const messages = ticket.messages ?? [];
  if (ticket.mode === 'human' || messages.some((m) => m.source === 'escalation')) {
    return 'interpreter_requested';
  }
  if (messages.some((m) => m.sender === 'staff')) return 'in_review';
  if (messages.length > 0) return 'in_review';
  return 'awaiting';
}

export function isInterpreterStage(stage: Stage): boolean {
  return (
    stage === 'interpreter_requested' ||
    stage === 'interpreter_arranged' ||
    stage === 'interpreter_connected'
  );
}

export function interpreterRequested(ticket: Ticket): boolean {
  const messages = ticket.messages ?? [];
  return (
    isInterpreterStage(ticketStage(ticket)) ||
    ticket.mode === 'human' ||
    messages.some((message) => message.source === 'escalation')
  );
}

export function stageLabel(stage: Stage): string {
  switch (stage) {
    case 'awaiting':
      return 'New';
    case 'in_review':
      return 'In progress';
    case 'interpreter_requested':
      return 'Interpreter requested';
    case 'interpreter_arranged':
      return 'Interpreter arranged';
    case 'interpreter_connected':
      return 'Interpreter connected';
    case 'completed':
      return 'Completed';
  }
}

export type OriginInfo = {
  label: string;
  detail: string;
  tone: 'ai' | 'human' | 'practice';
};

export function originInfo(ticket: Ticket): OriginInfo {
  if (ticket.mode === 'human') {
    return {
      label: 'Direct request',
      detail: 'Human interpreter requested. No AI translation was shared.',
      tone: 'human',
    };
  }
  if (ticket.mode === 'mock') {
    return {
      label: 'Practice AI',
      detail: 'Simulated translation, confirmed by the patient before sending.',
      tone: 'practice',
    };
  }
  return {
    label: 'Live AI',
    detail: 'AI translation, reviewed and confirmed by the patient before sending.',
    tone: 'ai',
  };
}

export function messagesOf(ticket: Ticket): TicketMessage[] {
  return ticket.messages ?? [];
}

export function latestStaffMessage(ticket: Ticket): TicketMessage | null {
  const staff = messagesOf(ticket).filter((message) => message.sender === 'staff');
  return staff.length ? staff[staff.length - 1] : null;
}

export function lastActivity(ticket: Ticket): number {
  const messages = messagesOf(ticket);
  const times = [
    parseDate(ticket.created)?.getTime() ?? 0,
    ...messages.map((message) => parseDate(message.created_at)?.getTime() ?? 0),
  ];
  return Math.max(...times);
}

/** Requests the reception team should act on next. */
export function needsAttention(ticket: Ticket): boolean {
  const stage = ticketStage(ticket);
  if (stage === 'awaiting' || stage === 'interpreter_requested') return true;
  if (stage === 'in_review') {
    const messages = messagesOf(ticket);
    const last = messages[messages.length - 1];
    return last?.sender === 'patient';
  }
  return false;
}

const PRIORITY: Record<Stage, number> = {
  interpreter_requested: 0,
  awaiting: 1,
  in_review: 2,
  interpreter_arranged: 3,
  interpreter_connected: 4,
  completed: 5,
};

export function sortForReception(tickets: Ticket[], archived: boolean): Ticket[] {
  return [...tickets].sort((a, b) => {
    if (archived) {
      const aDone = parseDate(a.stage_updated_at ?? a.created)?.getTime() ?? 0;
      const bDone = parseDate(b.stage_updated_at ?? b.created)?.getTime() ?? 0;
      return bDone - aDone;
    }
    const priority = PRIORITY[ticketStage(a)] - PRIORITY[ticketStage(b)];
    if (priority !== 0) return priority;
    return lastActivity(b) - lastActivity(a);
  });
}

export function feedbackStatusLabel(item: TicketFeedback, audience: 'patient' | 'staff'): string {
  if (audience === 'patient') {
    if (item.sent_to_provider) return 'Sent to help improve translation';
    if (item.provider_status === 'failed') return 'Saved, but not sent';
    if (item.provider_status === 'local_only') return 'Saved for this request only';
    return 'Saved';
  }
  if (item.sent_to_provider) return 'Sent to Sign-Speak';
  if (item.provider_status === 'failed') return 'Saved locally; provider did not accept';
  if (item.provider_status === 'local_only') return 'Saved locally (mock mode)';
  return item.provider_status || 'Saved locally';
}
