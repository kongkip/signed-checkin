import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, errorStatus, type Stage, type Ticket } from '../../lib/api';
import { cn } from '../../lib/cn';
import { shortRef } from '../../lib/format';
import { navigate, receptionUrl, useRoute } from '../../lib/routes';
import {
  isInterpreterStage,
  needsAttention,
  sortForReception,
  ticketStage,
} from '../../lib/ticketState';
import { useAnnouncer } from '../../hooks/useAnnouncer';
import { useAppConfig } from '../../hooks/useAppConfig';
import { useQueuePolling } from '../../hooks/usePolling';
import { useMediaQuery } from '../../hooks/useUi';
import { Brand } from '../ui/Brand';
import { Button } from '../ui/Button';
import { Announcer } from '../ui/Feedback';
import { LogOutIcon } from '../ui/icons';
import { HistoryView } from './HistoryView';
import { RequestDetail, DetailEmpty, DetailSkeleton } from './RequestDetail';
import {
  RequestList,
  type FilterCounts,
  type RequestFilter,
} from './RequestList';
import { Sidebar } from './Sidebar';

type View = 'requests' | 'history';

function matchesQuery(ticket: Ticket, query: string): boolean {
  const haystack = [
    ticket.code,
    shortRef(ticket.id),
    ticket.text,
    ticket.reply,
    ...(ticket.messages ?? []).map((message) => message.text),
  ]
    .join(' ')
    .toLowerCase();
  return haystack.includes(query);
}

