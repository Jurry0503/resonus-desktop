/** Finding a song the helper just downloaded among the ones the server knows. */
type File = { name: string; folder: string; ext: string; size: number };

/**
 * What to search the library for, best first. The server searches the tags and
 * only the file's name is known here, so its track number goes, and the title
 * and the folder (often the album) are tried on their own.
 */
export function libraryQueries(file: File, asked: string): string[] {
  const words = (s: string) => s.replace(/[^\p{L}\p{N}'’]+/gu, ' ').trim();
  const name = file.name.replace(/^\s*(\d+[-.])?\d{1,3}[\s._-]+(?=\S)/, '');
  const title = name.split(/\s+-\s+/).pop() ?? '';
  return [...new Set([asked.trim(), words(name), words(title), words(file.folder)])].filter((q) => q.length > 1);
}

/** The helper moves the file as it is, so its size and type tell it apart from another copy. */
export function findFile<T extends { size?: number; suffix?: string }>(songs: T[], file: File): T | undefined {
  return songs.find((s) => file.size > 0 && s.size === file.size && s.suffix?.toLowerCase() === file.ext.toLowerCase());
}
