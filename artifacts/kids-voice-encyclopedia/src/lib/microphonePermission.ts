/** Ask the browser to suppress the guide voice acoustically and keep the
 * child's voice clear. These are ideal constraints so unsupported options
 * never prevent recording. */
export const CHILD_VOICE_MIC_CONSTRAINTS: MediaStreamConstraints = {
  audio: {
    echoCancellation: { ideal: true },
    noiseSuppression: { ideal: true },
  },
};

// One microphone stream is shared for the whole app session. iOS Safari
// asks for microphone permission again whenever a stream has been fully
// released and a new one is requested, so acquiring a fresh stream for
// every take (and "priming" with a throwaway stream) made the permission
// dialog appear over and over. The shared stream is acquired once — at
// the first explicit recording action — and reused by every later
// recording in the same session. It is released when the app goes into
// the background, and the cache is dropped if a track ends on its own.
// Note: iOS does not let a web app keep the permission across a full app
// restart, so the first recording after a relaunch still asks once.
let sharedStream: MediaStream | null = null;
let sharedPending: Promise<MediaStream> | null = null;

function streamIsLive(stream: MediaStream): boolean {
  const tracks = stream.getTracks();
  return tracks.length > 0 && tracks.every((track) => track.readyState === 'live');
}

export async function acquireMicStream(
  mediaDevices: Pick<MediaDevices, 'getUserMedia'>,
): Promise<MediaStream> {
  if (sharedStream && streamIsLive(sharedStream)) return sharedStream;
  if (sharedStream) sharedStream = null;
  if (!sharedPending) {
    sharedPending = mediaDevices.getUserMedia(CHILD_VOICE_MIC_CONSTRAINTS).then(
      (stream) => {
        sharedStream = stream;
        sharedPending = null;
        for (const track of stream.getTracks()) {
          track.addEventListener?.('ended', () => { if (sharedStream === stream) sharedStream = null; });
        }
        return stream;
      },
      (error: unknown) => { sharedPending = null; throw error; },
    );
  }
  return sharedPending;
}

export function releaseSharedMicStream(): void {
  if (sharedPending) return;
  sharedStream?.getTracks().forEach((track) => { try { track.stop(); } catch { /* already stopped */ } });
  sharedStream = null;
}

/** Prime the shared microphone stream during an explicit user action, so
 * the recording that follows reuses it without asking a second time. */
export async function primeMicrophonePermission(
  mediaDevices: Pick<MediaDevices, 'getUserMedia'>,
): Promise<void> {
  await acquireMicStream(mediaDevices);
}

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) releaseSharedMicStream();
  });
}
