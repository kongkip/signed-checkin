import type { Stage, Ticket } from '../../lib/api';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/Feedback';
import { HistoryIcon } from '../ui/icons';
import { DetailEmpty, DetailSkeleton, RequestDetail } from './RequestDetail';

/** Right-hand pane for the History view: read-only detail with a reopen action. */
export function HistoryView({
  loading,
  ticket,
  linkedId,
  onClearLink,
  onBack,
  onStage,
  onReply,
  avatarMode,
}: {
  loading: boolean;
  ticket: Ticket | null;
  linkedId: string | null;
  onClearLink: () => void;
  onBack: () => void;
  onStage: (ticketId: string, stage: Stage) => Promise<void>;
  onReply: (ticketId: string, reply: string) => Promise<void>;
  avatarMode: 'mock' | 'live';
}) {
  if (loading) return <DetailSkeleton />;
  if (!ticket) {
    if (linkedId) {
      return (
        <div className="p-5 sm:p-6 lg:p-8">
          <EmptyState
            icon={<HistoryIcon className="h-7 w-7" />}
            title="Request not found"
            action={
              <Button variant="secondary" size="md" onClick={onClearLink}>
                Show completed requests
              </Button>
            }
          >
            This request isn’t in the loaded history. It may have been removed, or the link may be
            out of date.
          </EmptyState>
        </div>
      );
    }
    return (
      <DetailEmpty title="Select a completed request">
        Choose a completed request from the list to see what was sent and how it was handled.
      </DetailEmpty>
    );
  }
  return (
    <RequestDetail
      ticket={ticket}
      onBack={onBack}
      backLabel="Back to history"
      onStage={onStage}
      onReply={onReply}
      avatarMode={avatarMode}
    />
  );
}
