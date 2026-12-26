/**
 * Playing and liking what Get missing music just downloaded. Apart from
 * getMusic.ts because the device sync uses that one and has no player to load.
 */
import { searchSongs, star, unstar } from '@/api/data';
import type { Song } from '@/api/subsonic';
import { applyStarChange, resyncFavorites } from '@/lib/favoritesCache';
import type { Candidate } from '@/lib/getMusic';
import { findFile, libraryQueries } from '@/lib/getMusicMatch';
import { currentSong, usePlayerStore } from '@/store/player';

/** The downloaded song as the server lists it, or null when its scan has not found it yet. */
export async function songInLibrary(c: Candidate, asked: string): Promise<Song | null> {
  for (const q of libraryQueries(c, asked)) {
    const song = findFile(await searchSongs(q, 100).catch(() => []), c);
    if (song) return song;
  }
  return null;
}

/** A scan normally takes seconds; past this it is worth saying what the wait is for. */
const SLOW_MS = 90_000;
/** Without an admin to start a scan it is Navidrome's own turn, which can take long. */
const GIVE_UP_MS = 12 * 3600_000;

/** Waits for the song to be in the library. `slow` is called once if that takes a while. */
export async function waitForSong(c: Candidate, asked: string, slow: () => void): Promise<Song | null> {
  const start = Date.now();
  let told = false;
  for (;;) {
    const song = await songInLibrary(c, asked);
    if (song) return song;
    const waited = Date.now() - start;
    if (waited > GIVE_UP_MS) return null;
    if (waited > SLOW_MS && !told) {
      told = true;
      slow();
    }
    await new Promise((r) => setTimeout(r, told ? 20_000 : 2000));
  }
}

let lastAsk = 0;

/**
 * Asks to play a song that is still downloading; what comes back plays it. It
 * always plays: at once, or as the next song (and then says false) when another
 * list was put on or another missing song was asked for since, so that neither
 * is cut off.
 */
export function askToPlay(): (song: Song) => boolean {
  const ask = ++lastAsk;
  const before = currentSong(usePlayerStore.getState());
  return (song) => {
    const player = usePlayerStore.getState();
    // The queue moving on by itself keeps what was playing; a new list does not.
    const same = before ? player.queue.some((s) => s.id === before.id) : player.queue.length === 0;
    if (player.queue.length === 0 || !player.isPlaying || (ask === lastAsk && same)) {
      player.playNow(song);
      return true;
    }
    player.playNext(song);
    return false;
  };
}

/** The heart of a downloaded song. False when the server did not take it. */
export async function setLike(song: Song, value: boolean): Promise<boolean> {
  applyStarChange('song', song.id, value, song);
  try {
    await (value ? star(song.id, 'song') : unstar(song.id, 'song'));
    return true;
  } catch {
    resyncFavorites();
    return false;
  }
}
