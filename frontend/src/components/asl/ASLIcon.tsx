import { cn } from '../../lib/cn';

/** Supplied two-hand ASL mark: transparent PNG, rendered with preserved aspect ratio. */
export const ASL_ICON_SRC = '/branding/two-hand-sign.png';

export function ASLIcon({
  className,
  alt = '',
}: {
  className?: string;
  alt?: string;
}) {
  return (
    <img
      src={ASL_ICON_SRC}
      alt={alt}
      aria-hidden={alt ? undefined : true}
      draggable={false}
      className={cn('shrink-0 object-contain', className ?? 'h-7 w-7')}
    />
  );
}
