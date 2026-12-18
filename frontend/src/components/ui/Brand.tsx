import { cn } from '../../lib/cn';

export function BrandMark({
  className,
  size = 'md',
}: {
  className?: string;
  size?: 'sm' | 'md' | 'lg';
}) {
  const dimension = size === 'sm' ? 'h-8 w-8' : size === 'lg' ? 'h-11 w-11' : 'h-9 w-9';
  return (
    <svg
      viewBox="0 0 32 32"
      className={cn(dimension, 'shrink-0', className)}
      aria-hidden="true"
      focusable="false"
    >
      <rect width="32" height="32" rx="9" fill="var(--color-primary)" />
      <path
        d="M9 16.6l4.6 4.6L23.2 11"
        fill="none"
        stroke="var(--color-surface)"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Brand({
  size = 'md',
  subtitle,
  className,
}: {
  size?: 'sm' | 'md' | 'lg';
  subtitle?: string;
  className?: string;
}) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <BrandMark size={size} />
      <span className="flex flex-col leading-tight">
        <span
          className={cn(
            'font-bold tracking-tight text-ink',
            size === 'lg' ? 'text-2xl' : size === 'sm' ? 'text-base' : 'text-lg',
          )}
        >
          Signed Check-In
        </span>
        {subtitle && <span className="text-[13px] font-medium text-ink-muted">{subtitle}</span>}
      </span>
    </span>
  );
}
