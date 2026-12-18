import { useEffect, useState } from 'react';

/** Creates (and revokes) an object URL for a local file or blob. */
export function useObjectUrl(value: Blob | File | null): string {
  const [url, setUrl] = useState('');

  useEffect(() => {
    if (!value) {
      setUrl('');
      return;
    }
    const next = URL.createObjectURL(value);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [value]);

  return url;
}
