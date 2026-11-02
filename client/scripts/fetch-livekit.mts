// Downloads livekit-server.exe (Windows x64) for the built-in host into
// client/vendor/livekit/, verifying the SHA-256 published with the release.
//
//   node scripts/fetch-livekit.mts
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

// Keep in sync with the server image tag (server/docker-compose.yml).
const VERSION = '1.13.7';
const ASSET = `livekit_${VERSION}_windows_amd64.zip`;
const BASE = `https://github.com/livekit/livekit/releases/download/v${VERSION}`;

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'livekit');
const exe = join(outDir, 'livekit-server.exe');
const stamp = join(outDir, 'VERSION');

if (existsSync(exe) && existsSync(join(outDir, 'LICENSE')) && existsSync(stamp) && readFileSync(stamp, 'utf8').trim() === VERSION) {
  console.log(`livekit-server ${VERSION} already present`);
  process.exit(0);
}

async function download(url: string): Promise<Buffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

const checksums = (await download(`${BASE}/checksums.txt`)).toString('utf8');
const expected = checksums
  .split('\n')
  .map((l) => l.trim().split(/\s+/))
  .find(([, name]) => name === ASSET)?.[0];
if (!expected) throw new Error(`${ASSET} is not listed in checksums.txt`);

const zip = await download(`${BASE}/${ASSET}`);
const actual = createHash('sha256').update(zip).digest('hex');
if (actual !== expected) throw new Error(`checksum mismatch for ${ASSET}: ${actual} != ${expected}`);

/** Extracts one file from a ZIP (central directory lookup; stored or deflated). */
function extract(archive: Buffer, wanted: string): Buffer {
  const eocd = archive.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('not a zip file');
  let offset = archive.readUInt32LE(eocd + 16);
  const entries = archive.readUInt16LE(eocd + 10);
  for (let i = 0; i < entries; i++) {
    const method = archive.readUInt16LE(offset + 10);
    const compressed = archive.readUInt32LE(offset + 20);
    const nameLen = archive.readUInt16LE(offset + 28);
    const extraLen = archive.readUInt16LE(offset + 30);
    const commentLen = archive.readUInt16LE(offset + 32);
    const local = archive.readUInt32LE(offset + 42);
    const name = archive.toString('utf8', offset + 46, offset + 46 + nameLen);
    if (name.replace(/^.*\//, '') === wanted) {
      const dataStart = local + 30 + archive.readUInt16LE(local + 26) + archive.readUInt16LE(local + 28);
      const data = archive.subarray(dataStart, dataStart + compressed);
      if (method === 0) return Buffer.from(data);
      if (method === 8) return inflateRawSync(data);
      throw new Error(`unsupported zip method ${method}`);
    }
    offset += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error(`${wanted} not found in ${ASSET}`);
}

mkdirSync(outDir, { recursive: true });
writeFileSync(exe, extract(zip, 'livekit-server.exe'));
// Apache-2.0: the license ships with the binary.
writeFileSync(join(outDir, 'LICENSE'), extract(zip, 'LICENSE'));
writeFileSync(stamp, VERSION);
console.log(`livekit-server ${VERSION} -> ${exe} (sha256 of ${ASSET} verified)`);
