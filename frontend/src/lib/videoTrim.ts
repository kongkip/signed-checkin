export async function readVideoDuration(file: File): Promise<number> {
  const { Input, BlobSource, MP4, QTFF, WEBM } = await import('mediabunny');
  const input = new Input({ formats: [MP4, QTFF, WEBM], source: new BlobSource(file) });
  try {
    const [start, end] = await Promise.all([input.getFirstTimestamp(), input.computeDuration()]);
    return end - Math.max(0, start);
  } finally {
    input.dispose();
  }
}

export async function trimVideoEnd(file: File, endTime: number, signal: AbortSignal): Promise<File> {
  const {
    Input, BlobSource, MP4, QTFF, WEBM, Output, BufferTarget,
    Mp4OutputFormat, MovOutputFormat, WebMOutputFormat, Conversion,
  } = await import('mediabunny');
  signal.throwIfAborted();
  const input = new Input({ formats: [MP4, QTFF, WEBM], source: new BlobSource(file) });
  try {
    const [video, start] = await Promise.all([input.getPrimaryVideoTrack(), input.getFirstTimestamp()]);
    const contentType = file.type.split(';', 1)[0];
    const format = contentType === 'video/webm' ? new WebMOutputFormat()
      : contentType === 'video/quicktime' ? new MovOutputFormat() : new Mp4OutputFormat();
    const target = new BufferTarget();
    const output = new Output({ format, target });
    const conversion = await Conversion.init({
      input,
      output,
      trim: { end: Math.max(0, start) + endTime },
      copy: { boundaryPolicy: 'shrink' },
    });
    if (!video || !conversion.isValid || !conversion.utilizedTracks.includes(video)) {
      throw new Error('This video format can’t be trimmed in this browser.');
    }

    signal.throwIfAborted();
    const cancel = () => { void conversion.cancel().catch(() => {}); };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      await conversion.execute();
      signal.throwIfAborted();
    } finally {
      signal.removeEventListener('abort', cancel);
    }
    if (!target.buffer?.byteLength) throw new Error('The trimmed video is empty. Choose a later end point.');
    return new File([target.buffer], file.name, { type: contentType });
  } finally {
    input.dispose();
  }
}
