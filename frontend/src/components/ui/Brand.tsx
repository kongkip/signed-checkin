import { cn } from '../../lib/cn';

type BrandSize = 'sm' | 'md' | 'lg';

export function BrandMark({
  className,
  size = 'md',
}: {
  className?: string;
  size?: BrandSize;
}) {
  const dimension = {
    sm: 'h-8 w-8',
    md: 'h-10 w-10',
    lg: 'h-12 w-12',
  }[size];

  return (
    <img
      src={"/branding/logo-icon.png"}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={cn(
        dimension,
        'shrink-0 object-contain',
        className,
      )}
    />
  );
}

export function Brand({
  size = 'md',
  subtitle,
  className,
}: {
  size?: BrandSize;
  subtitle?: string;
  className?: string;
}) {
  const dimension = {
    sm: 'h-8',
    md: 'h-10',
    lg: 'h-12',
  }[size];

  return (
    <span className={cn('inline-flex flex-col', className)}>
      <img
        src={"/branding/logo.png"}
        alt="Signed Check-In"
        draggable={false}
        className={cn(
          dimension,
          'w-auto max-w-full object-contain',
        )}
      />

      {subtitle && (
        <span className="mt-1 text-[13px] font-medium text-ink-muted">
          {subtitle}
        </span>
      )}
    </span>
  );
}