/** Settings › Extras › Wake-up alarm (Android). */
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { PermissionsAndroid, Platform, Text } from 'react-native';

import { getPlaylists } from '@/api/data';
import {
  SelectList,
  SettingRow,
  SettingsGroup,
  SettingsPage,
  SettingsScroll,
  settingsStyles,
  SwitchList,
} from '@/components/SettingsUI';
import { useT } from '@/i18n';
import {
  ALARM_DEFAULTS,
  ALARM_FAVORITES,
  ALARM_RANDOM,
  type AlarmConfig,
  loadAlarm,
  nextAlarmAt,
  saveAlarm,
  testAlarm,
} from '@/lib/alarm';
import { useToast } from '@/store/toast';

const TEST_SEC = 10;
const numbers = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ value: i, label: String(i).padStart(2, '0') }));
const HOURS = numbers(24);
const MINUTES = numbers(60);
const DAY_SETS = { daily: [], weekdays: [1, 2, 3, 4, 5], weekends: [0, 6] } as const;
type DaySet = keyof typeof DAY_SETS;

/** Android 13 asks before an app may post the notification that rings. */
async function mayRing(): Promise<boolean> {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 33) return true;
  const answer = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
  return answer === PermissionsAndroid.RESULTS.GRANTED;
}

export default function AlarmSettings() {
  const t = useT();
  const toast = useToast((s) => s.show);
  const [config, setConfig] = useState<AlarmConfig>(ALARM_DEFAULTS);
  const [next, setNext] = useState<number | null>(null);
  const { data: playlists } = useQuery({ queryKey: ['playlists'], queryFn: () => getPlaylists() });

  useEffect(() => {
    void loadAlarm().then((saved) => {
      setConfig(saved);
      setNext(nextAlarmAt());
    });
  }, []);

  const change = async (patch: Partial<AlarmConfig>) => {
    if (patch.enabled && !(await mayRing())) return toast(t('Allow notifications so the alarm can ring.'));
    const updated = { ...config, ...patch };
    setConfig(updated);
    await saveAlarm(updated);
    setNext(nextAlarmAt());
  };

  const days: DaySet =
    (Object.keys(DAY_SETS) as DaySet[]).find((k) => DAY_SETS[k].join() === config.days.join()) ?? 'daily';

  return (
    <SettingsPage title={t('Wake-up alarm')}>
      <SettingsScroll>
        <SwitchList
          options={[{ label: t('Wake-up alarm'), value: config.enabled, onChange: (enabled) => void change({ enabled }) }]}
        />
        {next ? (
          <Text style={settingsStyles.sectionDescription}>
            {t('Next: {when}', { when: new Date(next).toLocaleString([], { weekday: 'long', hour: '2-digit', minute: '2-digit' }) })}
          </Text>
        ) : null}
        <SettingsGroup>
          <SelectList<number> label={t('Hour')} options={HOURS} value={config.hour} onChange={(hour) => void change({ hour })} />
          <SelectList<number> label={t('Minute')} options={MINUTES} value={config.minute} onChange={(minute) => void change({ minute })} />
          <SelectList<DaySet>
            label={t('Days')}
            options={[
              { value: 'daily', label: t('Every day') },
              { value: 'weekdays', label: t('Weekdays') },
              { value: 'weekends', label: t('Weekends') },
            ]}
            value={days}
            onChange={(set) => void change({ days: [...DAY_SETS[set]] })}
          />
          <SelectList<string>
            label={t('Music')}
            options={[
              { value: ALARM_FAVORITES, label: t('Favorites') },
              { value: ALARM_RANDOM, label: t('Random songs') },
              ...(playlists ?? []).map((p) => ({ value: p.id, label: p.name })),
            ]}
            value={config.playlist}
            onChange={(playlist) => void change({ playlist })}
          />
          <SelectList<number>
            label={t('Gets louder over')}
            options={[
              { value: 30, label: '30 s' },
              { value: 60, label: '1 min' },
              { value: 180, label: '3 min' },
              { value: 300, label: '5 min' },
            ]}
            value={config.rampSec}
            onChange={(rampSec) => void change({ rampSec })}
          />
          <SelectList<number>
            label={t('Phone volume')}
            options={[0.3, 0.45, 0.6, 0.8, 1].map((value) => ({ value, label: `${Math.round(value * 100)}%` }))}
            value={config.volume}
            onChange={(volume) => void change({ volume })}
          />
        </SettingsGroup>
        <SettingsGroup>
          <SettingRow
            icon="alarm-outline"
            label={t('Try it in 10 seconds')}
            onPress={() => {
              void mayRing().then((ok) => {
                if (!ok) return toast(t('Allow notifications so the alarm can ring.'));
                testAlarm(TEST_SEC);
                toast(t('Lock your phone now.'));
              });
            }}
          />
        </SettingsGroup>
        <Text style={settingsStyles.sectionDescription}>
          {t("Your phone's alarm sound rings until the music starts. If the screen is on, tap the notification.")}
        </Text>
      </SettingsScroll>
    </SettingsPage>
  );
}
