import type { Ticket } from '../../lib/api';
import { cn } from '../../lib/cn';
import { formatDateTime, relativeTime, shortRef } from '../../lib/format';
import { lastActivity, messagesOf } from '../../lib/ticketState';
import { Button } from '../ui/Button';
import { EmptyState, Skeleton } from '../ui/Feedback';
import { HistoryIcon, ListIcon, SearchIcon } from '../ui/icons';
import { OriginChip, StageChip } from './chips';

export type RequestFilter = 'all' | 'new' | 'interpreter' | 'in_progress';

export type FilterCounts = Record<RequestFilter, number>;

const FILTER_OPTIONS: Array<{ value: RequestFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'new', label: 'New' },
  { value: 'interpreter', label: 'Interpreter' },
  { value: 'in_progress', label: 'In progress' },
];

function previewText(ticket: Ticket): string {
  const messages = messagesOf(ticket);
  const last = messages[messages.length - 1];
  if (last) return last.text;
  if (ticket.mode === 'human') return 'Asked for a human interpreter.';
  return ticket.text;
}

function ListRowSkeleton() {
  return (
    <li className="space-y-2.5 border-b border-line p-4" aria-hidden="true">
      <div className="flex justify-between gap-3">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-4 w-16" />
      </div>
      <Skeleton className="h-3.5 w-28" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-4/5" />
      <div className="flex gap-2 pt-1">
        <Skeleton className="h-6 w-20 rounded-full" />
        <Skeleton className="h-6 w-24 rounded-full" />
      </div>
    </li>
  );
}

function RequestRow({
  ticket,
  selected,
  onSelect,
}: {
  ticket: Ticket;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const preview = previewText(ticket);
  return (
    <li className="border-b border-line last:border-b-0">
      <button
        type="button"
        onClick={() => onSelect(ticket.id)}
        aria-current={selected ? 'true' : undefined}
        className={cn(
          'block w-full border-l-4 px-4 py-3.5 text-left transition-colors',
          selected
            ? 'border-primary bg-primary-soft'
            : 'border-transparent bg-surface hover:bg-sage-soft focus-visible:bg-sage-soft',
        )}
      >
        <span className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 truncate text-[15px] font-bold text-ink">
            Anonymous visitor
          </span>
          <time
            dateTime={ticket.created}
            title={formatDateTime(ticket.created)}
            className="shrink-0 text-xs font-medium text-ink-muted"
          >
            {relativeTime(lastActivity(ticket))}
          </time>
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-muted">
          <span className="font-mono font-semibold tracking-wider text-ink-secondary">
            {shortRef(ticket.id)}
          </span>
          {ticket.code && (
            <>
              <span aria-hidden="true">·</span>
              <span className="truncate">Code {ticket.code}</span>
            </>
          )}
        </span>
        <span className="mt-1.5 line-clamp-2 block text-sm leading-snug text-ink-secondary">
          {preview}
        </span>
        <span className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <StageChip ticket={ticket} />
          <OriginChip ticket={ticket} />
        </span>
      </button>
    </li>
  );
}

/** Search, disjoint filter chips and the scrollable request list. */
export function RequestList({
  view,
  visibleTickets,
  counts,
  loading,
  selectedId,
  onSelect,
  search,
  onSearchChange,
  filter,
  onFilterChange,
  onClearFilters,
}: {
  view: 'requests' | 'history';
  visibleTickets: Ticket[];
  counts: FilterCounts;
  loading: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
  search: string;
  onSearchChange: (value: string) => void;
  filter: RequestFilter;
  onFilterChange: (filter: RequestFilter) => void;
  onClearFilters: () => void;
}) {
  const isHistory = view === 'history';
  const hasFilters = search.trim().length > 0 || (!isHistory && filter !== 'all');

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 space-y-3 border-b border-line bg-surface px-4 pb-3 pt-4">
        <div className="flex items-baseline justify-between gap-2">
          <h1 className="text-xl font-bold leading-tight text-ink">
            {isHistory ? 'History' : 'Requests'}
          </h1>
          <span className="text-sm font-medium text-ink-muted">
            {loading ? 'Loading…' : `${visibleTickets.length} shown`}
          </span>
        </div>

        <div className="relative">
          <label htmlFor="request-search" className="sr-only">
            Search requests
          </label>
          <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
          <input
            id="request-search"
            type="search"
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="Search code, reference or message"
            autoComplete="off"
            className="block min-h-11 w-full rounded-lg border border-line-strong bg-surface py-2 pl-10 pr-3 text-sm text-ink placeholder:text-ink-muted hover:border-ink-secondary focus:border-primary"
          />
        </div>

        {!isHistory && (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter requests">
            {FILTER_OPTIONS.map((option) => {
              const active = filter === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onFilterChange(option.value)}
                  className={cn(
                    'inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[13px] font-semibold transition-colors',
                    active
                      ? 'border-primary bg-primary text-white'
                      : 'border-line-strong/60 bg-surface text-ink-secondary hover:bg-sage-soft',
                  )}
                >
                  {option.label}
                  <span
                    className={cn(
                      'rounded-full px-1.5 py-0.5 text-xs font-bold leading-none',
                      active ? 'bg-white/20 text-white' : 'bg-sage text-ink-secondary',
                    )}
                  >
                    {counts[option.value]}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading ? (
          <ul aria-label="Loading requests" aria-busy="true">
            {[0, 1, 2, 3].map((item) => (
              <ListRowSkeleton key={item} />
            ))}
          </ul>
        ) : visibleTickets.length === 0 ? (
          <div className="p-4">
            {hasFilters ? (
              <EmptyState
                icon={<SearchIcon className="h-7 w-7" />}
                title="No matching requests"
                action={
                  <Button variant="secondary" size="md" onClick={onClearFilters}>
                    Clear search and filters
                  </Button>
                }
              >
                Try a different search, or clear the search and filters to see everything.
              </EmptyState>
            ) : isHistory ? (
              <EmptyState icon={<HistoryIcon className="h-7 w-7" />} title="No completed requests yet">
                Requests you mark as complete will appear here.
              </EmptyState>
            ) : (
              <EmptyState icon={<ListIcon className="h-7 w-7" />} title="No requests yet">
                New patient check-ins appear here automatically.
              </EmptyState>
            )}
          </div>
        ) : (
          <ul aria-label={isHistory ? 'Completed requests' : 'Requests'}>
            {visibleTickets.map((ticket) => (
              <RequestRow
                key={ticket.id}
                ticket={ticket}
                selected={selectedId === ticket.id}
                onSelect={onSelect}
              />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
