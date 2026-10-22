// Permission policy for the renderer. Pure functions so tests can exercise them
// without Electron.
//
// getUserMedia (microphone 'audio' / camera 'video' devices) is ALWAYS denied.
// getDisplayMedia also arrives as a 'media' request, but with an empty
// mediaTypes list (display capture is not a device type); that one is allowed
// because the source is decided by our own display-media handler
// (see capture.ts), which only ever grants video.

/** Permissions the app needs; everything else is denied. */
const ALLOWED: ReadonlySet<string> = new Set(['fullscreen', 'clipboard-sanitized-write']);

export interface PermissionDetails {
  mediaTypes?: ReadonlyArray<string> | undefined;
}

export function isPermissionAllowed(permission: string, details?: PermissionDetails): boolean {
  if (permission === 'media') {
    const types = details?.mediaTypes;
    // Only screen capture: no device of any kind (no 'audio', no 'video').
    return Array.isArray(types) && types.length === 0;
  }
  return ALLOWED.has(permission);
}

/** Synchronous permission checks (device enumeration etc.): media is never granted. */
export function isPermissionCheckAllowed(permission: string): boolean {
  return permission !== 'media' && ALLOWED.has(permission);
}
