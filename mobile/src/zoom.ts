// Zoom/pan math for the video view (pure, unit tested).

export interface ViewState {
  /** 1 = fit the screen. */
  scale: number;
  /** Offset of the zoomed content's top-left corner, in screen pixels (<= 0). */
  x: number;
  y: number;
}

/** Keeps the zoomed content covering the viewport: no empty borders while zoomed. */
export function clampView(v: ViewState, viewport: { width: number; height: number }): ViewState {
  const scale = Math.min(6, Math.max(1, v.scale));
  const minX = viewport.width - viewport.width * scale;
  const minY = viewport.height - viewport.height * scale;
  return {
    scale,
    x: Math.min(0, Math.max(minX, v.x)),
    y: Math.min(0, Math.max(minY, v.y)),
  };
}
