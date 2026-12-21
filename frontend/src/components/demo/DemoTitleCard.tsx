import type { ReactNode } from 'react';
import './demo-title-card.css';

export function DemoTitleCard({
  logoWidth,
  children,
}: {
  logoWidth: number;
  children: ReactNode;
}) {
  return (
    <main className="flex h-dvh flex-col items-center justify-center bg-[#F8F7F4] px-6 text-center">
      <img
        src="/branding/logo-icon.png"
        alt=""
        width={logoWidth}
        height={logoWidth}
        draggable={false}
        className="demo-card-logo h-auto max-w-full"
      />
      <h1 className="demo-card-title text-[clamp(2.25rem,7vw,4rem)] leading-[1.1] font-bold text-[#103D36]">
        Signed Check-In
      </h1>
      {children}
    </main>
  );
}
