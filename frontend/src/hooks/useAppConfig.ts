import { useEffect, useState } from 'react';
import { api, type AppConfig } from '../lib/api';

export const DEFAULT_CONFIG: AppConfig = {
  recognition_mode: 'mock',
  live_ready: true,
  avatar_mode: 'mock',
  avatar_ready: false,
  max_video_mb: 30,
  max_recording_seconds: 15,
  max_youtube_seconds: 60,
  retention_days: 7,
  patient_session_hours: 24,
};

export function useAppConfig(): { config: AppConfig; loaded: boolean } {
  const [config, setConfig] = useState<AppConfig>(DEFAULT_CONFIG);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    api<AppConfig>('config/')
      .then((value) => {
        if (active) setConfig(value);
      })
      .catch(() => {
        // Keep safe defaults; mock mode still works without config.
      })
      .finally(() => {
        if (active) setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  return { config, loaded };
}
