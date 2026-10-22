import { useEffect, useState } from 'react';
import type { LocalVideoTrack, RemoteVideoTrack } from 'livekit-client';
import { readStats, type StatsSample, type StatsView } from '../lib/stats';

export function useTrackStats(
  track: LocalVideoTrack | RemoteVideoTrack | undefined,
  direction: 'inbound' | 'outbound',
  enabled: boolean,
): StatsView | null {
  const [view, setView] = useState<StatsView | null>(null);

  useEffect(() => {
    if (!track || !enabled) {
      setView(null);
      return;
    }
    let previous: StatsSample | null = null;
    let cancelled = false;
    const tick = async () => {
      const report = await track.getRTCStatsReport();
      if (cancelled || !report) return;
      const result = readStats(report as never, direction, 'video', previous);
      previous = result.sample;
      setView(result.view);
    };
    void tick();
    const timer = setInterval(() => void tick(), 1000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [track, direction, enabled]);

  return view;
}

const dash = (v: number | string | null, unit = '') => (v === null ? '–' : `${v}${unit}`);

export function StatsOverlay({ stats }: { stats: StatsView | null }) {
  if (!stats) return null;
  const hw = stats.hardware === null ? '' : stats.hardware ? ' (HW)' : ' (SW)';
  return (
    <div className="stats" data-testid="stats">
      <div>
        RTT <b data-stat="rtt">{dash(stats.rttMs, ' ms')}</b>
      </div>
      <div>
        FPS <b data-stat="fps">{dash(stats.fps)}</b>
      </div>
      <div>
        Bitrate <b data-stat="kbps">{stats.kbps === null ? '–' : `${(stats.kbps / 1000).toFixed(2)} Mbps`}</b>
      </div>
      <div>
        Resolução <b data-stat="res">{stats.width ? `${stats.width}×${stats.height}` : '–'}</b>
      </div>
      <div>
        Codec{' '}
        <b data-stat="codec">
          {dash(stats.codec)}
          {hw}
        </b>
      </div>
      {stats.implementation && <div className="impl">{stats.implementation}</div>}
      {stats.jitterBufferMs !== null && (
        <div>
          Buffer <b>{stats.jitterBufferMs} ms</b>
        </div>
      )}
      {stats.limitation && stats.limitation !== 'none' && (
        <div className="warning">Limitado por: {stats.limitation === 'bandwidth' ? 'rede' : stats.limitation}</div>
      )}
    </div>
  );
}
