import { useEffect } from 'react';
import { navigate, useRoute } from './lib/routes';
import { ASLProvider } from './components/asl/ASLProvider';
import { OutroPage } from './components/demo/OutroPage';
import { IntroPage } from './components/intro/IntroPage';
import { PatientApp } from './components/patient/PatientApp';
import { ReceptionApp } from './components/reception/ReceptionApp';

/**
 * Tiny History API route split:
 *   /kiosk      patient check-in kiosk (default)
 *   /reception  staff workspace
 *   /intro      demo title card
 *   /outro      demo closing card
 */
export default function App() {
  const route = useRoute();
  const path = route.path.replace(/\/+$/, '') || '/';
  const isReception = path === '/reception';
  const isKiosk = path === '/kiosk';
  const isIntro = path === '/intro';
  const isOutro = path === '/outro';

  useEffect(() => {
    if (!isReception && !isKiosk && !isIntro && !isOutro) {
      navigate('/kiosk', { replace: true });
    }
  }, [isReception, isKiosk, isIntro, isOutro]);

  if (isIntro) {
    return <IntroPage />;
  }
  if (isOutro) {
    return <OutroPage />;
  }
  if (isReception) {
    return (
      <ASLProvider>
        <ReceptionApp />
      </ASLProvider>
    );
  }
  if (isKiosk) {
    return (
      <ASLProvider>
        <PatientApp />
      </ASLProvider>
    );
  }
  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas">
      <p role="status" className="text-[15px] font-medium text-ink-secondary">
        Opening Signed Check-In…
      </p>
    </div>
  );
}
