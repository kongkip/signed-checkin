import { useCallback, useEffect, useRef, useState } from 'react';

export type CameraState = 'idle' | 'starting' | 'ready' | 'countdown' | 'recording';

const COUNTDOWN_SECONDS = 3;

const MIME_CANDIDATES = [
  'video/mp4',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
];

function cameraErrorMessage(caught: unknown): string {
  const name = caught instanceof DOMException ? caught.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Camera access is blocked. Allow camera access in your browser, or upload a video instead.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'No camera was found on this device. Upload a video instead.';
  }
  if (name === 'NotReadableError' || name === 'AbortError') {
    return 'The camera is busy or unavailable. Close other apps using it, or upload a video instead.';
  }
  return 'The camera could not be started. Try again or upload a video instead.';
}

/**
 * Owns the camera stream and MediaRecorder lifecycle. The camera is previewed
 * before recording starts so patients can check their framing first.
 */
export function useCameraRecorder(options: {
  maxSeconds: number;
  onRecorded: (file: File) => void;
}) {
  const { maxSeconds, onRecorded } = options;
  const onRecordedRef = useRef(onRecorded);
  onRecordedRef.current = onRecorded;

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timeoutRef = useRef<number | undefined>(undefined);
  const tickRef = useRef<number | undefined>(undefined);
  const startedAtRef = useRef(0);
  const maxSecondsRef = useRef(maxSeconds);
  maxSecondsRef.current = maxSeconds;

  const [state, setState] = useState<CameraState>('idle');
  const [countdown, setCountdown] = useState(COUNTDOWN_SECONDS);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState('');
  const [supported] = useState(
    () =>
      typeof window !== 'undefined' &&
      typeof MediaRecorder !== 'undefined' &&
      !!navigator.mediaDevices?.getUserMedia,
  );

  const clearTimers = useCallback(() => {
    window.clearTimeout(timeoutRef.current);
    window.clearInterval(tickRef.current);
    timeoutRef.current = undefined;
    tickRef.current = undefined;
  }, []);

  const stopTracks = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    const video = videoRef.current;
    if (video) video.srcObject = null;
  }, []);

  const release = useCallback(() => {
    clearTimers();
    const recorder = recorderRef.current;
    if (recorder && recorder.state === 'recording') {
      recorder.onstop = null;
      recorder.onerror = null;
      try {
        recorder.stop();
      } catch {
        // Recorder already stopped.
      }
    }
    recorderRef.current = null;
    chunksRef.current = [];
    stopTracks();
  }, [clearTimers, stopTracks]);

  useEffect(() => {
    return () => {
      release();
    };
  }, [release]);

  // The <video> element mounts when the camera state leaves "idle", which can
  // happen after getUserMedia resolves. Attach the stream whenever both exist.
  useEffect(() => {
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!video || !stream) return;
    if (video.srcObject !== stream) {
      video.srcObject = stream;
      void video.play().catch(() => {
        // Some browsers need a user gesture before playback; recording still works.
      });
    }
  }, [state]);

  const startCamera = useCallback(async (): Promise<boolean> => {
    setError('');
    if (!supported) {
      setError('This browser can’t record video. Upload a video instead.');
      return false;
    }
    setState('starting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
        audio: false,
      });
      streamRef.current = stream;
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        try {
          await video.play();
        } catch {
          // Some browsers need a user gesture before playback; recording still works.
        }
      }
      setState('ready');
      return true;
    } catch (caught) {
      clearTimers();
      stopTracks();
      setState('idle');
      setError(cameraErrorMessage(caught));
      return false;
    }
  }, [clearTimers, stopTracks, supported]);

  function stopRecording() {
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
  }

  const beginRecording = useCallback(() => {
    clearTimers();
    const stream = streamRef.current;
    if (!stream || recorderRef.current?.state === 'recording') return;
    setError('');
    try {
      const mimeType = MIME_CANDIDATES.find((item) => MediaRecorder.isTypeSupported(item)) || '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderRef.current = recorder;
      chunksRef.current = [];

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        clearTimers();
        stopTracks();
        recorderRef.current = null;
        chunksRef.current = [];
        setState('idle');
        setElapsed(0);
        setError('Recording failed. Please try again or upload a video.');
      };
      recorder.onstop = () => {
        clearTimers();
        stopTracks();
        recorderRef.current = null;
        setState('idle');
        setElapsed(0);
        const rawType = (recorder.mimeType || mimeType || 'video/webm').split(';')[0].toLowerCase();
        const finalType =
          rawType === 'video/mp4'
            ? 'video/mp4'
            : rawType === 'video/quicktime'
              ? 'video/quicktime'
              : 'video/webm';
        const blob = new Blob(chunksRef.current, { type: finalType });
        chunksRef.current = [];
        if (!blob.size) {
          setError('The recording was empty. Please try again.');
          return;
        }
        const extension = finalType === 'video/mp4' ? 'mp4' : finalType === 'video/quicktime' ? 'mov' : 'webm';
        onRecordedRef.current(
          new File([blob], `recording.${extension}`, { type: finalType }),
        );
      };

      recorder.start(1000);
      setState('recording');
      setElapsed(0);
      startedAtRef.current = Date.now();
      tickRef.current = window.setInterval(() => {
        const seconds = Math.min(
          maxSecondsRef.current,
          (Date.now() - startedAtRef.current) / 1000,
        );
        setElapsed(seconds);
      }, 200);
      timeoutRef.current = window.setTimeout(stopRecording, maxSecondsRef.current * 1000);
    } catch {
      clearTimers();
      stopTracks();
      recorderRef.current = null;
      setState('idle');
      setError('Recording could not start. Please try again or upload a video.');
    }
  }, [clearTimers, stopTracks]);

  function startRecording() {
    if (state !== 'ready' || timeoutRef.current !== undefined) return;
    setCountdown(COUNTDOWN_SECONDS);
    setState('countdown');

    const duration = COUNTDOWN_SECONDS * 1000;
    const deadline = performance.now() + duration;
    tickRef.current = window.setInterval(() => {
      setCountdown(Math.max(1, Math.ceil((deadline - performance.now()) / 1000)));
    }, 100);
    timeoutRef.current = window.setTimeout(beginRecording, duration);
  }

  const stopCamera = useCallback(() => {
    release();
    setElapsed(0);
    setState('idle');
  }, [release]);

  const clearError = useCallback(() => setError(''), []);

  return {
    videoRef,
    state,
    countdown,
    elapsed,
    error,
    supported,
    setError,
    clearError,
    startCamera,
    startRecording,
    stopRecording,
    stopCamera,
  };
}
