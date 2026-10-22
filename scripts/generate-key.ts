// Generates the shared key (once) and the LiveKit API credentials, writing them
// into server/.env. Zero dependencies: runs with plain Node >= 22.18
// (native TypeScript type stripping):
//
//   node scripts/generate-key.ts            # create if missing, print the key
//   node scripts/generate-key.ts --rotate   # replace SHARE_KEY (friends need the new one)
//   node scripts/generate-key.ts --env path/to/.env
//
// On the VPS (no Node installed) setup-vps.sh runs it inside node:24-alpine.
import { randomBytes } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

interface Args {
  envPath: string;
  rotate: boolean;
  quiet: boolean;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { envPath: join(repoRoot, 'server', '.env'), rotate: false, quiet: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--rotate') args.rotate = true;
    else if (arg === '--quiet') args.quiet = true;
    else if (arg === '--env') {
      const value = argv[++i];
      if (!value) throw new Error('--env needs a path');
      args.envPath = resolve(value);
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  return args;
}

/** Reads KEY=VALUE pairs while keeping the original lines (comments, order). */
function readEnv(path: string): { lines: string[]; values: Map<string, string> } {
  const lines = readFileSync(path, 'utf8').split(/\r?\n/);
  const values = new Map<string, string>();
  for (const line of lines) {
    const m = /^\s*([A-Z0-9_]+)\s*=(.*)$/.exec(line);
    if (m?.[1] !== undefined) values.set(m[1], (m[2] ?? '').trim());
  }
  return { lines, values };
}

function setValue(lines: string[], key: string, value: string): void {
  const index = lines.findIndex((l) => new RegExp(`^\\s*${key}\\s*=`).test(l));
  if (index >= 0) lines[index] = `${key}=${value}`;
  else lines.push(`${key}=${value}`);
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));

  if (!existsSync(args.envPath)) {
    const example = join(dirname(args.envPath), '.env.example');
    if (existsSync(example)) copyFileSync(example, args.envPath);
    else writeFileSync(args.envPath, '');
  }

  const { lines, values } = readEnv(args.envPath);
  const changed: string[] = [];

  let shareKey = values.get('SHARE_KEY') ?? '';
  if (!shareKey || args.rotate) {
    // 32 random bytes, base64url: 43 chars, URL/shell/YAML safe.
    shareKey = randomBytes(32).toString('base64url');
    setValue(lines, 'SHARE_KEY', shareKey);
    changed.push('SHARE_KEY');
  }
  if (!values.get('LIVEKIT_API_KEY')) {
    setValue(lines, 'LIVEKIT_API_KEY', `API${randomBytes(8).toString('hex')}`);
    changed.push('LIVEKIT_API_KEY');
  }
  if (!values.get('LIVEKIT_API_SECRET')) {
    // Hex keeps it safe inside the YAML that docker compose interpolates.
    setValue(lines, 'LIVEKIT_API_SECRET', randomBytes(32).toString('hex'));
    changed.push('LIVEKIT_API_SECRET');
  }

  if (changed.length > 0) {
    writeFileSync(args.envPath, lines.join('\n').replace(/\n*$/, '\n'), { mode: 0o600 });
  }
  try {
    chmodSync(args.envPath, 0o600);
  } catch {
    // chmod is best-effort (no-op on Windows).
  }

  if (args.quiet) return;
  console.log(changed.length > 0 ? `Updated ${args.envPath}: ${changed.join(', ')}` : `${args.envPath} already has all keys.`);
  if (args.rotate) {
    console.log('SHARE_KEY rotated. Restart the stack: docker compose -f server/docker-compose.yml up -d');
  }
  console.log('');
  console.log('Share this key with your friends (via a private channel):');
  console.log('');
  console.log(`    ${shareKey}`);
  console.log('');
}

main();
