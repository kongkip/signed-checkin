import {
  useEffect,
  useId,
  useRef,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
} from 'react';
import { IconButton } from './Button';
import { XIcon } from './icons';

type CommonProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  busy?: boolean;
};

function useModalDialog(
  dialogRef: RefObject<HTMLDialogElement | null>,
  initialFocusRef: RefObject<HTMLElement | null> | undefined,
) {
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    document.body.classList.add('modal-open');
    const target =
      initialFocusRef?.current ??
      dialog.querySelector<HTMLElement>('[data-autofocus]') ??
      dialog;
    target?.focus();
    return () => {
      document.body.classList.remove('modal-open');
      if (dialog.open) dialog.close();
    };
    // Mounted only while open, so this runs once per open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

function useBackdropClose(
  dialogRef: RefObject<HTMLDialogElement | null>,
  onClose: () => void,
  busy: boolean | undefined,
) {
  const downOnBackdrop = useRef(false);
  return {
    onPointerDown: (event: ReactPointerEvent<HTMLDialogElement>) => {
      downOnBackdrop.current = event.target === dialogRef.current;
    },
    onClick: (event: MouseEvent<HTMLDialogElement>) => {
      if (event.target === dialogRef.current && downOnBackdrop.current && !busy) onClose();
      downOnBackdrop.current = false;
    },
    onCancel: (event: SyntheticEvent<HTMLDialogElement>) => {
      event.preventDefault();
      if (!busy) onClose();
    },
  };
}

type DialogProps = CommonProps & {
  footer?: ReactNode;
  initialFocusRef?: RefObject<HTMLElement | null>;
  bodyClassName?: string;
};

/** Centered modal confirmation dialog built on the native <dialog> element. */
export function Dialog({ open, ...props }: DialogProps) {
  if (!open) return null;
  return <DialogPanel {...props} />;
}

function DialogPanel({
  onClose,
  title,
  children,
  footer,
  busy,
  initialFocusRef,
  bodyClassName,
}: Omit<DialogProps, 'open'>) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useModalDialog(dialogRef, initialFocusRef);
  const backdrop = useBackdropClose(dialogRef, onClose, busy);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-md overflow-y-auto rounded-2xl border border-line bg-surface p-0 text-ink shadow-2xl backdrop:bg-ink/55"
      {...backdrop}
    >
      <div className="p-5 sm:p-6">
        <h2 id={titleId} className="text-xl font-bold leading-snug text-ink">
          {title}
        </h2>
        <div className={bodyClassName ?? 'mt-2 text-[15px] leading-relaxed text-ink-secondary'}>
          {children}
        </div>
        {footer && <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">{footer}</div>}
      </div>
    </dialog>
  );
}

/** Large sheet-style modal, full screen on mobile. Used for the ASL reply flow. */
export function Sheet({ open, onClose, title, children, busy }: CommonProps) {
  if (!open) return null;
  return <SheetPanel onClose={onClose} title={title} busy={busy}>{children}</SheetPanel>;
}

function SheetPanel({
  onClose,
  title,
  children,
  busy,
}: Omit<CommonProps, 'open'>) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useModalDialog(dialogRef, undefined);
  const backdrop = useBackdropClose(dialogRef, onClose, busy);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="fixed inset-0 m-auto h-fit max-h-[92dvh] w-[min(64rem,calc(100vw-2rem))] max-w-none overflow-hidden rounded-2xl border border-line bg-surface p-0 text-ink shadow-2xl backdrop:bg-ink/55 max-sm:h-dvh max-sm:max-h-none max-sm:w-screen max-sm:rounded-none max-sm:border-0"
      {...backdrop}
    >
      <div className="flex max-h-[92dvh] flex-col max-sm:h-dvh max-sm:max-h-none">
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-line px-5 py-3.5 sm:px-6">
          <h2 id={titleId} className="text-xl font-bold leading-snug text-ink sm:text-2xl">
            {title}
          </h2>
          <IconButton label="Close" data-autofocus onClick={onClose}>
            <XIcon className="h-6 w-6" />
          </IconButton>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6 sm:py-6">{children}</div>
      </div>
    </dialog>
  );
}
