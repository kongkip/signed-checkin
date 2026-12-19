import {
  ASL_PREFERENCE_LABELS,
  ASL_PREFERENCES,
  type AslPreference,
} from '../../lib/api';
import { cn } from '../../lib/cn';
import { useASL } from './ASLProvider';

const OPTION_HINTS: Record<AslPreference, string> = {
  'asl-first': 'ASL controls come first; English text stays visible.',
  bilingual: 'ASL playback controls and English text shown together.',
  'english-first': 'English text comes first; ASL playback stays available.',
};

/** Compact persisted language-preference selector. ASL-first is the default. */
export function ASLPreferenceControl({
  className,
  showLabel = true,
}: {
  className?: string;
  showLabel?: boolean;
}) {
  const { preference, setPreference } = useASL();
  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)}>
      {showLabel && (
        <span className="text-xs font-bold uppercase tracking-wider text-ink-muted">
          Language
        </span>
      )}
      <div
        role="radiogroup"
        aria-label="Sign language and English text preference"
        className="inline-flex flex-wrap rounded-xl border border-line bg-surface p-1"
      >
        {ASL_PREFERENCES.map((option) => {
          const selected = preference === option;
          return (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={selected}
              title={OPTION_HINTS[option]}
              onClick={() => setPreference(option)}
              className={cn(
                'min-h-10 rounded-lg px-2.5 py-1.5 text-sm font-semibold leading-tight transition-colors duration-150',
                selected
                  ? 'bg-primary text-white'
                  : 'text-ink-secondary hover:bg-sage-soft',
              )}
            >
              {ASL_PREFERENCE_LABELS[option]}
            </button>
          );
        })}
      </div>
    </div>
  );
}
