import type { LucideIcon } from 'lucide-react-native';
import { Pressable, StyleSheet } from 'react-native';
import { Icon } from './icon';
import config from '@/theme/config.json';

const { targetSize, iconSize, cornerRadius } = config.readerControls.iconButton;

type IconButtonProps = {
  icon: LucideIcon;
  label: string;
  color: string;
  pressedColor: string;
  disabled?: boolean;
  /** Override the feedback shape when the button sits inside a clipped group. */
  feedbackRadius?: number;
  onPress: () => void;
};

export function IconButton({
  icon, label, color, pressedColor, disabled, feedbackRadius, onPress,
}: IconButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: pressed ? pressedColor : 'transparent', opacity: disabled ? 0.4 : 1 },
        feedbackRadius === undefined ? null : { borderRadius: feedbackRadius },
      ]}
    >
      <Icon as={icon} color={color} size={iconSize} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    width: targetSize,
    height: targetSize,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: cornerRadius,
  },
});
