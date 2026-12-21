import { DemoTitleCard } from '../demo/DemoTitleCard';

export function IntroPage() {
  return (
    <DemoTitleCard logoWidth={220}>
      <p className="demo-card-fade mt-4 text-[clamp(1.25rem,3.5vw,1.75rem)] leading-snug font-normal text-[#52635F] [--reveal-delay:1500ms] [--reveal-duration:700ms]">
        A Deaf-centered reception experience.
      </p>
    </DemoTitleCard>
  );
}
