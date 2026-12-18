import { useCallback, useEffect, useState, type AnchorHTMLAttributes, type MouseEvent } from 'react';

export type AppRoute = {
  path: string;
  query: URLSearchParams;
};

function readLocation(): AppRoute {
  return {
    path: window.location.pathname,
    query: new URLSearchParams(window.location.search),
  };
}

function emitRouteChange() {
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function navigate(to: string, options: { replace?: boolean } = {}): void {
  if (options.replace) {
    window.history.replaceState(null, '', to);
  } else {
    window.history.pushState(null, '', to);
  }
  emitRouteChange();
}

export function useRoute(): AppRoute {
  const [route, setRoute] = useState<AppRoute>(() => readLocation());

  useEffect(() => {
    const onChange = () => setRoute(readLocation());
    window.addEventListener('popstate', onChange);
    return () => window.removeEventListener('popstate', onChange);
  }, []);

  return route;
}

/** Build a /reception URL with only the query parameters that are set. */
export function receptionUrl(params: { view?: 'history' | null; ticket?: string | null }): string {
  const query = new URLSearchParams();
  if (params.view === 'history') query.set('view', 'history');
  if (params.ticket) query.set('ticket', params.ticket);
  const suffix = query.toString();
  return '/reception' + (suffix ? `?${suffix}` : '');
}

type RouteLinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & {
  to: string;
  replace?: boolean;
};

/** An anchor that performs client-side navigation while keeping real link semantics. */
export function RouteLink({ to, replace, onClick, children, ...rest }: RouteLinkProps) {
  const handleClick = useCallback(
    (event: MouseEvent<HTMLAnchorElement>) => {
      onClick?.(event);
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      event.preventDefault();
      navigate(to, { replace });
    },
    [onClick, replace, to],
  );

  return (
    <a href={to} onClick={handleClick} {...rest}>
      {children}
    </a>
  );
}
