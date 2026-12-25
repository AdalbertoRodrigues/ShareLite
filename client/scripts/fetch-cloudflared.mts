// Downloads cloudflared.exe (Windows x64), used by the built-in host for the
// browser link, into client/vendor/cloudflared/, verifying a pinned SHA-256.
//
//   node scripts/fetch-cloudflared.mts
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Update both together (the hash is in the release notes on GitHub).
const VERSION = '2026.12.2';
const SHA256 = '6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264';

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'cloudflared');
const exe = join(outDir, 'cloudflared.exe');
const license = join(outDir, 'LICENSE');
const stamp = join(outDir, 'VERSION');

if (existsSync(exe) && existsSync(license) && existsSync(stamp) && readFileSync(stamp, 'utf8').trim() === VERSION) {
  console.log(`cloudflared ${VERSION} already present`);
  process.exit(0);
}

async function download(url: string): Promise<Buffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

const binary = await download(
  `https://github.com/cloudflare/cloudflared/releases/download/${VERSION}/cloudflared-windows-amd64.exe`,
);
const actual = createHash('sha256').update(binary).digest('hex');
if (actual !== SHA256) throw new Error(`checksum mismatch for cloudflared ${VERSION}: ${actual} != ${SHA256}`);

mkdirSync(outDir, { recursive: true });
writeFileSync(exe, binary);
// Apache-2.0: the license ships with the binary.
writeFileSync(license, await download(`https://raw.githubusercontent.com/cloudflare/cloudflared/${VERSION}/LICENSE`));
writeFileSync(stamp, VERSION);
console.log(`cloudflared ${VERSION} -> ${exe} (sha256 verified)`);
