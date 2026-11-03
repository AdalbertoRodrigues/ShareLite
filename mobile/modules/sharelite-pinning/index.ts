// Certificate pinning for servers hosted with the desktop app's "Hospedar"
// (self-signed certificate, fingerprint carried by the invite code).
import { requireNativeModule } from 'expo-modules-core';

interface SharelitePinningModule {
  setPin(host: string, fingerprint: string): void;
  clearPins(): void;
  presentedFingerprint(host: string, port: number): Promise<string | null>;
}

const native = requireNativeModule<SharelitePinningModule>('SharelitePinning');

/** From now on, `host` is trusted only with the certificate `fingerprint` ("AB:CD:..."). */
export function setPin(host: string, fingerprint: string): void {
  native.setPin(host, fingerprint);
}

export function clearPins(): void {
  native.clearPins();
}

/** Compares the certificate the server presents with the pinned one. */
export async function checkPin(
  host: string,
  port: number,
  fingerprint: string,
): Promise<'match' | 'mismatch' | 'unreachable'> {
  const seen = await native.presentedFingerprint(host, port);
  if (!seen) return 'unreachable';
  return seen === fingerprint.toUpperCase() ? 'match' : 'mismatch';
}
