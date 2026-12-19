import { useEffect } from 'react';
import { navigate, useRoute } from './lib/routes';
import { ASLProvider } from './components/asl/ASLProvider';
import { PatientApp } from './components/patient/PatientApp';
import { ReceptionApp } from './components/reception/ReceptionApp';

/**
 * Tiny History API route split:
 *   /kiosk      patient check-in kiosk (default)
 *   /reception  staff workspace
 */
export default function App() {
  const route = useRoute();
  const path = route.path.replace(/\/+$/, '') || '/';
  const isReception = path === '/reception';
  const isKiosk = path === '/kiosk';

  useEffect(() => {
    if (!isReception && !isKiosk) {
      navigate('/kiosk', { replace: true });
    }
  }, [isReception, isKiosk]);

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
