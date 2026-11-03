// Full-screen video with pinch to zoom, drag to pan and double tap to reset:
// reading a PC screen on a phone needs zoom. The WebRTC view is a
// SurfaceView, which ignores transforms, so zoom resizes and moves the view
// itself (layout) instead of scaling it.
import { VideoTrack, type TrackReference } from '@livekit/react-native';
import { useMemo, useRef, useState } from 'react';
import {
  PanResponder,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';
import { clampView, type ViewState } from './zoom';

interface Props {
  trackRef: TrackReference;
  onTap?: () => void;
}

function touchInfo(e: GestureResponderEvent) {
  const t = e.nativeEvent.touches;
  if (t.length >= 2) {
    const [a, b] = [t[0]!, t[1]!];
    return {
      count: 2,
      x: (a.pageX + b.pageX) / 2,
      y: (a.pageY + b.pageY) / 2,
      distance: Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY),
    };
  }
  const a = t[0];
  return { count: 1, x: a?.pageX ?? 0, y: a?.pageY ?? 0, distance: 0 };
}

export function ZoomableVideo({ trackRef, onTap }: Props) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [view, setView] = useState<ViewState>({ scale: 1, x: 0, y: 0 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const start = useRef({ view, touch: { count: 0, x: 0, y: 0, distance: 0 }, moved: false, at: 0 });
  const lastTap = useRef(0);

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (e) => {
          start.current = {
            view: viewRef.current,
            touch: touchInfo(e),
            moved: false,
            at: Date.now(),
          };
        },
        onPanResponderMove: (e) => {
          const now = touchInfo(e);
          const s = start.current;
          // Finger count changed (second finger down/up): restart from here.
          if (now.count !== s.touch.count) {
            start.current = { ...s, view: viewRef.current, touch: now, moved: true };
            return;
          }
          if (Math.hypot(now.x - s.touch.x, now.y - s.touch.y) > 8 || now.count === 2)
            s.moved = true;
          let { scale, x, y } = s.view;
          if (now.count === 2 && s.touch.distance > 0) {
            const next = Math.min(6, Math.max(1, scale * (now.distance / s.touch.distance)));
            // Keep the point between the fingers under the fingers.
            x = now.x - ((s.touch.x - x) * next) / scale;
            y = now.y - ((s.touch.y - y) * next) / scale;
            scale = next;
          } else {
            x += now.x - s.touch.x;
            y += now.y - s.touch.y;
          }
          setView(clampView({ scale, x, y }, sizeRef.current));
        },
        onPanResponderRelease: () => {
          const s = start.current;
          if (s.moved || Date.now() - s.at > 300) return;
          const now = Date.now();
          if (now - lastTap.current < 300) {
            setView({ scale: 1, x: 0, y: 0 });
            lastTap.current = 0;
          } else {
            lastTap.current = now;
            onTap?.();
          }
        },
      }),
    [onTap],
  );

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize({ width, height });
    setView((v) => clampView(v, { width, height }));
  };

  return (
    <View style={styles.root} onLayout={onLayout} {...responder.panHandlers}>
      {size.width > 0 && (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: view.x,
            top: view.y,
            width: size.width * view.scale,
            height: size.height * view.scale,
          }}
        >
          <VideoTrack trackRef={trackRef} style={StyleSheet.absoluteFill} objectFit="contain" />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000', overflow: 'hidden' },
});
