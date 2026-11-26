/**
 * Module augmentation for the uniwind interop prop used by
 * components/ui/input.tsx (placeholder styling via className).
 */
import type {} from 'react-native';

declare module 'react-native' {
  interface TextInputProps {
    placeholderClassName?: string;
  }
}
