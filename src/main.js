'use strict';
const { app, BrowserWindow, ipcMain, screen, shell, Menu, globalShortcut, clipboard, powerMonitor, desktopCapturer, nativeImage, dialog, net, ClipboardItem } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const win = require('./win');
const tray = require('./tray');
const media = require('./media');
const { Settings } = require('./settings');
const { calc } = require('./calc');
const themes = require('./themes');
const mixer = require('./mixer');
const { Updater, validRepo } = require('./updater');
const { ClipHistory, isPrivate } = require('./cliphistory');
const crypto = require('crypto');
const radios = require('./radios');
const network = require('./network');
const notifs = require('./notifications');
const weather = require('./weather');
const ical = require('./ical');
const desktops = require('./desktops');

const VERSION = app.getVersion();
const IS_WIN = process.platform === 'win32';
const BAR_DEPTH = 640;      // window size away from the edge (bar + room for pop-ups), DIPs, top/bottom
const SIDE_DEPTH = 480;     // the same for left/right bars
const THICK = 76;           // strip kept free for the bar (10 gap + 60 bar + 6), DIPs
const VK = { CTRL: 0x11, LEFT: 0x25, RIGHT: 0x27, F4: 0x73, WIN: 0x5b, TAB: 0x09, D: 0x44, N: 0x4e, A: 0x41, S: 0x53, PLAY: 0xb3, NEXT: 0xb0, PREV: 0xb1, VOLUP: 0xaf, VOLDOWN: 0xae, MUTE: 0xad };
const KEYS = {
  start: [VK.WIN], taskview: [VK.WIN, VK.TAB], desktop: [VK.WIN, VK.D], notifications: [VK.WIN, VK.N],
  quicksettings: [VK.WIN, VK.A], search: [VK.WIN, VK.S], playpause: [VK.PLAY], next: [VK.NEXT], prev: [VK.PREV],
  volup: [VK.VOLUP], voldown: [VK.VOLDOWN], mute: [VK.MUTE],
};

if (!app.requestSingleInstanceLock()) { app.quit(); return; }
app.setAppUserModelId('dev.nocturne.bar');
// Keep the see-through bar painting: Chromium otherwise decides it is covered and stops drawing it
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');

const settings = new Settings(app.getPath('userData'));
// Transparent windows are invisible on some graphics drivers with GPU compositing,
// so the bar draws in software unless the settings file asks otherwise.
if (!settings.data.hardwareAcceleration) app.disableHardwareAcceleration();

let palette = null, settingsWin = null, logFile = null;
let origAutoHide = false, autoHideSetByUs = false, taskbarShownByUser = false;
let shellReady = false, simpleMode = false, applying = false, applyAgain = false;
let lastForeground = null, lastPosition = null;
const flagFile = () => path.join(app.getPath('userData'), 'autohide-changed.flag');
const icons = new Map();       // path -> dataURL ('' while loading)
const flashing = new Set();
let trayList = [], mediaState = null;
let updater = null, updateState = { status: 'idle', message: '' }, clips = null;

// ---------- Logging ----------
function log(...a) {
  const line = new Date().toISOString() + ' ' + a.map((x) => (x instanceof Error ? x.stack : String(x))).join(' ') + '\n';
  try { if (logFile) fs.appendFileSync(logFile, line); } catch (e) { /* ignore */ }
}
const lastLogAt = new Map();
function logOnce(key, ...a) { const t = Date.now(); if (t - (lastLogAt.get(key) || 0) > 30000) { lastLogAt.set(key, t); log(...a); } }

// ---------- Geometry ----------
const pos = () => (['bottom', 'top', 'left', 'right'].includes(settings.data.position) ? settings.data.position : 'bottom');
const vertical = () => pos() === 'left' || pos() === 'right';
function physBounds(d) { return IS_WIN && win.available && typeof screen.dipToScreenRect === 'function' ? screen.dipToScreenRect(null, d.bounds) : d.bounds; }
function toDip(r) {
  if (typeof screen.screenToDipRect === 'function') return screen.screenToDipRect(null, r);
  const k = screen.getPrimaryDisplay().scaleFactor || 1;
  return { x: Math.round(r.x / k), y: Math.round(r.y / k), width: Math.round(r.width / k), height: Math.round(r.height / k) };
}
const ltrb = (r) => ({ left: r.x, top: r.y, right: r.x + r.width, bottom: r.y + r.height });
const sameRect = (a, b) => a && b && Math.abs(a.left - b.left) <= 2 && Math.abs(a.top - b.top) <= 2 && Math.abs(a.right - b.right) <= 2 && Math.abs(a.bottom - b.bottom) <= 2;

// ---------- Bars (one per monitor) ----------
const bars = new Map();        // display id -> bar record
class Bar {
  constructor(display) {
    this.id = display.id; this.display = display; this.win = null; this.handle = null;
    this.confirmed = false; this.rc = null; this.tucked = false; this.busy = false; this.hoverSince = 0;
    this.items = []; this.lastJson = ''; this.fsHidden = false; this.sentIcons = new Set(); this.layoutJson = '';
  }
  get primary() { return this.id === screen.getPrimaryDisplay().id; }
  alive() { return this.win && !this.win.isDestroyed(); }
  send(ch, data) { if (this.alive()) this.win.webContents.send(ch, data); }
}
const primaryBar = () => bars.get(screen.getPrimaryDisplay().id) || null;
const allBars = () => [...bars.values()].filter((b) => b.alive());
function barOf(e) { return allBars().find((b) => b.win.webContents.id === e.sender.id) || null; }

function windowRect(bar) {
  const d = bar.display, b = physBounds(d), k = d.scaleFactor || 1, p = pos();
  const depth = Math.round((vertical() ? SIDE_DEPTH : BAR_DEPTH) * k);
  const rc = bar.rc;
  if (p === 'top') return { x: b.x, y: rc ? rc.top : b.y, width: b.width, height: depth };
  if (p === 'left') return { x: rc ? rc.left : b.x, y: b.y, width: depth, height: b.height };
  if (p === 'right') return { x: (rc ? rc.right : b.x + b.width) - depth, y: b.y, width: depth, height: b.height };
  return { x: b.x, y: (rc ? rc.bottom : b.y + b.height) - depth, width: b.width, height: depth };
}

let lastPlaceLog = 0;
function placeBar(bar) {
  try {
    if (!bar.alive()) return;
    const want = windowRect(bar);
    if (!win.available) { bar.win.setBounds(want); return; }
    // A fixed-size Electron window refuses native resizes, so tell Electron the size first
    const dip = toDip(want);
    const eb = bar.win.getBounds();
    if (eb.width !== dip.width || eb.height !== dip.height || eb.x !== dip.x || eb.y !== dip.y) bar.win.setBounds(dip);
    const cur = win.getWindowRect(bar.handle);
    if (cur && cur.left === want.x && cur.top === want.y && cur.right === want.x + want.width && cur.bottom === want.y + want.height) return;
    win.setWindowPos(bar.handle, want);
    if (Date.now() - lastPlaceLog > 10000) { lastPlaceLog = Date.now(); log('placed bar', bar.id, JSON.stringify(want), 'was', JSON.stringify(cur)); }
  } catch (e) { logOnce('placeBar', 'placeBar', e); }
}

function sendLayout(bar) {
  const layout = { position: pos(), primary: bar.primary, showTray: !!settings.data.showTray && tray.available, showMedia: !!settings.data.showMedia && IS_WIN };
  const j = JSON.stringify(layout);
  if (j !== bar.layoutJson) { bar.layoutJson = j; bar.send('layout', layout); }
  if (bar.primary) { bar.send('tray', trayList); bar.send('media', mediaState); bar.send('clips', clips ? clips.view() : []); }
  bar.send('profiles', profileList());
  bar.send('update', updateState);
}

function createBarWindow(bar) {
  const r = toDip(windowRect(bar));
  const w = new BrowserWindow({
    x: r.x, y: r.y, width: r.width, height: r.height, show: false, frame: false, transparent: true, resizable: false, movable: false,
    minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, focusable: false,
    alwaysOnTop: true, hasShadow: false, type: 'toolbar', backgroundColor: '#00000000',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: false, backgroundThrottling: false },
  });
  bar.win = w;
  w.setAlwaysOnTop(true, 'pop-up-menu');
  w.setIgnoreMouseEvents(true, { forward: true });
  bar.handle = w.getNativeWindowHandle();
  placeBar(bar);
  w.loadFile(path.join(__dirname, 'ui', 'bar.html'));
  const show = (why) => {
    if (!bar.alive()) return;
    if (!w.isVisible() && !bar.fsHidden) { w.showInactive(); w.setAlwaysOnTop(true, 'pop-up-menu'); placeBar(bar); log('bar shown via', why, bar.id, JSON.stringify(w.getBounds())); }
  };
  w.once('ready-to-show', () => { show('ready-to-show'); sendSettings(); });
  w.webContents.on('did-finish-load', () => { show('did-finish-load'); bar.layoutJson = ''; sendSettings(); sendLayout(bar); bar.lastJson = ''; bar.sentIcons.clear(); });
  w.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 'warning') logOnce('console' + e.message, 'bar console', e.level, e.message); });
  setTimeout(() => show('timeout'), 3000);
  w.webContents.on('render-process-gone', (e, d) => { log('bar renderer gone', d.reason); setTimeout(() => bar.alive() && w.reload(), 1000); });
}

function wantedDisplays() {
  const all = screen.getAllDisplays();
  return settings.data.allMonitors ? all : all.filter((d) => d.id === screen.getPrimaryDisplay().id);
}

