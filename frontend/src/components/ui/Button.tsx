import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { cn } from '../../lib/cn';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'human' | 'humanSolid' | 'danger';
export type ButtonSize = 'kiosk' | 'md' | 'sm';

const BASE =
  'inline-flex items-center justify-center gap-2.5 rounded-xl font-semibold leading-tight transition-colors duration-150 select-none disabled:cursor-not-allowed';

const SIZES: Record<ButtonSize, string> = {
  kiosk: 'min-h-15 px-6 py-3.5 text-lg rounded-xl',
  md: 'min-h-11 px-4 py-2.5 text-sm rounded-lg',
  sm: 'min-h-9 px-3 py-2 text-sm rounded-lg',
};

const VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'bg-primary text-white hover:bg-primary-hover disabled:border disabled:border-line disabled:bg-sage disabled:text-ink-secondary',
  secondary:
    'border border-line-strong bg-surface text-primary hover:bg-primary-soft disabled:border-line disabled:bg-canvas disabled:text-ink-muted',
  ghost:
    'bg-transparent text-ink-secondary hover:bg-sage-soft disabled:bg-transparent disabled:text-ink-muted',
  human:
    'border-2 border-amber bg-amber-soft text-amber-ink hover:bg-amber hover:text-white disabled:border-line disabled:bg-canvas disabled:text-ink-muted',
  humanSolid:
    'bg-amber text-white hover:bg-amber-hover disabled:border disabled:border-line disabled:bg-sage disabled:text-ink-secondary',
  danger:
    'bg-danger text-white hover:bg-danger-hover disabled:border disabled:border-line disabled:bg-sage disabled:text-ink-secondary',
};

export function buttonStyles(options: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  className?: string;
} = {}): string {
  const { variant = 'primary', size = 'md', fullWidth = false, className } = options;
  return cn(BASE, SIZES[size], VARIANTS[variant], fullWidth && 'w-full', className);
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  icon?: ReactNode;
  iconAfter?: ReactNode;
  buttonRef?: Ref<HTMLButtonElement>;
};

export function Button({
  variant = 'primary',
  size = 'md',
  fullWidth = false,
  icon,
  iconAfter,
  className,
  children,
  type = 'button',
  buttonRef,
  ...rest
}: ButtonProps) {
  return (
    <button
      ref={buttonRef}
      type={type}
      className={buttonStyles({ variant, size, fullWidth, className })}
      {...rest}
    >
      {icon}
      {children !== undefined && children !== null && <span>{children}</span>}
      {iconAfter}
    </button>
  );
}

type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> & {
  label: string;
  variant?: 'ghost' | 'secondary';
  size?: 'md' | 'kiosk';
  children: ReactNode;
};

export function IconButton({
  label,
  variant = 'ghost',
  size = 'md',
  className,
  children,
  type = 'button',
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-xl transition-colors duration-150 disabled:cursor-not-allowed disabled:text-ink-muted',
        size === 'kiosk' ? 'h-13 w-13 rounded-2xl' : 'h-11 w-11 rounded-lg',
        variant === 'secondary'
          ? 'border border-line-strong bg-surface text-primary hover:bg-primary-soft'
          : 'text-ink-secondary hover:bg-sage-soft',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}
