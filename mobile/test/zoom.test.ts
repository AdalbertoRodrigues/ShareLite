import { describe, expect, it } from 'vitest';
import { clampView } from '../src/zoom';

const screen = { width: 1000, height: 500 };

describe('clampView', () => {
  it('keeps the unzoomed view in place', () => {
    expect(clampView({ scale: 1, x: 40, y: -30 }, screen)).toEqual({ scale: 1, x: 0, y: 0 });
  });

  it('limits the zoom to 1x..6x', () => {
    expect(clampView({ scale: 0.3, x: 0, y: 0 }, screen).scale).toBe(1);
    expect(clampView({ scale: 9, x: 0, y: 0 }, screen).scale).toBe(6);
  });

  it('never shows empty space past the edges while zoomed', () => {
    expect(clampView({ scale: 2, x: 100, y: 100 }, screen)).toEqual({ scale: 2, x: 0, y: 0 });
    expect(clampView({ scale: 2, x: -5000, y: -5000 }, screen)).toEqual({
      scale: 2,
      x: -1000,
      y: -500,
    });
    expect(clampView({ scale: 2, x: -300, y: -200 }, screen)).toEqual({
      scale: 2,
      x: -300,
      y: -200,
    });
  });
});
