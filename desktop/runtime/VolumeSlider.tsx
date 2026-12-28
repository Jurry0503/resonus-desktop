/**
 * Volume for the desktop window. Phones have buttons for it; a window does not.
 *
 * A speaker button sits in the mini player and in the full player's header; it
 * opens a small slider that closes by itself. Nothing is drawn while it is
 * closed, so it covers nothing. It sets the same volume as the arrow keys and
 * MPRIS (`setVolume`), on top of which the app applies ReplayGain.
 */
import { invoke } from '@tauri-apps/api/core';
import Slider from '@react-native-community/slider';
import { useEffect, useRef } from 'react';
import { Dimensions, Pressable, StyleSheet, Text, View } from 'react-native';
import { create } from 'zustand';

import Icon from '@/components/Icon';
import { fontSize, spacing } from '@/theme';

import { appReady, isDesktop, useDesktopSettings } from './settings';

/** The player store, loaded on first render and not at import: this file is
 *  imported by the player screens themselves, and the store pulls them in (an
 *  import cycle that leaves half the app undefined). */
function usePlayerStore<T>(select: (s: import('@/store/player').PlayerState) => T): T {
  return (require('@/store/player') as typeof import('@/store/player')).usePlayerStore(select);
}

// ── Volume is remembered ────────────────────────────────────────────────────
// The player starts at full volume every time, which on a desktop is loud
// enough to hurt. The last level comes back instead; with none saved yet, half.
// Done from here, which only renders once the app is up: asking for the store
// any earlier starts its imports from the wrong end (see above).
const VOLUME_KEY = 'resonus.desktop.volume';
const FIRST_RUN_VOLUME = 0.5;
let restored = false;
/** The level being restored, until the store has taken it. */
let pending: number | null = null;

function useRememberedVolume() {
  const setVolume = usePlayerStore((s) => s.setVolume);
  const volume = usePlayerStore((s) => s.volume);
  useEffect(() => {
    appReady.value = true;
    if (restored || !isDesktop) return;
    restored = true;
    const raw = localStorage.getItem(VOLUME_KEY);
    const saved = raw === null ? NaN : Number(raw);
    const start = Number.isNaN(saved) ? FIRST_RUN_VOLUME : Math.min(1, Math.max(0, saved));
    pending = start;
    setVolume(start);
  }, [setVolume]);
  useEffect(() => {
    // Not while the restore is on its way: this render still has the old level.
    if (!restored || !isDesktop) return;
    if (pending !== null) {
      if (volume !== pending) return;
      pending = null;
    }
    localStorage.setItem(VOLUME_KEY, String(volume));
    // The cast renderer plays at the app's volume.
    void invoke('renderer_set_volume', { volume });
  }, [volume]);
}

/** Seconds of no touching after which the slider closes. */
const CLOSE_AFTER_MS = 4000;

const useOpen = create<{
  open: boolean;
  /** Where the button that opened it is, measured from the bottom of the window. */
  anchorBottom: number | null;
  set: (open: boolean, anchorBottom?: number | null) => void;
}>((set) => ({
  open: false,
  anchorBottom: null,
  set: (open, anchorBottom = null) => set({ open, anchorBottom }),
}));

function useEnabled(): boolean {
  return useDesktopSettings((d) => d.settings.showVolume) && isDesktop;
}

/** The speaker button. `color` is the ink of whatever it sits in. */
export function DesktopVolumeButton({ color, size = 22 }: { color: string; size?: number }) {
  const enabled = useEnabled();
  const volume = usePlayerStore((s) => s.volume);
  const open = useOpen((s) => s.open);
  const setOpen = useOpen((s) => s.set);
  const ref = useRef<View>(null);
  if (!enabled) return null;
  // The speaker everyone knows: with waves, or crossed out at zero.
  const icon = volume === 0 ? 'volume-mute-outline' : 'volume-high-outline';
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel="Volume"
      hitSlop={8}
      onPress={(e) => {
        // Inside the mini player, which opens the player when pressed.
        e.stopPropagation();
        if (open) return setOpen(false);
        // Where the slider goes: just above this button, wherever it is.
        ref.current?.measureInWindow((_x, y) => setOpen(true, Dimensions.get('window').height - y + 6));
      }}
    >
      <Icon name={icon} size={size} color={color} />
    </Pressable>
  );
}

