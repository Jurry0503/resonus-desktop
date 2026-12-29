/**
 * Resonus Desktop's runtime: what the desktop adds to the player.
 *
 * - Commands from the tray menu and from MPRIS (media keys, the desktop's media
 *   widgets) arrive as `media-command` events and go to the player store, the
 *   same actions the on-screen buttons use.
 * - Keyboard shortcuts in the window.
 *
 * Started by shims/entry.ts.
 */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';


import { installSongPopup, toggleFavorite } from './extras';
import { installSidewaysScroll } from './hscroll';
import { installInspect } from './inspect';
import { installRepaint } from './repaint';
import { appReady, isDesktop, useDesktopSettings } from './settings';

/** Loaded on first use, not at start: this file runs before the app's own
 *  modules, and the player store pulls in half of them (an import cycle). */
function usePlayerStore() {
  return (require('@/store/player') as typeof import('@/store/player')).usePlayerStore;
}

type MediaCommand =
  | { cmd: 'play' | 'pause' | 'toggle' | 'next' | 'previous' }
  | { cmd: 'volumeUp' | 'volumeDown' | 'favorite' | 'miniWindow' }
  | { cmd: 'seekBy' | 'setPosition'; seconds: number }
  | { cmd: 'setVolume'; value: number };

function seek(seconds: number) {
  const st = usePlayerStore().getState();
  const max = st.durationSec > 0 ? st.durationSec : Infinity;
  st.seekTo(Math.min(Math.max(seconds, 0), max));
}

function run(c: MediaCommand) {
  // Not up yet: nothing is playing to command.
  if (!appReady.value) return;
  const s = useDesktopSettings.getState().settings;
  const st = usePlayerStore().getState();
  switch (c.cmd) {
    case 'toggle':
      st.toggle();
      break;
    // `toggle` is the only play/pause action there is, so asking for a state
    // that already holds does nothing.
    case 'play':
      if (!st.isPlaying) st.toggle();
      break;
    case 'pause':
      if (st.isPlaying) st.toggle();
      break;
    case 'next':
      st.next();
      break;
    case 'previous':
      st.previous();
      break;
    case 'seekBy':
      seek(st.positionSec + c.seconds);
      break;
    case 'setPosition':
      seek(c.seconds);
      break;
    case 'volumeUp':
      st.setVolume(Math.min(1, st.volume + s.volumeStep / 100));
      break;
    case 'volumeDown':
      st.setVolume(Math.max(0, st.volume - s.volumeStep / 100));
      break;
    case 'favorite':
      void toggleFavorite();
      break;
    case 'miniWindow':
      void (require('./mini') as typeof import('./mini')).toggleMini();
      break;
    case 'setVolume':
      st.setVolume(Math.min(Math.max(c.value, 0), 1));
      break;
  }
}

/** What Home, the lists and the "playing elsewhere" card ask the server for, asked again
 *  (all of it, or the named queries). A phone pulls down to do this; a window has no
 *  such gesture. */
function refresh(keys?: string[]) {
  const { queryClient } = require('@/lib/query') as typeof import('@/lib/query');
  if (!keys) void queryClient.invalidateQueries();
  else for (const k of keys) void queryClient.invalidateQueries({ queryKey: [k] });
}

function typing(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return (
    !!el &&
    (el.tagName === 'INPUT' ||
      el.tagName === 'TEXTAREA' ||
      el.tagName === 'SELECT' ||
      el.isContentEditable)
  );
}

const MEDIA_KEYS: Partial<Record<string, 'toggle' | 'pause' | 'next' | 'previous'>> = {
  MediaPlayPause: 'toggle',
  MediaPlay: 'toggle',
  MediaPause: 'pause',
  MediaStop: 'pause',
  MediaTrackNext: 'next',
  MediaTrackPrevious: 'previous',
};

