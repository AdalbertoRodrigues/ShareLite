// Built-in host ("Hospedar") types shared by main, preload and renderer.

export interface HostPortsView {
  tcp: number;
  rtcTcp: number;
  udp: number;
}

export type HostState = 'stopped' | 'starting' | 'running' | 'error';

/** Path of the watch-only page served by the host. */
export const WATCH_PATH = '/assistir';

/** The key goes after "#": browsers never send that part to the server. */
export function watchLink(origin: string, viewerKey: string): string {
  return `${origin}${WATCH_PATH}#${viewerKey}`;
}

/**
 * Link to watch in a browser. 'tunnel' = Cloudflare Quick Tunnel (valid
 * certificate); 'direct' = this PC's address with the self-signed certificate
 * (the browser shows a warning), used while there is no tunnel.
 */
export type HostWebLink = { state: 'starting' } | { state: 'tunnel'; url: string } | { state: 'direct'; url: string; detail?: string };

export interface HostStatus {
  state: HostState;
  ports: HostPortsView;
  publicIp: string | null;
  /** LAN address of this PC (for the router's port-forwarding page). */
  localIp: string | null;
  invite: string | null;
  /** null while the server is off. */
  web: HostWebLink | null;
  upnp:
    | { state: 'disabled' | 'pending' }
    | { state: 'ok'; routerIp: string | null }
    | { state: 'unavailable' | 'failed'; detail?: string };
  firewall: 'pending' | 'present' | 'added' | 'declined' | 'skipped';
  /** What is in front of the router (see classifyRouterWan); known only with UPnP. */
  nat: 'none' | 'double' | 'cgnat';
  error?: string;
}

export const DEFAULT_HOST_PORTS: HostPortsView = { tcp: 7880, rtcTcp: 7881, udp: 7882 };
