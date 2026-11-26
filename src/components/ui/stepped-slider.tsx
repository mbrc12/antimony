import Slider from '@react-native-community/slider';
import { StyleSheet, Text, View } from 'react-native';
import { NativeViewGestureHandler } from 'react-native-gesture-handler';

type SteppedSliderProps = {
  label: string;
  value: number;
  steps: readonly number[];
  format: (value: number) => string;
  onChange: (value: number) => void;
  colors: { text: string; accent: string; track: string };
};

export function SteppedSlider({ label, value, steps, format, onChange, colors }: SteppedSliderProps) {
  const index = Math.max(0, steps.indexOf(value));

  return (
    <View>
      <View style={styles.labels}>
        <Text style={{ color: colors.text }}>{label}</Text>
        <Text style={{ color: colors.text, fontVariant: ['tabular-nums'] }}>{format(value)}</Text>
      </View>
      <NativeViewGestureHandler disallowInterruption>
        <View collapsable={false}>
          <Slider
            accessibilityLabel={label}
            accessibilityValue={{ text: format(value) }}
            value={index}
            minimumValue={0}
            maximumValue={steps.length - 1}
            step={1}
            minimumTrackTintColor={colors.accent}
            maximumTrackTintColor={colors.track}
            thumbTintColor={colors.accent}
            tapToSeek
            onValueChange={(position) => {
              const next = steps[Math.round(position)];
              if (next !== undefined && next !== value) onChange(next);
            }}
            style={styles.slider}
          />
        </View>
      </NativeViewGestureHandler>
    </View>
  );
}

const styles = StyleSheet.create({
  labels: { flexDirection: 'row', justifyContent: 'space-between' },
  slider: { height: 44 },
});
