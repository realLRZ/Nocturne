# Nocturne

**A floating, see-through taskbar for Windows 11.** Nocturne replaces the Windows taskbar with three floating capsules — a launcher, a dock and a live "island" — plus its own Start panel, calendar, notifications, Wi-Fi and Bluetooth panels, weather, folder stacks, a desktop switcher, now playing, a per-app volume mixer, clipboard history, workspace profiles and shareable themes.

![The Nocturne bar](docs/screenshots/bar.png)

> Early release. It works day to day, but it changes how Windows' own taskbar behaves while it runs, so read [Getting your normal taskbar back](#getting-your-normal-taskbar-back) before you start.

## Download

1. Go to **[Releases](https://github.com/realLRZ/Nocturne/releases/latest)** and download `Nocturne-x.y.z-windows-x64.zip`.
2. Unzip it anywhere (your Desktop is fine) and run **`Nocturne.exe`**.
3. Windows may say *"Windows protected your PC"* because the app isn't code-signed yet: click **More info → Run anyway**.

After that, Nocturne keeps itself up to date from this repository's releases.

## Features

| | |
|---|---|
| **Start panel** | Click the launcher: pinned apps, all apps, recent files, search and power options (lock, sleep, sign out, restart, shut down). Right-click any app to pin it to Start or the dock. Windows' own Start is one click away. |
| **Dock** | Pinned and running apps with real icons. Live window previews on hover, drag to reorder, middle-click to open or close, scroll to cycle windows. Fits any number of apps: icons shrink, then the dock scrolls. |
| **Folder stacks** | Pin Downloads (or any folder) to the dock. Click it for its newest files with thumbnails; click to open, or drag a file straight into another app. |
| **Desktop switcher** | Dots for your virtual desktops next to Task view. Click to switch, scroll to flick between them, `+` for a new one. |
| **Calendar** | Click the clock for a month view. Paste your Google or Outlook calendar's iCal link in settings to see upcoming events. |
| **Notifications** | The bell shows your recent Windows notifications, grouped by app, with a count badge. Dismiss one or clear them all. |
| **Wi-Fi, Bluetooth and battery** | Status icons by the clock, each with its own panel: switch Wi-Fi and Bluetooth on or off, join saved networks, see paired devices and battery time left. |
| **Weather** | Current weather by the clock, with an hourly and 6-day forecast. Pick your town in settings. |
| **Tray icons** | Discord, Steam and every other notification-area icon, with normal left, right and double click. |
| **Now playing** | Song, artist and artwork from any player that uses Windows' media controls (Spotify, browsers and more), with play/pause, next and previous. |
| **Control centre** | The sliders button: settings shortcuts, a **volume slider for every app**, media controls and lock. Scroll over the clock for volume, middle-click to mute. |
| **Clipboard history** | `Ctrl + Alt + V` or the clipboard button. Click to paste, pin what you reuse. Passwords copied from password managers are skipped. |
| **Workspace profiles** | Save the apps you use together ("Work", "Gaming"…) and reopen them all in one click, each window back where it was. |
| **Command palette** | `Ctrl + Space`: apps, open windows, settings pages, sums and web search from one box. |
| **Every monitor** | A bar on each screen, showing the apps open on it. |
| **Position** | Bottom, top, left or right. |
| **Hide modes** | Always shown, hide when a window covers it, or auto-hide. Also hides in full-screen games and videos. |
| **Themes** | Built-in themes plus your own colour, see-through level, accent and corner roundness. Export and import `.nocturne-theme` files to share them. |
| **Auto-updates** | New versions download in the background (under 1 MB) and install on restart. |

<p>
  <img src="docs/screenshots/start.png" width="300" alt="Start panel">
  <img src="docs/screenshots/calendar.png" width="290" alt="Calendar">
  <img src="docs/screenshots/notifications.png" width="290" alt="Notifications">
</p>
<p>
  <img src="docs/screenshots/weather.png" width="290" alt="Weather">
  <img src="docs/screenshots/wifi.png" width="290" alt="Wi-Fi panel">
  <img src="docs/screenshots/control-centre.png" width="280" alt="Control centre with per-app volume">
</p>
<p>
  <img src="docs/screenshots/stack.png" width="460" alt="Downloads folder stack">
  <img src="docs/screenshots/side.png" width="190" alt="Bar on the right-hand side">
</p>
<p>
  <img src="docs/screenshots/clipboard.png" width="420" alt="Clipboard history">
  <img src="docs/screenshots/profiles.png" width="420" alt="Workspace profiles">
</p>

*Screenshots are rendered from the interface with sample data.*

## Getting your normal taskbar back

- **Quit:** right-click the launcher (the purple button) → **Quit Nocturne**, or press **`Ctrl + Alt + Shift + Q`** at any time, even if the bar can't be seen.
- **If something goes wrong:** run **`Restore Windows taskbar.cmd`** from Nocturne's folder.
- **Need the old taskbar for a moment?** Right-click the launcher → **Show Windows taskbar for now**.

While it runs, Nocturne switches on Windows' *"Automatically hide the taskbar"* setting so the hidden taskbar stops taking up space, and switches it back off when you quit.

## Good to know

- **Notifications:** Windows only lets Store-installed apps use its notification API, so Nocturne reads a private copy of Windows' notification history. Dismissing or clearing hides notifications in Nocturne only; *Windows notification centre* at the bottom of the panel opens Windows' own list. You can make the bell open Windows' centre instead in settings.
- **Wi-Fi:** Nocturne joins networks you've used before. For a new network it opens Windows' network list so you can type the password there.
- **Virtual desktops:** Windows has no public way to switch desktops, so Nocturne reads the list Explorer keeps and switches with Windows' own `Ctrl + Win + ←/→` shortcuts.
- **Weather** comes from [Open-Meteo](https://open-meteo.com/) (free, no account). Only the town you pick is sent.
- **Calendar** events are fetched straight from the iCal link you paste; nothing goes anywhere else.

## Settings

Right-click the launcher → **Settings…**, or use the button in the control centre. Everything applies straight away. Advanced users can also edit `%APPDATA%\Nocturne\settings.json`; the log is in the same folder.

## Building from source

Requires Node.js 22+. The build runs on Windows, macOS or Linux and produces the Windows app.

```bash
npm install
npm test          # unit tests + a check of the Windows code with simulated Windows calls
npm run package   # dist/Nocturne-x.y.z-windows-x64.zip and the update files
npm start         # run the interface locally (Windows features only work on Windows)
```

### Publishing a release

`npm run package` creates three files in `dist/`. Attach all three to a GitHub release tagged `vX.Y.Z`:

- `Nocturne-X.Y.Z-windows-x64.zip` — the full download for new users
- `nocturne-app-X.Y.Z.zip` and `nocturne-app-X.Y.Z.zip.sha256` — what installed copies use to update themselves

## How it works

Nocturne is an [Electron](https://www.electronjs.org/) app that talks to Windows through [koffi](https://koffi.dev/):

- the bar registers as a Windows **app bar**, so maximised windows stop above it;
- **tray icons** use the same approach as [RetroBar](https://github.com/dremin/RetroBar) / ManagedShell: Nocturne receives apps' `Shell_NotifyIcon` messages and forwards every one to Explorer, so nothing is lost when it quits;
- **now playing**, the **volume mixer** and the **Wi-Fi/Bluetooth switches** use Windows' media, audio and radio APIs through small background PowerShell helpers; Wi-Fi networks come from Windows' `netsh`;
- each feature fails safe: if something can't start, it switches itself off and the rest of the bar carries on.

## Licence

[MIT](LICENSE)
