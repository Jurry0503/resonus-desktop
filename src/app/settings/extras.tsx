/** The fork's extras that have no Desktop screen to live on: the phone's. */
import { useRouter } from 'expo-router';
import { Pressable, Text } from 'react-native';

import {
  SettingRow,
  SettingsGroup,
  SettingsPage,
  SettingsScroll,
  settingsStyles,
  SwitchList,
} from '@/components/SettingsUI';
import { useAccent } from '@/hooks/useAccent';
import { useT } from '@/i18n';
import { alarmAvailable } from '@/lib/alarm';

import { SecondServer } from '../../../desktop/runtime/SecondServer';
import { useDesktopSettings } from '../../../desktop/runtime/settings';

export default function ExtrasSettings() {
  const t = useT();
  const router = useRouter();
  const accent = useAccent();
  const s = useDesktopSettings((d) => d.settings);
  const set = useDesktopSettings((d) => d.set);
  return (
    <SettingsPage title={t('Extras')}>
      <SettingsScroll>
        {alarmAvailable ? (
          <SettingsGroup>
            <SettingRow
              icon="alarm-outline"
              label={t('Wake-up alarm')}
              description={t('Wake to your music')}
              chevron
              onPress={() => router.push('/settings/alarm' as never)}
            />
          </SettingsGroup>
        ) : null}
        <SwitchList
          options={[
            {
              label: t('Listening stats'),
              description: t('Your top songs and artists, counted on this device'),
              value: s.listeningStats,
              onChange: (v) => set({ listeningStats: v }),
            },
            {
              label: t('Smart playlists'),
              description: t('Playlists made from rules'),
              value: s.smartPlaylists,
              onChange: (v) => set({ smartPlaylists: v }),
            },
          ]}
        />
        {s.listeningStats ? (
          <Pressable accessibilityRole="button" onPress={() => router.push('/stats' as never)}>
            <Text style={[settingsStyles.sectionDescription, { color: accent }]}>{t('Open listening stats')}</Text>
          </Pressable>
        ) : null}
        {s.smartPlaylists ? (
          <Pressable accessibilityRole="button" onPress={() => router.push('/smart' as never)}>
            <Text style={[settingsStyles.sectionDescription, { color: accent }]}>{t('Open smart playlists')}</Text>
          </Pressable>
        ) : null}

        <Text style={settingsStyles.sectionTitle}>{t('Other servers')}</Text>
        <SecondServer />
      </SettingsScroll>
    </SettingsPage>
  );
}
