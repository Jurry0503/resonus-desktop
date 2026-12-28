/**
 * What the DJ plays. Like Spotify's: short blocks that take turns between what
 * you play around this hour, your favourites, songs you have not had in a
 * while and songs you have not played yet. All from your own libraries.
 */
import type { Song } from '@/api/subsonic';

export interface DjEntry {
  song: Song;
  /** Hour of day (0-23) of the latest plays, newest first. */
  hours: number[];
  /** Time of the last play (ms). */
  last: number;
  /** Times it was skipped early, less the times it was then heard out. */
  skips?: number;
}

export interface DjSources {
  log: DjEntry[];
  /** Starred and most played. */
  favourites: Song[];
  /** Similar to the favourites, and random from the library. */
  fresh: Song[];
}

const HOUR = 3600_000;
/** Played this recently: left out, so a mix does not repeat the last one. */
const REST = 3 * HOUR;
/** Not played for this long counts as a throwback. */
const THROWBACK = 14 * 24 * HOUR;
export const DJ_LENGTH = 30;

function shuffled<T>(list: T[], random: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Hours apart on the clock: 23 and 1 are two apart. */
const apart = (a: number, b: number) => Math.min(Math.abs(a - b), 24 - Math.abs(a - b));

/** A song's genre tags, however the server sends them. */
export function tagsOf(song: Song): string[] {
  return song.genres?.length ? song.genres.map((g) => g.name) : song.genre ? [song.genre] : [];
}

/** This device's play log and the ones your other devices sent, one entry a song. */
export function mergeLogs(logs: DjEntry[][]): DjEntry[] {
  const out = new Map<string, DjEntry>();
  for (const e of logs.flat()) {
    const was = out.get(e.song.id);
    out.set(
      e.song.id,
      was
        ? {
            song: e.last > was.last ? e.song : was.song,
            hours: [...was.hours, ...e.hours],
            last: Math.max(was.last, e.last),
            skips: Math.max(was.skips ?? 0, e.skips ?? 0),
          }
        : e,
    );
  }
  return [...out.values()];
}

export function djMix({ log, favourites, fresh }: DjSources, now = new Date(), random = Math.random): Song[] {
  const at = now.getTime();
  const hour = now.getHours();
  const resting = new Set(log.filter((e) => at - e.last < REST).map((e) => e.song.id));
  const heard = new Set(log.map((e) => e.song.id));
  // Twice or more around this hour: a habit, so it comes back.
  const usual = log.filter((e) => e.hours.filter((h) => apart(h, hour) <= 1).length >= 2).map((e) => e.song);
  const old = log.filter((e) => at - e.last > THROWBACK).map((e) => e.song);
  const unheard = fresh.filter((s) => !heard.has(s.id));
  const blocks = (
    [
      [usual, 3],
      [favourites, 3],
      [unheard, 2],
      [old, 2],
    ] as const
  ).map(([songs, size]) => ({ songs: shuffled([...songs], random), size }));

  // Skipped twice: not again. Once: half as likely.
  const unwanted = log.filter((e) => (e.skips ?? 0) >= 2 || (e.skips === 1 && random() < 0.5)).map((e) => e.song.id);
  const taken = new Set([...resting, ...unwanted]);
  const mix: Song[] = [];
  const take = (songs: Song[], size: number) => {
    for (let got = 0; got < size && songs.length > 0 && mix.length < DJ_LENGTH; ) {
      const song = songs.pop()!;
      if (taken.has(song.id)) continue;
      taken.add(song.id);
      mix.push(song);
      got++;
    }
  };
  while (mix.length < DJ_LENGTH && blocks.some((b) => b.songs.length > 0)) {
    for (const b of blocks) take(b.songs, b.size);
  }
  // A small library: rather the whole of it than a mix of three songs.
  if (mix.length < DJ_LENGTH) {
    for (const song of shuffled([...favourites, ...fresh], random)) {
      if (mix.length >= DJ_LENGTH) break;
      if (!unwanted.includes(song.id) && !mix.some((s) => s.id === song.id)) mix.push(song);
    }
  }
  return mix;
}
