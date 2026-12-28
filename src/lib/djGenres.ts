/**
 * Genre tags as libraries really have them, made into the DJ's chips: several
 * tags in one split, spellings joined, junk dropped, and close relatives
 * ("Raw Hardstyle", "Euphoric Hardstyle") under one name.
 */

/** Tags that say nothing about what a song sounds like. */
const JUNK = new Set(['', 'music', 'other', 'others', 'unknown', 'none', 'misc', 'genre', 'default', 'nogenre']);

/** First match wins, so the narrower families come before the wider ones. */
const FAMILIES: [name: string, match: RegExp][] = [
  ['Punk', /punk|posthardcore|^emo/],
  ['Metal', /metal|deathcore/],
  ['Hardstyle', /hardstyle|rawstyle/],
  ['Hardcore', /hardcore|gabber|gabba|frenchcore|terrorcore|speedcore|uptempo/],
  ['Drum & Bass', /drum(and|n)?bass|^dnb$|jungle|neurofunk/],
  ['Dubstep', /dubstep|riddim|brostep/],
  ['Trance', /trance/],
  ['Techno', /techno/],
  ['House', /house/],
  ['Hip-Hop', /hiphop|^rap$|raprap|gangstarap|trap|drill|grime/],
  ['R&B & Soul', /rnb|randb|rhythmandblues|soul|funk|motown/],
  ['Reggae', /reggae|dancehall|^ska$|^dub$/],
  ['Jazz', /jazz|swing|bebop/],
  ['Classical', /classical|baroque|opera|orchestral|symphon/],
  ['Country', /country|bluegrass|americana/],
  ['Soundtrack', /soundtrack|filmscore|^score$|^ost$/],
  ['Rock', /rock|grunge/],
  ['Pop', /pop$|^pop/],
];

/** A tag without case, spaces or punctuation: "Hip-Hop" and "hiphop" are one. */
const plain = (tag: string) => tag.toLowerCase().replace(/&/g, 'and').replace(/[^\p{L}\p{N}]/gu, '');

/** "Hardstyle; Hardcore" is two genres. */
export function splitTag(tag: string): string[] {
  return tag
    .split(/[;,|/\\]/)
    .map((part) => part.trim().replace(/\s+/g, ' '))
    .filter(Boolean);
}

/** The chip one genre belongs under; null when it is junk. */
export function familyOf(genre: string): string | null {
  const key = plain(genre);
  if (JUNK.has(key) || /^\d+$/.test(key)) return null;
  const family = FAMILIES.find(([, match]) => match.test(key));
  if (family) return family[0];
  return genre.replace(/(^|[\s-])(\p{Ll})/gu, (_, gap: string, c: string) => gap + c.toUpperCase());
}

export interface GenreChip {
  name: string;
  /** The library's own tags under it, the biggest first. */
  tags: string[];
  count: number;
}

export function genreChips(genres: { value: string; songCount?: number }[]): GenreChip[] {
  const chips = new Map<string, GenreChip>();
  const sorted = [...genres].sort((a, b) => (b.songCount ?? 0) - (a.songCount ?? 0));
  for (const g of sorted) {
    const families = new Set(splitTag(g.value).map(familyOf).filter((f): f is string => !!f));
    for (const name of families) {
      const id = plain(name);
      const chip = chips.get(id) ?? { name, tags: [], count: 0 };
      chip.tags.push(g.value);
      chip.count += g.songCount ?? 0;
      chips.set(id, chip);
    }
  }
  return [...chips.values()].sort((a, b) => b.count - a.count);
}

/** Whether any of a song's tags falls under the chip. */
export function inChip(tags: string[], chip: string): boolean {
  const want = plain(chip);
  return tags.flatMap(splitTag).some((tag) => plain(familyOf(tag) ?? '') === want);
}