/** Signed-in reception workspace: sidebar, request list and detail pane. */
export function ReceptionWorkspace({
  username,
  onSignOut,
  onAuthExpired,
}: {
  username: string;
  onSignOut: () => void;
  onAuthExpired: () => void;
}) {
  const { config } = useAppConfig();
  const route = useRoute();
  const view: View = route.query.get('view') === 'history' ? 'history' : 'requests';
  const linkedId = route.query.get('ticket');
  const isDesktop = useMediaQuery('(min-width: 1024px)');

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<RequestFilter>('all');
  const { announcement, announce } = useAnnouncer();

  const handleNewTickets = useCallback(
    (fresh: Ticket[]) => {
      announce(
        fresh.length === 1
          ? 'New request received. 1 new request is waiting in the queue.'
          : `New requests received. ${fresh.length} new requests are waiting in the queue.`,
      );
    },
    [announce],
  );

  const { queue, loaded, error, refresh, replaceTicket } = useQueuePolling({
    enabled: true,
    onNewTickets: handleNewTickets,
    onAuthError: onAuthExpired,
  });

  const active = useMemo(
    () => queue.filter((ticket) => ticketStage(ticket) !== 'completed'),
    [queue],
  );
  const archived = useMemo(
    () => queue.filter((ticket) => ticketStage(ticket) === 'completed'),
    [queue],
  );
  const counts: FilterCounts = useMemo(
    () => ({
      all: active.length,
      new: active.filter((ticket) => ticketStage(ticket) === 'awaiting').length,
      interpreter: active.filter((ticket) => isInterpreterStage(ticketStage(ticket))).length,
      in_progress: active.filter((ticket) => ticketStage(ticket) === 'in_review').length,
    }),
    [active],
  );
  const attentionCount = useMemo(
    () => active.filter((ticket) => needsAttention(ticket)).length,
    [active],
  );

  useEffect(() => {
    document.title =
      attentionCount > 0
        ? `(${attentionCount}) Reception · Signed Check-In`
        : 'Reception · Signed Check-In';
  }, [attentionCount]);

  useEffect(() => {
    return () => {
      document.title = 'Signed Check-In';
    };
  }, []);

  const visibleTickets = useMemo(() => {
    const base = view === 'history' ? archived : active;
    let result = base;
    if (view === 'requests' && filter !== 'all') {
      result = base.filter((ticket) => {
        const stage = ticketStage(ticket);
        if (filter === 'new') return stage === 'awaiting';
        if (filter === 'interpreter') return isInterpreterStage(stage);
        return stage === 'in_review';
      });
    }
    const query = search.trim().toLowerCase();
    if (query) result = result.filter((ticket) => matchesQuery(ticket, query));
    return sortForReception(result, view === 'history');
  }, [view, active, archived, filter, search]);

  const linkedTicket = useMemo(() => {
    if (!linkedId) return null;
    const found = queue.find((ticket) => ticket.id === linkedId) ?? null;
    if (!found) return null;
    if (view === 'history' && ticketStage(found) !== 'completed') return null;
    return found;
  }, [linkedId, queue, view]);

  const linkedMissing = loaded && !!linkedId && linkedTicket === null;
  const autoTicket = isDesktop && !linkedId ? visibleTickets[0] ?? null : null;
  const displayedTicket = linkedMissing ? null : linkedTicket ?? autoTicket;
  const selectedId = displayedTicket?.id ?? null;

  const selectTicket = useCallback(
    (id: string) => {
      navigate(receptionUrl({ view: view === 'history' ? 'history' : null, ticket: id }));
    },
    [view],
  );
  const clearTicketLink = useCallback(() => {
    navigate(receptionUrl({ view: view === 'history' ? 'history' : null, ticket: null }));
  }, [view]);
  const changeView = useCallback((next: View) => {
    navigate(receptionUrl({ view: next === 'history' ? 'history' : null }));
  }, []);
  const clearFilters = useCallback(() => {
    setSearch('');
    setFilter('all');
  }, []);

  const patchTicket = useCallback(
    async (id: string, body: { stage: Stage } | { reply: string }): Promise<void> => {
      try {
        const fresh = await api<Ticket>(`queue/${id}/`, { method: 'PATCH', body });
        replaceTicket(fresh);
      } catch (caught) {
        if (errorStatus(caught) === 403) onAuthExpired();
        throw caught;
      }
    },
    [replaceTicket, onAuthExpired],
  );

  const updateStage = useCallback(
    async (id: string, stage: Stage) => {
      await patchTicket(id, { stage });
      if (view === 'history' && stage === 'in_review') {
        // A reopened request is active again; follow it to the Requests view.
        navigate(receptionUrl({ ticket: id }));
      } else if (view === 'requests' && stage === 'completed') {
        // Completed requests move to History; return to the list / next request.
        navigate(receptionUrl({}));
      }
    },
    [patchTicket, view],
  );

  const sendReply = useCallback(
    async (id: string, reply: string) => {
      await patchTicket(id, { reply });
    },
    [patchTicket],
  );

  let detailContent;
  if (!loaded) {
    detailContent = <DetailSkeleton />;
  } else if (view === 'history') {
    detailContent = (
      <HistoryView
        loading={false}
        ticket={displayedTicket}
        linkedId={linkedMissing ? linkedId : null}
        onClearLink={clearTicketLink}
        onBack={clearTicketLink}
        onStage={updateStage}
        onReply={sendReply}
        avatarMode={config.avatar_mode}
      />
    );
  } else if (displayedTicket) {
    detailContent = (
      <RequestDetail
        ticket={displayedTicket}
        onBack={clearTicketLink}
        onStage={updateStage}
        onReply={sendReply}
        avatarMode={config.avatar_mode}
      />
    );
  } else if (linkedMissing) {
    detailContent = (
      <DetailEmpty
        title="Request not found"
        action={
          <Button variant="secondary" size="md" onClick={clearTicketLink}>
            Show all requests
          </Button>
        }
      >
        This request isn’t in the current queue. It may have been completed or removed.
      </DetailEmpty>
    );
  } else {
    detailContent = <DetailEmpty />;
  }

  return (
    <div className="fixed inset-0 flex overflow-hidden bg-canvas">
      <Announcer announcement={announcement} />
      <Sidebar
        view={view}
        onViewChange={changeView}
        attentionCount={attentionCount}
        totalActive={active.length}
        config={config}
        username={username}
        onSignOut={onSignOut}
        className="hidden lg:flex"
      />

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-3 py-2.5 sm:px-4 lg:hidden">
          <Brand size="sm" />
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="hidden text-xs font-medium text-ink-muted md:inline">
              {username}
            </span>
            <nav
              aria-label="Reception views"
              className="flex rounded-lg border border-line bg-canvas p-0.5"
            >
              <button
                type="button"
                onClick={() => changeView('requests')}
                aria-pressed={view === 'requests'}
                className={cn(
                  'inline-flex min-h-9 items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold transition-colors',
                  view === 'requests'
                    ? 'bg-primary text-white'
                    : 'text-ink-secondary hover:bg-sage-soft',
                )}
              >
                Requests
                {attentionCount > 0 && (
                  <span
                    className={cn(
                      'rounded-full px-1.5 py-0.5 text-xs font-bold leading-none',
                      view === 'requests'
                        ? 'bg-white/20 text-white'
                        : 'bg-amber text-white',
                    )}
                  >
                    {attentionCount}
                    <span className="sr-only"> need attention</span>
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => changeView('history')}
                aria-pressed={view === 'history'}
                className={cn(
                  'inline-flex min-h-9 items-center rounded-md px-3 py-1.5 text-sm font-semibold transition-colors',
                  view === 'history'
                    ? 'bg-primary text-white'
                    : 'text-ink-secondary hover:bg-sage-soft',
                )}
              >
                History
              </button>
            </nav>
            <Button
              variant="ghost"
              size="sm"
              onClick={onSignOut}
              icon={<LogOutIcon className="h-4 w-4" />}
              aria-label={`Sign out ${username}`}
            >
              Sign out
            </Button>
          </div>
        </header>

        {error && (
          <div
            role="status"
            className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-amber/40 bg-amber-soft px-4 py-2.5 text-sm text-ink"
          >
            <span className="font-medium">{error}</span>
            <Button variant="secondary" size="sm" onClick={() => void refresh()}>
              Retry
            </Button>
          </div>
        )}

        <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
          <section
            aria-label={view === 'history' ? 'Completed requests' : 'Requests'}
            className={cn(
              'flex min-h-0 w-full flex-col border-r border-line bg-surface md:w-[340px] md:shrink-0 lg:w-[384px]',
              linkedId && 'hidden md:flex',
            )}
          >
            <RequestList
              view={view}
              visibleTickets={visibleTickets}
              counts={counts}
              loading={!loaded}
              selectedId={selectedId}
              onSelect={selectTicket}
              search={search}
              onSearchChange={setSearch}
              filter={filter}
              onFilterChange={setFilter}
              onClearFilters={clearFilters}
            />
          </section>

          <section
            aria-label="Request details"
            className={cn(
              'min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain bg-canvas',
              !linkedId && 'hidden md:block',
            )}
          >
            {detailContent}
          </section>
        </div>
      </div>
    </div>
  );
}
