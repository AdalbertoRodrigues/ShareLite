// Pure share configuration: resolutions, bitrates, codec choice, constraints.

export type Resolution = '720p' | '1080p';
export type FrameRate = 30 | 60;
/** 'motion' = games/video (keep framerate); 'detail' = text/code (keep sharpness). */
export type ContentKind = 'motion' | 'detail';

export interface ShareOptions {
  sourceId: string;
  sourceKind: 'screen' | 'window';
  sourceName: string;
  resolution: Resolution;
  fps: FrameRate;
  content: ContentKind;
  audio: boolean;
}

export const DIMENSIONS: Record<Resolution, { width: number; height: number }> = {
  '720p': { width: 1280, height: 720 },
  '1080p': { width: 1920, height: 1080 },
};

/** Max bitrates (bits/s) agreed for the project. */
export const MAX_BITRATE: Record<Resolution, Record<FrameRate, number>> = {
  '720p': { 30: 2_500_000, 60: 4_000_000 },
  '1080p': { 30: 4_500_000, 60: 7_000_000 },
};

export function encodingFor(resolution: Resolution, fps: FrameRate) {
  return { maxBitrate: MAX_BITRATE[resolution][fps], maxFramerate: fps, priority: 'high' as const };
}

/** getDisplayMedia constraints: downscale to fit the box, never upscale. */
export function displayMediaConstraints(resolution: Resolution, fps: FrameRate): DisplayMediaStreamOptions {
  const { width, height } = DIMENSIONS[resolution];
  return {
    video: {
      width: { max: width },
      height: { max: height },
      frameRate: { ideal: fps, max: fps },
    },
    // Never: audio comes only from the per-process native capture.
    audio: false,
  };
}

export function degradationFor(content: ContentKind): RTCDegradationPreference {
  return content === 'motion' ? 'maintain-framerate' : 'maintain-resolution';
}

/** Prefer H.264 (hardware encoders on most GPUs), fall back to VP8. */
export function pickVideoCodec(capabilities: { mimeType: string }[] | null | undefined): 'h264' | 'vp8' {
  const hasH264 = capabilities?.some((c) => c.mimeType.toLowerCase() === 'video/h264') ?? false;
  return hasH264 ? 'h264' : 'vp8';
}

interface CodecLike {
  mimeType: string;
  sdpFmtpLine?: string | undefined;
}

interface ServerCodec {
  mime: string;
  fmtpLine?: string | undefined;
}

const profileOf = (fmtp: string | undefined) => /profile-level-id=([0-9a-f]{6})/i.exec(fmtp ?? '')?.[1]?.toLowerCase();
const modeOf = (fmtp: string | undefined) => /packetization-mode=(\d)/.exec(fmtp ?? '')?.[1] ?? '0';

/**
 * H.264 profiles that Chromium on Windows encodes with the GPU (Media
 * Foundation), in order of preference: Baseline (42001f) uses the hardware
 * encoder when present and OpenH264 otherwise; Main (4d001f) only appears in
 * the capabilities when a hardware encoder supports it. Constrained Baseline
 * (42e01f, the usual default) always maps to software OpenH264.
 */
const HARDWARE_FRIENDLY_PROFILES = ['42001f', '4d001f'];

/**
 * Codec preference list for the screen share transceiver, or null to keep the
 * defaults (the server did not enable the hardware-friendly profiles).
 */
export function hardwareFriendlyCodecPreferences<T extends CodecLike>(
  capabilities: readonly T[],
  serverCodecs: readonly ServerCodec[],
): T[] | null {
  const enabledOnServer = new Set(
    serverCodecs
      .filter((c) => c.mime.toLowerCase() === 'video/h264' && modeOf(c.fmtpLine) === '1')
      .map((c) => profileOf(c.fmtpLine))
      .filter((p): p is string => p !== undefined),
  );
  const preferred: T[] = [];
  for (const profile of HARDWARE_FRIENDLY_PROFILES) {
    if (!enabledOnServer.has(profile)) continue;
    const cap = capabilities.find(
      (c) => c.mimeType.toLowerCase() === 'video/h264' && modeOf(c.sdpFmtpLine) === '1' && profileOf(c.sdpFmtpLine) === profile,
    );
    if (cap) preferred.push(cap);
  }
  if (preferred.length === 0) return null;
  return [...preferred, ...capabilities.filter((c) => c.mimeType.toLowerCase() === 'video/rtx')];
}
