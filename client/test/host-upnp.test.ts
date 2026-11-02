import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addPortMapping, deletePortMapping, gatewayFromLocation, getExternalAddress } from '../src/main/host/upnp';

// Fake Internet Gateway Device (description + SOAP control), like a home router.
const calls: { action: string; body: string }[] = [];
let permanentOnly = false;
let server: Server;
let base: string;

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      if (req.url === '/desc.xml') {
        res.end(`<?xml version="1.0"?><root><device><deviceList><device><serviceList>
          <service><serviceType>urn:schemas-upnp-org:service:Layer3Forwarding:1</serviceType><controlURL>/l3f</controlURL></service>
          <service><serviceType>urn:schemas-upnp-org:service:WANIPConnection:1</serviceType><controlURL>/ctl/IPConn</controlURL></service>
        </serviceList></device></deviceList></device></root>`);
        return;
      }
      const action = /#(\w+)"/.exec(String(req.headers.soapaction))?.[1] ?? '';
      calls.push({ action, body });
      if (action === 'AddPortMapping' && permanentOnly && !body.includes('<NewLeaseDuration>0<')) {
        res.statusCode = 500;
        res.end('<s:Envelope><s:Body><s:Fault><detail><UPnPError><errorCode>725</errorCode><errorDescription>OnlyPermanentLeasesSupported</errorDescription></UPnPError></detail></s:Fault></s:Body></s:Envelope>');
        return;
      }
      if (action === 'GetExternalIPAddress') {
        res.end('<s:Envelope><s:Body><u:GetExternalIPAddressResponse><NewExternalIPAddress>100.64.12.34</NewExternalIPAddress></u:GetExternalIPAddressResponse></s:Body></s:Envelope>');
        return;
      }
      res.end('<s:Envelope><s:Body/></s:Envelope>');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => server.close());

describe('UPnP IGD client', () => {
  it('finds the WAN connection service and our LAN address', async () => {
    const gw = await gatewayFromLocation(`${base}/desc.xml`);
    expect(gw?.serviceType).toBe('urn:schemas-upnp-org:service:WANIPConnection:1');
    expect(gw?.controlUrl).toBe(`${base}/ctl/IPConn`);
    expect(gw?.localAddress).toBe('127.0.0.1');
  });

  it('reads the external address and adds/removes mappings', async () => {
    const gw = (await gatewayFromLocation(`${base}/desc.xml`))!;
    expect(await getExternalAddress(gw)).toBe('100.64.12.34');
    await addPortMapping(gw, { externalPort: 7882, internalPort: 7882, protocol: 'UDP', description: 'ShareLite <&>', leaseSeconds: 3600 });
    const add = calls.find((c) => c.action === 'AddPortMapping')!;
    expect(add.body).toContain('<NewExternalPort>7882</NewExternalPort>');
    expect(add.body).toContain('<NewProtocol>UDP</NewProtocol>');
    expect(add.body).toContain('<NewInternalClient>127.0.0.1</NewInternalClient>');
    expect(add.body).toContain('ShareLite &#60;&#38;&#62;');
    await deletePortMapping(gw, 7882, 'UDP');
    expect(calls.at(-1)?.action).toBe('DeletePortMapping');
  });

  it('retries with a permanent lease when the router requires it', async () => {
    permanentOnly = true;
    const gw = (await gatewayFromLocation(`${base}/desc.xml`))!;
    calls.length = 0;
    await addPortMapping(gw, { externalPort: 7880, internalPort: 7880, protocol: 'TCP', description: 'x', leaseSeconds: 3600 });
    expect(calls.filter((c) => c.action === 'AddPortMapping')).toHaveLength(2);
    expect(calls.at(-1)?.body).toContain('<NewLeaseDuration>0</NewLeaseDuration>');
    permanentOnly = false;
  });
});
