/**
 * expo-audio for Resonus Desktop: the `AudioPlayer` API the app is written
 * against, over the libmpv engine in desktop/src-tauri/src/audio.rs.
 *
 * Each player is one mpv instance. Calls go to Rust in order (a per-player
 * queue), state comes back as `audio-state` events and is turned into expo's
 * `AudioStatus` here. Only what Resonus uses is implemented; the lock screen
 * calls are accepted and ignored until MPRIS is hooked in.
 */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

type Source =
  | string
  | number
  | null
  | { uri?: string; headers?: Record<string, string>; [key: string]: unknown };

type Snapshot = {
  id: string;
  position: number;
  duration: number;
  paused: boolean;
  coreIdle: boolean;
  cacheStall: boolean;
  loaded: boolean;
  finished: boolean;
  transition: boolean;
  error: string | null;
};

export type AudioStatus = {
  id: string;
  currentTime: number;
  playbackState: string;
  timeControlStatus: string;
  reasonForWaitingToPlay: string;
  mute: boolean;
  duration: number;
  playing: boolean;
  loop: boolean;
  didJustFinish: boolean;
  isBuffering: boolean;
  isLoaded: boolean;
  playbackRate: number;
  shouldCorrectPitch: boolean;
  isLive: boolean;
  currentOffsetFromLive: number | null;
  error: string | null;
};

type Listener = (...args: never[]) => void;

const players = new Map<string, AudioPlayer>();
let listening: Promise<unknown> | undefined;

/** One listener for every player; the event says whose state it is. */
function ensureListening() {
  listening ??= listen<Snapshot>('audio-state', (e) => players.get(e.payload.id)?.onSnapshot(e.payload));
  return listening;
}

/** The player the system's media controls follow (the app marks one as active). */
let lockOwner: AudioPlayer | null = null;

type LockMetadata = {
  title?: string;
  artist?: string;
  albumTitle?: string;
  artworkUrl?: string;
  durationMs?: number;
};

let nextPlayer = 0;
let nextSession = 0;

function parse(source: Source): { uri: string | null; headers: Record<string, string> } {
  if (typeof source === 'string') return { uri: source, headers: {} };
  if (source && typeof source === 'object') {
    return { uri: source.uri ?? null, headers: source.headers ?? {} };
  }
  // An asset number or null: nothing the engine can play.
  return { uri: null, headers: {} };
}

export class AudioPlayer {
  readonly id: string;
  readonly audioSessionId = ++nextSession;
  muted = false;

  private snap: Snapshot;
  private posAt = Date.now();
  private hasSource = false;
  private rate = 1;
  private pitchCorrection = true;
  private _loop = false;
  private _volume = 1;
  private lastEmit = 0;
  private lockMeta: LockMetadata = {};
  private listeners = new Map<string, Set<Listener>>();
  /** Calls to Rust run one after the other, in the order the app made them. */
  private chain: Promise<unknown>;

  constructor(
    source: Source,
    private updateInterval: number,
  ) {
    this.id = `ap${++nextPlayer}`;
    this.snap = {
      id: this.id,
      position: 0,
      duration: 0,
      paused: true,
      coreIdle: true,
      cacheStall: false,
      loaded: false,
      finished: false,
      transition: false,
      error: null,
    };
    players.set(this.id, this);
    this.chain = ensureListening().then(() => invoke('audio_create', { id: this.id }));
    this.chain = this.chain.catch((e) => this.fail(e));
    if (source) this.replace(source);
  }

  // ── commands ──────────────────────────────────────────────────────────────

  private send(cmd: string, args: Record<string, unknown> = {}) {
    const run = () => invoke(cmd, { id: this.id, ...args });
    const next = this.chain.then(run);
    this.chain = next.catch((e) => this.fail(e));
    return next;
  }

  /** A command whose refusal says nothing about whether the song plays. */
  private tell(cmd: string, args: Record<string, unknown>) {
    const next = this.chain.then(() => invoke(cmd, { id: this.id, ...args }));
    this.chain = next.catch((e) => console.warn(`${cmd}: ${String(e)}`));
    return this.chain;
  }

  private fail(e: unknown) {
    this.snap = { ...this.snap, error: String(e) };
    this.emitStatus(true);
  }

