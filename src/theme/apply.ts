/**
 * Applies app palettes from config.json to Uniwind at startup.
 * global.css declares the variables and keeps build-time defaults.
 */

import { Uniwind } from 'uniwind';
import { uiThemes, type UiTheme } from './colors';

function toVars(t: UiTheme): Record<string, string> {
  return {
    '--color-background': t.background,
    '--color-foreground': t.foreground,
    '--color-card': t.card,
    '--color-card-foreground': t.cardForeground,
    '--color-popover': t.popover,
    '--color-popover-foreground': t.popoverForeground,
    '--color-primary': t.primary,
    '--color-primary-foreground': t.primaryForeground,
    '--color-secondary': t.secondary,
    '--color-secondary-foreground': t.secondaryForeground,
    '--color-muted': t.muted,
    '--color-muted-foreground': t.mutedForeground,
    '--color-accent': t.accent,
    '--color-accent-foreground': t.accentForeground,
    '--color-destructive': t.destructive,
    '--color-border': t.border,
    '--color-input': t.input,
    '--color-ring': t.ring,
  };
}

export function applyUiColors(): void {
  Uniwind.updateCSSVariables('light', toVars(uiThemes.light));
  Uniwind.updateCSSVariables('dark', toVars(uiThemes.dark));
}

// chart/sidebar tokens are unused by our component set; if a future component
// needs them, add fields to UiTheme and extend toVars.
