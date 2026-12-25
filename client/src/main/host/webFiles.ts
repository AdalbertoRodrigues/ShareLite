// The watch-only page, read once into memory when the host starts. Requests
// are looked up in this map, so no request path ever reaches the file system.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { WATCH_PATH } from '../../shared/host';

export interface WebFile {
  body: Buffer;
  headers: Record<string, string>;
}

const TYPES: Record<string, string> = {
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
};

const COMMON = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };

/** Empty when the page was not built (npm run dev without a previous build). */
export function loadWebFiles(dir: string): Map<string, WebFile> {
  const files = new Map<string, WebFile>();
  try {
    files.set(WATCH_PATH, {
      body: readFileSync(join(dir, 'web.html')),
      headers: {
        ...COMMON,
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        // The rest of the policy is in the page itself (electron.vite.config.ts).
        'content-security-policy': "frame-ancestors 'none'",
        'x-robots-tag': 'noindex',
      },
    });
    for (const name of readdirSync(join(dir, 'assets'))) {
      const type = TYPES[name.split('.').at(-1) ?? ''];
      if (!type) continue;
      files.set(`/assets/${name}`, {
        body: readFileSync(join(dir, 'assets', name)),
        // File names carry a content hash.
        headers: { ...COMMON, 'content-type': type, 'cache-control': 'public, max-age=31536000, immutable' },
      });
    }
  } catch (err) {
    console.warn('[host] browser page not available:', err instanceof Error ? err.message : err);
  }
  return files;
}
