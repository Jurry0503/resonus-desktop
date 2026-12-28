/** The launcher icon to pick (Android), see `modules/app-icon`. */
import { requireOptionalNativeModule } from 'expo-modules-core';

import ICONS from '@/lib/appIcons.json';

const Native = requireOptionalNativeModule<{
  current(names: string[]): string;
  set(name: string, names: string[]): void;
}>('AppIcon');

export const APP_ICONS: { name: string; color: string }[] = ICONS;
const NAMES = APP_ICONS.map((i) => i.name);

export const appIconAvailable = !!Native;

export function currentAppIcon(): string {
  return Native?.current(NAMES) ?? NAMES[0];
}

export function setAppIcon(name: string): void {
  Native?.set(name, NAMES);
}
