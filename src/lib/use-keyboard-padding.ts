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

    const animate = (toValue: number, duration: number, easing: (value: number) => number = Easing.out(Easing.cubic)) => {
      Animated.timing(padding, {
        toValue,
        duration: duration > 0 ? duration : 250,
        easing,
        // Padding is a layout property, so it cannot run on the UI thread.
        useNativeDriver: false,
      }).start();
    };

    const onChange = (event: KeyboardEvent) => {
      const overlap = Math.max(0, windowHeight - event.endCoordinates.screenY);
      const open = overlap > 0;
      animate(open ? overlap + OPEN_GAP : closed.current, event.duration ?? 250, EASINGS[event.easing] ?? Easing.out(Easing.cubic));
    };
    const onHide = () => animate(closed.current, 250);

    const subscriptions = [
      Keyboard.addListener(changeEvent, onChange),
      Keyboard.addListener(hideEvent, onHide),
    ];
    return () => subscriptions.forEach((subscription) => subscription.remove());
  }, [padding]);

  return padding;
}
