// Minimal self-signed X.509 (ECDSA P-256 / SHA-256) for the built-in host.
// Node can make keys but not certificates, so the DER is assembled here.
// Clients do not trust it through a CA: they pin its SHA-256 fingerprint,
// which travels inside the invite code.
import { generateKeyPairSync, randomBytes, sign, X509Certificate } from 'node:crypto';

export interface HostCertificate {
  certPem: string;
  keyPem: string;
  /** "AB:CD:..." SHA-256 of the DER certificate (X509Certificate.fingerprint256). */
  fingerprint: string;
}

// ---- tiny DER encoder -------------------------------------------------------

function len(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n]);
  const bytes: number[] = [];
  for (let v = n; v > 0; v >>= 8) bytes.unshift(v & 0xff);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function tlv(tag: number, value: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), len(value.length), value]);
}

const seq = (...items: Buffer[]) => tlv(0x30, Buffer.concat(items));
const set = (...items: Buffer[]) => tlv(0x31, Buffer.concat(items));
const octets = (b: Buffer) => tlv(0x04, b);
const utf8 = (s: string) => tlv(0x0c, Buffer.from(s, 'utf8'));
const explicit = (n: number, inner: Buffer) => tlv(0xa0 + n, inner);

function integer(bytes: Buffer): Buffer {
  // Positive INTEGER: strip leading zeros, add one back if the high bit is set.
  let b = bytes;
  while (b.length > 1 && b[0] === 0 && (b[1]! & 0x80) === 0) b = b.subarray(1);
  if ((b[0]! & 0x80) !== 0) b = Buffer.concat([Buffer.from([0]), b]);
  return tlv(0x02, b);
}

function oid(dotted: string): Buffer {
  const parts = dotted.split('.').map(Number);
  const out: number[] = [40 * parts[0]! + parts[1]!];
  for (const p of parts.slice(2)) {
    const chunk: number[] = [p & 0x7f];
    for (let v = p >> 7; v > 0; v >>= 7) chunk.unshift((v & 0x7f) | 0x80);
    out.push(...chunk);
  }
  return tlv(0x06, Buffer.from(out));
}

function time(date: Date): Buffer {
  // UTCTime (YYMMDDHHMMSSZ) up to 2049, GeneralizedTime after.
  const iso = date.toISOString().replace(/[-:T]/g, '').slice(0, 14) + 'Z';
  return date.getUTCFullYear() < 2050 ? tlv(0x17, Buffer.from(iso.slice(2))) : tlv(0x18, Buffer.from(iso));
}

const ECDSA_WITH_SHA256 = seq(oid('1.2.840.10045.4.3.2'));

// ---- certificate ---------------------------------------------------------------

export function createHostCertificate(commonName = 'ShareLite Host', years = 20): HostCertificate {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const spki = publicKey.export({ type: 'spki', format: 'der' });

  const name = seq(set(seq(oid('2.5.4.3'), utf8(commonName))));
  const notBefore = new Date(Date.now() - 24 * 3600_000);
  const notAfter = new Date(notBefore.getTime() + years * 365 * 24 * 3600_000);

  const extensions = explicit(
    3,
    seq(
      // basicConstraints: not a CA
      seq(oid('2.5.29.19'), octets(seq())),
      // subjectAltName: DNS "sharelite.local" and IP 127.0.0.1 (cosmetic: clients pin the fingerprint)
      seq(
        oid('2.5.29.17'),
        octets(seq(tlv(0x82, Buffer.from('sharelite.local')), tlv(0x87, Buffer.from([127, 0, 0, 1])))),
      ),
    ),
  );

  const tbs = seq(
    explicit(0, integer(Buffer.from([2]))), // v3
    integer(randomBytes(16)),
    ECDSA_WITH_SHA256,
    name,
    seq(time(notBefore), time(notAfter)),
    name,
    spki,
    extensions,
  );
  const signature = sign('sha256', tbs, privateKey); // DER-encoded ECDSA signature
  const der = seq(tbs, ECDSA_WITH_SHA256, tlv(0x03, Buffer.concat([Buffer.from([0]), signature])));

  const certPem = `-----BEGIN CERTIFICATE-----\n${der
    .toString('base64')
    .match(/.{1,64}/g)!
    .join('\n')}\n-----END CERTIFICATE-----\n`;
  const keyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  return { certPem, keyPem, fingerprint: new X509Certificate(certPem).fingerprint256 };
}

/** Fingerprint of a PEM certificate in the same format as HostCertificate.fingerprint. */
export function fingerprintOf(certPem: string): string {
  return new X509Certificate(certPem).fingerprint256;
}
