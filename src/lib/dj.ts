/** The DJ's own play log (hour of each play, which the history does not keep) and its button. */
import { getMostPlayedSongs, getRandomSongs, getSimilarSongs, getStarred } from '@/api/data';
import type { Song } from '@/api/subsonic';
import { tg } from '@/i18n';
import { orderByTempo } from '@/lib/automix';
import { type GenreChip, inChip } from '@/lib/djGenres';
import { DJ_LENGTH, djMix, mergeLogs, tagsOf, type DjEntry } from '@/lib/djMix';
import { extrasFor, isForeign, route, serverKey } from '@/lib/multiServer';
import { safeKey } from '@/lib/queue';
import { primaryUrl } from '@/lib/serverUrls';
import { others, syncNow } from '@/lib/sync';
import { getItem, setItem } from '@/lib/storage';
import { isIncognito } from '@/store/incognito';
import { useAuthStore } from '@/store/auth';
import { usePlayerStore } from '@/store/player';
import { songsToShuffle } from '@/store/ratings';
import { useSettings } from '@/store/settings';
import { useToast } from '@/store/toast';

// The web view's storage is small and shared with the rest of the app.
const MAX_SONGS = 300;
const MAX_HOURS = 12;

function key(): string {
  const { auth } = useAuthStore.getState();
  return auth ? `resonus.dj.${safeKey(primaryUrl(auth))}.${safeKey(auth.username)}` : 'resonus.dj.local';
}

async function readLog(at: string): Promise<DjEntry[]> {
  try {
    return JSON.parse((await getItem(at)) ?? '[]') as DjEntry[];
  } catch {
    return [];
  }
}

// One write after another, so two quick plays do not overwrite each other.
let writing: Promise<unknown> = Promise.resolve();

/** Rewrites one song's entry, which goes to the front. */
function update(song: Song, change: (before?: DjEntry) => DjEntry): void {
  const at = key();
  writing = writing
    .then(async () => {
      const log = await readLog(at);
      const before = log.find((e) => e.song.id === song.id);
      await setItem(at, JSON.stringify([change(before), ...log.filter((e) => e !== before)].slice(0, MAX_SONGS)));
    })
    .catch(() => {});
}

let watching = false;

/** Moving on within the first 30 seconds is a skip; past halfway takes one back. */
function watchSkips(): void {
  if (watching) return;
  watching = true;
  usePlayerStore.subscribe((s, prev) => {
    const song = prev.queue[prev.index];
    if (!song || s.queue !== prev.queue || s.index <= prev.index || isIncognito()) return;
    const skipped = prev.durationSec > 45 && prev.positionSec < 30;
    if (!skipped && !(prev.positionSec > prev.durationSec / 2)) return;
    update(song, (e) => ({
      song,
      hours: e?.hours ?? [],
      last: e?.last ?? Date.now(),
      skips: Math.max(0, (e?.skips ?? 0) + (skipped ? 1 : -1)),
    }));
  });
}

export function djRecord(song: Song, now = new Date()): void {
  // Radio and podcasts carry their own address: not music for a mix.
  if (song.url) return;
  watchSkips();
  update(song, (e) => ({
    song,
    hours: [now.getHours(), ...(e?.hours ?? [])].slice(0, MAX_HOURS),
    last: now.getTime(),
    skips: e?.skips,
  }));
}

/** Leaves this device's records with the helper and fetches the others'. */
export async function syncDevices(): Promise<boolean> {
  await writing;
  return syncNow(await readLog(key()));
}

/** A mix that needs no genre tags. */
export type DjMode = 'favourites' | 'rediscover' | 'unplayed' | 'artist';

const OLD = 14 * 24 * 3600_000;

// A source that fails leaves the others to fill the mix.
const or = <T>(p: Promise<T>, none: T) => p.catch(() => none);

const shuffle = <T>(list: T[]) => [...list].sort(() => Math.random() - 0.5);

const starredAndMost = async () => [
  ...(await or(getStarred().then((s) => s.songs), [])),
  ...(await or(getMostPlayedSongs(50), [])),
];

/** This device's plays and the other devices', without what a switched off server had. */
async function history(): Promise<DjEntry[]> {
  const mine = await readLog(key());
  return mergeLogs([mine, ...others().map((d) => d.dj ?? [])]).filter((e) => here(e.song));
}

function here(song: Song): boolean {
  const account = useAuthStore.getState().auth;
  if (!account || !isForeign(song.id)) return true;
  return extrasFor(account).map(serverKey).includes(serverKey(route(account, song.id).auth));
}

async function play(songs: Song[], title: string, none = tg("Couldn't load songs.")): Promise<void> {
  const once = [...new Map(songs.map((s) => [s.id, s])).values()].slice(0, DJ_LENGTH);
  const chosen = songsToShuffle(once);
  const wanted = useSettings.getState().automix ? orderByTempo(chosen) : chosen;
  if (wanted.length === 0) {
    useToast.getState().show(none);
    return;
  }
  await usePlayerStore.getState().playQueue(wanted, 0, title);
}

/** A new mix every time it is called, of one genre chip when one is given. */
export async function playDj(chip?: GenreChip): Promise<void> {
  // The library's own tags are what the server can be asked for.
  const tags = chip?.tags.slice(0, 5);
  const [log, favourites, random] = await Promise.all([
    history(),
    starredAndMost(),
    tags
      ? Promise.all(tags.map((tag) => or(getRandomSongs(Math.ceil(100 / tags.length), tag), []))).then((l) => l.flat())
      : or(getRandomSongs(60), []),
  ]);
  const seeds = shuffle(favourites).slice(0, 3);
  const similar = (await Promise.all(seeds.map((s) => or(getSimilarSongs(s.id, 10), [])))).flat();
  const fits = (s: Song) => !chip || inChip(tagsOf(s), chip.name);
  const songs = djMix({
    log: log.filter((e) => fits(e.song)),
    favourites: favourites.filter(fits),
    fresh: [...similar, ...random].filter(fits),
  });
  await play(songs, chip ? `${tg('DJ')}: ${chip.name}` : tg('DJ'));
}

/** A mix picked by how you have listened, for libraries with poor tags. */
export async function playDjMode(mode: DjMode, title: string): Promise<void> {
  const log = await history();
  const skipped = new Set(log.filter((e) => (e.skips ?? 0) >= 2).map((e) => e.song.id));
  const recent = new Set(log.filter((e) => Date.now() - e.last < OLD).map((e) => e.song.id));
  let songs: Song[] = [];
  if (mode === 'favourites') {
    songs = shuffle(await starredAndMost());
  } else if (mode === 'rediscover') {
    const old = log.filter((e) => Date.now() - e.last >= OLD).map((e) => e.song);
    const starred = await or(getStarred().then((s) => s.songs), []);
    songs = shuffle([...old, ...starred.filter((s) => !recent.has(s.id))]);
  } else if (mode === 'unplayed') {
    const heard = new Set(log.map((e) => e.song.id));
    const random = await or(getRandomSongs(500), []);
    songs = random.filter((s) => !s.playCount && !heard.has(s.id));
  } else {
    const { queue, index } = usePlayerStore.getState();
    const seed = queue[index];
    if (seed) songs = [seed, ...(await or(getSimilarSongs(seed.id, DJ_LENGTH * 2), []))];
  }
  await play(songs.filter((s) => !skipped.has(s.id)), title, tg('Nothing for this mix yet.'));
}
