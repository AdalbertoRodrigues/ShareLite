// Turns RTCStatsReport snapshots into the numbers shown in the overlay.

export interface StatsSample {
  timestamp: number;
  bytes: number;
  frames: number;
}

export interface StatsView {
  fps: number | null;
  kbps: number | null;
  width: number | null;
  height: number | null;
  rttMs: number | null;
  codec: string | null;
  /** Encoder/decoder implementation, e.g. "MediaFoundationVideoEncodeAccelerator". */
  implementation: string | null;
  hardware: boolean | null;
  /** Sender: why quality is limited ("bandwidth", "cpu", "none"). */
  limitation: string | null;
  /** Receiver: average jitter buffer delay, in ms. */
  jitterBufferMs: number | null;
}

type Stat = Record<string, unknown> & { type: string; id: string; timestamp: number };

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

export function readStats(
  report: { forEach(cb: (s: Stat) => void): void },
  direction: 'inbound' | 'outbound',
  kind: 'video' | 'audio',
  previous: StatsSample | null,
): { view: StatsView; sample: StatsSample | null } {
  const all = new Map<string, Stat>();
  report.forEach((s) => all.set(s.id, s));

  const rtpType = direction === 'inbound' ? 'inbound-rtp' : 'outbound-rtp';
  let rtp: Stat | undefined;
  for (const s of all.values()) {
    if (s.type !== rtpType || s.kind !== kind) continue;
    // Pick the active / highest-bitrate stream if there are several.
    if (!rtp || (num(s.bytesSent ?? s.bytesReceived) ?? 0) > (num(rtp.bytesSent ?? rtp.bytesReceived) ?? 0)) rtp = s;
  }

  const view: StatsView = {
    fps: null,
    kbps: null,
    width: null,
    height: null,
    rttMs: null,
    codec: null,
    implementation: null,
    hardware: null,
    limitation: null,
    jitterBufferMs: null,
  };
  if (!rtp) return { view, sample: null };

  const bytes = num(direction === 'inbound' ? rtp.bytesReceived : rtp.bytesSent) ?? 0;
  const frames = num(direction === 'inbound' ? rtp.framesDecoded : rtp.framesEncoded) ?? 0;
  const sample: StatsSample = { timestamp: rtp.timestamp, bytes, frames };

  if (previous && sample.timestamp > previous.timestamp) {
    const dt = (sample.timestamp - previous.timestamp) / 1000;
    view.kbps = Math.round(((sample.bytes - previous.bytes) * 8) / 1000 / dt);
    if (kind === 'video') view.fps = Math.round(((sample.frames - previous.frames) / dt) * 10) / 10;
  }
  if (view.fps === null) view.fps = num(rtp.framesPerSecond);
  view.width = num(rtp.frameWidth);
  view.height = num(rtp.frameHeight);
  view.implementation = str(direction === 'inbound' ? rtp.decoderImplementation : rtp.encoderImplementation);
  const efficient = direction === 'inbound' ? rtp.powerEfficientDecoder : rtp.powerEfficientEncoder;
  view.hardware = typeof efficient === 'boolean' ? efficient : null;
  view.limitation = str(rtp.qualityLimitationReason);

  const jbDelay = num(rtp.jitterBufferDelay);
  const jbEmitted = num(rtp.jitterBufferEmittedCount);
  if (jbDelay !== null && jbEmitted) view.jitterBufferMs = Math.round((jbDelay / jbEmitted) * 1000);

  const codec = typeof rtp.codecId === 'string' ? all.get(rtp.codecId) : undefined;
  view.codec = str(codec?.mimeType)?.replace(/^(video|audio)\//, '') ?? null;

  // RTT: the sender sees it in remote-inbound-rtp; the receiver uses the ICE pair.
  for (const s of all.values()) {
    if (direction === 'outbound' && s.type === 'remote-inbound-rtp' && s.kind === kind) {
      const rtt = num(s.roundTripTime);
      if (rtt !== null) view.rttMs = Math.round(rtt * 1000);
    }
    if (s.type === 'candidate-pair' && (s.nominated || s.selected) && s.state === 'succeeded') {
      const rtt = num(s.currentRoundTripTime);
      if (rtt !== null && view.rttMs === null) view.rttMs = Math.round(rtt * 1000);
    }
  }

  return { view, sample };
}
