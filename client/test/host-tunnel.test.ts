import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CloudflareTunnel, TunnelLog } from '../src/main/host/tunnel';
import { watchLink } from '../src/shared/host';

describe('cloudflared log', () => {
  it('reports the address only once the tunnel is connected, even split across chunks', () => {
    const log = new TunnelLog();
    expect(log.push('INF Requesting new quick Tunnel on trycloudflare.com...\n')).toBeNull();
    expect(log.push('INF |  https://some-random-wo')).toBeNull();
    expect(log.push('rds.trycloudflare.com  |\n')).toBeNull();
    expect(log.push('INF Registered tunnel conn')).toBeNull();
    expect(log.push('ection connIndex=0\n')).toBe('https://some-random-words.trycloudflare.com');
  });

  it('does not mistake the API address in an error for the tunnel', () => {
    expect(new TunnelLog().push('ERR Post "https://api.trycloudflare.com/tunnel": timeout\nRegistered tunnel connection')).toBeNull();
  });
});

describe('CloudflareTunnel', () => {
  it('reports the failure when cloudflared cannot run, so the direct link is used', async () => {
    const workDir = mkdtempSync(join(tmpdir(), 'sl-tunnel-'));
    let tunnel: CloudflareTunnel | undefined;
    try {
      const reason = await new Promise<string>((resolve, reject) => {
        tunnel = new CloudflareTunnel({
          binary: join(workDir, 'missing.exe'),
          workDir,
          port: 1,
          fetchText: async () => '',
          onUp: () => reject(new Error('unexpected')),
          onDown: resolve,
        });
        tunnel.start();
      });
      expect(reason).toContain('cloudflared.exe');
    } finally {
      tunnel?.stop();
      rmSync(workDir, { recursive: true, force: true, maxRetries: 5 });
    }
  });
});

describe('watchLink', () => {
  it('keeps the key out of what is sent to the server', () => {
    const url = new URL(watchLink('https://a.trycloudflare.com', 'KEY'));
    expect(url.pathname).toBe('/assistir');
    expect(url.search).toBe('');
    expect(url.hash).toBe('#KEY');
  });
});