// Create bars for new monitors, remove bars for monitors that went away
function syncBars() {
  const want = wantedDisplays();
  const ids = new Set(want.map((d) => d.id));
  for (const bar of [...bars.values()]) {
    if (!ids.has(bar.id)) {
      if (bar.handle && win.isAppbarRegistered(bar.handle)) win.appbarRemove(bar.handle).catch(() => {});
      if (bar.alive()) bar.win.destroy();
      bars.delete(bar.id);
    }
  }
  for (const d of want) {
    let bar = bars.get(d.id);
    if (!bar) { bar = new Bar(d); bars.set(d.id, bar); createBarWindow(bar); }
    else bar.display = d;
  }
  allBars().forEach((b) => sendLayout(b));
}

function sendSettings() {
  const s = settings.data;
  const payload = {
    accent: s.accent, barColor: s.barColor, barOpacity: s.barOpacity, textColor: s.textColor, radius: s.radius,
    showStats: s.showStats, paletteShortcut: s.paletteShortcut, version: VERSION, native: win.available,
    iconSize: s.iconSize, magnify: s.magnify, showPreviews: s.showPreviews, hideMode: s.hideMode, middleClick: s.middleClick,
    scrollVolume: s.scrollVolume, position: pos(),
    launcherOpens: s.launcherOpens, clockOpens: s.clockOpens, bellOpens: s.bellOpens, showStatus: s.showStatus,
    showWeather: s.showWeather, weatherUnits: s.weatherUnits, desktopSwitcher: s.desktopSwitcher,
  };
  for (const w of [...allBars().map((b) => b.win), palette, settingsWin]) if (w && !w.isDestroyed()) w.webContents.send('settings', payload);
}

// ---------- Windows taskbar, reserved strips ----------
function flagWrite() { try { fs.writeFileSync(flagFile(), 'Nocturne turned on taskbar auto-hide; Restore Windows taskbar.cmd turns it off again.'); } catch (e) { /* ignore */ } }
function flagClear() { try { fs.rmSync(flagFile(), { force: true }); } catch (e) { /* ignore */ } }

async function setAutoHideByUs(on) {
  if (on && !autoHideSetByUs && !origAutoHide) { flagWrite(); await win.setAutoHide(true); autoHideSetByUs = true; log('step: taskbar auto-hide on'); }
  else if (!on && autoHideSetByUs) { await win.setAutoHide(false); autoHideSetByUs = false; flagClear(); log('step: taskbar auto-hide off'); }
}

function giveUpOnExplorer(e) {
  if (simpleMode) return;
  simpleMode = true;
  log('Explorer app bar calls failed, using simple mode:', e && e.message ? e.message : e);
}

async function applyShell() {
  if (!win.available || !shellReady || !allBars().some((b) => b.confirmed)) { allBars().forEach(placeBar); return; }
  if (applying) { applyAgain = true; return; }
  applying = true;
  try {
    const s = settings.data;
    const hide = s.hideWindowsTaskbar && !taskbarShownByUser;
    const reserve = s.reserveSpace && (s.hideMode || 'never') === 'never';
    const p = pos();
    if (!simpleMode) {
      try {
        await setAutoHideByUs(hide);
        if (lastPosition && lastPosition !== p) {              // moved to another edge: start the strips afresh
          for (const bar of allBars()) { await win.appbarRemove(bar.handle); bar.rc = null; }
        }
        lastPosition = p;
        for (const bar of allBars()) {
          if (!bar.confirmed) continue;
          if (reserve) {
            const k = bar.display.scaleFactor || 1;
            bar.rc = await win.appbarSet(bar.handle, ltrb(physBounds(bar.display)), Math.round(THICK * k), p);
            logOnce('strip' + bar.id + JSON.stringify(bar.rc), 'step: app bar strip', bar.id, p, JSON.stringify(bar.rc));
          } else { await win.appbarRemove(bar.handle); bar.rc = null; }
        }
      } catch (e) { giveUpOnExplorer(e); }
    }
    if (simpleMode) allBars().forEach((b) => { b.rc = null; });
    if (hide) win.hideTaskbarIfVisible(s.allMonitors || s.hideOnAllMonitors); else win.showTaskbar();
    allBars().forEach(placeBar);
  } catch (e) {
    log('applyShell', e);
  } finally {
    applying = false;
    if (applyAgain) { applyAgain = false; setTimeout(applyShell, 50); }
  }
}

function maintainShell() {
  if (!win.available) return;
  const s = settings.data;
  if (allBars().some((b) => b.confirmed) && s.hideWindowsTaskbar && !taskbarShownByUser) win.hideTaskbarIfVisible(s.allMonitors || s.hideOnAllMonitors);
  allBars().forEach((b) => { if (!b.fsHidden) placeBar(b); });
  try { tray.keepOnTop(); } catch (e) { logOnce('trayTop', 'tray keepOnTop', e); }
}

// Quick, synchronous fallback (crash or forced exit)
function restoreShell() {
  try { tray.stop(); } catch (e) { /* ignore */ }
  if (!win.available) return;
  try { win.showTaskbar(); } catch (e) { /* ignore */ }
}

// Proper tidy-up on a normal quit, off the main thread with a time limit
async function cleanupShell() {
  try { radios.stop(); notifs.cleanup(); } catch (e) { /* ignore */ }
  try { media.stop(); } catch (e) { /* ignore */ }
  try { mixer.stop(); } catch (e) { /* ignore */ }
  try { tray.stop(); } catch (e) { log('cleanup tray', e); }
  if (!win.available) return;
  const steps = (async () => {
    for (const bar of allBars()) { try { await win.appbarRemove(bar.handle); } catch (e) { log('cleanup appbar', e.message); } }
    try { if (autoHideSetByUs) { await win.setAutoHide(false); autoHideSetByUs = false; flagClear(); } } catch (e) { log('cleanup auto-hide', e.message); }
  })();
  await Promise.race([steps, new Promise((r) => setTimeout(r, 3000))]);
  win.showTaskbar();
}

// ---------- Dock state ----------
const norm = (p) => (p || '').toLowerCase();
function prettyName(p) {
  const base = path.basename(p || '').replace(/\.(exe|lnk|url)$/i, '');
  const known = { explorer: 'File Explorer', msedge: 'Edge', chrome: 'Chrome', notepad: 'Notepad', firefox: 'Firefox', code: 'VS Code' };
  return known[base.toLowerCase()] || base.charAt(0).toUpperCase() + base.slice(1);
}
function loadIcon(p) {
  if (!p || icons.has(p)) return;
  icons.set(p, '');
  app.getFileIcon(p, { size: 'large' }).then((img) => icons.set(p, img.isEmpty() ? '' : img.toDataURL())).catch(() => icons.set(p, ''));
}

function windowsFor(bar, windows) {
  const multi = allBars().length > 1;
  if (!multi || settings.data.otherMonitorApps === 'all') return windows;
  const mine = ltrb(physBounds(bar.display));
  return windows.filter((w) => (w.monitor ? sameRect(w.monitor, mine) : bar.primary));
}

function buildDockFor(bar, windows, fg) {
  const items = [];
  const byExe = new Map();
  const showPinned = bar.primary || settings.data.otherMonitorApps === 'all';
  if (showPinned) for (const p of settings.data.pinned) {
    const it = { key: 'pin:' + norm(p), name: prettyName(p), path: p, pinned: true, windows: [] };
    items.push(it); byExe.set(norm(p), it);
  }
  for (const w of windowsFor(bar, windows)) {
    const isFrameHost = /applicationframehost\.exe$/i.test(w.exe);
    const k = isFrameHost || !w.exe ? null : norm(w.exe);
    let it = k ? byExe.get(k) : null;
    if (!it) {
      it = { key: k ? 'run:' + k : 'hwnd:' + w.hwnd, name: isFrameHost ? w.title : prettyName(w.exe), path: isFrameHost ? '' : w.exe, pinned: false, windows: [] };
      items.push(it); if (k) byExe.set(k, it);
    }
    it.windows.push({ hwnd: w.hwnd, title: w.title, minimized: w.minimized });
  }
  for (const it of items) {
    loadIcon(it.path);
    it.running = it.windows.length > 0;
    it.active = it.windows.some((w) => w.hwnd === fg);
    const activeWin = it.windows.find((w) => w.hwnd === fg);
    it.title = activeWin ? activeWin.title : '';
    it.flashing = it.windows.some((w) => flashing.has(w.hwnd) && w.hwnd !== fg);
  }
  return items;
}

function tick() {
  if (!allBars().length) return;
  try {
    const windows = win.listWindows(process.pid);
    const fg = win.foreground();
    if (fg) flashing.delete(fg);
    const full = settings.data.autoHideFullscreen ? win.isFullscreenForeground(process.pid) : null;
    for (const bar of allBars()) {
      bar.items = buildDockFor(bar, windows, fg);
      const isFull = !!full && (full.monitor ? sameRect(full.monitor, ltrb(physBounds(bar.display))) : bar.primary);
      if (isFull !== bar.fsHidden) {
        bar.fsHidden = isFull;
        log(isFull ? 'full-screen app, hiding bar' : 'full-screen ended', bar.id, isFull ? JSON.stringify({ title: full.title, exe: full.exe }) : '');
        if (isFull) bar.win.hide(); else { bar.win.showInactive(); bar.win.setAlwaysOnTop(true, 'pop-up-menu'); placeBar(bar); }
      }
      const state = { items: bar.items.map(({ key, name, path: p, pinned, running, active, title, windows: ws, flashing: fl }) => ({ key, name, path: p, pinned, running, active, title, flashing: fl, count: ws.length })) };
      const json = JSON.stringify(state);
      if (json !== bar.lastJson) { bar.lastJson = json; bar.send('dock', state); }
      const newIcons = {};
      for (const [p, url] of icons) if (url && !bar.sentIcons.has(p)) { newIcons[p] = url; bar.sentIcons.add(p); }
      if (Object.keys(newIcons).length) bar.send('icons', newIcons);
    }
    if (fg !== lastForeground) { lastForeground = fg; allBars().forEach((b) => b.send('foreground-changed')); }
  } catch (e) { logOnce('tick', 'tick', e); }
}

