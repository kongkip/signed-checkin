import type { ReactNode, RefObject } from 'react';
import { cn } from '../../lib/cn';

export function FlowHeading({
  level = 1,
  headingRef,
  children,
  className,
}: {
  level?: 1 | 2;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  children: ReactNode;
  className?: string;
}) {
  const Tag = level === 2 ? 'h2' : 'h1';
  return (
    <Tag
      ref={headingRef}
      tabIndex={-1}
      className={cn(
        'scroll-mt-4 font-bold leading-tight tracking-tight text-ink focus:outline-none',
        level === 2 ? 'text-2xl sm:text-3xl' : 'text-3xl sm:text-4xl',
        className,
      )}
    >
      {children}
    </Tag>
  );
}
