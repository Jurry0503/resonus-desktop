/** Under the search results: find what you do not have and put it on your server. */
import { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import type { Song } from '@/api/subsonic';
import Icon from '@/components/Icon';
import { useT } from '@/i18n';
import { formatDuration } from '@/lib/format';
import { type Candidate, getSong, searchMissing } from '@/lib/getMusic';
import { askToPlay, setLike, songInLibrary, waitForSong } from '@/lib/playMissing';
import { usePlayerStore } from '@/store/player';
import { useSettings } from '@/store/settings';
import { useToast } from '@/store/toast';
import { fontSize, spacing, useTheme } from '@/theme';

type State = 'busy' | 'done' | 'failed';

export function GetMusic({ query }: { query: string }) {
  const colors = useTheme();
  const t = useT();
  const on = useSettings((s) => s.getMusic && s.helperUrl.trim().length > 0);
  const direct = useSettings((s) => s.playMissing);
  const toast = useToast((s) => s.show);
  const [asked, setAsked] = useState('');
  const [results, setResults] = useState<Candidate[] | null>(null);
  const [problem, setProblem] = useState('');
  const [states, setStates] = useState<Record<string, State>>({});
  // Hearts pressed here, which wait for the download when there is no song yet.
  const [liked, setLiked] = useState<Record<string, boolean>>({});
  const wanted = useRef<Record<string, boolean>>({});
  const plays = useRef<Record<string, (song: Song) => boolean>>({});
  const songs = useRef<Record<string, Song>>({});
  const waiting = useRef<Record<string, boolean>>({});
  if (!on || query.length < 2) return null;

  const search = async () => {
    setAsked(query);
    setResults(null);
    setProblem('');
    try {
      setResults(await searchMissing(query));
    } catch (e) {
      setProblem(
        (e as Error).message === '401'
          ? t("The download helper didn't accept your login.")
          : t("Couldn't reach the download helper."),
      );
    }
  };

  const like = (c: Candidate, value: boolean) => {
    wanted.current[c.id] = value;
    setLiked((s) => ({ ...s, [c.id]: value }));
  };

  const saveLike = async (c: Candidate, song: Song, value: boolean) => {
    like(c, value);
    const saved = await setLike(song, value);
    if (!saved) like(c, !value);
    toast(!saved ? t("Couldn't complete the action") : value ? t('Added to favorites') : t('Removed from favorites'));
  };

  /** The song is in the library: do what was asked for while it was not. */
  const arrived = async (c: Candidate, song: Song) => {
    songs.current[c.id] = song;
    const play = plays.current[c.id];
    delete plays.current[c.id];
    if (play && !play(song)) toast(t('“{name}” plays next.', { name: c.name }));
    if (wanted.current[c.id]) await saveLike(c, song, true);
    return !!play;
  };

  const get = async (c: Candidate) => {
    const q = asked;
    setStates((s) => ({ ...s, [c.id]: 'busy' }));
    const ok = await getSong(c.id).catch(() => false);
    if (!ok) {
      delete plays.current[c.id];
      like(c, false);
    }
    if (ok && direct) return waitFor(c, q);
    setStates((s) => ({ ...s, [c.id]: ok ? 'done' : 'failed' }));
    toast(ok ? t('“{name}” is on your server.', { name: c.name }) : t("Couldn't get “{name}”. Try another result.", { name: c.name }));
  };

  /** Downloaded: once the library has it, plays and likes it if that was asked for. */
  const waitFor = async (c: Candidate, q: string) => {
    if (waiting.current[c.id]) return tellWaiting(c);
    waiting.current[c.id] = true;
    const song = await waitForSong(c, q, () => {
      setStates((s) => ({ ...s, [c.id]: 'done' }));
      tellWaiting(c);
    });
    waiting.current[c.id] = false;
    setStates((s) => ({ ...s, [c.id]: 'done' }));
    if (!song) {
      delete plays.current[c.id];
      like(c, false);
    } else if (!(await arrived(c, song))) {
      toast(t('“{name}” is on your server.', { name: c.name }));
    }
  };

  const tellWaiting = (c: Candidate) =>
    toast(
      plays.current[c.id]
        ? t('“{name}” is on your server. It plays once your library has it.', { name: c.name })
        : t('“{name}” is on your server. It shows up after the next library scan.', { name: c.name }),
    );

  /** The downloaded song, looked for again if the scan had not found it before. */
  const ready = async (c: Candidate) => {
    const song = songs.current[c.id] ?? (await songInLibrary(c, asked));
    if (song) songs.current[c.id] = song;
    return song;
  };

  const pressPlay = async (c: Candidate) => {
    if (states[c.id] === 'done') {
      const song = await ready(c);
      if (song && !waiting.current[c.id]) usePlayerStore.getState().playNow(song);
      else {
        plays.current[c.id] = askToPlay();
        await waitFor(c, asked);
      }
      return;
    }
    plays.current[c.id] = askToPlay();
    if (states[c.id] !== 'busy') await get(c);
  };

  const pressHeart = async (c: Candidate) => {
    if (states[c.id] === 'done') {
      const song = await ready(c);
      if (song && !waiting.current[c.id]) await saveLike(c, song, !liked[c.id]);
      else {
        like(c, !liked[c.id]);
        await waitFor(c, asked);
      }
      return;
    }
    like(c, !liked[c.id]);
    if (states[c.id] !== 'busy' && !liked[c.id]) await get(c);
  };

  // An answer for what is no longer typed is not shown.
  const current = asked === query;
  const searching = current && !results && !problem;
  return (
    <View style={styles.box}>
      <Pressable accessibilityRole="button" disabled={searching} onPress={() => void search()} style={styles.row}>
        {searching ? <ActivityIndicator color={colors.accent} /> : <Icon name="cloud-download-outline" size={22} color={colors.accent} />}
        <Text style={[styles.title, styles.grow, { color: colors.text }]} numberOfLines={2}>
          {searching ? t('Searching for “{q}”…', { q: query }) : t('Get “{q}” from Soulseek', { q: query })}
        </Text>
      </Pressable>
      {current && problem ? <Text style={[styles.sub, { color: colors.textSecondary }]}>{problem}</Text> : null}
      {current && results?.length === 0 ? (
        <Text style={[styles.sub, { color: colors.textSecondary }]}>{t('Nothing found. Try the artist and the title.')}</Text>
      ) : null}
      {current
        ? results?.map((c) => (
            <View key={c.id} style={styles.row}>
              <Pressable
                accessibilityRole={direct ? 'button' : undefined}
                disabled={!direct}
                onPress={() => void pressPlay(c)}
                style={styles.grow}
              >
                <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>
                  {c.name}
                </Text>
                <Text style={[styles.sub, { color: colors.textSecondary }]} numberOfLines={1}>
                  {[c.ext.toUpperCase() + (c.ext !== 'flac' && c.bitRate ? ` ${c.bitRate}` : ''), c.length ? formatDuration(c.length) : null, c.folder]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </Pressable>
              {direct ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={liked[c.id] ? t('Remove from favorites') : t('Add to favorites')}
                  hitSlop={10}
                  onPress={() => void pressHeart(c)}
                >
                  <Icon name={liked[c.id] ? 'heart' : 'heart-outline'} size={22} color={liked[c.id] ? colors.accent : colors.text} />
                </Pressable>
              ) : null}
              {states[c.id] === 'busy' ? (
                <ActivityIndicator color={colors.accent} />
              ) : states[c.id] === 'done' ? (
                <Icon name="checkmark" size={22} color={colors.accent} />
              ) : (
                <Pressable accessibilityRole="button" accessibilityLabel={t('Download')} hitSlop={10} onPress={() => void get(c)}>
                  <Icon name="download-outline" size={22} color={states[c.id] === 'failed' ? colors.textMuted : colors.text} />
                </Pressable>
              )}
            </View>
          ))
        : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { marginTop: spacing.lg },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm },
  grow: { flex: 1 },
  title: { fontSize: fontSize.sm },
  sub: { fontSize: fontSize.xs },
});
