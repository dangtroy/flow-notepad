/**
 * Records from the microphone and hands back a small WAV file (16 kHz mono),
 * the one format every browser can produce and Gemini always accepts.
 */

export const MAX_RECORDING_SECONDS = 5 * 60;
const SAMPLE_RATE = 16_000;

export type Recording = { base64: string; mimeType: "audio/wav"; seconds: number };

export type Recorder = {
  stop: () => Promise<Recording>;
  cancel: () => void;
  /** 0..1 loudness right now, for a simple level meter. */
  level: () => number;
};

export function canRecord(): boolean {
  return (
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof window !== "undefined" &&
    "MediaRecorder" in window
  );
}

export async function startRecording(): Promise<Recorder> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true },
  });
  const recorder = new MediaRecorder(stream);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => {
    if (event.data.size) chunks.push(event.data);
  };
  const started = Date.now();
  recorder.start(250);

  // A tiny analyser for the level meter.
  const meterContext = new AudioContext();
  const analyser = meterContext.createAnalyser();
  analyser.fftSize = 512;
  meterContext.createMediaStreamSource(stream).connect(analyser);
  const samples = new Uint8Array(analyser.fftSize);

  const release = () => {
    stream.getTracks().forEach((track) => track.stop());
    void meterContext.close().catch(() => undefined);
  };

  return {
    level() {
      analyser.getByteTimeDomainData(samples);
      let peak = 0;
      for (const value of samples) peak = Math.max(peak, Math.abs(value - 128));
      return Math.min(1, peak / 64);
    },
    cancel() {
      if (recorder.state !== "inactive") recorder.stop();
      release();
    },
    stop() {
      return new Promise<Recording>((resolve, reject) => {
        recorder.onstop = async () => {
          release();
          try {
            const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
            const wav = await toWav(blob);
            resolve({
              base64: await toBase64(wav),
              mimeType: "audio/wav",
              seconds: Math.round((Date.now() - started) / 1000),
            });
          } catch (error) {
            reject(error instanceof Error ? error : new Error("Couldn't read the recording"));
          }
        };
        if (recorder.state !== "inactive") recorder.stop();
      });
    },
  };
}

async function toWav(blob: Blob): Promise<Blob> {
  const buffer = await blob.arrayBuffer();
  const context = new AudioContext();
  let decoded: AudioBuffer;
  try {
    decoded = await context.decodeAudioData(buffer);
  } finally {
    void context.close().catch(() => undefined);
  }
  // Mix down to mono at 16 kHz: plenty for speech, and a fifth of the size.
  const length = Math.max(1, Math.ceil(decoded.duration * SAMPLE_RATE));
  const offline = new OfflineAudioContext(1, length, SAMPLE_RATE);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();
  const rendered = await offline.startRendering();
  return encodeWav(rendered.getChannelData(0), SAMPLE_RATE);
}

function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const write = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  write(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]!));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([view], { type: "audio/wav" });
}

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new Error("Couldn't read the recording"));
    reader.readAsDataURL(blob);
  });
}
