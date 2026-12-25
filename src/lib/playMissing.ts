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

/** The downloaded song as the server lists it, once its scan has found it. */
export async function songInLibrary(c: Candidate, asked: string, waitMs = 90_000): Promise<Song | null> {
  const end = Date.now() + waitMs;
  for (;;) {
    for (const q of libraryQueries(c, asked)) {
      const song = findFile(await searchSongs(q, 100).catch(() => []), c);
      if (song) return song;
    }
    if (Date.now() >= end) return null;
    await new Promise((r) => setTimeout(r, 3000));
  }
}

/** Longer than this after the tap, a song starting by itself is a surprise. */
const PLAY_WITHIN_MS = 120_000;
let lastAsk = 0;

/**
 * Asks to play a song that is still downloading. What comes back plays it, and
 * says false, leaving the music alone, when the moment has passed: another one
 * was asked for since, something else was put on, or it took too long.
 */
export function askToPlay(): (song: Song) => boolean {
  const ask = ++lastAsk;
  const at = Date.now();
  const before = new Set(usePlayerStore.getState().queue.map((s) => s.id));
  return (song) => {
    const now = currentSong(usePlayerStore.getState());
    if (ask !== lastAsk || Date.now() - at > PLAY_WITHIN_MS || (now && !before.has(now.id))) return false;
    usePlayerStore.getState().playNow(song);
    return true;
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
