import type { ElementType, ReactNode } from 'react';
import { ASLSection } from './ASLSection';

type ASLTextProps = {
  /** Stable ID from the central static ASL content registry. */
  contentId: string;
  children: ReactNode;
  /** Semantic element for the written text (default span). */
  as?: ElementType;
  align?: 'start' | 'center';
  className?: string;
  textClassName?: string;
  buttonClassName?: string;
  label?: string;
  playback?: boolean;
};

/**
 * Compatibility wrapper that pairs one copy block with a signed section.
 * Prefer ASLSection for grouping multiple related paragraphs into one trigger.
 */
export function ASLText({
  contentId,
  children,
  as: TextTag = 'span',
  align = 'start',
  className,
  textClassName,
  buttonClassName,
  label,
  playback = true,
}: ASLTextProps) {
  return (
    <ASLSection
      contentId={contentId}
      align={align}
      className={className}
      contentClassName={textClassName}
      triggerClassName={buttonClassName}
      label={label}
      playback={playback}
      as={TextTag}
    >
      {children}
    </ASLSection>
  );
}
