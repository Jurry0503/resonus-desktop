/**
 * The wake-up alarm, as seen from JS: what was chosen, and the native module
 * `WakeAlarm` that rings at that time (Android only).
 */
import { requireOptionalNativeModule } from 'expo-modules-core';

import { getItem, setItem } from '@/lib/storage';

const native = requireOptionalNativeModule<{
  schedule: (hour: number, minute: number, days: number[]) => void;
  test: (seconds: number) => void;
  cancel: () => void;
  nextAt: () => number | null;
  stopRinging: () => void;
  setMediaVolume: (level: number) => void;
  done: () => void;
}>('WakeAlarm');

export const alarmAvailable = native !== null;

export type AlarmConfig = {
  enabled: boolean;
  hour: number;
  minute: number;
  /** 0 is Sunday; empty means every day. */
  days: number[];
  /** A playlist's id, or one of the two below. */
  playlist: string;
  /** Seconds from quiet to full. */
  rampSec: number;
  /** The phone's media volume when it rings, 0 to 1. */
  volume: number;
};

export const ALARM_FAVORITES = 'favorites';
export const ALARM_RANDOM = 'random';

export const ALARM_DEFAULTS: AlarmConfig = {
  enabled: false,
  hour: 7,
  minute: 0,
  days: [],
  playlist: ALARM_FAVORITES,
  rampSec: 60,
  volume: 0.6,
};

const KEY = 'resonus.alarm';

export async function loadAlarm(): Promise<AlarmConfig> {
  try {
    return { ...ALARM_DEFAULTS, ...JSON.parse((await getItem(KEY)) ?? '{}') };
  } catch {
    return ALARM_DEFAULTS;
  }
}

/** Saves the choice and sets or clears the alarm to match. */
export async function saveAlarm(config: AlarmConfig): Promise<void> {
  if (config.enabled) native?.schedule(config.hour, config.minute, config.days);
  else native?.cancel();
  await setItem(KEY, JSON.stringify(config));
}

export const nextAlarmAt = (): number | null => native?.nextAt() ?? null;
export const testAlarm = (seconds: number) => native?.test(seconds);
export const stopRinging = () => native?.stopRinging();
export const setMediaVolume = (level: number) => native?.setMediaVolume(level);
export const leaveLockScreen = () => native?.done();
