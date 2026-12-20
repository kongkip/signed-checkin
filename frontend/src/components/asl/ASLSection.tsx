import { Fragment, type ElementType } from 'react';
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';
import { ASLTrigger, type ASLTriggerProps } from './ASLTrigger';
import { useASL } from './ASLProvider';

type ASLSectionProps = {
  /** One or more registry IDs for this meaningful signed section. */
  contentId?: string;
  contentIds?: string[];
  sectionTitle?: string;
  contextLabel?: string;
  label?: string;
  tooltipSide?: 'top' | 'bottom';
  children: ReactNode;
  /** Semantic wrapper for the section content. */
  as?: ElementType;
  /** Layout alignment for the trigger and grouped content. */
  align?: 'start' | 'center';
  className?: string;
  contentClassName?: string;
  triggerClassName?: string;
  requestSource?: ASLTriggerProps['requestSource'];
  autoPlay?: boolean;
  /** Render children without a trigger (for staff-only or unavailable copy). */
  playback?: boolean;
};

/**
 * Groups related written copy into one meaningful signed section with a single
 * two-hand ASL trigger. ASL-first and bilingual put the trigger first for
 * visual navigation; English-first keeps text primary and the trigger trailing.
 */
export function ASLSection({
  contentId,
  contentIds,
  sectionTitle,
  contextLabel,
  label,
  tooltipSide,
  children,
  as: ContentTag = 'div',
  align = 'start',
  className,
  contentClassName,
  triggerClassName,
  requestSource,
  autoPlay,
  playback = true,
}: ASLSectionProps) {
  const { preference } = useASL();
  const ids = contentIds ?? (contentId ? [contentId] : []);
  const control = playback ? (
    <ASLTrigger
      contentId={contentId}
      contentIds={ids}
      requestSource={requestSource}
      sectionTitle={sectionTitle}
      contextLabel={contextLabel}
      label={label}
      tooltipSide={tooltipSide}
      wrapperClassName={triggerClassName}
      autoPlay={autoPlay}
    />
  ) : null;
  const triggerFirst = preference !== 'english-first';

  // Key the trigger and content so switching language modes reorders them
  // without remounting the trigger (whose cleanup would close active playback).
  const triggerNode = control ? <Fragment key="asl-trigger">{control}</Fragment> : null;
  const contentNode = (
    <ContentTag key="asl-content" className={cn('min-w-0 flex-1', contentClassName)}>
      {children}
    </ContentTag>
  );

  return (
    <div
      data-asl-section={ids.join(' ') || undefined}
      data-asl-preference={preference}
      className={cn(
        'flex max-w-full gap-x-2.5 gap-y-2',
        align === 'center' ? 'items-center' : 'items-start',
        className,
      )}
    >
      {triggerFirst ? [triggerNode, contentNode] : [contentNode, triggerNode]}
    </div>
  );
}
