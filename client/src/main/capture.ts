import { desktopCapturer, type BrowserWindow, type Session } from 'electron';
import type { CaptureSource } from '../shared/ipc';

/**
 * Screen/window capture plumbing. The renderer shows its own picker built from
 * listSources(), tells main which source it chose (selectSource), then calls
 * getDisplayMedia(); the display-media handler below hands Chromium that
 * source. Audio is NEVER granted here: no system loopback, ever. Game/app
 * audio comes from the per-process native capture (see native/).
 */
export class CaptureBroker {
  private pendingSourceId: string | null = null;
  private pendingTimer: NodeJS.Timeout | null = null;
  private readonly getOwnWindow: () => BrowserWindow | null;

  constructor(getOwnWindow: () => BrowserWindow | null) {
    this.getOwnWindow = getOwnWindow;
  }

  async listSources(): Promise<CaptureSource[]> {
    const own = this.getOwnWindow()?.getMediaSourceId();
    const sources = await desktopCapturer.getSources({
      types: ['window', 'screen'],
      thumbnailSize: { width: 320, height: 180 },
      fetchWindowIcons: true,
    });
    return sources
      .filter((s) => s.id !== own)
      .map((s) => ({
        id: s.id,
        name: s.name,
        kind: s.id.startsWith('screen:') ? 'screen' : 'window',
        thumbnail: s.thumbnail.isEmpty() ? '' : `data:image/jpeg;base64,${s.thumbnail.toJPEG(70).toString('base64')}`,
        icon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : null,
      }));
  }

  /** Arms the next getDisplayMedia() call with this source (valid for 10 s). */
  selectSource(id: string): void {
    if (typeof id !== 'string' || !/^(screen|window):[\d:-]+$/.test(id)) throw new Error('invalid source id');
    this.pendingSourceId = id;
    if (this.pendingTimer) clearTimeout(this.pendingTimer);
    this.pendingTimer = setTimeout(() => (this.pendingSourceId = null), 10_000);
  }

  install(session: Session): void {
    session.setDisplayMediaRequestHandler(
      (_request, callback) => {
        const id = this.pendingSourceId;
        this.pendingSourceId = null;
        if (!id) {
          // Not initiated through our picker: refuse.
          callback({});
          return;
        }
        desktopCapturer
          .getSources({ types: ['window', 'screen'], thumbnailSize: { width: 0, height: 0 } })
          .then((sources) => {
            const source = sources.find((s) => s.id === id);
            // Video only. Never pass `audio` (that would be system-wide loopback).
            callback(source ? { video: source } : {});
          })
          .catch(() => callback({}));
      },
      { useSystemPicker: false },
    );
  }
}
