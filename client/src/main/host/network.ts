// Host networking helpers: public IP, default gateway, Windows Firewall rules.
import { execFile } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { createServer } from 'node:net';
import { promisify } from 'node:util';

const run = promisify(execFile);

export type FetchText = (url: string) => Promise<string>;

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export function isPrivateOrCgnat(ip: string): boolean {
  const m = IPV4.exec(ip);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254);
}

/**
 * What sits between the router and the Internet, from the router's WAN
 * address (read over UPnP) and the public IP:
 * - 'none': the router holds the public IP; its port mappings are enough.
 * - 'double': the WAN is a LAN address (10/8, 172.16/12, 192.168/16), so
 *   another home router (usually the ISP modem) is in front and needs the
 *   same ports forwarded to this router, a DMZ, or bridge mode.
 * - 'cgnat': the ISP shares the public IP (100.64/10, or a different public
 *   address); nothing at home can open ports.
 */
export function classifyRouterWan(routerIp: string | null, publicIp: string): 'none' | 'double' | 'cgnat' {
  if (routerIp === null || routerIp === publicIp) return 'none';
  const m = IPV4.exec(routerIp);
  const [a, b] = m ? [Number(m[1]), Number(m[2])] : [0, 0];
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return 'double';
  return 'cgnat';
}

/** Public IPv4 as seen from the Internet (several providers, first answer wins). */
export async function detectPublicIp(fetchText: FetchText): Promise<string | null> {
  for (const url of ['https://api.ipify.org', 'https://icanhazip.com', 'https://ifconfig.me/ip']) {
    try {
      const ip = (await fetchText(url)).trim();
      if (IPV4.test(ip)) return ip;
    } catch {
      // try the next one
    }
  }
  return null;
}

/** LAN address of the interface that routes to `target` (UDP connect; nothing is sent). */
export function lanAddress(target = '1.1.1.1'): Promise<string | null> {
  return new Promise((resolve) => {
    const socket = createSocket('udp4');
    socket.on('error', () => resolve(null));
    socket.connect(53, target, () => {
      const { address } = socket.address();
      socket.close();
      resolve(address);
    });
  });
}

/** Default IPv4 gateway (the home router), from `route print`. */
export async function defaultGateway(): Promise<string | null> {
  try {
    const { stdout } = await run('route', ['print', '-4', '0.0.0.0'], { windowsHide: true });
    return /^\s*0\.0\.0\.0\s+0\.0\.0\.0\s+(\d+\.\d+\.\d+\.\d+)\s/m.exec(stdout)?.[1] ?? null;
  } catch {
    return null;
  }
}

export interface HostPorts {
  /** HTTPS + signaling WebSocket. */
  tcp: number;
  /** ICE/TCP fallback for networks that block UDP. */
  rtcTcp: number;
  /** All WebRTC media (single muxed UDP port). */
  udp: number;
}

function canBind(protocol: 'TCP' | 'UDP', port: number, address: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (protocol === 'UDP') {
      const socket = createSocket('udp4');
      socket.once('error', () => resolve(false));
      socket.bind(port, address, () => socket.close(() => resolve(true)));
      return;
    }
    const server = createServer();
    server.once('error', () => resolve(false));
    server.listen({ port, host: address, exclusive: true }, () => server.close(() => resolve(true)));
  });
}

/** Process name holding a port, from `netstat -ano` + `tasklist` (best effort). */
async function portOwner(protocol: 'TCP' | 'UDP', port: number): Promise<string | null> {
  try {
    const { stdout } = await run('netstat', ['-ano', '-p', protocol === 'TCP' ? 'TCP' : 'UDP'], { windowsHide: true });
    const pid = stdout
      .split(/\r?\n/)
      .map((line) => line.trim().split(/\s+/))
      .find((cols) => cols[0] === protocol && cols[1]?.endsWith(`:${port}`) && (protocol === 'UDP' || cols[3] === 'LISTENING'))
      ?.at(-1);
    if (!pid) return null;
    const { stdout: list } = await run('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { windowsHide: true });
    return /^"([^"]+)"/.exec(list.trim())?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * Finds the first host port another program already uses. LiveKit and the
 * gateway listen on all interfaces, and the local join goes through
 * 127.0.0.1, so TCP ports must be free on both.
 */
export async function findBusyPort(ports: HostPorts): Promise<{ protocol: 'TCP' | 'UDP'; port: number; owner: string | null } | null> {
  const checks: Array<['TCP' | 'UDP', number]> = [
    ['TCP', ports.tcp],
    ['TCP', ports.rtcTcp],
    ['UDP', ports.udp],
  ];
  for (const [protocol, port] of checks) {
    const addresses = protocol === 'TCP' ? ['0.0.0.0', '127.0.0.1'] : ['0.0.0.0'];
    for (const address of addresses) {
      if (!(await canBind(protocol, port, address))) return { protocol, port, owner: await portOwner(protocol, port) };
    }
  }
  return null;
}

export const FIREWALL_RULE_TCP = 'ShareLite Host (TCP)';
export const FIREWALL_RULE_UDP = 'ShareLite Host (UDP)';

async function ruleExists(name: string): Promise<boolean> {
  try {
    await run('netsh', ['advfirewall', 'firewall', 'show', 'rule', `name=${name}`], { windowsHide: true });
    return true; // exit code 0 = found
  } catch {
    return false;
  }
}

/**
 * Inbound allow rules for the host ports (by port, so they cover both this
 * app and livekit-server.exe). Adding them needs administrator rights: Windows
 * shows ONE UAC prompt. Returns false if the user declined.
 */
export async function ensureFirewallRules(ports: HostPorts): Promise<'present' | 'added' | 'declined'> {
  if ((await ruleExists(FIREWALL_RULE_TCP)) && (await ruleExists(FIREWALL_RULE_UDP))) return 'present';
  const netsh = (name: string, protocol: string, localport: string) =>
    `netsh advfirewall firewall delete rule name='${name}' | Out-Null; ` +
    `netsh advfirewall firewall add rule name='${name}' dir=in action=allow protocol=${protocol} localport=${localport} profile=any | Out-Null`;
  const script = [netsh(FIREWALL_RULE_TCP, 'TCP', `${ports.tcp},${ports.rtcTcp}`), netsh(FIREWALL_RULE_UDP, 'UDP', String(ports.udp))].join('; ');
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  try {
    await run(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `Start-Process powershell.exe -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList '-NoProfile','-EncodedCommand','${encoded}'`,
      ],
      { windowsHide: true },
    );
  } catch {
    return 'declined';
  }
  return (await ruleExists(FIREWALL_RULE_TCP)) ? 'added' : 'declined';
}
