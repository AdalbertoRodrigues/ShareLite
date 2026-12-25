// Built-in host ("Hospedar"): runs LiveKit + the token endpoint behind a
// self-signed HTTPS gateway on this PC, opens the router ports with UPnP when
// possible, and produces the invite code friends paste into their app.
import { join } from 'node:path';
import { livekitParticipantLister, TokenIssuer } from '../../../../server/auth-service/src/tokens.ts';
import { encodeInvite } from '../../shared/invite';
import { DEFAULT_HOST_PORTS, watchLink, type HostStatus } from '../../shared/host';
import type { SecretCipher } from '../settings';
import { startGateway, type Gateway } from './gateway';
import { HostStore, type HostIdentity } from './hostStore';
import { LivekitProcess } from './livekitProcess';
import { classifyRouterWan, defaultGateway, detectPublicIp, ensureFirewallRules, findBusyPort, lanAddress, type FetchText } from './network';
import { CloudflareTunnel } from './tunnel';
import { addPortMapping, deletePortMapping, discoverGateway, getExternalAddress, type UpnpGateway } from './upnp';

export interface HostServiceOptions {
  dataDir: string;
  livekitBinary: string;
  cloudflaredBinary: string;
  /** Built renderer folder with the watch-only browser page. */
  webDir: string;
  cipher: SecretCipher;
  fetchText: FetchText;
  onStatus: (status: HostStatus) => void;
  /** Test/advanced overrides (environment variables in main). */
  publicIpOverride?: string | undefined;
  /** "tcp,rtcTcp,udp", e.g. "17880,17881,17882". */
  portsOverride?: string | undefined;
  skipUpnp?: boolean;
  skipFirewall?: boolean;
  skipTunnel?: boolean;
}

const MAPPING_DESCRIPTION = 'ShareLite';

export class HostService {
  private readonly options: HostServiceOptions;
  private readonly store: HostStore;
  private livekit: LivekitProcess | null = null;
  private gateway: Gateway | null = null;
  private tunnel: CloudflareTunnel | null = null;
  private upnpGateway: UpnpGateway | null = null;
  private identity: HostIdentity | null = null;
  private status: HostStatus;

  constructor(options: HostServiceOptions) {
    this.options = options;
    this.store = new HostStore(join(options.dataDir, 'host.json'), options.cipher);
    this.status = this.emptyStatus();
  }

  getStatus(): HostStatus {
    return this.status;
  }

  /** Credentials for this PC to join its own room (through the local gateway). */
  localJoin(): { serverUrl: string; key: string; fingerprint: string } | null {
    if (this.status.state !== 'running' || !this.identity) return null;
    return {
      serverUrl: `https://127.0.0.1:${this.identity.ports.tcp}`,
      key: this.identity.shareKey,
      fingerprint: this.identity.fingerprint,
    };
  }

