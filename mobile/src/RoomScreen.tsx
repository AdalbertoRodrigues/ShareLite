// The room, watch-only: lists who is sharing, plays one share full screen
// (video + its audio). Nothing is ever published: the token cannot publish
// and this screen never creates local tracks.
import { AudioSession, AndroidAudioTypePresets, type TrackReference } from '@livekit/react-native';
import { useKeepAwake } from 'expo-keep-awake';
import * as ScreenOrientation from 'expo-screen-orientation';
import { StatusBar } from 'expo-status-bar';
import {
  ConnectionState,
  RemoteAudioTrack,
  type RemoteTrackPublication,
  RemoteVideoTrack,
  Room,
  RoomEvent,
  Track,
  type RemoteParticipant,
} from 'livekit-client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { colors } from './theme';
import { ZoomableVideo } from './ZoomableVideo';

interface Props {
  livekitUrl: string;
  token: string;
  identity: string;
  onLeave: () => void;
}

interface Share {
  participant: RemoteParticipant;
  video: RemoteTrackPublication;
  audio: RemoteTrackPublication | undefined;
}

interface Stats {
  width: number;
  height: number;
  fps: number;
  codec: string;
  decoder: string;
}

function sharesOf(room: Room): Share[] {
  const out: Share[] = [];
  for (const p of room.remoteParticipants.values()) {
    const video = p.getTrackPublication(Track.Source.ScreenShare) as
      RemoteTrackPublication | undefined;
    if (video)
      out.push({
        participant: p,
        video,
        audio: p.getTrackPublication(Track.Source.ScreenShareAudio) as
          RemoteTrackPublication | undefined,
      });
  }
  return out.sort((a, b) => a.participant.identity.localeCompare(b.participant.identity));
}

