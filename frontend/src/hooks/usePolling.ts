import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorStatus, type Ticket } from '../lib/api';

const POLL_INTERVAL_MS = 2500;

/** Polls one ticket with the patient token while the tab is visible. */
export function useTicketPolling(options: {
  ticketId: string | null;
  patientToken: string;
  enabled: boolean;
  onTicket: (ticket: Ticket) => void;
  onExpired: () => void;
}) {
  const { ticketId, patientToken, enabled, onTicket, onExpired } = options;
  const [pollError, setPollError] = useState('');
  const onTicketRef = useRef(onTicket);
  const onExpiredRef = useRef(onExpired);
  onTicketRef.current = onTicket;
  onExpiredRef.current = onExpired;

  const refresh = useCallback(async () => {
    if (!ticketId || !patientToken) return;
    try {
      const fresh = await api<Ticket>(`queue/${ticketId}/`, { patientToken });
      setPollError('');
      onTicketRef.current(fresh);
    } catch (caught) {
      if (errorStatus(caught) === 403) {
        onExpiredRef.current();
        return;
      }
      setPollError('Could not refresh reception updates. Your request is still saved.');
    }
  }, [ticketId, patientToken]);

  useEffect(() => {
    if (!enabled || !ticketId || !patientToken) return;
    let active = true;
    const tick = () => {
      if (!active || document.visibilityState === 'hidden') return;
      void refresh();
    };
    tick();
    const id = window.setInterval(tick, POLL_INTERVAL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled, ticketId, patientToken, refresh]);

  return { pollError, refreshNow: refresh };
}

/** Polls the reception queue while the tab is visible and reports new requests. */
export function useQueuePolling(options: {
  enabled: boolean;
  onNewTickets: (tickets: Ticket[]) => void;
  onAuthError: () => void;
}) {
  const { enabled, onNewTickets, onAuthError } = options;
  const [queue, setQueue] = useState<Ticket[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const seenIds = useRef<Set<string> | null>(null);
  const onNewRef = useRef(onNewTickets);
  const onAuthErrorRef = useRef(onAuthError);
  onNewRef.current = onNewTickets;
  onAuthErrorRef.current = onAuthError;

  const refresh = useCallback(async () => {
    try {
      const items = await api<Ticket[]>('queue/');
      const known = seenIds.current;
      if (known === null) {
        seenIds.current = new Set(items.map((item) => item.id));
      } else {
        const fresh = items.filter((item) => !known.has(item.id));
        fresh.forEach((item) => known.add(item.id));
        if (fresh.length > 0) onNewRef.current(fresh);
      }
      setQueue(items);
      setError('');
      setLoaded(true);
    } catch (caught) {
      if (errorStatus(caught) === 403) {
        setQueue([]);
        seenIds.current = null;
        onAuthErrorRef.current();
        return;
      }
      setError('Can’t refresh right now — showing the last loaded requests.');
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    seenIds.current = null;
    setLoaded(false);
    let active = true;
    const tick = () => {
      if (!active || document.visibilityState === 'hidden') return;
      void refresh();
    };
    tick();
    const id = window.setInterval(tick, POLL_INTERVAL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled, refresh]);

  const replaceTicket = useCallback((fresh: Ticket) => {
    setQueue((previous) => previous.map((item) => (item.id === fresh.id ? fresh : item)));
  }, []);

  const reset = useCallback(() => {
    setQueue([]);
    setLoaded(false);
    setError('');
    seenIds.current = null;
  }, []);

  return { queue, loaded, error, refresh, replaceTicket, reset };
}
