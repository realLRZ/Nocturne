'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const SCHEMA = 3;
const DEFAULTS = {
  schema: SCHEMA,
  theme: 'Nocturne',
  barColor: '#000000',
  barOpacity: 0.5,
  textColor: '#F2F2F2',
  radius: 20,
  accent: '#9B8CFF',
  hideWindowsTaskbar: true,
  hideOnAllMonitors: false,
  reserveSpace: true,
  showStats: true,
  autoHideFullscreen: true,
  paletteShortcut: 'Control+Space',
  hardwareAcceleration: false,
  hideMode: 'never',          // 'never' | 'overlap' (hide when a window covers the bar) | 'auto' (always tucked away)
  middleClick: 'new',         // 'new' window | 'close' window
  iconSize: 32,               // 24 to 44
  magnify: true,              // zoom icons on hover
  showPreviews: true,         // live window thumbnails on hover
  scrollVolume: true,         // scroll over the clock to change volume
  position: 'bottom',         // 'bottom' | 'top' | 'left' | 'right'
  allMonitors: true,          // a bar on every monitor
  otherMonitorApps: 'screen', // 'screen': each bar shows the apps on its own monitor | 'all'
  showTray: true,             // notification-area icons
  showMedia: true,            // now playing
  autoUpdate: true,           // check GitHub Releases for updates
  updateRepo: 'realLRZ/Nocturne',
  clipboardHistory: true,
  clipboardShortcut: 'Control+Alt+V',
  profiles: [],
  launcherOpens: 'nocturne',  // the launcher opens Nocturne's Start panel, or 'windows' Start
  startPinned: null,          // Start panel pinned apps (null: suggestions until you pin something)
  clockOpens: 'calendar',     // 'calendar' | 'centre'
  bellOpens: 'nocturne',      // 'nocturne' notification list | 'windows' notification centre
  notifDismissed: [], notifClearedAt: 0,
  showStatus: true,           // network, battery and Bluetooth icons
  showWeather: true, weatherUnits: 'c', weatherPlace: null,
  icalUrl: '',                // calendar events from an iCal link
  desktopSwitcher: 'auto',    // 'auto' (when you have 2+ desktops) | 'always' | 'off'
  stacks: [path.join(os.homedir(), 'Downloads')],               // workspace profiles: [{ id, name, apps: [{ path, placement }], minimizeOthers, theme }]
  pinned: [],
};

function guessPinned() {
  const list = [];
  const sys = process.env.SystemRoot || 'C:\\Windows';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const candidates = [
    path.join(sys, 'explorer.exe'),
    path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(sys, 'System32', 'notepad.exe'),
  ];
  for (const c of candidates) if (fs.existsSync(c)) list.push(c);
  return list;
}

class Settings {
  constructor(dir) {
    this.file = path.join(dir, 'settings.json');
    this.data = { ...DEFAULTS };
    this.load();
  }
  load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.data = { ...DEFAULTS, ...raw };
      if (this.data.updateRepo === 'kaddzr/nocturne') { this.data.updateRepo = 'realLRZ/Nocturne'; this.save(); }   // the project's GitHub home
      if (!raw.schema || raw.schema < SCHEMA) {
        // Older settings: switch to the new black, half see-through look once
        Object.assign(this.data, { schema: SCHEMA, theme: 'Nocturne', barColor: '#000000', barOpacity: 0.5, textColor: '#F2F2F2', radius: 20 });
        this.save();
      }
    } catch (e) {
      this.data = { ...DEFAULTS, pinned: guessPinned() };
      this.save();
    }
    return this.data;
  }
  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2));
    } catch (e) { /* settings are best effort */ }
  }
  set(key, value) { this.data[key] = value; this.save(); }
}

module.exports = { Settings, DEFAULTS };
