// Persistent identity of the built-in host: shared key, LiveKit API secret,
// TLS certificate and ports. Secrets are encrypted with safeStorage (DPAPI).
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DEFAULT_HOST_PORTS, type HostPortsView } from '../../shared/host';
import type { SecretCipher } from '../settings';
import { createHostCertificate } from './cert';

export interface HostIdentity {
  shareKey: string;
  /** Key in the browser link: only lets people watch. */
  viewerKey: string;
  apiKey: string;
  apiSecret: string;
  certPem: string;
  keyPem: string;
  fingerprint: string;
  ports: HostPortsView;
}

interface StoredFile {
  version: 1;
  apiKey: string;
  certPem: string;
  fingerprint: string;
  ports: HostPortsView;
  /** Encrypted (base64) unless `plain` is true. */
  shareKey: string;
  /** Missing in files written before 0.3.0. */
  viewerKey?: string;
  apiSecret: string;
  keyPem: string;
  plain?: boolean;
}

const newKey = () => randomBytes(32).toString('base64url');

export class HostStore {
  private readonly path: string;
  private readonly cipher: SecretCipher;

  constructor(path: string, cipher: SecretCipher) {
    this.path = path;
    this.cipher = cipher;
  }

  /** Loads the host identity, creating it (once) on first use. */
  load(): HostIdentity {
    let identity: HostIdentity;
    let upgrade: boolean;
    try {
      const file = JSON.parse(readFileSync(this.path, 'utf8')) as StoredFile;
      const open = (v: string) => (file.plain ? v : this.cipher.decryptString(Buffer.from(v, 'base64')));
      upgrade = !file.viewerKey;
      identity = {
        shareKey: open(file.shareKey),
        viewerKey: file.viewerKey ? open(file.viewerKey) : newKey(),
        apiKey: file.apiKey,
        apiSecret: open(file.apiSecret),
        certPem: file.certPem,
        keyPem: open(file.keyPem),
        fingerprint: file.fingerprint,
        ports: { ...DEFAULT_HOST_PORTS, ...file.ports },
      };
    } catch {
      return this.create();
    }
    // Upgrade in place: existing invites must keep working.
    if (upgrade) this.save(identity);
    return identity;
  }

  /** New keys: everyone needs the new invite code or browser link. The certificate is kept. */
  rotateKey(): HostIdentity {
    const identity = { ...this.load(), shareKey: newKey(), viewerKey: newKey() };
    this.save(identity);
    return identity;
  }

  setPorts(ports: HostPortsView): HostIdentity {
    const identity = { ...this.load(), ports };
    this.save(identity);
    return identity;
  }

  private create(): HostIdentity {
    const cert = createHostCertificate();
    const identity: HostIdentity = {
      shareKey: newKey(),
      viewerKey: newKey(),
      apiKey: `API${randomBytes(8).toString('hex')}`,
      apiSecret: randomBytes(32).toString('hex'),
      certPem: cert.certPem,
      keyPem: cert.keyPem,
      fingerprint: cert.fingerprint,
      ports: { ...DEFAULT_HOST_PORTS },
    };
    this.save(identity);
    return identity;
  }

  private save(identity: HostIdentity): void {
    const plain = !this.cipher.isEncryptionAvailable();
    const seal = (v: string) => (plain ? v : this.cipher.encryptString(v).toString('base64'));
    const file: StoredFile = {
      version: 1,
      apiKey: identity.apiKey,
      certPem: identity.certPem,
      fingerprint: identity.fingerprint,
      ports: identity.ports,
      shareKey: seal(identity.shareKey),
      viewerKey: seal(identity.viewerKey),
      apiSecret: seal(identity.apiSecret),
      keyPem: seal(identity.keyPem),
      ...(plain ? { plain: true } : {}),
    };
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(file, null, 2), { mode: 0o600 });
    renameSync(tmp, this.path);
  }
}