/**
 * The keyboard's media keys, while the window has them. Where the desktop takes
 * them itself they arrive through MPRIS and never reach the page; where nothing
 * does (a bare window manager) they land here. Not on Windows: its media
 * controls get them whether the window has focus or not, and handling them
 * twice would pause and play again in one press.
 */
function onMediaKey(e: KeyboardEvent): boolean {
  if (!navigator.userAgent.includes('Linux') || !useDesktopSettings.getState().settings.mpris) return false;
  // By `code` first: `key` says play or pause depending on the keyboard. Then
  // by `key`, for a keyboard (or a Wayland virtual one) with its own codes.
  const cmd = MEDIA_KEYS[e.code] ?? MEDIA_KEYS[e.key];
  if (!cmd) return false;
  e.preventDefault();
  if (!e.repeat) run({ cmd });
  return true;
}

function onKey(e: KeyboardEvent) {
  if (onMediaKey(e)) return;
  // F5 and Ctrl+R: not a page reload (that would drop the music), a refresh.
  if (e.key === 'F5' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r')) {
    e.preventDefault();
    refresh();
    return;
  }
  const s = useDesktopSettings.getState().settings;
  // A hotkey is being recorded in the settings.
  if (document.body.dataset.recording) return;
  if (!s.keyboardShortcuts || e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
  const st = usePlayerStore().getState();
  const handled = (fn: () => void) => {
    e.preventDefault();
    fn();
  };
  switch (e.key) {
    case ' ':
      return handled(() => st.toggle());
    case 'ArrowRight':
      return handled(() => seek(st.positionSec + s.seekStepSec));
    case 'ArrowLeft':
      return handled(() => seek(st.positionSec - s.seekStepSec));
    case 'ArrowUp':
      return handled(() => st.setVolume(Math.min(1, st.volume + s.volumeStep / 100)));
    case 'ArrowDown':
      return handled(() => st.setVolume(Math.max(0, st.volume - s.volumeStep / 100)));
    case 'n':
    case 'N':
      return handled(() => st.next());
    case 'p':
    case 'P':
      return handled(() => st.previous());
    case 's':
    case 'S':
      return handled(() => st.toggleShuffle());
    case 'r':
    case 'R':
      return handled(() => st.cycleRepeat());
  }
}

if (isDesktop) {
  // The app's own Home puts a button in a button; a browser tolerates it, but
  // the dev server covers the window with a warning about it.
  if (__DEV__) {
    const { LogBox } = require('react-native') as typeof import('react-native');
    LogBox.ignoreLogs([/cannot contain a nested/, /cannot be a descendant of/]);
  }
  // WebKitGTK's own scrollbars are drawn on top of everything, the mini player
  // and tab bar included. A styled one is part of its page, so they cover it.
  const style = document.createElement('style');
  style.textContent =
    '::-webkit-scrollbar{width:6px;height:0}::-webkit-scrollbar-thumb{background:rgba(128,128,128,.5);border-radius:3px}';
  document.head.appendChild(style);
  installSidewaysScroll();
  installInspect();
  installRepaint();
  // Once the app is up: the player store must not load before it.
  const wait = setInterval(() => {
    if (!appReady.value) return;
    clearInterval(wait);
    installSongPopup();
  }, 500);
  // Tells the shell that the window is not blank (desktop.rs, watch_page).
  void invoke('page_ready');
  void listen<MediaCommand>('media-command', (e) => run(e.payload));
  // Capture phase: the focused button of the UI would otherwise take Space.
  window.addEventListener('keydown', onKey, true);
  // Coming back to the window: what happened meanwhile (the other device's
  // queue, new music) is asked for at once rather than at the next poll.
  void getCurrentWindow().onFocusChanged(({ payload: focused }) => {
    // Just the "playing elsewhere" card's: asking for everything on every
    // click into the window would be hundreds of requests.
    if (focused) refresh(['nowPlaying', 'leftQueue']);
  });
}

