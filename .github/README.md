# Resonus Desktop (and Android)

A Linux and Windows desktop build of [Resonus](https://github.com/juananzzz/resonus): the
phone app's interface in a window (a narrow, tall side panel by default, freely
resizable), with a real audio engine, system media controls and a few desktop
extras. It is a Tauri 2 shell around the app's Expo web export, with libmpv for
audio. Everything is built on top of the real Resonus, so upstream's features
and fixes come with it.

## Install

### The AppImage (recommended)

1. Download the `.AppImage` from the
   [latest release](https://github.com/Jurry0503/resonus-desktop/releases/latest).
2. Make it executable and start it, from the folder you saved it in:

   ```sh
   chmod +x Resonus*.AppImage
   ./Resonus*.AppImage
   ```

3. Log in to your music server (Navidrome or another Subsonic server, Jellyfin
   or Ampache), or pick a folder with music on this computer. The login is kept
   on your computer only.

It carries its own libmpv and WebKit, so nothing else needs installing. If it
refuses to start, your system may lack FUSE 2 (`fuse2` on Arch, `libfuse2` on
Debian/Ubuntu), or run it with `--appimage-extract-and-run`. It updates itself
from then on (see Updates).

### Windows

1. Download the `-setup.exe` from the
   [latest release](https://github.com/Jurry0503/resonus-desktop/releases/latest)
   and run it. It is not signed, so Windows may warn: **More info**, then
   **Run anyway**.
2. Start **Resonus Desktop** from the Start menu and log in.

It installs for your own user (no administrator needed), carries its own libmpv
and updates itself. Allow it through the firewall if Windows asks, for casting.

Differences from Linux: there is no "Show in the application menu" switch (the
installer adds it), and global hotkeys use Windows' own, so a combination
another program holds is reported as taken. The build is tested by a machine on
GitHub, not yet by hand on a Windows computer.

### Android

The same app with the extras, for a phone (64-bit ARM). It takes the place of
the original Resonus: both use the same app name, but they are signed with
different keys, so Android will not install one over the other.

1. In the original: **Settings › About**, export your settings to a file.
2. Uninstall it. This removes its logins and downloads.
3. Download the `.apk` from the
   [latest release](https://github.com/Jurry0503/resonus-desktop/releases/latest)
   on the phone, open it and allow your browser to install apps.
4. Log in again and import the settings file under **Settings › About**.

On the phone the extras are **DJ**, the Search library picker, **New from my
library**, other servers, listening stats and smart playlists. The last three are
under **Settings › Extras**; DJ's switch is under Home & tabs. The desktop-only
things (hotkeys, tray, mini window, drag, right-click, Copy to my server) are not
there. It updates itself from these releases; switch that off under
**Settings › About**. Android does not go back to an older version without
uninstalling.

The build needs the repository secrets `ANDROID_KEYSTORE_BASE64`,
`ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`;
without them no APK is put on a release. Keep that key: a new one means
uninstalling again.

### From source

Needs Node 24, pnpm, Rust, and the system libraries.

Arch:

```sh
sudo pacman -S webkit2gtk-4.1 mpv patchelf squashfs-tools libayatana-appindicator
```

Debian/Ubuntu:

```sh
sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev \
  librsvg2-dev libmpv-dev libssl-dev libdbus-1-dev libasound2-dev patchelf
```

Then, from the repository root:

```sh
pnpm install
pnpm desktop:dev     # Expo dev server (port 8097) + Tauri window (hot reload)
pnpm desktop:build   # web export + release binary + AppImage
```

The AppImage ends up in `desktop/src-tauri/target/release/bundle/appimage/`.
A build made by hand does not update itself (see Updates).

## What it adds

Settings › Desktop has the switches for everything below that can be turned off.

### Extras

| Feature | How to use it | At first |
| --- | --- | --- |
| Drag to playlist | Drag a song; your playlists appear on the right to drop it on | On |
| Start with the computer | Settings › Desktop: opens in the tray when you log in | Off |
| Side panel | The panel button in the player bar, in a wide window: queue or lyrics beside your library | On |
| Right-click menu | Right-click a song: play next, add to queue or playlist | On |
| Quick search | Ctrl+K | On |
| Mini window | The button in the player bar, the tray menu or Ctrl+Alt+M: a small player that stays on top | On |
| Song popup | A notification when the song changes | Off |
| Visualizer | Bars that move with the music in the full player | Off |
| Global hotkeys | Work from any window, a game included (KDE Plasma and X11) | On |
| Discord status | Turn it on under Settings › Services; Discord must be open | Off |
| Listening stats | Top songs and artists per month and year, counted on this computer | On |
| Smart playlists | Playlists from rules, such as "not played for 3 months" | On |
| Cast to speakers | Network speakers and TVs show up in the Output sheet | On |
| Other servers | A friend's server, or more of your own, and yours as one library (see below) | Off |

Listening stats and smart playlists open from Settings › Desktop or Ctrl+K.
Listening together (Jam) comes from Resonus itself and needs a Navidrome server.
In a Jam, the reaction button and the listeners sit in the bottom corners of
the cover, at every window size.

### Listening to more than one server

1. Add the other server as a second profile (your friend gives you an account on
   theirs), then switch back to your own.
2. Press **Play too** next to it in the Switch profile sheet, or tick it under
   Settings › Desktop › Other servers. You can pick as many as you have.

Their music is then part of your library, search, shuffle and playlists. Each
song says which server it is from ("Your server" or their address) in song lists
and Song info; **Show each song's server** turns that off. Settings shows whether
each server can be reached; one that is down is left out. For a Jam, your friend
needs this on too, with your server.

Also under **Other servers**, each with its own switch:

- **Show each song once**: a song that several servers have is listed once.
- **DJ**: a button on Home that mixes about 30 songs from your libraries, in
  short blocks: what you usually play around this hour, favourites, songs you
  have not had in a while and songs you have not played yet. Different every
  time. It learns from your skips, and has a button per genre. Switch it off
  under Home & tabs.
- A Wrapped card you close stays closed.
- **Library picker** in Search: all libraries (the default), yours, or one other
  server's.
- **Weekly discovery**: a row on Home with the playlists
  [Explo](https://github.com/LumePart/Explo) made for you.
- **Offline weekly discovery** (off by default): saves those playlists by itself
  over Wi-Fi.
- **Blend** (off by default): a button on Home that mixes your favourites with
  your friend's. Each of you switches it on; it keeps your favourites in a
  public playlist on your own server.
- **Automix** (off by default): each song fades into the next, and the DJ and
  Blend put songs of a near tempo together (needs BPM tags; it does not match
  beats).
- **File quality**: "FLAC" or "MP3 320" under each song.
- **Get missing music** (off by default): search Soulseek from the app and have
  your server download the song. Needs a small
  [helper beside your server](../server/get-music/README.md).
- **Play and like missing songs** (off by default, under Get missing music): tap
  a result to play it as soon as it is in your library, or its heart to like it.
- **Sync between devices** (off by default): listening stats, smart playlists
  and what the DJ learned, the same on your phone and computer. Needs the
  [helper beside your server](../server/get-music/README.md).
- **New from my library**: a row on Home with the albums added to your own
  server only.
- **New from your friend**: a row on Home with the albums added to the other
  servers.
- **Copy to my server**: in the menu of another server's song. It saves the file
  into the music folder your own server reads, so that folder must be reachable
  from your computer (a network share is fine). You pick it the first time.

### Keys

Global hotkeys, which you can change or clear in Settings › Desktop:

| Keys | Does |
| --- | --- |
| Ctrl+Alt+P | Play / pause |
| Ctrl+Alt+N / Ctrl+Alt+B | Next / previous song |
| Ctrl+Alt+Up / Down | Volume up / down |
| Ctrl+Alt+F | Add to or remove from favorites |
| Ctrl+Alt+R | Show / hide the window |
| Ctrl+Alt+M | Mini window |

In the window: Space play/pause, ←/→ seek, ↑/↓ volume, N next, P previous,
S shuffle, R repeat, F5 or Ctrl+R refresh. The seek and volume steps are
adjustable. Media keys work too.

### Also

- **Audio**: gapless playback, ReplayGain, a 10-band equalizer and a choice of
  output device. The system mixer shows the same volume as the app.
- **Tray**: closing the window keeps the music playing; quit from the tray icon.
- **Window**: start minimized, always on top, and the size is remembered.
- **Local library**: music from a folder on disk, next to or instead of a server.
- **Cast target**: Resonus on your phone can play on this computer; pick
  "Resonus Desktop" in its Output sheet.
- **Playing elsewhere**: Home shows what your other devices are playing and
  lets you continue it here.
- **Volume**: a slider in the mini player and the full player; click the speaker
  to mute.
- **Mouse scrolling**: sideways rows scroll with Shift + wheel or by dragging.
- **Application menu**: the app adds itself to your launcher.

Casting to speakers treats Sonos as a single speaker, leaves a short gap between
songs, and cannot send songs that only exist on this computer.

### Firewall

For the cast target to be found, the phone must reach the desktop on the local
network: UDP 1900 (discovery) and TCP 49494 (control). With `ufw`:

```sh
sudo ufw allow from 192.168.1.0/24 to any port 1900 proto udp
sudo ufw allow from 192.168.1.0/24 to any port 49494 proto tcp
```

To find speakers to cast to, their answers must get in as well:

```sh
sudo ufw allow from 192.168.1.0/24 to any port 49495 proto udp
```

Use your own network's range. The phone and the computer must be on the same
network, and the router must not isolate Wi-Fi from wired devices.

## Updates

The app checks once shortly after start. When a newer version exists, a bar
offers to install it: it downloads the new AppImage (on Windows, the installer),
replaces itself and restarts.

Under Settings › About › Updates:

- **Check for updates at start**: turn it off to stay on your version.
- **Look for versions**: install any recent version, also an older one if
  something broke. Releases from before this feature have no version list, so
  from one of those you come back by downloading the app again.

Only the AppImage and the Windows installer from the Releases page update; one you build yourself does not.
A private copy of this repository needs a token to read it (fine-grained, this
repository only, **Contents: Read-only**), pasted in the same place.

## Keeping up with Resonus

`.github/workflows/desktop-sync.yml` merges the real Resonus (`upstream/main`)
into `desktop` every Monday and can be run by hand. A clean merge is pushed and
the build workflow then makes a new release. A merge that conflicts is not
pushed: it opens an issue, and the conflict is resolved by hand. Upstream's own
workflows are kept out of the merge, since this fork does not use them.

To merge by hand:

```sh
git fetch upstream
git merge upstream/main
```

## How it works

On Android every native feature is an Expo module that JS reaches through
`requireOptionalNativeModule('Name')` (see `src/lib/*.ts`, `src/store/*.ts`).
The app already copes when a module is missing, so desktop supplies its own
implementations for those names, backed by Rust commands in `src-tauri/`.
Upstream files are changed as little as possible; the Metro config swaps in the
desktop versions of expo modules only when `RESONUS_DESKTOP=1`.

## Layout

- `desktop/src-tauri/src/`: the Rust shell.
  - `audio.rs`: the libmpv engine (one mpv per player).
  - `desktop.rs`: settings, window state, tray, MPRIS.
  - `renderer.rs`: the UPnP/DLNA cast target.
  - `updater.rs`: self-update from releases.
  - `fs.rs`, `db.rs`: file access and SQLite for the web side.
- `desktop/shims/`: desktop replacements for Expo modules (audio, file system, SQLite,
  crypto, media library) and the native-module registry.
- `desktop/runtime/`: desktop-only UI and behaviour (shortcuts, volume, cast bar,
  update bar, settings store, sideways scrolling, repaint and inspect helpers).
- `desktop/vendor/souvlaki/`: the MPRIS library, patched to name the app's
  launcher entry.
- `desktop/metro-desktop.js`: the module aliases for the desktop web build.
- `desktop/selftest.js`: an in-app self-test (`RESONUS_SELFTEST=1`).
- `dist-desktop/`: the generated web bundle (git-ignored).
- `.github/workflows/desktop-*.yml`: the sync and build workflows.

## Known gaps

Server passwords are kept in the webview's storage, not the system keyring.
Self-signed server certificates are not handled. Jellyfin login is untested.
Global hotkeys on KDE, casting to speakers and Discord status have not been tried
on real hardware. The new desktop texts are in English only.
The cover address the media widget gets (MPRIS) contains your server login; it
only travels on the local session bus.

## Troubleshooting

- **A grey patch or paint glitches in the window** (NVIDIA on Wayland): the app
  turns off WebKit's DMA-BUF renderer by itself; set
  `WEBKIT_DISABLE_DMABUF_RENDERER=0` to override.
- **Which element is that?** Ctrl+Shift+D prints the elements under the mouse to
  the terminal the app was started from.

## Privacy

Nothing personal is kept in the repository. Your server address, login and
settings live only on your machine, in the app's own data folders
(`~/.local/share/io.github.ResonusDesktop` and `~/.config/io.github.ResonusDesktop`,
on Windows under `%APPDATA%` and `%LOCALAPPDATA%`),
and the update token is kept in `desktop.json` there, in your own user's folder.
Besides your music server and what the app itself looks up (covers, lyrics),
the desktop part talks to speakers on your local network and, for updates, to
api.github.com. Discord status goes to the Discord app on the same computer.

## License

GPL-3.0, like Resonus.
