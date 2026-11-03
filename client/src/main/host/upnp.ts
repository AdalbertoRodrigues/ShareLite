// Minimal UPnP IGD client: finds the home router (SSDP), then opens/closes
// port mappings and reads the router's WAN address over SOAP. No deps.
import { createSocket } from 'node:dgram';
import { request } from 'node:http';

export interface UpnpGateway {
  controlUrl: string;
  serviceType: string;
  /** This machine's LAN address as seen from the router's network. */
  localAddress: string;
}

export interface PortMapping {
  externalPort: number;
  internalPort: number;
  protocol: 'TCP' | 'UDP';
  description: string;
  /** Seconds; 0 = permanent (some routers only accept 0). */
  leaseSeconds?: number;
}

const SSDP_ADDRESS = '239.255.255.250';
const SSDP_PORT = 1900;
const SEARCH_TARGETS = [
  'urn:schemas-upnp-org:device:InternetGatewayDevice:2',
  'urn:schemas-upnp-org:device:InternetGatewayDevice:1',
  'urn:schemas-upnp-org:service:WANIPConnection:1',
];
const WAN_SERVICES = [
  'urn:schemas-upnp-org:service:WANIPConnection:2',
  'urn:schemas-upnp-org:service:WANIPConnection:1',
  'urn:schemas-upnp-org:service:WANPPPConnection:1',
];

function httpText(url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}, timeoutMs = 4000): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = request(url, { method: init.method ?? 'GET', headers: init.headers, timeout: timeoutMs }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (d: string) => (text += d));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end(init.body);
  });
}

/** LAN address of the interface that routes to `host` (UDP connect, nothing sent). */
function localAddressFor(host: string, port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = createSocket('udp4');
    socket.on('error', reject);
    socket.connect(port, host, () => {
      const { address } = socket.address();
      socket.close();
      resolve(address);
    });
  });
}

/** Reads an IGD description and returns its WAN connection service, if any. */
export async function gatewayFromLocation(location: string): Promise<UpnpGateway | null> {
  const { text } = await httpText(location);
  for (const serviceType of WAN_SERVICES) {
    const block = new RegExp(`<service>(?:(?!</service>)[\\s\\S])*?<serviceType>\\s*${serviceType}\\s*</serviceType>(?:(?!</service>)[\\s\\S])*?</service>`, 'i').exec(text);
    const control = block && /<controlURL>\s*([^<\s]+)\s*<\/controlURL>/i.exec(block[0]);
    if (control?.[1]) {
      const base = /<URLBase>\s*([^<\s]+)\s*<\/URLBase>/i.exec(text)?.[1] ?? location;
      const url = new URL(control[1], base);
      return {
        controlUrl: url.toString(),
        serviceType,
        localAddress: await localAddressFor(url.hostname, Number(url.port) || 80),
      };
    }
  }
  return null;
}

/**
 * Discovers the router with SSDP M-SEARCH. Resolves null when none answers.
 * The search is multicast AND unicast to `routerHint`: Windows Firewall may
 * drop multicast replies (they come from another address than the one we
 * sent to), while the unicast reply matches the outgoing packet.
 * With a hint, the socket is bound to the LAN interface that reaches the
 * router: on PCs with virtual adapters (Hyper-V, WSL, Docker) a socket bound
 * to 0.0.0.0 sends the multicast out of the wrong interface and never sees
 * the router's replies.
 */
export async function discoverGateway(timeoutMs = 3000, routerHint?: string | null): Promise<UpnpGateway | null> {
  const bindAddress = routerHint ? await localAddressFor(routerHint, SSDP_PORT).catch(() => undefined) : undefined;
  const locations = await new Promise<string[]>((resolve) => {
    const found = new Set<string>();
    const socket = createSocket({ type: 'udp4', reuseAddr: true });
    const finish = () => {
      try {
        socket.close();
      } catch {
        // already closed
      }
      resolve([...found]);
    };
    socket.on('error', finish);
    socket.on('message', (msg) => {
      const location = /^location:\s*(\S+)/im.exec(msg.toString())?.[1];
      if (location) found.add(location);
    });
    socket.bind(0, bindAddress, () => {
      if (bindAddress) {
        try {
          socket.setMulticastInterface(bindAddress);
        } catch {
          // keep the OS default
        }
      }
      for (const st of SEARCH_TARGETS) {
        const search = [
          'M-SEARCH * HTTP/1.1',
          `HOST: ${SSDP_ADDRESS}:${SSDP_PORT}`,
          'MAN: "ssdp:discover"',
          'MX: 2',
          `ST: ${st}`,
          '',
          '',
        ].join('\r\n');
        socket.send(search, SSDP_PORT, SSDP_ADDRESS);
        if (routerHint) socket.send(search, SSDP_PORT, routerHint);
      }
      setTimeout(finish, timeoutMs);
    });
  });
  for (const location of locations) {
    try {
      const gateway = await gatewayFromLocation(location);
      if (gateway) return gateway;
    } catch {
      // try the next device
    }
  }
  return null;
}

function escapeXml(s: string): string {
  return s.replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`);
}

async function soap(gateway: UpnpGateway, action: string, args: Record<string, string | number>): Promise<string> {
  const body =
    '<?xml version="1.0"?>' +
    '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">' +
    `<s:Body><u:${action} xmlns:u="${gateway.serviceType}">` +
    Object.entries(args)
      .map(([k, v]) => `<${k}>${escapeXml(String(v))}</${k}>`)
      .join('') +
    `</u:${action}></s:Body></s:Envelope>`;
  const res = await httpText(gateway.controlUrl, {
    method: 'POST',
    headers: {
      'content-type': 'text/xml; charset="utf-8"',
      soapaction: `"${gateway.serviceType}#${action}"`,
    },
    body,
  });
  if (res.status !== 200) {
    const code = /<errorCode>(\d+)<\/errorCode>/.exec(res.text)?.[1];
    const desc = /<errorDescription>([^<]*)<\/errorDescription>/.exec(res.text)?.[1];
    throw new Error(`UPnP ${action} failed: ${code ?? res.status}${desc ? ` ${desc}` : ''}`);
  }
  return res.text;
}

export async function getExternalAddress(gateway: UpnpGateway): Promise<string | null> {
  const text = await soap(gateway, 'GetExternalIPAddress', {});
  return /<NewExternalIPAddress>\s*([^<\s]*)\s*<\/NewExternalIPAddress>/.exec(text)?.[1] || null;
}

export async function addPortMapping(gateway: UpnpGateway, m: PortMapping): Promise<void> {
  const args = {
    NewRemoteHost: '',
    NewExternalPort: m.externalPort,
    NewProtocol: m.protocol,
    NewInternalPort: m.internalPort,
    NewInternalClient: gateway.localAddress,
    NewEnabled: 1,
    NewPortMappingDescription: m.description,
    NewLeaseDuration: m.leaseSeconds ?? 0,
  };
  try {
    await soap(gateway, 'AddPortMapping', args);
  } catch (err) {
    // 725 OnlyPermanentLeasesSupported: retry with a permanent lease.
    if (args.NewLeaseDuration !== 0 && /\b725\b/.test(String(err))) {
      await soap(gateway, 'AddPortMapping', { ...args, NewLeaseDuration: 0 });
    } else {
      throw err;
    }
  }
}

export async function deletePortMapping(gateway: UpnpGateway, externalPort: number, protocol: 'TCP' | 'UDP'): Promise<void> {
  await soap(gateway, 'DeletePortMapping', { NewRemoteHost: '', NewExternalPort: externalPort, NewProtocol: protocol });
}
