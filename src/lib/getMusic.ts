/**
 * Get missing music: asks the helper beside your server (see server/get-music)
 * to find a song on Soulseek and put it in the library. It takes your normal
 * music login, so the app keeps no other key.
 */
import { loginParams } from '@/api/subsonic';
import { useAuthStore } from '@/store/auth';
import { useSettings } from '@/store/settings';

export type Candidate = {
  id: string;
  name: string;
  folder: string;
  ext: string;
  bitRate: number | null;
  size: number;
  length: number | null;
};

export async function askHelper<T>(path: string, form: Record<string, string>): Promise<T> {
  const { auth } = useAuthStore.getState();
  if (!auth) throw new Error('signed out');
  const body = loginParams(auth);
  for (const [k, v] of Object.entries(form)) body.set(k, v);
  const base = useSettings.getState().helperUrl.trim().replace(/\/+$/, '');
  const res = await fetch(`${/^https?:\/\//i.test(base) ? base : `http://${base}`}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!res.ok) throw new Error(String(res.status));
  return (await res.json()) as T;
}

export const searchMissing = (q: string) =>
  askHelper<{ results: Candidate[] }>('/search', { q }).then((r) => r.results);

/** Starts a download and resolves once it is in the library, true when it got there. */
export async function getSong(id: string): Promise<boolean> {
  const { job } = await askHelper<{ job: string }>('/download', { id });
  let misses = 0;
  for (;;) {
    await new Promise((r) => setTimeout(r, 3000));
    try {
      const { state } = await askHelper<{ state: string }>('/status', { job });
      if (state !== 'downloading') return state === 'done';
      misses = 0;
    } catch (e) {
      // The download goes on without us: a dropped connection is not its end.
      if (++misses > 40) throw e;
    }
  }
}