// ---------- Stats ----------
let prevCpu = null;
function statsTick() {
  let idle = 0, total = 0;
  for (const c of os.cpus()) { for (const k in c.times) total += c.times[k]; idle += c.times.idle; }
  let cpu = 0;
  if (prevCpu) { const dt = total - prevCpu.total; cpu = dt > 0 ? Math.round(100 * (1 - (idle - prevCpu.idle) / dt)) : 0; }
  prevCpu = { idle, total };
  const ram = Math.round(100 * (1 - os.freemem() / os.totalmem()));
  allBars().forEach((b) => b.send('stats', { cpu, ram }));
}

// ---------- Dock actions ----------
const findItem = (bar, key) => (bar ? bar.items.find((i) => i.key === key) : null);
function launch(p) { if (p) shell.openPath(p).then((err) => { if (err) log('launch failed', p, err); }); }

function dockClick(bar, key) {
  const it = findItem(bar, key);
  if (!it) return;
  if (!it.running) return launch(it.path);
  const idx = it.windows.findIndex((w) => w.hwnd === lastForeground);
  if (idx === -1) return win.activate(it.windows[0].hwnd);
  if (it.windows.length === 1) return win.minimize(lastForeground);
  win.activate(it.windows[(idx + 1) % it.windows.length].hwnd);
}
function dockMiddle(bar, key) {
  const it = findItem(bar, key);
  if (!it) return;
  if (settings.data.middleClick === 'close' && it.running) win.close((it.windows.find((x) => x.hwnd === lastForeground) || it.windows[0]).hwnd);
  else launch(it.path);
}
function dockWheel(bar, key, dir) {
  const it = findItem(bar, key);
  if (!it || !it.running) return;
  const idx = it.windows.findIndex((w) => w.hwnd === lastForeground);
  win.activate(it.windows[idx === -1 ? 0 : (idx + (dir > 0 ? 1 : -1) + it.windows.length) % it.windows.length].hwnd);
}
function togglePin(it) {
  const list = settings.data.pinned.slice();
  const i = list.findIndex((p) => norm(p) === norm(it.path));
  if (i >= 0) list.splice(i, 1); else if (it.path) list.push(it.path);
  settings.set('pinned', list);
  allBars().forEach((b) => { b.lastJson = ''; });
}
function dockReorder(bar, pinnedKeys) {
  const byKey = new Map((bar ? bar.items : []).map((i) => [i.key, i]));
  const paths = pinnedKeys.map((k) => byKey.get(k)).filter((it) => it && it.path).map((it) => it.path);
  const seen = new Set();
  settings.set('pinned', paths.filter((p) => { const n = norm(p); if (seen.has(n)) return false; seen.add(n); return true; }));
  allBars().forEach((b) => { b.lastJson = ''; });
  tick();
}
const truncate = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
function dockMenu(bar, key) {
  const it = findItem(bar, key);
  if (!it) { bar.busy = false; return; }
  const tpl = [];
  for (const w of it.windows) tpl.push({ label: (w.minimized ? '◦ ' : '') + truncate(w.title, 60), click: () => win.activate(w.hwnd) });
  if (it.windows.length) tpl.push({ type: 'separator' });
  if (it.path) tpl.push({ label: it.running ? 'Open new window' : 'Open', click: () => launch(it.path) });
  if (it.path) tpl.push({ label: it.pinned ? 'Unpin from dock' : 'Pin to dock', click: () => togglePin(it) });
  if (it.windows.length) tpl.push({ label: it.windows.length > 1 ? 'Close all windows' : 'Close window', click: () => it.windows.forEach((w) => win.close(w.hwnd)) });
  Menu.buildFromTemplate(tpl).popup({ window: bar.win, callback: () => { bar.busy = false; } });
}

let previewCache = { at: 0, map: new Map() };
async function previewsFor(bar, key) {
  const it = findItem(bar, key);
  if (!it || !it.running) return [];
  if (Date.now() - previewCache.at > 1500) {
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 360, height: 220 }, fetchWindowIcons: false });
    const map = new Map();
    for (const src of sources) { const m = /^window:(\d+):/.exec(src.id); if (m) map.set(m[1], src.thumbnail.isEmpty() ? '' : src.thumbnail.toDataURL()); }
    previewCache = { at: Date.now(), map };
  }
  return it.windows.slice(0, 6).map((w) => ({ hwnd: w.hwnd, title: w.title, minimized: w.minimized, active: w.hwnd === lastForeground, thumb: previewCache.map.get(w.hwnd) || '' }));
}

function launcherMenu(bar) {
  const login = app.getLoginItemSettings().openAtLogin;
  Menu.buildFromTemplate([
    { label: `Nocturne ${VERSION}`, enabled: false },
    { type: 'separator' },
    { label: 'Command palette', accelerator: settings.data.paletteShortcut, click: showPalette },
    { label: 'Settings…', click: openSettings },
    { type: 'separator' },
    { label: 'Show Windows taskbar for now', type: 'checkbox', checked: taskbarShownByUser, enabled: win.available, click: (m) => { taskbarShownByUser = m.checked; applyShell(); } },
    { label: 'Start with Windows', type: 'checkbox', checked: login, click: (m) => app.setLoginItemSettings({ openAtLogin: m.checked }) },
    { type: 'separator' },
    { label: 'Open settings file', click: () => shell.openPath(settings.file) },
    { label: 'Open log file', click: () => logFile && shell.openPath(logFile) },
    { type: 'separator' },
    { label: 'Restart Nocturne', click: () => { app.relaunch(); app.quit(); } },
    { label: 'Quit Nocturne (restores Windows taskbar)', click: () => app.quit() },
  ]).popup({ window: bar ? bar.win : undefined, callback: () => { if (bar) bar.busy = false; } });
}

// ---------- Hide modes (per bar) ----------
function tuckTick() {
  const mode = settings.data.hideMode || 'never';
  const c = screen.getCursorScreenPoint();
  const p = pos();
  const fgRect = mode === 'overlap' && win.available ? win.foregroundRect(process.pid) : null;
  const fgDip = fgRect ? toDip({ x: fgRect.left, y: fgRect.top, width: fgRect.right - fgRect.left, height: fgRect.bottom - fgRect.top }) : null;
  for (const bar of allBars()) {
    if (!bar.confirmed || bar.fsHidden) continue;
    let want = false;
    if (mode !== 'never' && !bar.busy) {
      const b = bar.display.bounds;
      const inX = c.x >= b.x && c.x < b.x + b.width, inY = c.y >= b.y && c.y < b.y + b.height;
      const reach = bar.tucked ? 3 : THICK + 8;
      const near = (p === 'bottom' && inX && c.y >= b.y + b.height - reach && c.y < b.y + b.height + 2)
        || (p === 'top' && inX && c.y <= b.y + reach && c.y >= b.y - 2)
        || (p === 'left' && inY && c.x <= b.x + reach && c.x >= b.x - 2)
        || (p === 'right' && inY && c.x >= b.x + b.width - reach && c.x < b.x + b.width + 2);
      if (near) bar.hoverSince = Date.now();
      const recentlyNear = Date.now() - bar.hoverSince < 700;
      if (mode === 'auto') want = !recentlyNear;
      else if (mode === 'overlap' && fgDip && !recentlyNear) {
        const strip = p === 'bottom' ? { x: b.x, y: b.y + b.height - THICK, width: b.width, height: THICK }
          : p === 'top' ? { x: b.x, y: b.y, width: b.width, height: THICK }
            : p === 'left' ? { x: b.x, y: b.y, width: THICK, height: b.height }
              : { x: b.x + b.width - THICK, y: b.y, width: THICK, height: b.height };
        want = fgDip.x < strip.x + strip.width && fgDip.x + fgDip.width > strip.x && fgDip.y < strip.y + strip.height && fgDip.y + fgDip.height > strip.y;
      }
    }
    if (want !== bar.tucked) {
      bar.tucked = want;
      bar.send('tucked', want);
      if (want) bar.win.setIgnoreMouseEvents(true, { forward: true });
    }
  }
}

// ---------- Apps asking for attention ----------
let hookedBar = null;
function hookShell() {
  const bar = primaryBar();
  if (!win.available || !bar || !bar.alive() || hookedBar === bar) return;
  try {
    const msg = win.registerShellHook(bar.handle);
    if (!msg) { log('shell hook not available'); return; }
    hookedBar = bar;
    bar.win.hookWindowMessage(msg, (wParam, lParam) => {
      try {
        const code = Number(wParam.length >= 8 ? wParam.readBigUInt64LE(0) & 0xffffn : wParam.readUInt32LE(0)) & 0xffff;
        const hwnd = String(lParam.length >= 8 ? lParam.readBigUInt64LE(0) : BigInt(lParam.readUInt32LE(0)));
        if (code === 0x8006 || code === 0x0006) { flashing.add(hwnd); tick(); }
        else if (code === 1 || code === 2) setTimeout(tick, 60);
      } catch (e) { /* ignore a malformed message */ }
    });
    log('step: shell hook on, message', msg);
  } catch (e) { log('shell hook', e); }
}

