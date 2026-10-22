import { ParticipantEvent, Track, type LocalParticipant, type LocalTrack } from 'livekit-client';
import { hardwareFriendlyCodecPreferences } from './shareConfig';

/**
 * Restricts the screen share transceiver to the hardware-friendly H.264
 * profiles before the offer is created (LocalSenderCreated fires between
 * sender creation and negotiation). Switching profile after media flows does
 * not work through the SFU, so it has to happen here.
 *
 * Uses livekit-client internals (engine.pcManager, enabledPublishVideoCodecs);
 * the version is pinned and the e2e tests cover this path. Any failure leaves
 * the defaults in place.
 */
export function installHardwareCodecPreference(participant: LocalParticipant): () => void {
  const onSender = (sender: RTCRtpSender, track: Track) => {
    try {
      if (track.source !== Track.Source.ScreenShare || track.kind !== Track.Kind.Video) return;
      const codec = (track as LocalTrack).codec;
      if (codec && codec !== 'h264') return;

      const internals = participant as unknown as {
        enabledPublishVideoCodecs?: { mime: string; fmtpLine?: string }[];
        engine?: { pcManager?: { publisher: { getTransceivers(): RTCRtpTransceiver[] } } };
      };
      const caps = RTCRtpSender.getCapabilities('video')?.codecs ?? [];
      const prefs = hardwareFriendlyCodecPreferences(caps, internals.enabledPublishVideoCodecs ?? []);
      if (!prefs) return;
      const transceiver = internals.engine?.pcManager?.publisher
        .getTransceivers()
        .find((t) => t.sender === sender);
      transceiver?.setCodecPreferences(prefs);
    } catch (err) {
      console.warn('could not apply H.264 codec preferences', err);
    }
  };
  participant.on(ParticipantEvent.LocalSenderCreated, onSender);
  return () => {
    participant.off(ParticipantEvent.LocalSenderCreated, onSender);
  };
}
