import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  errorMessage,
  fetchAslCatalog,
  isAbortError,
  loadAslPreference,
  saveAslPreference,
  type AslCatalog,
  type AslContentEntry,
  type AslPreference,
} from '../../lib/api';

export type ASLBadgeTone = 'info' | 'success';

export type ASLPlaybackSource = {
  url: string;
  caption?: string;
  label?: string;
  title?: string;
  badge?: string;
  badgeTone?: ASLBadgeTone;
  /** Kept for compatibility; the shared player shows a compact badge only. */
  disclosure?: string;
  /** Fetch the video with this patient token into a local blob URL. */
  patientToken?: string;
  /** Changing this key refetches a protected video. */
  refreshKey?: string;
  /** Revoke the object URL when it is no longer needed. */
  revoke?: boolean;
};

export type ASLPlaybackSelection = {
  /** Unique per trigger, used for selection state and cleanup. */
  id: string;
  /** Element that opened playback, used for positioning and focus restoration. */
  anchor?: HTMLElement;
  /** Workspace surface that should host this playback (for example "app"). */
  surface: string;
  title: string;
  caption: string;
  label: string;
  badge: string;
  badgeTone: ASLBadgeTone;
  /** Direct video URL for static assets or already-resolved videos. */
  url?: string;
  patientToken?: string;
  refreshKey?: string;
  autoPlay?: boolean;
  /** Cache key for resolved on-demand videos. */
  cacheKey?: string;
  /** Resolve an on-demand video (for example review playback) on selection. */
  resolve?: (signal: AbortSignal) => Promise<ASLPlaybackSource>;
};

export type ASLActivePlayback = {
  selection: ASLPlaybackSelection;
  status: 'loading' | 'ready' | 'error';
  error: string;
  source: ASLPlaybackSource | null;
};

type PlayerRegistry = Map<string, () => void>;

type ASLContextValue = {
  preference: AslPreference;
  setPreference: (preference: AslPreference) => void;
  catalog: AslCatalog | null;
  catalogLoading: boolean;
  catalogError: boolean;
  refreshCatalog: () => void;
  getEntry: (contentId: string) => AslContentEntry | null;
  registerPlayer: (playerId: string, pause: () => void) => () => void;
  claimPlayback: (playerId: string) => void;
  releasePlayback: (playerId: string) => void;
  activePlaybackId: string | null;
  active: ASLActivePlayback | null;
  openPlayback: (selection: ASLPlaybackSelection) => void;
  closePlayback: () => void;
  closePlaybackIf: (selectionId: string) => void;
  retryPlayback: () => void;
  forgetCachedPlayback: (cacheKey: string) => void;
  /** True on desktop and landscape tablets in ASL-first/bilingual modes. */
  widePanel: boolean;
};

const ASLContext = createContext<ASLContextValue | null>(null);
const ASLSurfaceContext = createContext('app');

const PANEL_MEDIA_QUERY =
  '(min-width: 1024px), (min-width: 768px) and (orientation: landscape) and (min-height: 600px)';

