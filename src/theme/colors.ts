/**
 * ══════════════════════════════════════════════════════════════════════════
 * COLOR CONFIG — the single place to play with every color in the app.
 * ══════════════════════════════════════════════════════════════════════════
 *
 * Two groups:
 *   1. uiThemes      — app chrome (library, settings, menus) for light+dark.
 *                      Applied at startup to Uniwind; Tailwind utilities like
 *                      bg-background / text-foreground / bg-primary pick
 *                      them up automatically.
 *   2. pageThemes    — reading-page themes injected into the reader WebView
 *                      as CSS variables, and consumed by image tinting.
 *
 * ALL VALUES BELOW ARE PLACEHOLDERS (neutral shadcn ramp / paper defaults).
 * Every real value is user-directed — edit freely, nothing else needs
 * changing: hot reload re-applies on save.
 */

// ─────────────────────────────────────────────────────────── app chrome

export interface UiTheme {
  background: string;
  foreground: string;
  card: string;
  cardForeground: string;
  popover: string;
  popoverForeground: string;
  primary: string;
  primaryForeground: string;
  secondary: string;
  secondaryForeground: string;
  muted: string;
  mutedForeground: string;
  accent: string;
  accentForeground: string;
  destructive: string;
  border: string;
  input: string;
  ring: string;
}

export const uiThemes: Record<'light' | 'dark', UiTheme> = {
  light: {
    background: '#ffffff',
    foreground: '#0a0a0a',
    card: '#ffffff',
    cardForeground: '#0a0a0a',
    popover: '#ffffff',
    popoverForeground: '#0a0a0a',
    primary: '#171717',
    primaryForeground: '#fafafa',
    secondary: '#f5f5f5',
    secondaryForeground: '#171717',
    muted: '#f5f5f5',
    mutedForeground: '#737373',
    accent: '#f5f5f5',
    accentForeground: '#171717',
    destructive: '#dc2626',
    border: '#e5e5e5',
    input: '#e5e5e5',
    ring: '#a3a3a3',
  },
  dark: {
    background: '#0a0a0a',
    foreground: '#fafafa',
    card: '#171717',
    cardForeground: '#fafafa',
    popover: '#171717',
    popoverForeground: '#fafafa',
    primary: '#fafafa',
    primaryForeground: '#171717',
    secondary: '#262626',
    secondaryForeground: '#fafafa',
    muted: '#262626',
    mutedForeground: '#a3a3a3',
    accent: '#262626',
    accentForeground: '#fafafa',
    destructive: '#ef4444',
    border: '#262626',
    input: '#262626',
    ring: '#525252',
  },
};

// ─────────────────────────────────────────────────────────── reading pages

export interface PageTheme {
  /** whether the theme is dark — drives blur tint and chrome adaptation */
  dark: boolean;
  /** page background */
  background: string;
  /** body text ink */
  ink: string;
  /** secondary text (captions, running heads) */
  inkDimmed: string;
  /** accent used for progress, highlights, UI affordances on the page */
  accent: string;
  /** hyperlink ink */
  link: string;
  /** text-selection highlight */
  selection: string;
  /** ink used to tint black-on-transparent illustrations */
  artTint: string;
}

export const pageThemes: Record<'paper-light' | 'sepia' | 'paper-dark' | 'black', PageTheme> = {
  'paper-light': {
    dark: false,
    background: '#ffffff',
    ink: '#1a1a1a',
    inkDimmed: '#6b6b6b',
    accent: '#8b5a2b',
    link: '#1a5276',
    selection: '#b3d4e8',
    artTint: '#1a1a1a',
  },
  sepia: {
    dark: false,
    background: '#f4ecd8',
    ink: '#433422',
    inkDimmed: '#87765c',
    accent: '#8b5a2b',
    link: '#3d5a80',
    selection: '#d4c49a',
    artTint: '#433422',
  },
  'paper-dark': {
    dark: true,
    background: '#1e1e1e',
    ink: '#d6d6d6',
    inkDimmed: '#8f8f8f',
    accent: '#c9a227',
    link: '#7fb3d5',
    selection: '#3a4a56',
    artTint: '#d6d6d6',
  },
  black: {
    dark: true,
    background: '#000000',
    ink: '#bdbdbd',
    inkDimmed: '#666666',
    accent: '#c9a227',
    link: '#7fb3d5',
    selection: '#2b2b2b',
    artTint: '#bdbdbd',
  },
};

export type PageThemeName = keyof typeof pageThemes;