// ---------- Tray icons and now playing ----------
function startTray() {
  if (!tray.available || !settings.data.showTray) return;
  try {
    const ok = tray.start({
      log,
      onChange: (list) => { trayList = list; const pb = primaryBar(); if (pb) pb.send('tray', trayList); },
      toImage: (px, w, h) => nativeImage.createFromBitmap(px, { width: w, height: h }).toDataURL(),
    });
    if (!ok) log('tray icons not available');
  } catch (e) { log('tray start', e); try { tray.stop(); } catch (e2) { /* ignore */ } }
}
function stopTray() { try { tray.stop(); } catch (e) { log('tray stop', e); } trayList = []; const pb = primaryBar(); if (pb) pb.send('tray', []); }

function startMedia() {
  if (!IS_WIN || !settings.data.showMedia) return;
  media.start({ log, onChange: (m) => { mediaState = m && (m.title || m.artist) ? m : null; const pb = primaryBar(); if (pb) pb.send('media', mediaState); } });
}
function stopMedia() { media.stop(); mediaState = null; const pb = primaryBar(); if (pb) pb.send('media', null); }

// ---------- Auto-updates ----------
function sendUpdate(s) {
  updateState = s;
  allBars().forEach((b) => b.send('update', s));
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('update', s);
}
async function checkForUpdates(manual) {
  if (!updater) return updateState;
  if (!manual && !settings.data.autoUpdate) return updateState;
  return updater.check(settings.data.updateRepo);
}

// ---------- Volume mixer ----------
async function mixerList() {
  if (!mixer.available) return null;
  const r = await mixer.list();
  if (!r || !Array.isArray(r.apps)) return r && r.error ? { error: r.error } : null;
  for (const a of r.apps) { if (a.path) { loadIcon(a.path); a.icon = icons.get(a.path) || ''; } }
  return r;
}

// ---------- Workspace profiles ----------
const profileList = () => (settings.data.profiles || []).map((p) => ({ id: p.id, name: p.name, count: (p.apps || []).length, minimizeOthers: !!p.minimizeOthers, theme: p.theme || '', apps: (p.apps || []).map((a) => ({ path: a.path, name: prettyName(a.path) })) }));
function sendProfiles() {
  const list = profileList();
  allBars().forEach((b) => b.send('profiles', list));
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('profiles', list);
}
function saveProfiles(list) { settings.set('profiles', list); sendProfiles(); }
function runningApps() {
  const seen = new Map();
  for (const bar of allBars()) for (const it of bar.items) {
    if (!it.running || !it.path || /applicationframehost\.exe$/i.test(it.path) || seen.has(norm(it.path))) continue;
    seen.set(norm(it.path), { path: it.path, placement: win.getPlacement(it.windows[0].hwnd) });
  }
  return [...seen.values()];
}
function saveCurrentAsProfile(name) {
  const apps = runningApps();
  if (!apps.length) return { error: 'Open the apps you want in this profile first.' };
  const list = (settings.data.profiles || []).slice();
  const clean = String(name || '').trim().slice(0, 30) || `Profile ${list.length + 1}`;
  list.push({ id: crypto.randomBytes(6).toString('hex'), name: clean, apps, minimizeOthers: false, theme: '' });
  saveProfiles(list);
  return { name: clean, count: apps.length };
}
function findAppWindows(path_) {
  const n = norm(path_);
  return win.listWindows(process.pid).filter((w) => norm(w.exe) === n);
}
async function activateProfile(id) {
  const p = (settings.data.profiles || []).find((x) => x.id === id);
  if (!p) return;
  log('profile', p.name);
  if (p.theme) { const t = listThemes().find((x) => x.name === p.theme); if (t) applyTheme(t); }
  const wanted = new Set((p.apps || []).map((a) => norm(a.path)));
  if (p.minimizeOthers) for (const w of win.listWindows(process.pid)) if (!wanted.has(norm(w.exe)) && !w.minimized) win.minimize(w.hwnd);
  const pending = [];
  for (const a of p.apps || []) {
    const open = findAppWindows(a.path);
    if (open.length) { if (a.placement) win.setPlacement(open[0].hwnd, a.placement); win.restore(open[0].hwnd); }
    else { launch(a.path); pending.push(a); }
  }
  // Put newly opened apps where they were when the profile was saved
  const until = Date.now() + 15000;
  while (pending.length && Date.now() < until) {
    await new Promise((r) => setTimeout(r, 500));
    for (let i = pending.length - 1; i >= 0; i--) {
      const open = findAppWindows(pending[i].path);
      if (open.length) { if (pending[i].placement) win.setPlacement(open[0].hwnd, pending[i].placement); pending.splice(i, 1); }
    }
  }
}

// ---------- Clipboard history ----------
let lastClipSeq = -1, lastClipText = null, ignoreClipSeq = -1, clipBusy = false;
async function clipTick() {
  if (!clips || !settings.data.clipboardHistory || clipBusy) return;
  clipBusy = true;
  try {
    if (win.available) {
      const seq = win.clipboardSeq();
      if (seq === lastClipSeq) return;
      lastClipSeq = seq;
      if (seq === ignoreClipSeq) return;
    }
    if (await isPrivate(clipboard)) return;
    let changed = false;
    const text = String((await clipboard.readText()) || '');
    if (text.trim()) {
      if (!win.available && text === lastClipText) return;
      lastClipText = text;
      changed = clips.add({ kind: 'text', text });
    } else {
      const items = await clipboard.read();
      const item = items.find((it) => (it.types || []).includes('image/png'));
      if (item) {
        const buf = Buffer.from(await (await item.getType('image/png')).arrayBuffer());
        const key = crypto.createHash('sha1').update(buf).digest('hex');
        if (key !== lastClipText) {
          lastClipText = key;
          const img = nativeImage.createFromBuffer(buf);
          const sz = img.getSize();
          const thumb = sz.width > 360 ? img.resize({ width: 360 }) : img;
          changed = clips.add({ kind: 'image', image: thumb.toDataURL(), key, w: sz.width, h: sz.height });
          const top = clips.items[0];
          if (changed && top && top.kind === 'image') top.png = buf;     // full picture for pasting (memory only)
        }
      }
    }
    if (changed) sendClips();
  } catch (e) { logOnce('clip', 'clipboard', e); } finally { clipBusy = false; }
}
function sendClips() { const pb = primaryBar(); if (pb) pb.send('clips', clips ? clips.view() : []); }
async function pasteClip(id) {
  const it = clips && clips.get(id);
  if (!it) return;
  try {
    if (it.kind === 'text') await clipboard.writeText(it.text);
    else {
      const png = it.png || nativeImage.createFromDataURL(it.image).toPNG();
      await clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]);
    }
  } catch (e) { log('paste', e); return; }
  ignoreClipSeq = win.available ? win.clipboardSeq() : -1;
  const i = clips.items.indexOf(it);
  if (i > 0) { clips.items.splice(i, 1); clips.items.unshift(it); }
  sendClips();
  setTimeout(() => win.tapKeys([0x11, 0x56]), 90);   // Ctrl+V into the app you were using
}


// ---------- System status: network, battery, Bluetooth ----------
let statusState = { net: null, power: null, radios: null }, statusBusy = false, radiosStarted = false;
const primarySend = (ch, data) => { const pb = primaryBar(); if (pb) pb.send(ch, data); };
async function statusTick() {
  if (statusBusy || settings.data.showStatus === false) return;
  statusBusy = true;
  try {
    const [net, rad] = await Promise.all([
      network.status().catch(() => null),
      radiosStarted ? radios.state().catch(() => null) : Promise.resolve(statusState.radios),
    ]);
    statusState = { net, power: win.powerStatus(), radios: rad || statusState.radios };
    primarySend('status', statusState);
  } catch (e) { logOnce('status', 'status', e); } finally { statusBusy = false; }
}
function startRadios() { if (radiosStarted || !radios.available) return; radiosStarted = true; radios.start({ log }); }

// ---------- Notifications (read from Windows' notification history) ----------
let notifSent = '';
function notifTick(force) {
  if (settings.data.bellOpens === 'windows') { if (notifSent !== 'off') { notifSent = 'off'; primarySend('notifs', { mode: 'windows', items: [] }); } return; }
  const list = notifs.read();
  if (list === null) { if (notifSent !== 'na' || force) { notifSent = 'na'; primarySend('notifs', { mode: 'unavailable', items: [] }); } return; }
  const gone = new Set(settings.data.notifDismissed || []);
  const after = settings.data.notifClearedAt || 0;
  const items = list.filter((n) => !gone.has(n.id) && n.time > after).slice(0, 40);
  const json = JSON.stringify(items);
  if (json !== notifSent || force) { notifSent = json; primarySend('notifs', { mode: 'nocturne', items }); }
}
function notifDismiss(id) {
  if (typeof id !== 'string' || id.length > 40) return;
  const list = (settings.data.notifDismissed || []).concat(id).slice(-300);
  settings.set('notifDismissed', list); notifTick(true);
}
function notifClearAll() {
  const list = notifs.read() || [];
  const newest = list.reduce((m, n) => Math.max(m, n.time), 0);
  settings.set('notifClearedAt', Math.max(newest, settings.data.notifClearedAt || 0)); settings.set('notifDismissed', []);
  notifTick(true);
}

// ---------- Weather ----------
let weatherState = null, weatherTimer = null;
async function weatherTick() {
  const s = settings.data, place = s.weatherPlace;
  clearTimeout(weatherTimer);
  weatherTimer = setTimeout(weatherTick, 30 * 60 * 1000);
  if (!s.showWeather) { weatherState = null; allBars().forEach((b) => b.send('weather', null)); return; }
  if (!place) { weatherState = { place: null }; primarySend('weather', weatherState); return; }
  try {
    const data = await weather.forecast(net, place.lat, place.lon, s.weatherUnits);
    weatherState = { place, data };
  } catch (e) {
    logOnce('weather', 'weather', e.message || e);
    weatherState = { place, data: weatherState && weatherState.data, error: true };
    clearTimeout(weatherTimer); weatherTimer = setTimeout(weatherTick, 5 * 60 * 1000);
  }
  primarySend('weather', weatherState);
}
const validPlace = (v) => v === null || (v && typeof v === 'object' && typeof v.name === 'string' && v.name.length <= 60
  && (v.detail === undefined || (typeof v.detail === 'string' && v.detail.length <= 80)) && weather.validCoord(v.lat, v.lon));