  play() {
    this.snap = { ...this.snap, paused: false };
    void this.send('audio_set_paused', { paused: false });
    // The change is already in `snap`, so the engine's next state will not look
    // like one: MPRIS has to be told here.
    if (lockOwner === this) this.sendPlayback();
  }

  pause() {
    this.snap = { ...this.snap, position: this.currentTime, paused: true };
    this.posAt = Date.now();
    void this.send('audio_set_paused', { paused: true });
    if (lockOwner === this) this.sendPlayback();
  }

  replace(source: Source) {
    const { uri, headers } = parse(source);
    this.hasSource = uri != null;
    this.snap = { ...this.snap, position: 0, duration: 0, loaded: false, finished: false, error: null };
    this.posAt = Date.now();
    void this.send('audio_load', { uri, headers });
  }

  setNextSource(source: Source) {
    const { uri, headers } = parse(source);
    if (uri) void this.send('audio_set_next', { uri, headers });
  }

  clearNextSource() {
    void this.send('audio_clear_next');
  }

  seekTo(seconds: number, _before?: number, _after?: number): Promise<void> {
    this.snap = { ...this.snap, position: seconds };
    this.posAt = Date.now();
    if (lockOwner === this) this.sendPlayback();
    return this.tell('audio_seek', { seconds }).then(() => undefined);
  }

  setPlaybackRate(rate: number, _quality?: unknown) {
    this.rate = rate;
    void this.tell('audio_set_rate', { rate, correctPitch: this.pitchCorrection });
  }

  remove() {
    players.delete(this.id);
    this.listeners.clear();
    void this.send('audio_remove');
  }

  private positionSentAt = 0;

  // ── lock screen → MPRIS ───────────────────────────────────────────────────
  // The app tells the player which track the system should show; on desktop
  // that is MPRIS (media keys and the desktop's media widgets, desktop.rs).

  setActiveForLockScreen(active: boolean, metadata?: LockMetadata, _options?: unknown) {
    if (!active) return this.clearLockScreenControls();
    lockOwner = this;
    if (metadata) this.lockMeta = metadata;
    this.sendMetadata();
    this.sendPlayback();
  }

  updateLockScreenMetadata(metadata: LockMetadata) {
    this.lockMeta = { ...this.lockMeta, ...metadata };
    if (lockOwner === this) this.sendMetadata();
  }

  clearLockScreenControls() {
    if (lockOwner !== this) return;
    lockOwner = null;
    void invoke('mpris_clear');
  }

  private sendMetadata() {
    const m = this.lockMeta;
    void invoke('mpris_set_metadata', {
      title: m.title ?? '',
      artist: m.artist ?? '',
      album: m.albumTitle ?? '',
      coverUrl: m.artworkUrl ?? '',
      // The source's own length when it has one; a transcoding server sends none.
      durationMs: this.snap.duration > 0 ? this.snap.duration * 1000 : (m.durationMs ?? 0),
    });
  }

  private sendPlayback() {
    this.positionSentAt = Date.now();
    void invoke('mpris_set_playback', {
      state: this.snap.paused ? 'paused' : 'playing',
      positionSec: this.currentTime,
    });
  }

  // Not on desktop: audio sampling, the favorite button, the session offset.
  setAudioSamplingEnabled(_enabled: boolean) {}
  setSessionPositionOffset(_offsetMs: number) {}
  setLockScreenFavorite(_favorite: boolean | null, _label: string | null) {}

  // ── properties ────────────────────────────────────────────────────────────

  get volume() {
    return this._volume;
  }
  set volume(v: number) {
    this._volume = v;
    void this.tell('audio_set_volume', { volume: v });
  }

  get loop() {
    return this._loop;
  }
  set loop(on: boolean) {
    this._loop = on;
    void this.tell('audio_set_loop', { on });
  }

  get playbackRate() {
    return this.rate;
  }
  set playbackRate(rate: number) {
    this.setPlaybackRate(rate);
  }

  get shouldCorrectPitch() {
    return this.pitchCorrection;
  }
  set shouldCorrectPitch(on: boolean) {
    this.pitchCorrection = on;
    void this.tell('audio_set_rate', { rate: this.rate, correctPitch: on });
  }

