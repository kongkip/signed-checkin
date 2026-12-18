import { useState } from 'react';
import {
  api,
  type AppConfig,
  type CreatedTicket,
  type RecognitionResult,
} from '../../lib/api';
import { TranslateFlow, type TranslatePhase } from '../translation/TranslateFlow';
import { Button } from '../ui/Button';
import { Stepper } from '../ui/Feedback';
import { FlowHeading } from '../ui/FlowHeading';
import { ArrowLeftIcon } from '../ui/icons';

export function CaptureScreen({
  config,
  code,
  onBack,
  onSent,
}: {
  config: AppConfig;
  code: string;
  onBack: () => void;
  onSent: (created: CreatedTicket) => void;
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
    <main className="mx-auto w-full max-w-6xl px-4 pb-56 pt-4 sm:px-6 sm:pb-40 lg:px-8">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-2">
          {phase === 'capture' && (
            <Button
              variant="ghost"
              size="md"
              onClick={onBack}
              icon={<ArrowLeftIcon className="h-5 w-5" />}
              className="-ml-2"
            >
              Back
            </Button>
          )}
          <FlowHeading level={1}>Check in with a video</FlowHeading>
          {code.trim() && phase === 'capture' && (
            <p className="text-sm font-medium text-ink-muted">
              Appointment code: <span className="font-semibold text-ink">{code.trim()}</span>
            </p>
          )}
        </div>
        <Stepper
          steps={['Record', 'Check text', 'Send']}
          current={phase === 'capture' ? 0 : 1}
          label="Check-in progress"
        />
      </div>
      <TranslateFlow
        config={config}
        submitLabel="Send to reception"
        onSend={send}
        onPhaseChange={setPhase}
        intro="Record up to 15 seconds, or upload a video in sign language. We’ll turn it into text so you can check it before sending."
      />
    </main>
  );
}
