import { useEffect, useState } from 'react';
import { ConnectionState, DisconnectReason, Room, RoomEvent } from 'livekit-client';
import { snapshotParticipants, type ParticipantView } from './participants';

export interface RoomState {
  room: Room | null;
  connection: ConnectionState;
  participants: ParticipantView[];
  error: string | null;
  /** Set when the server ended the session for good (kicked, duplicate login...). */
  ended: string | null;
}

const ENDED: Partial<Record<DisconnectReason, string>> = {
  [DisconnectReason.DUPLICATE_IDENTITY]: 'Você entrou com o mesmo nome em outro lugar.',
  [DisconnectReason.PARTICIPANT_REMOVED]: 'Você foi removido da sala.',
  [DisconnectReason.ROOM_DELETED]: 'A sala foi encerrada.',
  [DisconnectReason.SERVER_SHUTDOWN]: 'O servidor foi reiniciado. Entre de novo.',
};

export function createRoom(): Room {
  return new Room({
    // Few viewers, maximum quality: no simulcast layers, no adaptive downscaling.
    adaptiveStream: false,
    dynacast: false,
    // Video is only pulled when someone opens a share.
    disconnectOnPageLeave: true,
  });
}

export function useRoom(livekitUrl: string, token: string): RoomState {
  const [state, setState] = useState<RoomState>({
    room: null,
    connection: ConnectionState.Connecting,
    participants: [],
    error: null,
    ended: null,
  });

  useEffect(() => {
    const room = createRoom();
    let disposed = false;

    const refresh = () => {
      if (disposed) return;
      setState((s) => ({
        ...s,
        room,
        connection: room.state,
        participants: snapshotParticipants(room.localParticipant, room.remoteParticipants.values()),
      }));
    };

    const events = [
      RoomEvent.ParticipantConnected,
      RoomEvent.ParticipantDisconnected,
      RoomEvent.ParticipantNameChanged,
      RoomEvent.TrackPublished,
      RoomEvent.TrackUnpublished,
      RoomEvent.LocalTrackPublished,
      RoomEvent.LocalTrackUnpublished,
      RoomEvent.TrackSubscribed,
      RoomEvent.TrackUnsubscribed,
      RoomEvent.ConnectionStateChanged,
      RoomEvent.Reconnected,
    ] as const;
    for (const e of events) room.on(e, refresh);
    room.on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
      if (disposed) return;
      const ended = (reason !== undefined && ENDED[reason]) || 'Conexão encerrada.';
      setState((s) => ({ ...s, connection: ConnectionState.Disconnected, ended }));
    });

    room
      .connect(livekitUrl, token, { autoSubscribe: false })
      .then(refresh)
      .catch((err: unknown) => {
        if (disposed) return;
        setState((s) => ({
          ...s,
          connection: ConnectionState.Disconnected,
          error: err instanceof Error ? err.message : String(err),
        }));
      });

    // Exposed for end-to-end tests and debugging from DevTools.
    (window as unknown as { __sharelite?: { room: Room } }).__sharelite = { room };

    return () => {
      disposed = true;
      room.removeAllListeners();
      void room.disconnect();
    };
  }, [livekitUrl, token]);

  return state;
}
