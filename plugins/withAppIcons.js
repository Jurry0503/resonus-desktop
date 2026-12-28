/**
 * Config plugin: the launcher icons to pick from (Settings › Themes). The same
 * mark on another background, each an activity-alias that takes the launcher
 * entry over from the main activity; the app enables one at a time
 * (modules/app-icon). The first is the app's own and the one enabled at install.
 */
const fs = require('fs');
const path = require('path');
const { withAndroidManifest, withDangerousMod } = require('@expo/config-plugins');

const ICONS = require('../src/lib/appIcons.json');

const file = (name) => `ic_icon_${name.toLowerCase()}`;

function withIconResources(config) {
  return withDangerousMod(config, [
    'android',
    (cfg) => {
      const res = path.join(cfg.modRequest.platformProjectRoot, 'app/src/main/res');
      const write = (dir, name, body) => {
        fs.mkdirSync(path.join(res, dir), { recursive: true });
        fs.writeFileSync(path.join(res, dir, name), `<?xml version="1.0" encoding="utf-8"?>\n${body}`);
      };
      const ns = 'xmlns:android="http://schemas.android.com/apk/res/android"';
      write(
        'values',
        'app_icons.xml',
        `<resources>\n${ICONS.map((i) => `  <color name="${file(i.name)}">${i.color}</color>`).join('\n')}\n</resources>\n`
      );
      for (const icon of ICONS) {
        // Android 7 has no adaptive icons: the same two layers, stacked.
        write(
          'mipmap-anydpi',
          `${file(icon.name)}.xml`,
          `<layer-list ${ns}>\n  <item android:drawable="@color/${file(icon.name)}"/>\n  <item android:drawable="@mipmap/ic_launcher_foreground"/>\n</layer-list>\n`
        );
        write(
          'mipmap-anydpi-v26',
          `${file(icon.name)}.xml`,
          `<adaptive-icon ${ns}>\n  <background android:drawable="@color/${file(icon.name)}"/>\n  <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n  <monochrome android:drawable="@mipmap/ic_launcher_monochrome"/>\n</adaptive-icon>\n`
        );
      }
      return cfg;
    },
  ]);
}

function withIconAliases(config) {
  return withAndroidManifest(config, (cfg) => {
    const app = cfg.modResults.manifest.application[0];
    const main = app.activity.find((a) => a.$['android:name'] === '.MainActivity');
    const isLauncher = (filter) =>
      (filter.category ?? []).some((c) => c.$['android:name'] === 'android.intent.category.LAUNCHER');
    main['intent-filter'] = (main['intent-filter'] ?? []).filter((f) => !isLauncher(f));
    app['activity-alias'] = ICONS.map((icon, i) => ({
      $: {
        'android:name': `${cfg.android.package}.Icon${icon.name}`,
        'android:targetActivity': '.MainActivity',
        'android:enabled': i === 0 ? 'true' : 'false',
        'android:exported': 'true',
        'android:icon': i === 0 ? '@mipmap/ic_launcher' : `@mipmap/${file(icon.name)}`,
        'android:roundIcon': i === 0 ? '@mipmap/ic_launcher_round' : `@mipmap/${file(icon.name)}`,
      },
      'intent-filter': [
        {
          action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
          category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }],
        },
      ],
    }));
    return cfg;
  });
}

module.exports = (config) => withIconAliases(withIconResources(config));
