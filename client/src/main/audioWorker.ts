// Runs in an Electron utilityProcess: hosts the native WASAPI capture addon so
// a native crash cannot take the app down. PCM goes straight to the renderer
// through a MessagePort; status goes back to main.
import type { MessagePortMain } from 'electron';
import type { AudioCaptureInstance, NativeAudio } from '@sharelite/native';
import type { AudioSupport, WorkerEvent, WorkerRequest } from '../shared/audio';

const parent = process.parentPort;
let native: NativeAudio | null = null;
let loadError: string | null = null;
let capture: AudioCaptureInstance | null = null;
let port: MessagePortMain | null = null;

function send(event: WorkerEvent): void {
  parent.postMessage(event);
}

function loadNative(): NativeAudio | null {
  if (native || loadError) return native;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    native = (require(process.env.SHARELITE_NATIVE_PATH!) as NativeAudio) ?? null;
  } catch (err) {
    loadError = err instanceof Error ? err.message : String(err);
  }
  return native;
}

function support(): AudioSupport {
  if (process.env.SHARELITE_SIMULATE_OLD_WINDOWS) {
    return { supported: false, build: 19045, minBuild: 20348, reason: 'Seu Windows (build 19045) não suporta captura de áudio por aplicativo (requer 20348+).' };
  }
  const n = loadNative();
  if (!n) return { supported: false, build: 0, minBuild: 20348, reason: `Módulo de áudio indisponível (${loadError}).` };
  const s = n.isSupported();
  return s.supported
    ? s
    : { ...s, reason: `Seu Windows (build ${s.build}) não suporta captura de áudio por aplicativo (requer ${s.minBuild}+).` };
}

function stop(): void {
  capture?.stop();
  capture = null;
  port?.close();
  port = null;
}

parent.on('message', (event) => {
  const msg = event.data as WorkerRequest;
  try {
    if (msg.type === 'support') {
      send({ type: 'support', support: support() });
    } else if (msg.type === 'start') {
      stop();
      const n = loadNative();
      if (!n || !support().supported) throw new Error('audio capture not supported');
      const p = event.ports[0];
      if (!p) throw new Error('missing PCM port');
      port = p;
      port.start();
      capture = new n.AudioCapture(
        msg.options,
        (pcm) => port?.postMessage(pcm),
        (status) => send({ type: 'status', status }),
      );
      send({ type: 'started' });
    } else if (msg.type === 'stop') {
      stop();
      send({ type: 'stopped' });
    }
  } catch (err) {
    stop();
    send({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
});
