# FAQ

Not here? [Open an issue](https://github.com/Jurry0503/resonus-desktop/issues).

## Where do I get new versions?

From this repository's [releases](https://github.com/Jurry0503/resonus-desktop/releases/latest):
the `.apk` for Android, the `.AppImage` for Linux, the `-setup.exe` for Windows.

## The Android app won't install over the one I have

The original Resonus and this one are signed with different keys. Export your
settings, uninstall the original, install this one and import them.

## The wake-up alarm

Settings › Extras › Wake-up alarm (Android). If the screen is on when it rings,
tap the notification. Some phones stop apps in the background: turn battery
optimization off for Resonus if the alarm is late.

## Something went wrong

Press **Copy error details** on that screen and paste it into an issue.

## The keyboard's play/pause key does nothing

Check Settings › Desktop › Media keys and media controls. If another player or a
video in a browser is open, the key may go to that one. On Linux window managers
without their own media key handling (Hyprland, Sway, i3), bind the keys to
`playerctl play-pause`, `playerctl next` and `playerctl previous` to use them
while the window is in the background.
