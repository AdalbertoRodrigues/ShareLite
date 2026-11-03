// Built-in host ("Hospedar") types shared by main, preload and renderer.

export interface HostPortsView {
  tcp: number;
  rtcTcp: number;
  udp: number;
}

export type HostState = 'stopped' | 'starting' | 'running' | 'error';

export interface HostStatus {
  state: HostState;
  ports: HostPortsView;
  publicIp: string | null;
  /** LAN address of this PC (for the router's port-forwarding page). */
  localIp: string | null;
  invite: string | null;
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
