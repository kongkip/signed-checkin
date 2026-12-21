import { DemoTitleCard } from './DemoTitleCard';

export function OutroPage() {
  return (
    <DemoTitleCard logoWidth={180}>
      <p className="mt-6 text-[clamp(1.25rem,3.5vw,2rem)] leading-tight font-medium text-[#52635F]">
        <span className="demo-card-fade block [--reveal-delay:1500ms] [--reveal-duration:500ms]">
          AI-assisted communication.
        </span>
        <span className="demo-card-fade block [--reveal-delay:2000ms] [--reveal-duration:500ms]">
          Human interpreter coordination.
        </span>
      </p>
      <div className="demo-card-fade mt-8 [--reveal-delay:2500ms] [--reveal-duration:1000ms]">
        <div aria-hidden="true" className="mx-auto h-px w-12 bg-line-strong/40" />
        <p className="mt-6 text-[22px] font-bold text-primary">Powered by Sign-Speak</p>
        <p className="mt-1 text-base text-ink-muted italic">IRIS 5 · English-to-Sign API</p>
      </div>
      <p className="demo-card-fade mt-3 text-[18px] text-ink-muted [--reveal-delay:3500ms] [--reveal-duration:500ms]">
        Designed and built by Evans Kiplagat
      </p>
    </DemoTitleCard>
  );
}
