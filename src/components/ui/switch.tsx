import { cn } from '@/lib/utils';
import * as SwitchPrimitives from '@rn-primitives/switch';
import { Platform } from 'react-native';
import Animated, {
  interpolateColor,
  ReduceMotion,
  useAnimatedStyle,
  useDerivedValue,
  withTiming,
} from 'react-native-reanimated';

type SwitchProps = React.ComponentProps<typeof SwitchPrimitives.Root> & {
  palette?: { on: string; off: string; thumb: string };
  metrics?: { width: number; height: number; thumbSize: number; inset: number };
};

const AnimatedSwitchRoot = Animated.createAnimatedComponent(SwitchPrimitives.Root);
const AnimatedSwitchThumb = Animated.createAnimatedComponent(SwitchPrimitives.Thumb);

/** Thumb and track ease between states instead of snapping. */
const SWITCH_MS = 150;

/** Themed reader/gallery variant with animated track and thumb. */
function ThemedSwitch({
  className,
  palette,
  metrics,
  ...props
}: SwitchProps & Required<Pick<SwitchProps, 'palette' | 'metrics'>>) {
  const { width, height, thumbSize, inset } = metrics;
  const travel = width - thumbSize - inset * 2;
  const on = useDerivedValue(() => (props.checked ? 1 : 0), [props.checked]);

  const trackStyle = useAnimatedStyle(() => ({
    backgroundColor: withTiming(
      interpolateColor(on.value, [0, 1], [palette.off, palette.on]),
      { duration: SWITCH_MS, reduceMotion: ReduceMotion.System },
    ),
  }));
  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{
      translateX: withTiming(on.value * travel, {
        duration: SWITCH_MS,
        reduceMotion: ReduceMotion.System,
      }),
    }],
  }));

  return (
    <AnimatedSwitchRoot
      className={cn('shrink-0 flex-row items-center rounded-full', className)}
      hitSlop={6}
      style={[{ width, height, paddingHorizontal: inset }, trackStyle]}
      {...props}
    >
      <AnimatedSwitchThumb
        className="rounded-full"
        style={[{ width: thumbSize, height: thumbSize, backgroundColor: palette.thumb }, thumbStyle]}
      />
    </AnimatedSwitchRoot>
  );
}

function Switch({ className, palette, metrics, ...props }: SwitchProps) {
  if (palette && metrics) {
    return <ThemedSwitch className={className} palette={palette} metrics={metrics} {...props} />;
  }

  return (
    <SwitchPrimitives.Root
      className={cn(
        'flex h-[1.15rem] w-8 shrink-0 flex-row items-center rounded-full border border-transparent shadow-sm shadow-black/5',
        Platform.select({
          web: 'focus-visible:border-ring focus-visible:ring-ring/50 peer inline-flex outline-none transition-all focus-visible:ring-[3px] disabled:cursor-not-allowed',
        }),
        props.checked ? 'bg-primary' : 'bg-input dark:bg-input/80',
        props.disabled && 'opacity-50',
        className
      )}
      {...props}>
      <SwitchPrimitives.Thumb
        className={cn(
          'bg-background size-4 rounded-full transition-transform',
          Platform.select({
            web: 'pointer-events-none block ring-0',
          }),
          props.checked
            ? 'dark:bg-primary-foreground translate-x-3.5'
            : 'dark:bg-foreground translate-x-0'
        )}
      />
    </SwitchPrimitives.Root>
  );
}

export { Switch };
