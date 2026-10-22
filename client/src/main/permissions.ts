// Permission policy for the renderer. Pure functions so tests can exercise them
// without Electron.
//
// 'media' (getUserMedia: microphone/camera) is ALWAYS denied. Screen capture
// goes through the display-media handler instead, which never grants audio.

/** Permissions the app needs; everything else (including 'media') is denied. */
const ALLOWED: ReadonlySet<string> = new Set(['fullscreen', 'clipboard-sanitized-write']);

export function isPermissionAllowed(permission: string): boolean {
  return permission !== 'media' && ALLOWED.has(permission);
}
