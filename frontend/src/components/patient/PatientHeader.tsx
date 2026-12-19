import { useEffect, useRef, type ReactNode } from 'react';
import { ASLPreferenceControl } from '../asl/ASLPreferenceControl';
import { Brand } from '../ui/Brand';

/** Shared patient header with consistent brand and language preference placement. */
export function PatientHeader({
  status,
  actions,
}: {
  status?: ReactNode;
  actions?: ReactNode;
}) {
  const headerRef = useRef<HTMLElement>(null);

  // Publish header height so page overlays open below the header actions.
  useEffect(() => {
    const element = headerRef.current;
    if (!element) return;
    const root = document.documentElement;
    const apply = () => {
      root.style.setProperty(
        '--patient-header-h',
        `${Math.ceil(element.getBoundingClientRect().height)}px`,
      );
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(element);
    window.addEventListener('resize', apply);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', apply);
      root.style.removeProperty('--patient-header-h');
    };
  }, []);

  return (
    <header
      ref={headerRef}
      className="mx-auto flex w-full max-w-6xl shrink-0 flex-wrap items-center justify-between gap-3 px-4 pb-1 pt-2 sm:px-6 sm:pt-3 lg:px-8"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <Brand size="sm" />
        {status}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {actions}
        <ASLPreferenceControl showLabel={false} />
      </div>
    </header>
  );
}
