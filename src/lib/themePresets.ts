/** Ready-made looks (Settings › Themes). Each sets everything it names, so one
 *  preset leaves nothing behind of the one before it. */
import { art } from '@/lib/artPalette';
import { applyLook, defaultLook, type Look, useSettings } from '@/store/settings';
import { type CustomColors, DEFAULT_ACCENT } from '@/theme';

const NO_COLORS: CustomColors = { background: '', card: '', text: '' };

const THEME_KEYS = [
  'themeMode',
  'pureBlack',
  'backgroundTint',
  'backdrop',
  'systemAccent',
  'borderStyle',
  'coverCorners',
  'appFont',
] as const;

const PLAYER_KEYS = [
  'playerBackground',
  'playerFullBleed',
  'coverStyle',
  'coverStyleMotion',
  'miniPlayerColorBackground',
  'miniPlayerPills',
] as const;

export interface ThemePreset {
  name: string;
  accent: string;
  look?: Look;
  colors?: CustomColors;
}

/** The first is the app as it comes. */
export const THEME_PRESETS: ThemePreset[] = [
  { name: 'Resonus', accent: DEFAULT_ACCENT },
  { name: 'Midnight', accent: '#4DA3FF', look: { pureBlack: true } },
  { name: 'Neon', accent: '#FF2BD6', colors: { background: '#0D0221', card: '#1D0B3D', text: '#F5F0FF' } },
  { name: 'Forest', accent: '#7BD88F', look: { backgroundTint: 'green' } },
  { name: 'Sunset', accent: '#FF8A4C', look: { backgroundTint: 'warm' }, colors: { background: '#1F1020', card: '#321A30', text: '#FFF1E8' } },
  { name: 'Paper', accent: '#9A5B2E', look: { themeMode: 'light', backgroundTint: 'warm', appFont: 'serif', borderStyle: 'pointier' } },
  { name: 'Terminal', accent: art.mint, look: { pureBlack: true, appFont: 'monospace', coverCorners: 'square' }, colors: { background: '#000000', card: '#06140A', text: '#B6FFC4' } },
];

export const PLAYER_STYLES: { name: string; look: Look }[] = [
  { name: 'Classic', look: {} },
  { name: 'Full cover', look: { playerFullBleed: true, playerBackground: 'cover', miniPlayerColorBackground: true } },
  { name: 'Vinyl', look: { coverStyle: 'vinyl', coverStyleMotion: true, playerBackground: 'color' } },
  { name: 'CD', look: { coverStyle: 'cd', coverStyleMotion: true, playerBackground: 'cover' } },
  { name: 'Cassette', look: { coverStyle: 'cassette', coverStyleMotion: true, playerBackground: 'color', miniPlayerPills: true } },
];

export function applyPreset(preset: ThemePreset): void {
  applyLook({ ...defaultLook(THEME_KEYS), ...preset.look });
  const st = useSettings.getState();
  st.setAccentColor(preset.accent, 'dark');
  st.setAccentColor(preset.accent, 'light');
  // After the mode, which colours of their own would otherwise be overruled by.
  st.setThemeColors(preset.colors ?? NO_COLORS);
}

export function applyPlayerStyle(look: Look): void {
  applyLook({ ...defaultLook(PLAYER_KEYS), ...look });
}
