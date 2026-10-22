import { describe, expect, it, vi } from 'vitest';

// publisher.ts imports livekit-client only for the Track.Source enum; give it
// a light stub so the guard can be tested in plain Node.
vi.mock('livekit-client', () => ({
  Track: {
    Source: {
      Camera: 'camera',
      Microphone: 'microphone',
      ScreenShare: 'screen_share',
      ScreenShareAudio: 'screen_share_audio',
      Unknown: 'unknown',
    },
  },
}));

const { publishGuarded, ForbiddenSourceError, ALLOWED_SOURCES } = await import('../src/renderer/src/lib/publisher');
const {
  degradationFor,
  displayMediaConstraints,
  encodingFor,
  hardwareFriendlyCodecPreferences,
  pickVideoCodec,
} = await import('../src/renderer/src/lib/shareConfig');
const { readStats } = await import('../src/renderer/src/lib/stats');

describe('share configuration', () => {
  it('uses the agreed bitrate caps', () => {
    expect(encodingFor('720p', 30).maxBitrate).toBe(2_500_000);
    expect(encodingFor('720p', 60).maxBitrate).toBe(4_000_000);
    expect(encodingFor('1080p', 30).maxBitrate).toBe(4_500_000);
    expect(encodingFor('1080p', 60).maxBitrate).toBe(7_000_000);
    expect(encodingFor('1080p', 60).maxFramerate).toBe(60);
  });

  it('never asks getDisplayMedia for audio and caps size/fps', () => {
    const c = displayMediaConstraints('720p', 60);
    expect(c.audio).toBe(false);
    expect(c.video).toEqual({ width: { max: 1280 }, height: { max: 720 }, frameRate: { ideal: 60, max: 60 } });
  });

  it('maps the content kind to a degradation preference', () => {
    expect(degradationFor('motion')).toBe('maintain-framerate');
    expect(degradationFor('detail')).toBe('maintain-resolution');
  });

  it('prefers H.264 and falls back to VP8', () => {
    expect(pickVideoCodec([{ mimeType: 'video/VP8' }, { mimeType: 'video/H264' }])).toBe('h264');
    expect(pickVideoCodec([{ mimeType: 'video/VP8' }])).toBe('vp8');
    expect(pickVideoCodec(null)).toBe('vp8');
  });

  describe('hardware-friendly H.264 preferences', () => {
    const fmtp = (profile: string, mode = 1) =>
      `level-asymmetry-allowed=1;packetization-mode=${mode};profile-level-id=${profile}`;
    const cap = (profile: string, mode = 1) => ({ mimeType: 'video/H264', sdpFmtpLine: fmtp(profile, mode) });
    const vp8: { mimeType: string; sdpFmtpLine?: string } = { mimeType: 'video/VP8' };
    const rtx: { mimeType: string; sdpFmtpLine?: string } = { mimeType: 'video/rtx' };
    const caps = [vp8, rtx, cap('42001f'), cap('42001f', 0), cap('42e01f'), cap('4d001f'), cap('4d001f', 0)];
    const serverAll = [
      { mime: 'video/vp8' },
      { mime: 'video/h264', fmtpLine: '' },
      { mime: 'video/h264', fmtpLine: fmtp('42001f') },
      { mime: 'video/h264', fmtpLine: fmtp('4d001f') },
    ];

    it('offers Baseline then Main (packetization-mode=1) plus RTX', () => {
      expect(hardwareFriendlyCodecPreferences(caps, serverAll)).toEqual([cap('42001f'), cap('4d001f'), rtx]);
    });

    it('skips profiles the machine cannot encode in hardware', () => {
      const noMain = caps.filter((c) => !c.sdpFmtpLine?.includes('4d001f'));
      expect(hardwareFriendlyCodecPreferences(noMain, serverAll)).toEqual([cap('42001f'), rtx]);
    });

    it('keeps the defaults when the server does not enable those profiles', () => {
      expect(hardwareFriendlyCodecPreferences(caps, [{ mime: 'video/h264', fmtpLine: '' }, { mime: 'video/vp8' }])).toBeNull();
      expect(hardwareFriendlyCodecPreferences(caps, [])).toBeNull();
    });
  });
});

