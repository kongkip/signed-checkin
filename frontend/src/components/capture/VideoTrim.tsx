import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { formatSeconds } from '../../lib/format';
import { readVideoDuration, trimVideoEnd } from '../../lib/videoTrim';
import { Button } from '../ui/Button';

export function VideoTrim({ file, videoRef, onApply, onCancel }: {
  file: File;
  videoRef: RefObject<HTMLVideoElement | null>;
  onApply: (file: File) => void;
  onCancel: () => void;
}) {
  const [duration, setDuration] = useState(0);
  const [removedTenths, setRemovedTenths] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const conversionRef = useRef<AbortController | null>(null);
  const sliderRef = useRef<HTMLInputElement>(null);
  const sliderId = useId();

  useEffect(() => {
    let canceled = false;
    async function loadDuration() {
      try {
        const seconds = await readVideoDuration(file);
        if (!Number.isFinite(seconds) || seconds < 0.2) throw new Error();
        if (!canceled) setDuration(seconds);
      } catch {
        if (!canceled) setError('This clip’s duration couldn’t be read for trimming.');
      }
    }
    videoRef.current?.pause();
    void loadDuration();
    return () => {
      canceled = true;
      conversionRef.current?.abort();
    };
  }, [file, videoRef]);

  useEffect(() => {
    if (duration > 0) sliderRef.current?.focus();
  }, [duration]);

  const lastStep = Math.floor(duration * 10) - 1;
  const endTime = duration - removedTenths / 10;
  const endTenths = Math.round(endTime * 10);

  function selectEnd(value: number) {
    setRemovedTenths(lastStep - value);
    const video = videoRef.current;
    if (!video) return;
    video.pause();
    video.currentTime = duration - (lastStep - value) / 10;
  }

  async function applyTrim() {
    if (!removedTenths || conversionRef.current) return;
    const controller = new AbortController();
    conversionRef.current = controller;
    setBusy(true);
    setError('');
    try {
      const trimmed = await trimVideoEnd(file, endTime, controller.signal);
      if (!controller.signal.aborted) onApply(trimmed);
    } catch {
      if (!controller.signal.aborted) setError('Couldn’t trim this video. Try another end point or keep the original.');
    } finally {
      if (!controller.signal.aborted) {
        conversionRef.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-line bg-surface p-3 sm:p-4">
      {duration > 0 ? (
        <div className="space-y-1">
          <label htmlFor={sliderId} className="flex items-center justify-between gap-2 text-sm font-semibold text-ink">
            End of clip
            <span className="tabular-nums">
              {formatSeconds(endTenths / 10)}.{endTenths % 10} / {formatSeconds(duration)}
            </span>
          </label>
          <input
            ref={sliderRef}
            id={sliderId}
            type="range"
            min={0}
            max={lastStep}
            value={lastStep - removedTenths}
            aria-valuetext={endTime.toFixed(1) + ' seconds'}
            onChange={(event) => selectEnd(event.currentTarget.valueAsNumber)}
            disabled={busy}
            className="h-11 w-full cursor-pointer"
          />
          <p className="text-sm text-ink-muted">Move the end point just past your last sign.</p>
        </div>
      ) : !error && <p role="status" className="text-sm text-ink-muted">Reading video…</p>}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void applyTrim()} disabled={busy || !removedTenths}>
          {busy ? 'Applying trim…' : 'Apply trim'}
        </Button>
        <Button variant="secondary" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}
