import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode, type RefObject } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { useReduceMotion } from '../lib/reduceMotion';

export const TILE = 56;
const LAST = 6;
const frames = Array.from({ length: LAST }, (_, i) => [(i + 1) / LAST - 0.0001, (i + 1) / LAST]).flat();
const offsets = Array.from({ length: LAST }, (_, i) => [-i * TILE, -(i + 1) * TILE]).flat();
type Point = { x: number; y: number };
export type Perch = { view: RefObject<ComponentRef<typeof View> | null>; below: boolean; dock: (value: boolean) => void };
type Flight = {
  attach: (perch: Perch) => void;
  detach: (perch: Perch) => void;
  layout: (perch: Perch) => void;
  remember: () => void;
};
const Motion = createContext<{ controls: RefObject<Flight | null>; still: boolean } | null>(null);
export const useGuideFlight = () => useContext(Motion);

export function GuideSprite({ below, turn }: { below: boolean; turn?: Animated.Value }) {
  const translateX = turn ? turn.interpolate({ inputRange: [0, ...frames], outputRange: [0, ...offsets] }) : -LAST * TILE;
  return <View style={styles.clip} accessible={false} importantForAccessibility="no-hide-descendants">
    <Animated.Image source={below ? require('../../assets/guide/point-left.png') : require('../../assets/guide/point-right.png')}
      resizeMode="stretch" fadeDuration={0} style={{ width: (LAST + 1) * TILE, height: TILE, transform: [{ translateX }] }} />
  </View>;
}