function usePanelMediaQuery(): boolean {
  const [matches, setMatches] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(PANEL_MEDIA_QUERY).matches,
  );
  useEffect(() => {
    const query = window.matchMedia(PANEL_MEDIA_QUERY);
    const update = () => setMatches(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return matches;
}

/** Identifies which workspace surface (page, sheet, dialog) hosts the player. */
export function ASLSurfaceProvider({
  surface,
  children,
}: {
  surface: string;
  children: ReactNode;
}) {
  return <ASLSurfaceContext.Provider value={surface}>{children}</ASLSurfaceContext.Provider>;
}

export function useASLSurface(): string {
  return useContext(ASLSurfaceContext);
}

/**
 * Central ASL state: language preference, static content catalog, shared
 * context-aware player selection and a registry that guarantees only one video
 * plays at a time.
 */
export function ASLProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<AslPreference>(() => loadAslPreference());
  const [catalog, setCatalog] = useState<AslCatalog | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState(false);
  const [catalogVersion, setCatalogVersion] = useState(0);
  const [activePlaybackId, setActivePlaybackId] = useState<string | null>(null);
  const [active, setActive] = useState<ASLActivePlayback | null>(null);
  const activeRef = useRef<ASLActivePlayback | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const resolveController = useRef<AbortController | null>(null);
  const resolvedCache = useRef(new Map<string, ASLPlaybackSource>());
  const registry = useRef<PlayerRegistry>(new Map());
  const panelMedia = usePanelMediaQuery();

  const setPreference = useCallback((next: AslPreference) => {
    setPreferenceState(next);
    saveAslPreference(next);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.aslPreference = preference;
  }, [preference]);

  useEffect(() => {
    let activeRequest = true;
    const controller = new AbortController();
    setCatalogLoading(true);
    setCatalogError(false);
    fetchAslCatalog(controller.signal)
      .then((data) => {
        if (!activeRequest) return;
        setCatalog(data);
        setCatalogLoading(false);
      })
      .catch(() => {
        if (!activeRequest) return;
        setCatalogError(true);
        setCatalogLoading(false);
      });
    return () => {
      activeRequest = false;
      controller.abort();
    };
  }, [catalogVersion]);

  const refreshCatalog = useCallback(() => {
    setCatalogVersion((value) => value + 1);
  }, []);

  const entryMap = useMemo(() => {
    const map = new Map<string, AslContentEntry>();
    for (const entry of catalog?.entries ?? []) map.set(entry.id, entry);
    return map;
  }, [catalog]);

  const getEntry = useCallback(
    (contentId: string) => entryMap.get(contentId) ?? null,
    [entryMap],
  );

  const registerPlayer = useCallback((playerId: string, pause: () => void) => {
    registry.current.set(playerId, pause);
    return () => {
      if (registry.current.get(playerId) === pause) registry.current.delete(playerId);
    };
  }, []);

  const claimPlayback = useCallback((playerId: string) => {
    // Mark the new active player before pausing others so their synchronous
    // pause events do not clear the newly claimed playback id.
    setActivePlaybackId(playerId);
    registry.current.forEach((pause, key) => {
      if (key !== playerId) {
        try {
          pause();
        } catch {
          // A detached video element cannot be paused; ignore it.
        }
      }
    });
  }, []);

  const releasePlayback = useCallback((playerId: string) => {
    setActivePlaybackId((current) => (current === playerId ? null : current));
  }, []);

  const setActivePlayback = useCallback((next: ASLActivePlayback | null) => {
    activeRef.current = next;
    setActive(next);
  }, []);

  const revokeSource = useCallback((source: ASLPlaybackSource | null) => {
    if (source?.revoke) URL.revokeObjectURL(source.url);
  }, []);

  const isCachedSource = useCallback(
    (selection: ASLPlaybackSelection, source: ASLPlaybackSource | null) => {
      if (!selection.cacheKey || !source) return false;
      return resolvedCache.current.get(selection.cacheKey) === source;
    },
    [],
  );

  const stopPendingResolve = useCallback(() => {
    resolveController.current?.abort();
    resolveController.current = null;
  }, []);

  const openPlayback = useCallback(
    (selection: ASLPlaybackSelection) => {
      const anchor =
        selection.anchor ??
        (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
          ? document.activeElement
          : undefined);
      if (anchor) {
        returnFocusRef.current = anchor;
        if (!selection.anchor) selection = { ...selection, anchor };
      }
      stopPendingResolve();
      const previous = activeRef.current;
      if (previous?.source && !isCachedSource(previous.selection, previous.source)) {
        revokeSource(previous.source);
      }

      const cached = selection.cacheKey ? resolvedCache.current.get(selection.cacheKey) : undefined;
      if (cached) {
        setActivePlayback({ selection, status: 'ready', error: '', source: cached });
        return;
      }

      if (!selection.resolve) {
        setActivePlayback({
          selection,
          status: 'ready',
          error: '',
          source: {
            url: selection.url ?? '',
            caption: selection.caption,
            label: selection.label,
            title: selection.title,
            badge: selection.badge,
            badgeTone: selection.badgeTone,
            patientToken: selection.patientToken,
            refreshKey: selection.refreshKey,
          },
        });
        return;
      }

      const controller = new AbortController();
      resolveController.current = controller;
      setActivePlayback({ selection, status: 'loading', error: '', source: null });

      void (async () => {
        try {
          const source = await selection.resolve?.(controller.signal);
          if (!source) throw new Error('The ASL video isn’t available right now.');
          if (controller.signal.aborted) {
            revokeSource(source);
            return;
          }
          if (resolveController.current === controller) resolveController.current = null;
          if (activeRef.current?.selection.id !== selection.id) {
            revokeSource(source);
            return;
          }
          if (selection.cacheKey && !source.revoke) {
            resolvedCache.current.set(selection.cacheKey, source);
          }
          setActivePlayback({ selection, status: 'ready', error: '', source });
        } catch (caught) {
          if (controller.signal.aborted || isAbortError(caught)) return;
          if (resolveController.current === controller) resolveController.current = null;
          if (activeRef.current?.selection.id !== selection.id) return;
          setActivePlayback({
            selection,
            status: 'error',
            error: errorMessage(caught) || 'The ASL video isn’t available right now.',
            source: null,
          });
        }
      })();
    },
    [isCachedSource, revokeSource, setActivePlayback, stopPendingResolve],
  );

  const closePlayback = useCallback(() => {
    stopPendingResolve();
    const previous = activeRef.current;
    if (previous?.source && !isCachedSource(previous.selection, previous.source)) {
      revokeSource(previous.source);
    }
    setActivePlayback(null);
    const target = returnFocusRef.current;
    returnFocusRef.current = null;
    if (target?.isConnected) {
      requestAnimationFrame(() => {
        if (target.isConnected) target.focus({ preventScroll: true });
      });
    }
  }, [isCachedSource, revokeSource, setActivePlayback, stopPendingResolve]);

  const closePlaybackIf = useCallback(
    (selectionId: string) => {
      if (activeRef.current?.selection.id !== selectionId) return;
      closePlayback();
    },
    [closePlayback],
  );

  const retryPlayback = useCallback(() => {
    const current = activeRef.current;
    if (!current) return;
    if (current.selection.cacheKey) {
      const cached = resolvedCache.current.get(current.selection.cacheKey);
      if (cached) revokeSource(cached);
      resolvedCache.current.delete(current.selection.cacheKey);
    }
    openPlayback({ ...current.selection });
  }, [openPlayback, revokeSource]);

  const forgetCachedPlayback = useCallback(
    (cacheKey: string) => {
      const cached = resolvedCache.current.get(cacheKey);
      if (!cached) return;
      if (activeRef.current?.source === cached) return;
      resolvedCache.current.delete(cacheKey);
      revokeSource(cached);
    },
    [revokeSource],
  );

  useEffect(() => {
    return () => {
      resolveController.current?.abort();
      resolveController.current = null;
      const current = activeRef.current;
      if (current?.source && !isCachedSource(current.selection, current.source)) {
        revokeSource(current.source);
      }
      resolvedCache.current.forEach((source) => revokeSource(source));
      resolvedCache.current.clear();
    };
  }, [isCachedSource, revokeSource]);

  const widePanel = preference !== 'english-first' && panelMedia;

  const value = useMemo<ASLContextValue>(
    () => ({
      preference,
      setPreference,
      catalog,
      catalogLoading,
      catalogError,
      refreshCatalog,
      getEntry,
      registerPlayer,
      claimPlayback,
      releasePlayback,
      activePlaybackId,
      active,
      openPlayback,
      closePlayback,
      closePlaybackIf,
      retryPlayback,
      forgetCachedPlayback,
      widePanel,
    }),
    [
      preference,
      setPreference,
      catalog,
      catalogLoading,
      catalogError,
      refreshCatalog,
      getEntry,
      registerPlayer,
      claimPlayback,
      releasePlayback,
      activePlaybackId,
      active,
      openPlayback,
      closePlayback,
      closePlaybackIf,
      retryPlayback,
      forgetCachedPlayback,
      widePanel,
    ],
  );

  return <ASLContext.Provider value={value}>{children}</ASLContext.Provider>;
}

export function useASL(): ASLContextValue {
  const value = useContext(ASLContext);
  if (!value) throw new Error('useASL must be used inside ASLProvider');
  return value;
}

/**
 * Registers any <video> element in the single-active-video registry. Spread the
 * returned handlers onto the video element's onPlay/onPause/onEnded props.
 */
export function useExclusiveVideo(ref: RefObject<HTMLVideoElement | null>) {
  const { registerPlayer, claimPlayback, releasePlayback } = useASL();
  const playerId = useId();
  useEffect(() => {
    return registerPlayer(playerId, () => {
      ref.current?.pause();
    });
  }, [playerId, registerPlayer, ref]);
  return {
    onPlay: () => claimPlayback(playerId),
    onPause: () => releasePlayback(playerId),
    onEnded: () => releasePlayback(playerId),
  };
}
