/**
 * The DJ card on Home: a mix of everything, and chips. Some chips need no genre
 * tags, the rest are the library's genres cleaned up (`lib/djGenres`). Holding
 * a chip pins or hides it.
 */
import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import { getGenres } from '@/api/data';
import Icon from '@/components/Icon';
import { SettingRow, SettingsGroup } from '@/components/SettingsUI';
import { SheetModal } from '@/components/SheetModal';
import { useT } from '@/i18n';
import { type DjMode, playDj, playDjMode } from '@/lib/dj';
import { genreChips } from '@/lib/djGenres';
import { usePlayerStore } from '@/store/player';
import { useSettings } from '@/store/settings';
import { colors, fontSize, radius, spacing, themed, useTheme } from '@/theme';

const GENRE_CHIPS = 8;

interface Chip {
  id: string;
  label: string;
  play: () => Promise<void>;
}

export function DjButton() {
  useTheme();
  const t = useT();
  const on = useSettings((s) => s.smartDj);
  const pinned = useSettings((s) => s.djPinned);
  const hidden = useSettings((s) => s.djHidden);
  const setPinned = useSettings((s) => s.setDjPinned);
  const setHidden = useSettings((s) => s.setDjHidden);
  const artist = usePlayerStore((s) => s.queue[s.index]?.artist);
  const [busy, setBusy] = useState(false);
  const [held, setHeld] = useState<Chip | null>(null);
  const open = useRef(() => {});
  const { data: genres } = useQuery({ queryKey: ['genres'], queryFn: () => getGenres(), enabled: on });
  if (!on) return null;

  const run = (play: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    void play().finally(() => setBusy(false));
  };

  const mode = (id: DjMode, label: string): Chip => ({ id: `@${id}`, label, play: () => playDjMode(id, label) });
  const modes = [
    mode('favourites', t('Favourites')),
    mode('rediscover', t('Rediscover')),
    mode('unplayed', t('Never played')),
    // Only with a song up: it is that song's artist it follows.
    ...(artist ? [mode('artist', t('More like {artist}', { artist }))] : []),
  ];
  const fromGenres = genreChips(genres ?? []).map((g): Chip => ({ id: g.name, label: g.name, play: () => playDj(g) }));
  const all = [...modes, ...fromGenres];
  const top = [
    ...pinned.map((id) => all.find((c) => c.id === id)).filter((c): c is Chip => !!c),
    ...[...modes, ...fromGenres.filter((c) => !hidden.includes(c.id)).slice(0, GENRE_CHIPS)].filter(
      (c) => !pinned.includes(c.id),
    ),
  ].filter((c) => !hidden.includes(c.id));

  const hold = (chip: Chip | null) => {
    setHeld(chip);
    open.current();
  };
  const isPinned = !!held && pinned.includes(held.id);

  return (
    <View style={styles.dj}>
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        onPress={() => run(() => playDj())}
        onLongPress={() => hold(null)}
        style={styles.main}
      >
        {busy ? <ActivityIndicator color={colors.accent} /> : <Icon name="shuffle" size={24} color={colors.accent} />}
        <View style={styles.text}>
          <Text style={styles.title}>{t('DJ')}</Text>
          <Text style={styles.hint} numberOfLines={2}>
            {t('A new mix from your library every time')}
          </Text>
        </View>
      </Pressable>
      <View style={styles.chips}>
        {top.map((c) => (
          <Pressable
            key={c.id}
            accessibilityRole="button"
            onPress={() => run(c.play)}
            onLongPress={() => hold(c)}
            style={styles.chip}
          >
            <Text style={styles.hint} numberOfLines={1}>
              {c.label}
            </Text>
          </Pressable>
        ))}
      </View>
      <SheetModal openRef={open}>
        {(close) => (
          <SettingsGroup>
            {held ? (
              <SettingRow
                icon={isPinned ? 'close' : 'arrow-up'}
                label={isPinned ? t('Unpin {name}', { name: held.label }) : t('Pin {name}', { name: held.label })}
                onPress={() =>
                  close(() => setPinned(isPinned ? pinned.filter((p) => p !== held.id) : [...pinned, held.id]))
                }
              />
            ) : null}
            {held ? (
              <SettingRow
                icon="eye-off-outline"
                label={t('Hide {name}', { name: held.label })}
                onPress={() => close(() => setHidden([...hidden, held.id]))}
              />
            ) : null}
            <SettingRow
              icon="refresh-outline"
              label={t('Show all hidden chips')}
              onPress={() => close(() => setHidden([]))}
            />
          </SettingsGroup>
        )}
      </SheetModal>
    </View>
  );
}

const styles = themed((colors) => ({
  dj: {
    gap: spacing.md,
    padding: spacing.lg,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.lg,
    backgroundColor: colors.card,
    borderRadius: radius.md,
  },
  main: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  text: { flex: 1 },
  title: { color: colors.text, fontSize: fontSize.md, fontWeight: '500' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.cardHighlight,
  },
  hint: { color: colors.textSecondary, fontSize: fontSize.sm },
}));
