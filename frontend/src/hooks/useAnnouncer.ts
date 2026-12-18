import { useCallback, useState } from 'react';

export type Announcement = { text: string; nonce: number };

/** Small polite live-region helper. Change `nonce` re-announces the same text. */
export function useAnnouncer() {
  const [announcement, setAnnouncement] = useState<Announcement>({ text: '', nonce: 0 });
  const announce = useCallback((text: string) => {
    setAnnouncement((previous) => ({ text, nonce: previous.nonce + 1 }));
  }, []);
  return { announcement, announce };
}
