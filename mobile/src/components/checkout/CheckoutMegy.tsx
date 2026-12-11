import { useEffect, useRef, useState } from 'react';
import { AppState, Image, Pressable, StyleSheet, View } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useReduceMotion } from '../../lib/reduceMotion';
import { CheckoutDesk } from '../../../modules/checkout-desk';

const art = {
  entrance: require('../../../assets/checkout/entrance.mp4'),
  typing: require('../../../assets/checkout/typing.mp4'),
  coffee: require('../../../assets/checkout/coffee.mp4'),
  thinking: require('../../../assets/checkout/thinking.mp4'),
  flustered: require('../../../assets/checkout/flustered.mp4'),
  selfie: require('../../../assets/checkout/selfie.mp4'),
  knock: require('../../../assets/checkout/knock.mp4'),
  wipe: require('../../../assets/checkout/wipe.mp4'),
  note: require('../../../assets/checkout/note.mp4'),
  complete: require('../../../assets/checkout/complete.mp4'),
  received: require('../../../assets/checkout/received.mp4'),
};
const reactions = ['note', 'coffee', 'thinking', 'flustered', 'selfie', 'knock', 'wipe'] as const;
type Pose = keyof typeof art;
type Stage = 'typing' | 'received' | 'complete';
const posters = {
  typing: require('../../../assets/checkout/typing.jpg'),
  received: require('../../../assets/checkout/received.jpg'),
  complete: require('../../../assets/checkout/complete.jpg'),
};

function DeskMovie({ pose, onEnd }: { pose: Pose; onEnd: () => void }) {
  const [hasFrame, setHasFrame] = useState(false);
  const player = useVideoPlayer(art[pose], p => {
    p.muted = true; p.audioMixingMode = 'mixWithOthers'; p.loop = pose === 'typing';
    if (AppState.currentState === 'active') p.play();
  });
  const ended = useRef(onEnd); ended.current = onEnd;
  useEffect(() => {
    const done = player.addListener('playToEnd', () => ended.current());
    const state = AppState.addEventListener('change', s => {
      if (s === 'active') { if (pose === 'typing' || !player.duration || player.currentTime < player.duration - 0.05) player.play(); }
      else player.pause();
    });
    return () => { done.remove(); state.remove(); };
  }, [pose, player]);
  return <VideoView player={player} nativeControls={false} contentFit="contain" surfaceType="textureView"
    onFirstFrameRender={() => setHasFrame(true)} style={[styles.fill, styles.overlay, !hasFrame && styles.loading]} />;
}

export function CheckoutMegy({ stage = 'typing' }: { stage?: Stage }) {
  const still = useReduceMotion();
  const [pose, setPose] = useState<Pose>('entrance');
  const next = useRef(0);
  const working = stage === 'typing';
  const actual = working ? pose : stage;
  const opening = working && (CheckoutDesk !== null || pose === 'entrance');
  const poster = still ? posters[stage]
    : opening ? require('../../../assets/checkout/entrance-start.jpg')
    : stage === 'complete' ? require('../../../assets/checkout/complete-start.jpg') : posters.typing;
  return <View style={styles.frame} testID="checkout-megy">
    <Image style={styles.fill} resizeMode="contain" fadeDuration={0}
      source={poster} />
    {!still && (working && CheckoutDesk
      ? <CheckoutDesk style={[styles.fill, styles.overlay]} accessible accessibilityRole="button"
          accessibilityLabel="Tap MEGY for a reaction" testID="checkout-megy-tap" />
      : <DeskMovie key={actual} pose={actual} onEnd={() => { if (working) setPose('typing'); }} />)}
    {working && !still && !CheckoutDesk && <Pressable accessibilityRole="button" accessibilityLabel="Tap MEGY for a reaction" testID="checkout-megy-tap"
      style={styles.tap} onPress={() => { if (pose === 'entrance' || pose === 'typing') setPose(reactions[next.current++ % reactions.length]); }} />}
  </View>;
}
const styles = StyleSheet.create({
  frame: { width: '100%', maxWidth: 338, aspectRatio: 1.5, alignSelf: 'center', backgroundColor: '#FFF6EB', borderRadius: 14, overflow: 'hidden' },
  fill: { width: '100%', height: '100%' },
  overlay: { position: 'absolute', top: 0, left: 0 },
  loading: { opacity: 0 },
  tap: { position: 'absolute', top: 0, bottom: 0, left: 0, width: '58%' },
});
