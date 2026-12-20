import { useState } from 'react';
import {
  api,
  type AppConfig,
  type CreatedTicket,
  type RecognitionResult,
} from '../../lib/api';
import { TranslateFlow, type TranslatePhase } from '../translation/TranslateFlow';
import { ASLTrigger } from '../asl/ASLTrigger';
import { Button } from '../ui/Button';
import { Stepper } from '../ui/Feedback';
import { FlowHeading } from '../ui/FlowHeading';
import { ArrowLeftIcon } from '../ui/icons';

export function CaptureScreen({
  config,
  code,
  onBack,
  onSent,
  onPhaseChange,
}: {
  config: AppConfig;
  code: string;
  onBack: () => void;
  onSent: (created: CreatedTicket) => void;
  onPhaseChange?: (phase: TranslatePhase) => void;
}) {
  const [phase, setPhase] = useState<TranslatePhase>('capture');

  async function send(result: RecognitionResult, text: string) {
    const created = await api<CreatedTicket>('queue/', {
      method: 'POST',
      body: {
        code: code.trim(),
        text,
        confirmed: true,
        consent: true,
        recognition_id: result.recognition_id,
        recognition_token: result.recognition_token,
      },
    });
    onSent(created);
  }

  return (
    <main
  className={`mx-auto w-full max-w-6xl px-4 pb-[calc(var(--interpreter-bar-h,5.5rem)+1.25rem)] pt-2 sm:px-6 lg:px-8 ${
    phase === 'processing' ? 'flex flex-1 flex-col' : ''
  }`}
>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          {phase === 'capture' && (
            <Button
              variant="ghost"
              size="md"
              onClick={onBack}
              icon={<ArrowLeftIcon className="h-5 w-5" />}
              className="-ml-2 px-2"
            >
              Back
            </Button>
          )}
          <FlowHeading level={1}>Sign your request</FlowHeading>
          <ASLTrigger
            contentId="instruction.sign_request"
            sectionTitle="Sign your request"
            contextLabel="Sign your request instructions"
            tooltipSide="bottom"
          />
          {code.trim() && phase === 'capture' && (
            <span className="rounded-full bg-sage px-2.5 py-1 text-xs font-semibold text-ink-secondary">
              Appointment code <span className="font-bold text-ink">{code.trim()}</span>
            </span>
          )}
        </div>
        <Stepper
          steps={['Capture', 'Review', 'Send']}
          current={phase === 'capture' ? 0 : 1}
          label="Check-in progress"
        />
      </div>
      <TranslateFlow
        config={config}
        submitLabel="Send to reception"
        onSend={send}
        onPhaseChange={(next) => {
          setPhase(next);
          onPhaseChange?.(next);
        }}
      />
    </main>
  );
}
