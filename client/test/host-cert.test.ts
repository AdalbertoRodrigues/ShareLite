import { connect } from 'node:tls';
import { createServer } from 'node:https';
import { createPrivateKey, X509Certificate } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { createHostCertificate, fingerprintOf } from '../src/main/host/cert';

describe('self-signed host certificate', () => {
  const cert = createHostCertificate();

  it('is a valid, self-signed, long-lived X.509 certificate', () => {
    const x = new X509Certificate(cert.certPem);
    expect(x.subject).toContain('CN=ShareLite Host');
    expect(x.issuer).toBe(x.subject);
    expect(x.verify(x.publicKey)).toBe(true);
    expect(x.ca).toBe(false);
    expect(x.subjectAltName).toContain('IP Address:127.0.0.1');
    expect(new Date(x.validTo).getFullYear()).toBeGreaterThan(new Date().getFullYear() + 10);
    expect(x.checkPrivateKey(createPrivateKey(cert.keyPem))).toBe(true);
  });

  it('has a stable SHA-256 fingerprint and every certificate is unique', () => {
    expect(cert.fingerprint).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
    expect(fingerprintOf(cert.certPem)).toBe(cert.fingerprint);
    expect(createHostCertificate().fingerprint).not.toBe(cert.fingerprint);
  });

  it('serves TLS and can be pinned by fingerprint', async () => {
    const server = createServer({ cert: cert.certPem, key: cert.keyPem }, (_req, res) => res.end('ok'));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as AddressInfo;
    const seen = await new Promise<string>((resolve, reject) => {
      const socket = connect({ host: '127.0.0.1', port, rejectUnauthorized: false }, () => {
        const pem = `-----BEGIN CERTIFICATE-----\n${socket.getPeerCertificate().raw.toString('base64')}\n-----END CERTIFICATE-----`;
        socket.end();
        resolve(new X509Certificate(pem).fingerprint256);
      });
      socket.on('error', reject);
    });
    server.close();
    expect(seen).toBe(cert.fingerprint);
  });
});
