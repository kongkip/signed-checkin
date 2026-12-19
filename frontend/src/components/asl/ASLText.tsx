import type { ElementType, ReactNode } from 'react';
import { cn } from '../../lib/cn';
import { ASLPlaybackButton } from './ASLPlaybackButton';
import { useASL } from './ASLProvider';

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
 * Pairs meaningful English interface text with its static ASL video control.
 * English stays visible in every preference; ASL-first and bilingual place the
 * ASL control first, while English-first keeps the playback control secondary.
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
  const { preference } = useASL();
  const control = playback ? (
    <ASLPlaybackButton contentId={contentId} label={label} wrapperClassName={buttonClassName} />
  ) : null;
  const text = <TextTag className={cn('min-w-0', textClassName)}>{children}</TextTag>;
  const controlFirst = preference !== 'english-first';

  return (
    <div
      data-asl-text={contentId}
      data-asl-preference={preference}
      className={cn(
        'flex max-w-full flex-wrap gap-x-3 gap-y-2',
        align === 'center' ? 'items-center' : 'items-start',
        className,
      )}
    >
      {controlFirst ? (
        <>
          {control}
          {text}
        </>
      ) : (
        <>
          {text}
          {control}
        </>
      )}
    </div>
  );
}
