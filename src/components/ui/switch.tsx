import { cn } from '@/lib/utils';
import * as SwitchPrimitives from '@rn-primitives/switch';
import { Platform } from 'react-native';

type SwitchProps = React.ComponentProps<typeof SwitchPrimitives.Root> & {
  palette?: { on: string; off: string; thumb: string };
  metrics?: { width: number; height: number; thumbSize: number; inset: number };
};

function Switch({ className, palette, metrics, ...props }: SwitchProps) {
  if (palette && metrics) {
    const { width, height, thumbSize, inset } = metrics;
    return (
      <SwitchPrimitives.Root
        className={cn('shrink-0 flex-row items-center rounded-full', className)}
        hitSlop={6}
        style={{ width, height, paddingHorizontal: inset, backgroundColor: props.checked ? palette.on : palette.off }}
        {...props}
      >
        <SwitchPrimitives.Thumb
          className="rounded-full"
          style={{
            width: thumbSize,
            height: thumbSize,
            backgroundColor: palette.thumb,
            transform: [{ translateX: props.checked ? width - thumbSize - inset * 2 : 0 }],
          }}
        />
      </SwitchPrimitives.Root>
    );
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