function fakeTrack(kind: 'audio' | 'video') {
  return { mediaStreamTrack: { kind } } as never;
}

describe('publishGuarded (no microphone, ever)', () => {
  it('only allows screen share sources', () => {
    expect([...ALLOWED_SOURCES].sort()).toEqual(['screen_share', 'screen_share_audio']);
  });

  it('refuses microphone, camera and unknown sources without calling publishTrack', async () => {
    const publishTrack = vi.fn();
    for (const source of ['microphone', 'camera', 'unknown']) {
      await expect(
        publishGuarded({ publishTrack } as never, fakeTrack('audio'), { source } as never),
      ).rejects.toBeInstanceOf(ForbiddenSourceError);
    }
    expect(publishTrack).not.toHaveBeenCalled();
  });

  it('refuses a mismatched track kind', async () => {
    const publishTrack = vi.fn();
    await expect(
      publishGuarded({ publishTrack } as never, fakeTrack('audio'), { source: 'screen_share' } as never),
    ).rejects.toBeInstanceOf(ForbiddenSourceError);
    await expect(
      publishGuarded({ publishTrack } as never, fakeTrack('video'), { source: 'screen_share_audio' } as never),
    ).rejects.toBeInstanceOf(ForbiddenSourceError);
    expect(publishTrack).not.toHaveBeenCalled();
  });

  it('publishes screen share video and audio', async () => {
    const publishTrack = vi.fn(async () => ({}) as never);
    await publishGuarded({ publishTrack } as never, fakeTrack('video'), { source: 'screen_share' } as never);
    await publishGuarded({ publishTrack } as never, fakeTrack('audio'), { source: 'screen_share_audio' } as never);
    expect(publishTrack).toHaveBeenCalledTimes(2);
  });
});

function report(stats: Record<string, unknown>[]) {
  return { forEach: (cb: (s: never) => void) => stats.forEach((s) => cb(s as never)) };
}

describe('readStats', () => {
  it('computes fps, bitrate, codec and RTT for a sender', () => {
    const t0 = report([
      { type: 'outbound-rtp', id: 'o', kind: 'video', timestamp: 1000, bytesSent: 0, framesEncoded: 0, codecId: 'c' },
    ]);
    const first = readStats(t0, 'outbound', 'video', null);
    const t1 = report([
      {
        type: 'outbound-rtp', id: 'o', kind: 'video', timestamp: 2000, bytesSent: 875_000, framesEncoded: 60,
        codecId: 'c', frameWidth: 1920, frameHeight: 1080, encoderImplementation: 'MediaFoundationVideoEncodeAccelerator',
        powerEfficientEncoder: true, qualityLimitationReason: 'none',
      },
      { type: 'codec', id: 'c', timestamp: 2000, mimeType: 'video/H264' },
      { type: 'remote-inbound-rtp', id: 'r', kind: 'video', timestamp: 2000, roundTripTime: 0.042 },
    ]);
    const { view } = readStats(t1, 'outbound', 'video', first.sample);
    expect(view).toMatchObject({
      fps: 60,
      kbps: 7000,
      width: 1920,
      height: 1080,
      codec: 'H264',
      hardware: true,
      rttMs: 42,
      limitation: 'none',
    });
  });

  it('reads receiver RTT from the selected candidate pair and the jitter buffer', () => {
    const { view } = readStats(
      report([
        {
          type: 'inbound-rtp', id: 'i', kind: 'video', timestamp: 1, bytesReceived: 1, framesDecoded: 1,
          jitterBufferDelay: 3, jitterBufferEmittedCount: 100, framesPerSecond: 59,
        },
        { type: 'candidate-pair', id: 'p', timestamp: 1, nominated: true, state: 'succeeded', currentRoundTripTime: 0.018 },
      ]),
      'inbound',
      'video',
      null,
    );
    expect(view.rttMs).toBe(18);
    expect(view.jitterBufferMs).toBe(30);
    expect(view.fps).toBe(59);
  });

  it('returns an empty view without RTP stats', () => {
    expect(readStats(report([]), 'inbound', 'video', null).view.fps).toBeNull();
  });
});