/**
 * The volume as a small pill with the slider in it, for the full player's
 * bottom row: it takes the place of the speaker button there, so nothing has to
 * be opened. `color` is the ink of the row.
 */
export function DesktopVolumePill({ color }: { color: string }) {
  const enabled = useEnabled();
  const volume = usePlayerStore((s) => s.volume);
  const setVolume = usePlayerStore((s) => s.setVolume);
  if (!enabled) return null;
  return (
    <View style={[styles.inline, { backgroundColor: 'rgba(255,255,255,0.12)' }]}>
      <Pressable hitSlop={6} onPress={() => setVolume(volume === 0 ? 0.3 : 0)}>
        <Icon name={volume === 0 ? 'volume-mute-outline' : 'volume-high-outline'} size={18} color={color} />
      </Pressable>
      <Slider
        style={styles.inlineSlider}
        minimumValue={0}
        maximumValue={1}
        step={0.01}
        value={volume}
        onValueChange={setVolume}
        minimumTrackTintColor={color}
        maximumTrackTintColor="rgba(255,255,255,0.3)"
        thumbTintColor={color}
      />
      <Text style={[styles.inlinePercent, { color }]}>{Math.round(volume * 100)}%</Text>
    </View>
  );
}

/**
 * The slider itself, drawn over the app by GlobalMiniPlayer. `bottom` or `top`
 * places it by the button that opened it.
 */
export function DesktopVolumePopover({ top, bottom }: { top?: number; bottom?: number }) {
  const enabled = useEnabled();
  const open = useOpen((s) => s.open);
  const anchorBottom = useOpen((s) => s.anchorBottom);
  const setOpen = useOpen((s) => s.set);
  const volume = usePlayerStore((s) => s.volume);
  const setVolume = usePlayerStore((s) => s.setVolume);
  useRememberedVolume();

  // Closes itself, and starts counting again at every change.
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => setOpen(false), CLOSE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [open, volume, setOpen]);

  if (!enabled || !open) return null;
  return (
    <>
      {/* A press anywhere else closes it. */}
      <Pressable style={StyleSheet.absoluteFill} onPress={() => setOpen(false)} />
      <View style={[styles.pill, anchorBottom != null ? { bottom: anchorBottom } : { top, bottom }]}>
        <Pressable hitSlop={8} onPress={() => setVolume(volume === 0 ? 0.3 : 0)}>
          <Icon name={volume === 0 ? 'volume-mute-outline' : 'volume-high-outline'} size={18} color="#fff" />
        </Pressable>
        <Slider
          style={styles.slider}
          minimumValue={0}
          maximumValue={1}
          step={0.01}
          value={volume}
          onValueChange={setVolume}
          minimumTrackTintColor="#fff"
          maximumTrackTintColor="rgba(255,255,255,0.3)"
          thumbTintColor="#fff"
        />
        <Text style={styles.percent}>{Math.round(volume * 100)}</Text>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  pill: {
    position: 'absolute',
    right: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(20,20,20,0.92)',
  },
  slider: { width: 140, height: 28 },
  inline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingLeft: spacing.sm + 2,
    paddingRight: spacing.xs,
    height: 34,
    borderRadius: 17,
  },
  inlineSlider: { width: 56, height: 28 },
  inlinePercent: { width: 34, textAlign: 'right', fontSize: fontSize.xs, paddingRight: spacing.xs },
  percent: { width: 26, textAlign: 'right', color: '#fff', fontSize: fontSize.sm },
});
