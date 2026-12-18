import { cn } from '../../lib/cn';
import { Disclosure } from '../ui/Feedback';

export type Scenario = 'appointment' | 'referral' | 'unclear';

export const SCENARIOS: Array<{ value: Scenario; label: string; description: string }> = [
  {
    value: 'appointment',
    label: 'Appointment request',
    description: '“I have an appointment this afternoon. I need an ASL interpreter.”',
  },
  {
    value: 'referral',
    label: 'Changed referral',
    description: '“My referral has changed. I need to speak with reception.”',
  },
  {
    value: 'unclear',
    label: 'Unclear result',
    description: 'Shows what happens when the translation isn’t sure.',
  },
];

const SHORT_LABEL: Record<Scenario, string> = {
  appointment: 'Appointment request',
  referral: 'Changed referral',
  unclear: 'Unclear result',
};

/**
 * Mock-mode only. Sample outcomes are demo controls, so they live behind a
 * collapsed disclosure instead of in the main patient flow.
 */
export function PracticeOptions({
  scenario,
  onChange,
  disabled = false,
}: {
  scenario: Scenario;
  onChange: (scenario: Scenario) => void;
  disabled?: boolean;
}) {
  return (
    <Disclosure summary={`Practice options · ${SHORT_LABEL[scenario]}`}>
      <fieldset disabled={disabled}>
        <legend className="text-sm font-semibold text-ink">Sample translation result</legend>
        <p className="mt-1 text-sm leading-relaxed text-ink-muted">
          Practice mode doesn’t use AI. Choose what the practice translation should say.
        </p>
        <div className="mt-3 space-y-2">
          {SCENARIOS.map((item) => (
            <label
              key={item.value}
              className={cn(
                'flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border-2 px-3.5 py-2.5 transition-colors',
                scenario === item.value
                  ? 'border-primary bg-primary-soft'
                  : 'border-line bg-surface hover:bg-sage-soft',
              )}
            >
              <input
                type="radio"
                name="practice-scenario"
                value={item.value}
                checked={scenario === item.value}
                onChange={() => onChange(item.value)}
                className="mt-1 h-5 w-5 shrink-0"
              />
              <span>
                <span className="block text-[15px] font-semibold leading-snug text-ink">
                  {item.label}
                </span>
                <span className="mt-0.5 block text-sm leading-snug text-ink-muted">
                  {item.description}
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
    </Disclosure>
  );
}
