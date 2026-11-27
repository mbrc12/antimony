import config from './config.json';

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

export interface PageTheme {
  label: string;
  dark: boolean;
  /** page background */
  background: string;
  /** body text ink */
  ink: string;
  /** secondary text (captions, running heads) */
  inkDimmed: string;
  /** hyperlink ink */
  link: string;
  /** text-selection highlight */
  selection: string;
  /** ink used to tint black-on-transparent illustrations */
  artTint: string;
  pressed: string;
  border: string;
  /** Fill and border for floating reader controls. */
  toolbarFill: string;
  toolbarBorder: string;
  switchOff: string;
  switchThumb: string;
  backdrop: string;
}

export type PageThemeName = keyof typeof config.pageThemes;

export const uiThemes: Record<'light' | 'dark', UiTheme> = config.uiThemes;
export const readerAccent = config.readerAccent;
export const pageThemes: Record<PageThemeName, PageTheme> = config.pageThemes;