  get paused() {
    return this.snap.paused;
  }
  get isLoaded() {
    return this.snap.loaded;
  }
  get duration() {
    return this.snap.duration;
  }
  get isAudioSamplingSupported() {
    return false;
  }

  /** The engine reports a few times a second; between reports the position is
   *  carried forward, so reading it never lags by a quarter second. */
  get currentTime() {
    const s = this.snap;
    const moving = this.playing;
    return moving ? s.position + ((Date.now() - this.posAt) / 1000) * this.rate : s.position;
  }

  get playing() {
    const s = this.snap;
    return !s.paused && s.loaded && !s.coreIdle && !s.cacheStall;
  }

  get isBuffering() {
    const s = this.snap;
    if (s.paused) return false;
    return s.cacheStall || (this.hasSource && (!s.loaded || s.coreIdle));
  }

  get currentStatus(): AudioStatus {
    return this.status(false);
  }

  private status(didJustFinish: boolean): AudioStatus {
    const s = this.snap;
    const playing = this.playing;
    return {
      id: this.id,
      currentTime: this.currentTime,
      playbackState: s.loaded ? 'ready' : 'idle',
      timeControlStatus: playing ? 'playing' : this.isBuffering ? 'waiting' : 'paused',
      reasonForWaitingToPlay: '',
      mute: this.muted,
      duration: s.duration,
      playing,
      loop: this._loop,
      didJustFinish,
      isBuffering: this.isBuffering,
      isLoaded: s.loaded,
      playbackRate: this.rate,
      shouldCorrectPitch: this.pitchCorrection,
      isLive: false,
      currentOffsetFromLive: null,
      error: s.error,
    };
  }

  // ── events ────────────────────────────────────────────────────────────────

  addListener(event: string, listener: Listener) {
    let set = this.listeners.get(event);
    if (!set) this.listeners.set(event, (set = new Set()));
    set.add(listener);
    return { remove: () => set.delete(listener) };
  }
  removeListener(event: string, listener: Listener) {
    this.listeners.get(event)?.delete(listener);
  }
  removeAllListeners(event: string) {
    this.listeners.delete(event);
  }

  private fire(event: string, ...args: unknown[]) {
    for (const l of [...(this.listeners.get(event) ?? [])]) (l as (...a: unknown[]) => void)(...args);
  }

  private emitStatus(didJustFinish: boolean) {
    this.lastEmit = Date.now();
    this.fire('playbackStatusUpdate', this.status(didJustFinish));
  }

  /** @internal called for each `audio-state` event from Rust */
  onSnapshot(next: Snapshot) {
    const prev = this.snap;
    this.snap = next;
    this.posAt = Date.now();
    // State changes are told at once; plain position updates keep to the
    // interval the app asked for.
    const changed =
      prev.paused !== next.paused ||
      prev.loaded !== next.loaded ||
      prev.coreIdle !== next.coreIdle ||
      prev.cacheStall !== next.cacheStall ||
      prev.error !== next.error ||
      next.finished ||
      next.transition;
    if (lockOwner === this) {
      // The length is often only known once the file is open.
      if (prev.duration !== next.duration) this.sendMetadata();
      if (prev.paused !== next.paused || next.finished || next.transition || prev.loaded !== next.loaded) {
        this.sendPlayback();
      } else if (this.playing && Date.now() - this.positionSentAt >= 1000) {
        // MPRIS only knows the position it was last told.
        this.sendPlayback();
      }
    }
    if (next.transition) this.fire('trackTransition');
    if (changed || Date.now() - this.lastEmit >= this.updateInterval) {
      this.emitStatus(next.finished);
    }
  }
}

export function createAudioPlayer(source: Source = null, options?: { updateInterval?: number }) {
  return new AudioPlayer(source, options?.updateInterval ?? 500);
}

export async function setAudioModeAsync(_mode: unknown): Promise<void> {}
export async function setIsAudioActiveAsync(_active: boolean): Promise<void> {}

/**
 * Where the Android patch has extra native calls (artwork warming, animated
 * clips) the app asks for them only on iOS, or inside a try/catch, so an empty
 * module is what a build without them looks like.
 */
export const AudioModule = {};