export function RoomScreen({ livekitUrl, token, identity, onLeave }: Props) {
  useKeepAwake();
  const room = useMemo(() => new Room({ adaptiveStream: false, dynacast: false }), []);
  const [state, setState] = useState<ConnectionState>(ConnectionState.Connecting);
  const [error, setError] = useState<string | null>(null);
  const [, setVersion] = useState(0);
  const [watching, setWatching] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [overlay, setOverlay] = useState(true);
  const [showStats, setShowStats] = useState(false);
  const [stats, setStats] = useState<Stats | null>(null);

  // Connect once; re-render on anything that changes who shares what.
  useEffect(() => {
    let cancelled = false;
    const bump = () => setVersion((v) => v + 1);
    const events = [
      RoomEvent.ParticipantConnected,
      RoomEvent.ParticipantDisconnected,
      RoomEvent.TrackPublished,
      RoomEvent.TrackUnpublished,
      RoomEvent.TrackSubscribed,
      RoomEvent.TrackUnsubscribed,
      RoomEvent.TrackMuted,
      RoomEvent.TrackUnmuted,
    ] as const;
    for (const e of events) room.on(e, bump);
    room.on(RoomEvent.ConnectionStateChanged, setState);
    room.on(RoomEvent.Disconnected, () => {
      if (!cancelled) onLeave();
    });

    void (async () => {
      try {
        // Media playback, not a call: volume keys control media, no voice processing.
        await AudioSession.configureAudio({
          android: { audioTypeOptions: AndroidAudioTypePresets.media },
        });
        await AudioSession.startAudioSession();
        // autoSubscribe off: only the share being watched uses data.
        await room.connect(livekitUrl, token, { autoSubscribe: false });
        bump();
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    })();

    return () => {
      cancelled = true;
      room.removeAllListeners();
      void room.disconnect();
      void AudioSession.stopAudioSession();
    };
  }, [room, livekitUrl, token, onLeave]);

  const shares = sharesOf(room);
  const current = shares.find((s) => s.participant.identity === watching) ?? null;

  // Subscribe to exactly the watched share (video + its audio).
  useEffect(() => {
    for (const s of sharesOf(room)) {
      const on = s.participant.identity === watching;
      if (s.video.isSubscribed !== on) s.video.setSubscribed(on);
      if (s.audio && s.audio.isSubscribed !== on) s.audio.setSubscribed(on);
    }
  });

  // On a phone, the usual case is one friend sharing: open it right away (once).
  const autoOpened = useRef(false);
  useEffect(() => {
    if (!autoOpened.current && !watching && shares.length === 1) {
      autoOpened.current = true;
      setWatching(shares[0]!.participant.identity);
    }
  }, [watching, shares]);

  // Stop watching when the share ends.
  useEffect(() => {
    if (watching && !current) setWatching(null);
  }, [watching, current]);

  // Volume of the watched share's audio.
  useEffect(() => {
    const track = current?.audio?.track;
    if (track instanceof RemoteAudioTrack) track.setVolume(muted ? 0 : 1);
  });

  // Receive stats (overlay + a log line the device tests read).
  useEffect(() => {
    const track = current?.video.track;
    if (!(track instanceof RemoteVideoTrack)) {
      setStats(null);
      return;
    }
    let prev: { frames: number; at: number } | null = null;
    const timer = setInterval(() => {
      void track.getReceiverStats().then((s) => {
        if (!s) return;
        const frames = s.framesDecoded ?? 0;
        const at = Date.now();
        const fps = prev ? Math.round(((frames - prev.frames) * 1000) / (at - prev.at)) : 0;
        prev = { frames, at };
        const next = {
          width: s.frameWidth ?? 0,
          height: s.frameHeight ?? 0,
          fps,
          codec: (s.mimeType ?? '').replace('video/', ''),
          decoder: s.decoderImplementation ?? '',
        };
        setStats(next);
        console.log(`[sharelite-stats] ${JSON.stringify({ ...next, framesDecoded: frames })}`);
      });
    }, 2000);
    return () => clearInterval(timer);
  }, [current?.video.track]);

  // A PC screen is wide: the player goes landscape (either side) and the
  // rest of the app follows the phone's rotation setting again on close.
  const playing = Boolean(current?.video.track);
  useEffect(() => {
    if (!playing) return;
    void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE);
    return () => {
      void ScreenOrientation.unlockAsync();
    };
  }, [playing]);

  // Back button: close the player first, then leave the room.
  const back = useCallback(() => {
    if (watching) {
      setWatching(null);
      return true;
    }
    void room.disconnect();
    return true;
  }, [watching, room]);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', back);
    return () => sub.remove();
  }, [back]);

  if (current?.video.track) {
    const trackRef: TrackReference = {
      participant: current.participant,
      publication: current.video,
      source: Track.Source.ScreenShare,
    };
    return (
      <View style={styles.player}>
        <StatusBar hidden />
        <ZoomableVideo trackRef={trackRef} onTap={() => setOverlay((o) => !o)} />
        {overlay && (
          <View style={styles.playerBar} testID="player-bar">
            <Text style={styles.playerName} numberOfLines={1}>
              {current.participant.identity}
            </Text>
            {current.audio && (
              <Pressable style={styles.chip} onPress={() => setMuted((m) => !m)}>
                <Text style={styles.chipText}>{muted ? 'Som: desligado' : 'Som: ligado'}</Text>
              </Pressable>
            )}
            <Pressable style={styles.chip} onPress={() => setShowStats((s) => !s)}>
              <Text style={styles.chipText}>Info</Text>
            </Pressable>
            <Pressable style={styles.chip} onPress={() => setWatching(null)}>
              <Text style={styles.chipText}>Fechar</Text>
            </Pressable>
          </View>
        )}
        {showStats && stats && (
          <View style={styles.stats} pointerEvents="none">
            <Text style={styles.statsText}>
              {stats.width}×{stats.height} · {stats.fps} fps · {stats.codec}
              {stats.decoder ? ` · ${stats.decoder}` : ''}
            </Text>
          </View>
        )}
      </View>
    );
  }

  const others = [...room.remoteParticipants.values()].map((p) => p.identity).sort();
  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Sala</Text>
          <Text style={styles.muted}>
            {state === ConnectionState.Connected
              ? `Conectado como ${identity}`
              : state === ConnectionState.Reconnecting ||
                  state === ConnectionState.SignalReconnecting
                ? 'Reconectando…'
                : 'Conectando…'}
          </Text>
        </View>
        <Pressable style={styles.leave} onPress={() => void room.disconnect()}>
          <Text style={styles.leaveText}>Sair</Text>
        </Pressable>
      </View>

      {error && <Text style={styles.error}>Não foi possível conectar: {error}</Text>}

      <FlatList
        data={shares}
        keyExtractor={(s) => s.participant.identity}
        contentContainerStyle={{ gap: 12, padding: 16 }}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>Ninguém está compartilhando a tela agora.</Text>
            <Text style={styles.muted}>
              {others.length ? `Na sala: ${others.join(', ')}` : 'A sala está vazia.'}
            </Text>
          </View>
        }
        renderItem={({ item }) => (
          <Pressable
            testID={`share-${item.participant.identity}`}
            style={styles.card}
            onPress={() => setWatching(item.participant.identity)}
          >
            <View style={styles.live} />
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>{item.participant.identity}</Text>
              <Text style={styles.muted}>{item.audio ? 'Tela com som' : 'Tela'}</Text>
            </View>
            <Text style={styles.watch}>Assistir</Text>
          </Pressable>
        )}
      />
      {watching && !current?.video.track && (
        <Text style={[styles.muted, { textAlign: 'center', padding: 16 }]}>
          Abrindo a transmissão…
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg, paddingTop: 40 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 8,
    gap: 12,
  },
  title: { color: colors.text, fontSize: 24, fontWeight: '700' },
  muted: { color: colors.muted },
  error: { color: colors.danger, paddingHorizontal: 16 },
  leave: {
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  leaveText: { color: colors.text },
  empty: { padding: 24, alignItems: 'center', gap: 8 },
  emptyTitle: { color: colors.text, fontSize: 16, textAlign: 'center' },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.panel,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 12,
    padding: 16,
  },
  live: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.danger },
  cardTitle: { color: colors.text, fontSize: 16, fontWeight: '600' },
  watch: { color: colors.accent, fontWeight: '600' },
  player: { flex: 1, backgroundColor: '#000' },
  playerBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  playerName: { color: '#fff', fontWeight: '600', flex: 1 },
  chip: {
    borderColor: 'rgba(255,255,255,0.4)',
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  chipText: { color: '#fff', fontSize: 13 },
  stats: {
    position: 'absolute',
    bottom: 12,
    left: 12,
    backgroundColor: 'rgba(0,0,0,0.6)',
    borderRadius: 6,
    padding: 6,
  },
  statsText: { color: '#fff', fontSize: 12, fontFamily: 'monospace' },
});
