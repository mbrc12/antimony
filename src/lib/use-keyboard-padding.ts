/**
 * Bottom padding that follows the keyboard's own animation.
 *
 * `KeyboardAvoidingView` waits for the keyboard events and then lays out, so the
 * composer jumps into place after the keyboard has already opened. Here the
 * padding is animated with the keyboard's duration and curve, which keeps the
 * composer glued to the top edge of the keyboard from the first frame.
 */
import { useEffect, useRef } from 'react';
import { Animated, Dimensions, Easing, Keyboard, Platform, type KeyboardEvent } from 'react-native';

const OPEN_GAP = 8;
const DEFAULT_KEYBOARD_DURATION = 250;
const DEFAULT_EASING = Easing.out(Easing.cubic);

/** The keyboard reports its curve by name; map it back to an easing function. */
const EASINGS: Record<string, (value: number) => number> = {
  'easeIn': Easing.in(Easing.ease),
  'easeOut': Easing.out(Easing.ease),
  'easeInEaseOut': Easing.inOut(Easing.ease),
  'linear': Easing.linear,
  'keyboard': Easing.bezier(0.17, 0.59, 0.4, 0.96),
};

export function useKeyboardPadding(closedPadding: number): Animated.Value {
  const padding = useRef(new Animated.Value(closedPadding)).current;
  const closed = useRef(closedPadding);
  closed.current = closedPadding;

  useEffect(() => {
    padding.setValue(closed.current);
  }, [closedPadding, padding]);

  useEffect(() => {
    const changeEvent = Platform.OS === 'ios' ? 'keyboardWillChangeFrame' : 'keyboardDidChangeFrame';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const windowHeight = Dimensions.get('window').height;

    const animatePadding = (
      toValue: number,
      duration: number,
      easing: (value: number) => number = DEFAULT_EASING,
    ) => {
      Animated.timing(padding, {
        toValue,
        duration: duration > 0 ? duration : DEFAULT_KEYBOARD_DURATION,
        easing,
        // Padding is a layout property, so it cannot run on the UI thread.
        useNativeDriver: false,
      }).start();
    };

    const handleFrameChange = (event: KeyboardEvent) => {
      const overlap = Math.max(0, windowHeight - event.endCoordinates.screenY);
      const targetPadding = overlap > 0 ? overlap + OPEN_GAP : closed.current;
      const easing = EASINGS[event.easing] ?? DEFAULT_EASING;
      animatePadding(targetPadding, event.duration ?? DEFAULT_KEYBOARD_DURATION, easing);
    };
    const handleHide = () => animatePadding(closed.current, DEFAULT_KEYBOARD_DURATION);

    const subscriptions = [
      Keyboard.addListener(changeEvent, handleFrameChange),
      Keyboard.addListener(hideEvent, handleHide),
    ];
    return () => subscriptions.forEach((subscription) => subscription.remove());
  }, [padding]);

  return padding;
}