  async start(): Promise<HostStatus> {
    if (this.status.state === 'running' || this.status.state === 'starting') return this.status;
    let identity = this.store.load();
    const override = this.options.portsOverride?.split(',').map(Number);
    if (override?.length === 3 && override.every((p) => Number.isInteger(p) && p > 0 && p < 65536)) {
      identity = this.store.setPorts({ tcp: override[0]!, rtcTcp: override[1]!, udp: override[2]! });
    }
    this.identity = identity;
    this.update({ ...this.emptyStatus(), state: 'starting', ports: identity.ports });

    try {
      const busy = await findBusyPort(identity.ports);
      if (busy) {
        const owner = busy.owner ? ` (${busy.owner})` : '';
        throw new Error(`a porta ${busy.protocol} ${busy.port} já está em uso por outro programa${owner}. Feche esse programa e tente de novo`);
      }
      const publicIp = this.options.publicIpOverride ?? (await detectPublicIp(this.options.fetchText));
      if (!publicIp) throw new Error('sem acesso à internet (não foi possível descobrir o IP público)');
      const router = await defaultGateway();
      this.update({ publicIp, localIp: await lanAddress(router ?? undefined) });

      if (this.options.skipFirewall) {
        this.update({ firewall: 'skipped' });
      } else {
        this.update({ firewall: await ensureFirewallRules(identity.ports) });
      }

      this.livekit = new LivekitProcess(
        {
          binary: this.options.livekitBinary,
          workDir: join(this.options.dataDir, 'host'),
          apiKey: identity.apiKey,
          apiSecret: identity.apiSecret,
          ports: identity.ports,
          publicIp,
        },
        () => this.update({ state: 'error', error: 'o servidor de mídia (LiveKit) parou inesperadamente' }),
      );
      await this.livekit.start();

      const issuer = new TokenIssuer({
        shareKey: identity.shareKey,
        viewerKey: identity.viewerKey,
        livekitApiKey: identity.apiKey,
        livekitApiSecret: identity.apiSecret,
        room: 'main',
        tokenTtlSeconds: 15 * 60,
        maxFailures: 5,
        failureWindowMs: 15 * 60_000,
        lockoutMs: 15 * 60_000,
        listParticipants: livekitParticipantLister(`http://127.0.0.1:${this.livekit.httpPort}`, identity.apiKey, identity.apiSecret),
      });
      try {
        this.gateway = await startGateway({
          port: identity.ports.tcp,
          certPem: identity.certPem,
          keyPem: identity.keyPem,
          issuer,
          livekitPort: this.livekit.httpPort,
          webDir: this.options.webDir,
        });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE') {
          throw new Error(`a porta TCP ${identity.ports.tcp} já está em uso por outro programa`, { cause: err });
        }
        throw err;
      }

      this.update({
        state: 'running',
        invite: encodeInvite({ host: publicIp, port: identity.ports.tcp, key: identity.shareKey, fingerprint: identity.fingerprint }),
      });

      this.startTunnel(identity, publicIp, this.gateway.tunnelPort);
      // Router ports in the background: the server already works on the LAN.
      void this.openRouterPorts(identity, publicIp, router);
    } catch (err) {
      await this.stop();
      this.update({ state: 'error', error: err instanceof Error ? err.message : String(err) });
    }
    return this.status;
  }

  async stop(): Promise<void> {
    const upnp = this.upnpGateway;
    const ports = this.identity?.ports;
    this.upnpGateway = null;
    if (upnp && ports) {
      await Promise.allSettled([
        deletePortMapping(upnp, ports.tcp, 'TCP'),
        deletePortMapping(upnp, ports.rtcTcp, 'TCP'),
        deletePortMapping(upnp, ports.udp, 'UDP'),
      ]);
    }
    this.tunnel?.stop();
    this.tunnel = null;
    await this.gateway?.close();
    this.gateway = null;
    this.livekit?.stop();
    this.livekit = null;
    this.update({ ...this.emptyStatus(), ports: this.identity?.ports ?? DEFAULT_HOST_PORTS });
  }

  /** Generates new keys (old invites and browser links stop working). Restarts if running. */
  async rotateKey(): Promise<HostStatus> {
    const wasRunning = this.status.state === 'running';
    if (wasRunning) await this.stop();
    this.identity = this.store.rotateKey();
    return wasRunning ? this.start() : this.status;
  }

  /** Browser link: Cloudflare tunnel, or this PC's own address while there is none. */
  private startTunnel(identity: HostIdentity, publicIp: string, port: number): void {
    const direct = watchLink(`https://${publicIp}:${identity.ports.tcp}`, identity.viewerKey);
    if (this.options.skipTunnel) {
      this.update({ web: { state: 'direct', url: direct } });
      return;
    }
    this.update({ web: { state: 'starting' } });
    this.tunnel = new CloudflareTunnel({
      binary: this.options.cloudflaredBinary,
      workDir: join(this.options.dataDir, 'host'),
      port,
      fetchText: this.options.fetchText,
      onUp: (origin) => this.update({ web: { state: 'tunnel', url: watchLink(origin, identity.viewerKey) } }),
      onDown: (detail) => this.update({ web: { state: 'direct', url: direct, detail } }),
    });
    this.tunnel.start();
  }

  private async openRouterPorts(identity: HostIdentity, publicIp: string, router: string | null): Promise<void> {
    if (this.options.skipUpnp) {
      this.update({ upnp: { state: 'disabled' } });
      return;
    }
    this.update({ upnp: { state: 'pending' } });
    try {
      const gw = await discoverGateway(3000, router);
      if (!gw) {
        this.update({ upnp: { state: 'unavailable' } });
        return;
      }
      const { tcp, rtcTcp, udp } = identity.ports;
      await addPortMapping(gw, { externalPort: tcp, internalPort: tcp, protocol: 'TCP', description: MAPPING_DESCRIPTION });
      await addPortMapping(gw, { externalPort: rtcTcp, internalPort: rtcTcp, protocol: 'TCP', description: MAPPING_DESCRIPTION });
      await addPortMapping(gw, { externalPort: udp, internalPort: udp, protocol: 'UDP', description: MAPPING_DESCRIPTION });
      this.upnpGateway = gw;
      const routerIp = await getExternalAddress(gw).catch(() => null);
      // The router's WAN address must BE the public IP; otherwise there is a
      // second NAT (CGNAT) in front of it and opening ports cannot help.
      if (this.status.state === 'running') this.update({ upnp: { state: 'ok', routerIp }, nat: classifyRouterWan(routerIp, publicIp) });
    } catch (err) {
      this.update({ upnp: { state: 'failed', detail: err instanceof Error ? err.message : String(err) } });
    }
  }

  private emptyStatus(): HostStatus {
    return {
      state: 'stopped',
      ports: DEFAULT_HOST_PORTS,
      publicIp: null,
      localIp: null,
      invite: null,
      web: null,
      upnp: { state: 'disabled' },
      firewall: 'pending',
      nat: 'none',
    };
  }

  private update(patch: Partial<HostStatus>): void {
    this.status = { ...this.status, ...patch };
    this.options.onStatus(this.status);
  }
}