// ---------- Calendar (iCal link) ----------
let eventsState = [], eventsTimer = null;
async function eventsTick() {
  clearTimeout(eventsTimer);
  eventsTimer = setTimeout(eventsTick, 15 * 60 * 1000);
  const url = settings.data.icalUrl;
  if (!url) { eventsState = []; primarySend('events', { linked: false, items: [] }); return; }
  try {
    const res = await net.fetch(url.replace(/^webcal:/i, 'https:'), { headers: { 'User-Agent': 'Nocturne taskbar' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const text = await res.text();
    if (text.length > 8 * 1024 * 1024 || !/BEGIN:VCALENDAR/.test(text)) throw new Error('not a calendar');
    eventsState = ical.upcoming(text, new Date(Date.now() - 12 * 3600 * 1000), 60);
    primarySend('events', { linked: true, items: eventsState });
  } catch (e) {
    logOnce('ical', 'calendar', e.message || e);
    primarySend('events', { linked: true, error: true, items: eventsState });
  }
}

// ---------- Virtual desktops ----------
let desktopJson = '';
function desktopTick() {
  if (settings.data.desktopSwitcher === 'off') { if (desktopJson !== 'off') { desktopJson = 'off'; allBars().forEach((b) => b.send('desktops', null)); } return; }
  const d = desktops.read(win);
  const json = JSON.stringify(d);
  if (json !== desktopJson) { desktopJson = json; allBars().forEach((b) => b.send('desktops', d)); }
}
function desktopSwitch(index) {
  const d = desktops.read(win);
  if (!d || !Number.isInteger(index) || index < 0 || index >= d.desktops.length) return;
  const diff = index - d.current;
  const key = diff > 0 ? VK.RIGHT : VK.LEFT;
  for (let i = 0; i < Math.abs(diff); i++) setTimeout(() => win.tapKeys([VK.CTRL, VK.WIN, key]), i * 160);
  setTimeout(desktopTick, Math.abs(diff) * 160 + 250);
}

// ---------- Folder stacks ----------
const stackList = () => (settings.data.stacks || []).filter((p) => typeof p === 'string').map((p) => ({ path: p, name: path.basename(p) || p }));
function sendStacks() { allBars().forEach((b) => b.send('stacks', stackList())); }
async function stackFiles(dir) {
  if (!(settings.data.stacks || []).includes(dir)) return null;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return { error: true, files: [] }; }
  const files = [];
  for (const e of entries) {
    if (e.name.startsWith('.') || /^desktop\.ini$/i.test(e.name) || /\.(crdownload|part|tmp)$/i.test(e.name)) continue;
    const full = path.join(dir, e.name);
    try { const st = fs.statSync(full); files.push({ path: full, name: e.name, dir: st.isDirectory(), mtime: st.mtimeMs, size: st.size }); } catch (err) { /* skip */ }
  }
  files.sort((a, b) => b.mtime - a.mtime);
  const top = files.slice(0, 24);
  await Promise.all(top.map(async (f) => {
    try {
      let img = null;
      if (!f.dir && /\.(png|jpe?g|gif|webp|bmp)$/i.test(f.name) && f.size < 40 * 1024 * 1024 && nativeImage.createThumbnailFromPath) {
        img = await nativeImage.createThumbnailFromPath(f.path, { width: 96, height: 96 }).catch(() => null);
      }
      if (!img || img.isEmpty()) img = await app.getFileIcon(f.path, { size: 'large' });
      f.icon = img && !img.isEmpty() ? img.toDataURL() : '';
    } catch (e) { f.icon = ''; }
  }));
  return { files: top, total: files.length };
}
const inStack = (p) => typeof p === 'string' && (settings.data.stacks || []).some((d) => path.dirname(p) === d);

// ---------- Start panel ----------
function recentFiles() {
  if (!IS_WIN) return [];
  const dir = path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Recent');
  let links = [];
  try { links = fs.readdirSync(dir).filter((f) => /\.lnk$/i.test(f)).map((f) => { const full = path.join(dir, f); try { return { full, t: fs.statSync(full).mtimeMs }; } catch (e) { return null; } }).filter(Boolean); } catch (e) { return []; }
  links.sort((a, b) => b.t - a.t);
  const out = [], seen = new Set();
  for (const l of links.slice(0, 60)) {
    if (out.length >= 9) break;
    try {
      const target = shell.readShortcutLink(l.full).target;
      if (!target || seen.has(target.toLowerCase())) continue;
      const st = fs.statSync(target);
      if (!st.isFile()) continue;
      seen.add(target.toLowerCase());
      out.push({ path: target, name: path.basename(target), time: l.t });
    } catch (e) { /* missing or not a file */ }
  }
  return out;
}
let lastRecent = [];
function startData() {
  if (Date.now() - appIndexAt > 5 * 60 * 1000) scanStartMenu();
  const byPath = new Map(appIndex.map((a) => [a.path, a]));
  const SUGGEST = /^(File Explorer|Microsoft Edge|Google Chrome|Firefox|Settings|Spotify|Discord|Steam|Notepad|Calculator|Photos|Paint|Terminal|Windows Terminal|Snipping Tool|Visual Studio Code|Claude)$/i;
  const pinnedPaths = Array.isArray(settings.data.startPinned) ? settings.data.startPinned : appIndex.filter((a) => SUGGEST.test(a.title)).slice(0, 18).map((a) => a.path);
  const pinned = pinnedPaths.map((p) => byPath.get(p) || (fs.existsSync(p) ? { title: prettyName(p), path: p } : null)).filter(Boolean).map((a) => ({ title: a.title, path: a.path }));
  lastRecent = recentFiles();
  let user = '';
  try { user = os.userInfo().username; } catch (e) { /* ignore */ }
  return {
    pinned, user,
    apps: appIndex.map((a) => ({ title: a.title, path: a.path })).sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })),
    recent: lastRecent.map((r) => ({ name: r.name, path: r.path, time: r.time })),
  };
}
const knownStartPath = (p) => typeof p === 'string' && (appIndex.some((a) => a.path === p) || (Array.isArray(settings.data.startPinned) && settings.data.startPinned.includes(p)) || lastRecent.some((r) => r.path === p));
function startPinToggle(p) {
  if (!knownStartPath(p)) return;
  const list = Array.isArray(settings.data.startPinned) ? settings.data.startPinned : startData().pinned.map((a) => a.path);
  settings.set('startPinned', list.includes(p) ? list.filter((x) => x !== p) : list.concat(p).slice(0, 36));
}
function startAppMenu(bar, p) {
  if (!knownStartPath(p)) return;
  const pinnedStart = startData().pinned.some((a) => a.path === p);
  let target = p;
  try { if (/\.lnk$/i.test(p)) target = shell.readShortcutLink(p).target || p; } catch (e) { /* keep the shortcut */ }
  const onDock = settings.data.pinned.some((x) => norm(x) === norm(target));
  Menu.buildFromTemplate([
    { label: 'Open', click: () => launch(p) },
    { label: pinnedStart ? 'Unpin from Start' : 'Pin to Start', click: () => { startPinToggle(p); primarySend('start-refresh'); bar.send('start-refresh'); } },
    { label: onDock ? 'Unpin from dock' : 'Pin to dock', enabled: /\.exe$/i.test(target), click: () => {
      settings.set('pinned', onDock ? settings.data.pinned.filter((x) => norm(x) !== norm(target)) : settings.data.pinned.concat(target));
      allBars().forEach((b) => { b.lastJson = ''; });
    } },
    { label: 'Open file location', click: () => shell.showItemInFolder(target) },
  ]).popup({ window: bar.win, callback: () => { bar.busy = false; } });
}
async function powerAction(action) {
  const { spawn } = require('child_process');
  const ask = async (verb) => (await dialog.showMessageBox({ type: 'question', buttons: [verb, 'Cancel'], defaultId: 1, cancelId: 1, title: 'Nocturne', message: `${verb} now?`, detail: 'Unsaved work in open apps may be lost.' })).response === 0;
  if (action === 'lock') win.lock();
  else if (action === 'sleep') spawn('powershell.exe', ['-NoProfile', '-Command', 'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::SetSuspendState([System.Windows.Forms.PowerState]::Suspend, $false, $false)'], { windowsHide: true, detached: true });
  else if (action === 'signout') { if (await ask('Sign out')) spawn('shutdown', ['/l'], { windowsHide: true, detached: true }); }
  else if (action === 'restart') { if (await ask('Restart')) spawn('shutdown', ['/r', '/t', '0'], { windowsHide: true, detached: true }); }
  else if (action === 'shutdown') { if (await ask('Shut down')) spawn('shutdown', ['/s', '/t', '0'], { windowsHide: true, detached: true }); }
}

// ---------- Settings window and themes ----------
function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) { settingsWin.show(); settingsWin.focus(); return; }
  settingsWin = new BrowserWindow({
    width: 540, height: 760, show: false, frame: false, resizable: false, maximizable: false, fullscreenable: false,
    backgroundColor: '#1A1A1A', title: 'Nocturne settings', icon: path.join(__dirname, 'ui', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: false },
  });
  settingsWin.loadFile(path.join(__dirname, 'ui', 'settings.html'));
  settingsWin.once('ready-to-show', () => settingsWin.show());
  settingsWin.on('closed', () => { settingsWin = null; });
}

const isHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const ALLOWED_SETTINGS = {
  accent: isHex, barColor: isHex, textColor: isHex,
  barOpacity: (v) => typeof v === 'number' && v >= 0.2 && v <= 1,
  radius: (v) => Number.isInteger(v) && v >= 0 && v <= 30,
  theme: (v) => typeof v === 'string' && v.length <= 40,
  hideWindowsTaskbar: (v) => typeof v === 'boolean', reserveSpace: (v) => typeof v === 'boolean',
  showStats: (v) => typeof v === 'boolean', autoHideFullscreen: (v) => typeof v === 'boolean',
  hardwareAcceleration: (v) => typeof v === 'boolean', magnify: (v) => typeof v === 'boolean',
  showPreviews: (v) => typeof v === 'boolean', scrollVolume: (v) => typeof v === 'boolean',
  showTray: (v) => typeof v === 'boolean', showMedia: (v) => typeof v === 'boolean', allMonitors: (v) => typeof v === 'boolean',
  hideMode: (v) => ['never', 'overlap', 'auto'].includes(v), middleClick: (v) => ['new', 'close'].includes(v),
  position: (v) => ['bottom', 'top', 'left', 'right'].includes(v), otherMonitorApps: (v) => ['screen', 'all'].includes(v),
  iconSize: (v) => Number.isInteger(v) && v >= 24 && v <= 44,
  paletteShortcut: (v) => typeof v === 'string' && v.length < 40,
  clipboardShortcut: (v) => typeof v === 'string' && v.length < 40,
  clipboardHistory: (v) => typeof v === 'boolean', autoUpdate: (v) => typeof v === 'boolean',
  updateRepo: (v) => v === '' || validRepo(v),
  launcherOpens: (v) => ['nocturne', 'windows'].includes(v), clockOpens: (v) => ['calendar', 'centre'].includes(v),
  bellOpens: (v) => ['nocturne', 'windows'].includes(v), showStatus: (v) => typeof v === 'boolean',
  showWeather: (v) => typeof v === 'boolean', weatherUnits: (v) => ['c', 'f'].includes(v), weatherPlace: validPlace,
  icalUrl: ical.validIcalUrl,
  stacks: (v) => Array.isArray(v) && v.length <= 6 && v.every((p) => typeof p === 'string' && p.length < 400 && path.isAbsolute(p)), desktopSwitcher: (v) => ['auto', 'always', 'off'].includes(v),
};
function saveSettings(partial) {
  if (!partial || typeof partial !== 'object') return;
  const before = { ...settings.data };
  let changed = false;
  for (const [k, v] of Object.entries(partial)) {
    if (ALLOWED_SETTINGS[k] && ALLOWED_SETTINGS[k](v) && settings.data[k] !== v) { settings.data[k] = v; changed = true; }
  }
  if (!changed) return;
  settings.save();
  afterSettingsChange(before);
}
function afterSettingsChange(before) {
  const s = settings.data;
  allBars().forEach((b) => { b.lastJson = ''; b.layoutJson = ''; });
  registerShortcut();
  if (before.allMonitors !== s.allMonitors) syncBars();
  if (before.showTray !== s.showTray) { if (s.showTray) startTray(); else stopTray(); }
  if (before.showMedia !== s.showMedia) { if (s.showMedia) startMedia(); else stopMedia(); }
  if (before.updateRepo !== s.updateRepo || (!before.autoUpdate && s.autoUpdate)) setTimeout(() => checkForUpdates(false), 500);
  if (before.clipboardHistory && !s.clipboardHistory && clips) { clips.clear(); sendClips(); }
  if (before.showWeather !== s.showWeather || before.weatherUnits !== s.weatherUnits || JSON.stringify(before.weatherPlace) !== JSON.stringify(s.weatherPlace)) weatherTick();
  if (before.icalUrl !== s.icalUrl) eventsTick();
  if (before.bellOpens !== s.bellOpens) { notifSent = ''; notifTick(true); }
  if (before.desktopSwitcher !== s.desktopSwitcher) { desktopJson = ''; desktopTick(); }
  if (JSON.stringify(before.stacks) !== JSON.stringify(s.stacks)) sendStacks();
  if (before.showStatus !== s.showStatus) statusTick();
  sendProfiles();
  allBars().forEach(sendLayout);
  applyShell();
  sendSettings();
}

const themesDir = () => path.join(app.getPath('userData'), 'themes');
function listThemes() {
  const out = themes.BUILT_IN.map((t) => ({ ...t, builtIn: true }));
  try {
    for (const f of fs.readdirSync(themesDir())) {
      if (!/\.(nocturne-theme|json)$/i.test(f)) continue;
      try { const t = themes.cleanTheme(JSON.parse(fs.readFileSync(path.join(themesDir(), f), 'utf8'))); if (t) out.push({ ...t, file: f }); } catch (e) { /* skip a broken file */ }
    }
  } catch (e) { /* no themes folder yet */ }
  return out;
}
function applyTheme(t) {
  const partial = { theme: t.name };
  for (const k of themes.THEME_KEYS) if (k in t) partial[k] = t[k];
  saveSettings(partial);
}

// ---------- Command palette ----------
let appIndex = [], appIndexAt = 0;
function scanStartMenu() {
  const roots = [
    path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
  ];
  const seen = new Map();
  const walk = (dir, depth) => {
    if (depth > 4) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, depth + 1);
      else if (/\.(lnk|url|exe|appref-ms)$/i.test(e.name)) {
        const name = e.name.replace(/\.(lnk|url|exe|appref-ms)$/i, '');
        if (/^(uninstall|readme|help|website|license)/i.test(name) || /uninstall/i.test(name)) continue;
        if (!seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), { type: 'app', title: name, sub: 'App', path: full });
      }
    }
  };
  roots.forEach((r) => walk(r, 0));
  appIndex = [...seen.values()];
  appIndexAt = Date.now();
}
const SETTINGS_PAGES = [
  ['Display', 'ms-settings:display'], ['Sound', 'ms-settings:sound'], ['Wi-Fi', 'ms-settings:network-wifi'],
  ['Bluetooth & devices', 'ms-settings:bluetooth'], ['Night light', 'ms-settings:nightlight'], ['Personalisation', 'ms-settings:personalization'],
  ['Background / wallpaper', 'ms-settings:personalization-background'], ['Colours / dark mode', 'ms-settings:colors'],
  ['Apps', 'ms-settings:appsfeatures'], ['Startup apps', 'ms-settings:startupapps'], ['Windows Update', 'ms-settings:windowsupdate'],
  ['Power & battery', 'ms-settings:powersleep'], ['Notifications', 'ms-settings:notifications'], ['Focus / Do not disturb', 'ms-settings:quiethours'],
  ['Storage', 'ms-settings:storagesense'], ['Mouse', 'ms-settings:mousetouchpad'], ['Keyboard / language', 'ms-settings:regionlanguage'],
  ['Default apps', 'ms-settings:defaultapps'], ['Privacy & security', 'ms-settings:privacy'], ['About this PC', 'ms-settings:about'],
].map(([title, uri]) => ({ type: 'setting', title, sub: 'Settings', uri }));
const COMMANDS = [
  ['Lock PC', 'lock'], ['Show desktop', 'desktop'], ['Task view / virtual desktops', 'taskview'], ['Notification centre', 'notifications'],
  ['Windows quick settings', 'quicksettings'], ['Show Windows taskbar for now', 'showtaskbar'], ['Hide Windows taskbar', 'hidetaskbar'],
  ['Bar at the bottom', 'pos:bottom'], ['Bar at the top', 'pos:top'], ['Bar on the left', 'pos:left'], ['Bar on the right', 'pos:right'],
  ['Clipboard history', 'clipboard'], ['Nocturne settings', 'settings'], ['Open Nocturne settings file', 'settingsfile'], ['Restart Nocturne', 'restart'], ['Quit Nocturne', 'quit'],
].map(([title, cmd]) => ({ type: 'command', title, sub: 'Command', cmd }));

function createPalette() {
  palette = new BrowserWindow({
    width: 720, height: 560, show: false, frame: false, transparent: true, resizable: false, skipTaskbar: true,
    alwaysOnTop: true, hasShadow: false, type: 'toolbar', backgroundColor: '#00000000', fullscreenable: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: false },
  });
  palette.loadFile(path.join(__dirname, 'ui', 'palette.html'));
  palette.on('blur', () => palette.hide());
}
function showPalette() {
  if (!palette || palette.isDestroyed()) return;
  if (palette.isVisible()) { palette.hide(); return; }
  if (Date.now() - appIndexAt > 5 * 60 * 1000) scanStartMenu();
  const seen = new Set();
  const windows = allBars().flatMap((b) => b.items).flatMap((it) => it.windows.map((w) => ({ type: 'window', title: w.title, sub: 'Switch to · ' + it.name, hwnd: w.hwnd, path: it.path })))
    .filter((w) => (seen.has(w.hwnd) ? false : seen.add(w.hwnd)));
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  palette.setBounds({ x: Math.round(d.x + (d.width - 720) / 2), y: Math.round(d.y + d.height * 0.16), width: 720, height: 560 });
  const profCmds = (settings.data.profiles || []).map((p) => ({ type: 'command', title: 'Profile: ' + p.name, sub: 'Workspace profile', cmd: 'profile:' + p.id }));
  palette.webContents.send('palette-data', { apps: appIndex, windows, settings: SETTINGS_PAGES, commands: [...profCmds, ...COMMANDS] });
  palette.show();
  palette.focus();
}
function runCommand(cmd) {
  if (cmd === 'lock') win.lock();
  else if (KEYS[cmd]) setTimeout(() => win.tapKeys(KEYS[cmd]), 120);
  else if (cmd === 'showtaskbar') { taskbarShownByUser = true; applyShell(); }
  else if (cmd === 'hidetaskbar') { taskbarShownByUser = false; applyShell(); }
  else if (typeof cmd === 'string' && cmd.startsWith('pos:')) saveSettings({ position: cmd.slice(4) });
  else if (typeof cmd === 'string' && cmd.startsWith('profile:')) activateProfile(cmd.slice(8));
  else if (cmd === 'clipboard') { const pb = primaryBar(); if (pb) pb.send('clip-open'); }
  else if (cmd === 'settingsfile') shell.openPath(settings.file);
  else if (cmd === 'settings') openSettings();
  else if (cmd === 'restart') { app.relaunch(); app.quit(); }
  else if (cmd === 'quit') app.quit();
}