export function GuideFlightHost({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const controls = useRef<Flight | null>(null);
  const still = useReduceMotion();
  const context = useMemo(() => ({ controls, still }), [still]);
  return <Motion.Provider value={context}>
    <View style={styles.host} onStartShouldSetResponderCapture={() => { controls.current?.remember(); return false; }}>
      {children}
      {enabled && !still && <FlyingMegy controls={controls} />}
    </View>
  </Motion.Provider>;
}

// The flying character lives above the navigator. The landed drawing belongs to the
// hint so Android carries it along naturally when the user scrolls or types.
function FlyingMegy({ controls }: { controls: RefObject<Flight | null> }) {
  const layer = useRef<ComponentRef<typeof View>>(null);
  const [below, setBelow] = useState(false);
  const [motion] = useState(() => ({
    x: new Animated.Value(0), y: new Animated.Value(0), arc: new Animated.Value(0),
    turn: new Animated.Value(0), visible: new Animated.Value(0),
  }));
  useLayoutEffect(() => {
    let current: Perch | null = null;
    let landed: Point | null = null;
    let docked = false;
    let inAir = false;
    let generation = 0;
    let timer: ReturnType<typeof setTimeout>;
    let animation: Animated.CompositeAnimation | undefined;
    const { x, y, arc, turn, visible } = motion;
    function measure(perch: Perch, receive: (point: Point, onScreen: boolean) => void) {
      layer.current?.measureInWindow((left, top, width, height) => {
        perch.view.current?.measureInWindow((px, py, w, h) => {
          if (current !== perch || !w || !h || !width || !height) return;
          const point = { x: px - left, y: py - top };
          receive(point, point.x >= -2 && point.y >= -2 && point.x + TILE <= width + 2 && point.y + TILE <= height + 2);
        });
      });
    }
    function remember() {
      if (current && docked) measure(current, (point, onScreen) => { if (docked && onScreen) landed = point; });
    }
    function attach(perch: Perch) {
      const run = ++generation;
      const wasFlying = inAir;
      clearTimeout(timer);
      animation?.stop();
      current = perch;
      docked = false;
      perch.dock(false);
      // Keep the old position visible while the next screen measures its destination.
      if (landed && !wasFlying) {
        x.setValue(landed.x); y.setValue(landed.y); visible.setValue(1);
      }
      function fly(destination: Point, correction = false) {
        if (run !== generation) return;
        const start = landed ?? { x: Math.max(0, destination.x - 64), y: Math.max(0, destination.y - 72) };
        if (!landed && !inAir) { x.setValue(start.x); y.setValue(start.y); }
        inAir = true;
        setBelow(perch.below);
        visible.setValue(1); turn.setValue(0); arc.setValue(0);
        const distance = Math.hypot(destination.x - start.x, destination.y - start.y);
        const duration = correction ? 260 : Math.round(1000 + Math.min(520, distance));
        const glide = { duration, easing: Easing.inOut(Easing.quad), useNativeDriver: true, isInteraction: false };
        animation = Animated.parallel([
          Animated.timing(x, { ...glide, toValue: destination.x }),
          Animated.timing(y, { ...glide, toValue: destination.y }),
          Animated.timing(arc, { ...glide, toValue: 1 }),
        ]);
        animation.start(({ finished }) => {
          if (!finished || run !== generation) return;
          measure(perch, (actual, onScreen) => {
            if (run !== generation) return;
            if (onScreen && Math.hypot(actual.x - destination.x, actual.y - destination.y) > 4) {
              fly(actual, true); return;
            }
            if (!onScreen) { parked(actual, false); return; }
            animation = Animated.timing(turn, { toValue: 1, duration: 420, easing: Easing.linear, useNativeDriver: true, isInteraction: false });
            animation.start(({ finished: pointed }) => { if (pointed && run === generation) parked(actual, true); });
          });
        });
      }
      function parked(point: Point, onScreen: boolean) {
        docked = true; inAir = false;
        if (onScreen) landed = point;
        perch.dock(true);
        requestAnimationFrame(() => { if (run === generation && docked) visible.setValue(0); });
      }
      // Stack transitions and keyboard layout can move a new anchor during its first frames.
      let previous: Point | undefined;
      let stableSamples = 0;
      let attempts = 0;
      function sample() {
        if (run !== generation) return;
        if (++attempts <= 14) timer = setTimeout(sample, 80);
        measure(perch, (point, onScreen) => {
          if (run !== generation) return;
          clearTimeout(timer);
          stableSamples = onScreen && previous && Math.hypot(previous.x - point.x, previous.y - point.y) <= 2 ? stableSamples + 1 : 0;
          previous = point;
          if (attempts < 14 && stableSamples < 2) {
            timer = setTimeout(sample, 55); return;
          }
          if (onScreen) fly(point); else parked(point, false);
        });
      }
      // Android can hold its last composited frame while the next route mounts.
      // Give the new screen time to draw before the avatar crosses it.
      timer = setTimeout(sample, landed ? 520 : 40);
    }
    function detach(perch: Perch) {
      if (current !== perch) return;
      current = null; generation++; clearTimeout(timer); animation?.stop();
      if (docked && landed) { x.setValue(landed.x); y.setValue(landed.y); visible.setValue(1); }
      docked = false;
      timer = setTimeout(() => { visible.setValue(0); inAir = false; }, 1000);
    }
    controls.current = { attach, detach, remember, layout(perch) {
      if (current !== perch) return;
      if (docked) remember();
      else if (!inAir) attach(perch);
    } };
    return () => { generation++; current = null; clearTimeout(timer); animation?.stop(); controls.current = null; };
  }, [controls, motion]);
  const lift = motion.arc.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, -32, 0] });
  return <View ref={layer} collapsable={false} pointerEvents="none" importantForAccessibility="no-hide-descendants" style={styles.layer}>
    <Animated.View style={[styles.traveler, { opacity: motion.visible, transform: [{ translateX: motion.x }, { translateY: motion.y }] }]}>
      <Animated.View style={{ transform: [{ translateY: lift }] }}><GuideSprite below={below} turn={motion.turn} /></Animated.View>
    </Animated.View>
  </View>;
}
const styles = StyleSheet.create({
  host: { flex: 1 },
  layer: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, zIndex: 20 },
  traveler: { position: 'absolute', left: 0, top: 0, width: TILE, height: TILE },
  clip: { width: TILE, height: TILE, overflow: 'hidden' },
});

