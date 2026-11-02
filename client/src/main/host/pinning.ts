// Pre-flight check for pinned (self-hosted) servers. Done with Node's TLS,
// outside Chromium, so Chromium never sees a certificate that does not match
// the pin: it would cache that rejection and keep failing even after the user
// pastes a correct invite.
import { X509Certificate } from 'node:crypto';
import { connect } from 'node:tls';

export type PinCheck = 'match' | 'mismatch' | 'unreachable';

export function presentedFingerprint(host: string, port: number, timeoutMs = 5000): Promise<string | null> {
  return new Promise((resolve) => {
    const socket = connect({ host, port, rejectUnauthorized: false, timeout: timeoutMs });
    const done = (value: string | null) => {
      socket.destroy();
      resolve(value);
    };
    socket.once('secureConnect', () => {
      const raw = socket.getPeerCertificate().raw;
      if (!raw) return done(null);
      const pem = `-----BEGIN CERTIFICATE-----\n${raw.toString('base64')}\n-----END CERTIFICATE-----`;
      done(new X509Certificate(pem).fingerprint256);
    });
    socket.once('timeout', () => done(null));
    socket.once('error', () => done(null));
  });
}

export async function checkPin(host: string, port: number, fingerprint: string): Promise<PinCheck> {
  const seen = await presentedFingerprint(host, port);
  if (seen === null) return 'unreachable';
  return seen === fingerprint ? 'match' : 'mismatch';
}
