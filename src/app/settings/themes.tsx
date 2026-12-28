/** Settings › Themes: ready-made looks, player styles and colours of your own. */
import { Image } from 'expo-image';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { ColorPickerDialog } from '@/components/ColorPickerDialog';
import { SettingRow, SettingsGroup, SettingsPage, SettingsScroll, settingsStyles } from '@/components/SettingsUI';
import { useT } from '@/i18n';
import { APP_ICONS, appIconAvailable, currentAppIcon, setAppIcon } from '@/lib/appIcon';
import { applyPlayerStyle, applyPreset, PLAYER_STYLES, THEME_PRESETS, type ThemePreset } from '@/lib/themePresets';
import { useSettings } from '@/store/settings';
import { BACKGROUND_TINTS, colors, type CustomColors, fontSize, radius, spacing, themed, useTheme } from '@/theme';

const MARK = require('../../../assets/images/android-icon-foreground.png');

const PARTS: { key: keyof CustomColors; label: string }[] = [
  { key: 'background', label: 'Background color' },
  { key: 'card', label: 'Card color' },
  { key: 'text', label: 'Text color' },
];

/** A preset's tile in its own colours, whatever is on screen now. */
function presetTile(p: ThemePreset): { background: string; text: string } {
  if (p.colors) return { background: p.colors.background, text: p.colors.text };
  const tint = BACKGROUND_TINTS[p.look?.backgroundTint ?? 'blue'];
  if (p.look?.themeMode === 'light') return { background: tint.light.surface, text: '#111113' };
  return { background: p.look?.pureBlack ? '#000000' : tint.dark.surface, text: '#FFFFFF' };
}

export default function ThemesSettings() {
  useTheme();
  const t = useT();
  const background = useSettings((s) => s.customBackground);
  const card = useSettings((s) => s.customCard);
  const text = useSettings((s) => s.customText);
  const setThemeColors = useSettings((s) => s.setThemeColors);
  const own: CustomColors = { background, card, text };
  const [icon, setIcon] = useState(currentAppIcon);
  const [editing, setEditing] = useState<keyof CustomColors | null>(null);

  return (
    <SettingsPage title={t('Themes')}>
      <SettingsScroll>
        <Text style={settingsStyles.sectionTitle}>{t('Presets')}</Text>
        <View style={styles.grid}>
          {THEME_PRESETS.map((p) => {
            const tile = presetTile(p);
            return (
              <Pressable
                key={p.name}
                accessibilityRole="button"
                accessibilityLabel={p.name}
                style={({ pressed }) => [styles.preset, { backgroundColor: tile.background }, pressed && { opacity: 0.7 }]}
                onPress={() => applyPreset(p)}
              >
                <View style={[styles.dot, { backgroundColor: p.accent }]} />
                <Text style={[styles.name, { color: tile.text }]}>{p.name}</Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={settingsStyles.sectionTitle}>{t('Player style')}</Text>
        <SettingsGroup>
          {PLAYER_STYLES.map((p) => (
            <SettingRow key={p.name} icon="play-circle-outline" label={t(p.name)} onPress={() => applyPlayerStyle(p.look)} />
          ))}
        </SettingsGroup>

        <Text style={settingsStyles.sectionTitle}>{t('Your own colors')}</Text>
        <SettingsGroup>
          {PARTS.map((part) => (
            <SettingRow
              key={part.key}
              icon="color-filter-outline"
              label={t(part.label)}
              description={own[part.key] || t('From the theme')}
              onPress={() => setEditing(part.key)}
            />
          ))}
          {background || card || text ? (
            <SettingRow
              icon="refresh-outline"
              label={t('Remove my colors')}
              onPress={() => setThemeColors({ background: '', card: '', text: '' })}
            />
          ) : null}
        </SettingsGroup>
        {editing ? (
          <ColorPickerDialog
            initialColor={own[editing] || (editing === 'card' ? colors.surface : editing === 'text' ? colors.text : colors.background)}
            onCancel={() => setEditing(null)}
            onSave={(hex) => {
              setEditing(null);
              setThemeColors({ ...own, [editing]: hex });
            }}
          />
        ) : null}

        {appIconAvailable ? (
          <>
            <Text style={settingsStyles.sectionTitle}>{t('App icon')}</Text>
            <View style={styles.grid}>
              {APP_ICONS.map((i) => (
                <Pressable
                  key={i.name}
                  accessibilityRole="button"
                  accessibilityLabel={t('{name} icon', { name: i.name })}
                  accessibilityState={{ selected: icon === i.name }}
                  style={[styles.icon, { backgroundColor: i.color }, icon === i.name && styles.iconActive]}
                  onPress={() => {
                    setAppIcon(i.name);
                    setIcon(i.name);
                  }}
                >
                  <Image source={MARK} style={styles.mark} />
                </Pressable>
              ))}
            </View>
            <Text style={settingsStyles.sectionDescription}>
              {t('Your home screen may take a moment to change, or close the app once.')}
            </Text>
          </>
        ) : null}
      </SettingsScroll>
    </SettingsPage>
  );
}

const styles = themed((colors) => ({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  preset: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    width: '48%',
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  dot: { width: 24, height: 24, borderRadius: radius.pill },
  icon: { width: 72, height: 72, borderRadius: radius.lg, overflow: 'hidden' },
  iconActive: { borderWidth: 4, borderColor: colors.text },
  mark: { width: '100%', height: '100%' },
  name: { fontSize: fontSize.md, fontWeight: '600' },
}));