// ---------- IPC ----------
function wire() {
  const onBar = (ch, fn) => ipcMain.on(ch, (e, ...a) => { const bar = barOf(e); if (bar) fn(bar, ...a); });
  ipcMain.on('bar-ready', (e) => {
    const bar = barOf(e);
    if (!bar) return;
    setTimeout(() => {
      if (!bar.alive()) return;
      if (!bar.win.isVisible() && !bar.fsHidden) bar.win.showInactive();
      const ok = bar.win.isVisible();
      log('bar ready', bar.id, bar.primary ? '(main)' : '', 'visible =', ok, 'bounds =', JSON.stringify(bar.win.getBounds()), 'display =', JSON.stringify(bar.display.bounds), 'scale =', bar.display.scaleFactor);
      if (ok && !bar.confirmed) { bar.confirmed = true; applyShell(); if (bar.primary) hookShell(); }
      sendLayout(bar);
      bar.send('stacks', stackList());
      bar.send('desktops', settings.data.desktopSwitcher === 'off' ? null : desktops.read(win));
      if (bar.primary) {
        bar.send('status', statusState);
        if (weatherState) bar.send('weather', weatherState);
        bar.send('events', { linked: !!settings.data.icalUrl, items: eventsState });
        notifSent = ''; notifTick(true);
      }
    }, 500);
  });
  onBar('mouse', (bar, ignore) => bar.win.setIgnoreMouseEvents(!!ignore, { forward: true }));
  onBar('dock-click', (bar, key) => dockClick(bar, key));
  onBar('dock-menu', (bar, key) => { bar.busy = true; dockMenu(bar, key); });
  onBar('dock-middle', (bar, key) => dockMiddle(bar, key));
  onBar('dock-wheel', (bar, key, dir) => dockWheel(bar, key, dir));
  onBar('dock-reorder', (bar, keys) => { if (Array.isArray(keys)) dockReorder(bar, keys.filter((k) => typeof k === 'string')); });
  onBar('busy', (bar, v) => { bar.busy = !!v; });
  onBar('launcher-menu', (bar) => { bar.busy = true; launcherMenu(bar); });
  ipcMain.handle('previews', (e, key) => previewsFor(barOf(e), key).catch((err) => { log('previews', err); return []; }));
  ipcMain.on('window-activate', (e, hwnd) => win.activate(hwnd));
  ipcMain.on('window-close', (e, hwnd) => { win.close(hwnd); previewCache.at = 0; });
  ipcMain.on('clock-wheel', (e, dir) => { if (settings.data.scrollVolume) win.tapKeys(dir > 0 ? KEYS.voldown : KEYS.volup); });
  ipcMain.on('tray-click', (e, key, kind) => {
    if (typeof key !== 'string' || !['left', 'right', 'double'].includes(kind)) return;
    const c = screen.getCursorScreenPoint();
    const pt = IS_WIN && typeof screen.dipToScreenPoint === 'function' ? screen.dipToScreenPoint(c) : c;
    try { tray.click(key, kind, pt.x, pt.y); } catch (err) { log('tray click', err); }
  });
  ipcMain.on('open-settings', () => openSettings());
  // Updates
  ipcMain.handle('update-check', () => checkForUpdates(true));
  ipcMain.handle('update-state', () => updateState);
  ipcMain.on('update-install', () => { if (updater && updater.install()) app.quit(); });
  // Mixer
  ipcMain.handle('mixer-list', () => mixerList().catch((e) => { log('mixer', e); return null; }));
  ipcMain.on('mixer-volume', (e, pid, v) => mixer.setVolume(pid, v));
  ipcMain.on('mixer-mute', (e, pid, m) => mixer.setMute(pid, !!m));
  ipcMain.on('mixer-master', (e, v) => mixer.setMaster(v));
  ipcMain.on('mixer-master-mute', (e, m) => mixer.setMasterMute(!!m));
  // Profiles
  ipcMain.handle('profiles-list', () => profileList());
  ipcMain.handle('profile-save-current', (e, name) => saveCurrentAsProfile(name));
  ipcMain.on('profile-activate', (e, id) => { if (typeof id === 'string') activateProfile(id).catch((err) => log('profile', err)); });
  ipcMain.on('profile-delete', (e, id) => saveProfiles((settings.data.profiles || []).filter((p) => p.id !== id)));
  ipcMain.on('profile-update', (e, id, partial) => {
    const list = (settings.data.profiles || []).map((p) => {
      if (p.id !== id || !partial || typeof partial !== 'object') return p;
      const q = { ...p };
      if (typeof partial.name === 'string' && partial.name.trim()) q.name = partial.name.trim().slice(0, 30);
      if (typeof partial.minimizeOthers === 'boolean') q.minimizeOthers = partial.minimizeOthers;
      if (typeof partial.theme === 'string' && partial.theme.length <= 40) q.theme = partial.theme;
      if (typeof partial.removeApp === 'string') q.apps = (q.apps || []).filter((a) => a.path !== partial.removeApp);
      if (partial.refresh === true) { const apps = runningApps(); if (apps.length) q.apps = apps; }
      return q;
    });
    saveProfiles(list);
  });
  // Clipboard
  ipcMain.on('clip-paste', (e, id) => pasteClip(id));
  ipcMain.on('clip-pin', (e, id, on) => { if (clips && clips.pin(id, on)) sendClips(); });
  ipcMain.on('clip-remove', (e, id) => { if (clips && clips.remove(id)) sendClips(); });
  ipcMain.on('clip-clear', () => { if (clips) { clips.clear(); sendClips(); } });
  ipcMain.handle('settings-get', () => ({ ...settings.data, version: VERSION, startWithWindows: app.getLoginItemSettings().openAtLogin, monitors: screen.getAllDisplays().length }));
  ipcMain.on('settings-save', (e, partial) => {
    if (partial && typeof partial.startWithWindows === 'boolean') app.setLoginItemSettings({ openAtLogin: partial.startWithWindows });
    saveSettings(partial);
  });
  ipcMain.on('settings-close', () => settingsWin && !settingsWin.isDestroyed() && settingsWin.close());
  ipcMain.handle('themes-list', () => listThemes());
  ipcMain.on('theme-apply', (e, name) => { const t = listThemes().find((x) => x.name === name); if (t) applyTheme(t); });
  ipcMain.handle('theme-import', async () => {
    const r = await dialog.showOpenDialog(settingsWin || undefined, { title: 'Import a Nocturne theme', properties: ['openFile'], filters: [{ name: 'Nocturne theme', extensions: ['nocturne-theme', 'json'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    try {
      const st = fs.statSync(r.filePaths[0]);
      if (st.size > 64 * 1024) return { error: 'That file is too big to be a theme.' };
      const t = themes.cleanTheme(JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')));
      if (!t) return { error: 'That file is not a Nocturne theme.' };
      fs.mkdirSync(themesDir(), { recursive: true });
      const safe = t.name.replace(/[^a-z0-9 _-]/gi, '').trim() || 'Imported theme';
      fs.writeFileSync(path.join(themesDir(), safe + '.nocturne-theme'), JSON.stringify({ ...t, format: 'nocturne-theme', version: 1 }, null, 2));
      applyTheme(t);
      return { name: t.name };
    } catch (err) { return { error: 'Could not read that theme file.' }; }
  });
  ipcMain.handle('theme-export', async (e, name) => {
    const nm = typeof name === 'string' && name.trim() ? name.trim().slice(0, 40) : 'My theme';
    const r = await dialog.showSaveDialog(settingsWin || undefined, { title: 'Export your theme', defaultPath: nm.replace(/[^a-z0-9 _-]/gi, '') + '.nocturne-theme', filters: [{ name: 'Nocturne theme', extensions: ['nocturne-theme'] }] });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, JSON.stringify(themes.themeFromSettings(settings.data, nm), null, 2));
    return { path: r.filePath };
  });
  ipcMain.on('launcher-click', () => win.tapKeys(KEYS.start));
  ipcMain.on('windows-start', () => win.tapKeys(KEYS.start));

  // System status
  ipcMain.handle('status-get', () => { startRadios(); return statusState; });
  ipcMain.handle('net-list', () => network.networks().catch(() => []));
  ipcMain.handle('net-connect', async (e, ssid) => {
    if (typeof ssid !== 'string' || ssid.length > 64) return false;
    const ok = await network.connect(ssid).catch(() => false);
    if (!ok) shell.openExternal('ms-availablenetworks:');
    setTimeout(statusTick, 2500);
    return ok;
  });
  ipcMain.on('net-disconnect', () => { network.disconnect().then(() => setTimeout(statusTick, 1500)); });
  ipcMain.handle('radio-set', async (e, kind, on) => { startRadios(); const r = await radios.set(kind, !!on); setTimeout(statusTick, 800); return r; });
  ipcMain.handle('bt-devices', () => { startRadios(); return radios.devices().catch(() => null); });
  ipcMain.on('open-uri', (e, uri) => { if (/^(ms-settings:[a-z0-9-]*|ms-availablenetworks:)$/i.test(uri)) shell.openExternal(uri); });
  // Notifications
  ipcMain.on('notif-dismiss', (e, id) => notifDismiss(id));
  ipcMain.on('notif-clear', () => notifClearAll());
  ipcMain.on('notif-refresh', () => notifTick(true));
  // Weather and calendar
  ipcMain.handle('weather-search', (e, q) => weather.geocode(net, q).catch((err) => { log('geocode', err.message || err); return null; }));
  ipcMain.on('weather-refresh', () => weatherTick());
  ipcMain.on('events-refresh', () => eventsTick());
  // Desktops
  ipcMain.on('desktop-switch', (e, i) => desktopSwitch(i));
  ipcMain.on('desktop-new', () => { win.tapKeys([VK.CTRL, VK.WIN, VK.D]); setTimeout(desktopTick, 400); });
  ipcMain.on('desktop-close', () => { win.tapKeys([VK.CTRL, VK.WIN, VK.F4]); setTimeout(desktopTick, 400); });
  // Folder stacks
  ipcMain.handle('stack-files', (e, dir) => stackFiles(dir));
  ipcMain.on('stack-open', (e, p) => { if (inStack(p) || (settings.data.stacks || []).includes(p)) shell.openPath(p); });
  ipcMain.on('stack-drag', (e, p, icon) => {
    if (!inStack(p)) return;
    let img = null;
    try { img = typeof icon === 'string' && icon.startsWith('data:image/') ? nativeImage.createFromDataURL(icon).resize({ width: 48 }) : null; } catch (err) { img = null; }
    try { e.sender.startDrag({ file: p, icon: img && !img.isEmpty() ? img : nativeImage.createFromPath(path.join(__dirname, 'ui', 'icon.png')).resize({ width: 32 }) }); } catch (err) { log('drag', err); }
  });
  onBar('stack-menu', (bar, dir) => {
    if (!(settings.data.stacks || []).includes(dir)) return;
    bar.busy = true;
    Menu.buildFromTemplate([
      { label: 'Open folder', click: () => shell.openPath(dir) },
      { label: 'Remove from dock', click: () => saveSettings({ stacks: settings.data.stacks.filter((d) => d !== dir) }) },
    ]).popup({ window: bar.win, callback: () => { bar.busy = false; } });
  });
  ipcMain.handle('stack-add', async () => {
    const r = await dialog.showOpenDialog({ title: 'Add a folder to the dock', properties: ['openDirectory'], defaultPath: app.getPath('downloads') });
    if (r.canceled || !r.filePaths[0]) return stackList();
    if (!(settings.data.stacks || []).includes(r.filePaths[0])) saveSettings({ stacks: (settings.data.stacks || []).concat(r.filePaths[0]).slice(0, 6) });
    return stackList();
  });
  // Start panel
  ipcMain.handle('start-data', () => startData());
  ipcMain.on('start-launch', (e, p) => { if (knownStartPath(p)) launch(p); });
  onBar('start-app-menu', (bar, p) => { bar.busy = true; startAppMenu(bar, p); });
  ipcMain.on('start-power', (e, a) => { if (['lock', 'sleep', 'signout', 'restart', 'shutdown'].includes(a)) powerAction(a).catch((err) => log('power', err)); });
  ipcMain.handle('start-user', () => { try { return os.userInfo().username; } catch (e) { return ''; } });
  ipcMain.on('palette-open', () => showPalette());
  ipcMain.on('palette-hide', () => palette && palette.hide());
  ipcMain.on('keys', (e, name) => { if (KEYS[name]) win.tapKeys(KEYS[name]); });
  ipcMain.on('command', (e, cmd) => runCommand(cmd));
  ipcMain.on('open-settings-page', (e, uri) => { if (/^ms-settings:[a-z0-9-]*$/i.test(uri)) shell.openExternal(uri); });
  ipcMain.handle('calc', (e, q) => calc(q));
  ipcMain.handle('icons', async (e, paths) => {
    const out = {};
    await Promise.all((paths || []).slice(0, 40).map(async (p) => {
      if (icons.get(p)) { out[p] = icons.get(p); return; }
      try { const img = await app.getFileIcon(p, { size: 'large' }); out[p] = img.isEmpty() ? '' : img.toDataURL(); icons.set(p, out[p]); } catch (err) { out[p] = ''; }
    }));
    return out;
  });
  ipcMain.on('palette-run', (e, item) => {
    palette.hide();
    if (!item) return;
    if (item.type === 'app') launch(item.path);
    else if (item.type === 'window') win.activate(item.hwnd);
    else if (item.type === 'setting' && /^ms-settings:[a-z0-9-]*$/i.test(item.uri)) shell.openExternal(item.uri);
    else if (item.type === 'command') runCommand(item.cmd);
    else if (item.type === 'calc') clipboard.writeText(String(item.value));
    else if (item.type === 'web' && typeof item.query === 'string') shell.openExternal('https://www.google.com/search?q=' + encodeURIComponent(item.query));
  });
}

function registerShortcut() {
  globalShortcut.unregisterAll();
  try { globalShortcut.register('Control+Alt+Shift+Q', () => { log('emergency quit'); app.quit(); }); } catch (e) { /* ignore */ }
  const acc = settings.data.paletteShortcut || 'Control+Space';
  try { if (!globalShortcut.register(acc, showPalette)) log('shortcut in use', acc); } catch (e) { log('bad shortcut', acc, e); }
  const cacc = settings.data.clipboardShortcut;
  if (settings.data.clipboardHistory && cacc) {
    try { if (!globalShortcut.register(cacc, () => { const pb = primaryBar(); if (pb) pb.send('clip-open'); })) log('shortcut in use', cacc); } catch (e) { log('bad shortcut', cacc, e); }
  }
}

// ---------- Lifecycle ----------
app.whenReady().then(async () => {
  logFile = path.join(app.getPath('userData'), 'nocturne.log');
  log('starting', VERSION, os.release(), 'monitors:', screen.getAllDisplays().length, 'position:', pos());

  wire();
  syncBars();
  setTimeout(() => {
    if (!allBars().some((b) => b.confirmed)) { log('bar never confirmed on screen; leaving the Windows taskbar visible'); restoreShell(); }
  }, 12000);
  createPalette();
  registerShortcut();
  scanStartMenu();

  // Talk to Explorer only after the bars exist, and never let a slow Explorer block start-up
  (async () => {
    if (!win.available) return;
    try {
      if (fs.existsSync(flagFile())) {
        log('step: previous run left auto-hide on, turning it off');
        await win.setAutoHide(false);
        flagClear();
      }
      win.showTaskbar();
      origAutoHide = await win.getAutoHide();
      log('step: taskbar auto-hide was', origAutoHide ? 'on' : 'off');
    } catch (e) { giveUpOnExplorer(e); }
    shellReady = true;
    await applyShell();
    // Tray after the bar has its place: the tray window takes over Explorer's tray messages
    setTimeout(startTray, 1500);
  })();
  startMedia();
  clips = new ClipHistory(path.join(app.getPath('userData'), 'clipboard-pinned.json'));
  setInterval(() => { clipTick().catch((e) => logOnce('clip', 'clipboard', e)); }, 600);
  updater = new Updater({ net, app, log, onState: sendUpdate });
  updater.cleanupOld();
  setTimeout(() => checkForUpdates(false), 45 * 1000);
  setInterval(() => checkForUpdates(false), 6 * 60 * 60 * 1000);

  setInterval(tick, 400);
  setTimeout(statusTick, 1500); setInterval(statusTick, 5000);
  setTimeout(startRadios, 20000);
  setInterval(() => { try { notifTick(false); } catch (e) { logOnce('notif', 'notifications', e); } }, 4000);
  setInterval(() => { try { desktopTick(); } catch (e) { logOnce('desk', 'desktops', e); } }, 700);
  setTimeout(weatherTick, 3000);
  setTimeout(eventsTick, 4000);
  setInterval(statsTick, 2000);
  setInterval(() => { try { tuckTick(); } catch (e) { logOnce('tuck', 'tuck', e); } }, 150);
  setInterval(() => { try { maintainShell(); } catch (e) { logOnce('maintain', 'maintain', e); } }, 1000);

  let displayTimer = null;
  const onDisplay = () => { clearTimeout(displayTimer); displayTimer = setTimeout(() => { try { syncBars(); applyShell(); } catch (e) { log('display', e); } }, 400); };
  screen.on('display-added', onDisplay);
  screen.on('display-removed', onDisplay);
  screen.on('display-metrics-changed', (e, d, changed) => { if (changed.some((c) => c !== 'workArea')) onDisplay(); });
  powerMonitor.on('shutdown', () => { restoreShell(); cleanupShell(); });

  fs.watchFile(settings.file, { interval: 1500 }, () => {
    const before = { ...settings.data };
    settings.load();
    afterSettingsChange(before);
  });
});

app.on('second-instance', () => showPalette());
app.on('window-all-closed', (e) => e.preventDefault());
let cleanedUp = false;
app.on('before-quit', (e) => {
  if (cleanedUp) return;
  e.preventDefault();
  cleanupShell().catch((err) => log('cleanup', err)).finally(() => { cleanedUp = true; app.quit(); });
});
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  try { if (hookedBar && hookedBar.handle) win.unregisterShellHook(hookedBar.handle); } catch (e) { /* ignore */ }
  restoreShell();
});
process.on('exit', restoreShell);
process.on('unhandledRejection', (e) => log('unhandled rejection', e));
process.on('uncaughtException', (e) => { log('uncaught', e); restoreShell(); app.exit(1); });
