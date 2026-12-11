// Native Windows calls for Nocturne, through koffi.
// On any other platform this module exports a harmless stub so the UI can be previewed.
'use strict';

const isWin = process.platform === 'win32';

function stub() {
  return {
    available: false,
    hideTaskbar() {}, hideTaskbarIfVisible() {}, showTaskbar() {}, isTaskbarVisible() { return false; },
    getWorkArea() { return null; }, setWorkArea() {},
    getAutoHide() { return Promise.resolve(false); }, setAutoHide() { return Promise.resolve(); }, setAutoHideSync() {},
    appbarSet() { return Promise.resolve(null); }, appbarRemove() { return Promise.resolve(); }, appbarRemoveSync() {}, isAppbarRegistered() { return false; }, explorerTrayHandle() { return null; },
    setWindowPos() {}, getWindowRect() { return null; },
    registerShellHook() { return 0; }, unregisterShellHook() {}, foregroundRect() { return null; },
    getPlacement() { return null; }, setPlacement() { return false; }, clipboardSeq() { return 0; },
    listWindows() { return []; }, foreground() { return null; },
    activate() {}, minimize() {}, restore() {}, close() {},
    isFullscreenForeground() { return false; },
    tapKeys() {}, lock() {},
    regBinary() { return null; }, regString() { return null; }, sessionId() { return null; }, powerStatus() { return null; },
  };
}

if (!isWin) { module.exports = stub(); return; }

const koffi = require('koffi');
const user32 = koffi.load('user32.dll');
const kernel32 = koffi.load('kernel32.dll');
const dwmapi = koffi.load('dwmapi.dll');
const shell32 = koffi.load('shell32.dll');
const advapi32 = koffi.load('advapi32.dll');

const HANDLE = koffi.pointer('HANDLE', koffi.opaque());
const HWND = koffi.alias('HWND', HANDLE);
koffi.alias('DWORD', 'uint32_t');
const RECT = koffi.struct('RECT', { left: 'int32_t', top: 'int32_t', right: 'int32_t', bottom: 'int32_t' });
koffi.struct('MONITORINFO', { cbSize: 'uint32_t', rcMonitor: RECT, rcWork: RECT, dwFlags: 'uint32_t' });
koffi.struct('APPBARDATA', { cbSize: 'uint32_t', hWnd: HWND, uCallbackMessage: 'uint32_t', uEdge: 'uint32_t', rc: RECT, lParam: 'intptr_t' });
koffi.struct('NocPOINT', { x: 'int32_t', y: 'int32_t' });
koffi.struct('NocWINDOWPLACEMENT', { length: 'uint32_t', flags: 'uint32_t', showCmd: 'uint32_t', ptMinPosition: 'NocPOINT', ptMaxPosition: 'NocPOINT', rcNormalPosition: RECT });
koffi.struct('NocPOWERSTATUS', { ACLineStatus: 'uint8_t', BatteryFlag: 'uint8_t', BatteryLifePercent: 'uint8_t', SystemStatusFlag: 'uint8_t', BatteryLifeTime: 'uint32_t', BatteryFullLifeTime: 'uint32_t' });
const EnumWindowsProc = koffi.proto('bool __stdcall EnumWindowsProc(HWND hwnd, intptr_t lParam)');

const FindWindowW = user32.func('HWND __stdcall FindWindowW(const char16_t *cls, const char16_t *name)');
const FindWindowExW = user32.func('HWND __stdcall FindWindowExW(HWND parent, HWND after, const char16_t *cls, const char16_t *name)');
const ShowWindow = user32.func('bool __stdcall ShowWindow(HWND hwnd, int cmd)');
const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(HWND hwnd)');
const IsWindow = user32.func('bool __stdcall IsWindow(HWND hwnd)');
const IsIconic = user32.func('bool __stdcall IsIconic(HWND hwnd)');
const GetForegroundWindow = user32.func('HWND __stdcall GetForegroundWindow()');
const SetForegroundWindow = user32.func('bool __stdcall SetForegroundWindow(HWND hwnd)');
const BringWindowToTop = user32.func('bool __stdcall BringWindowToTop(HWND hwnd)');
const GetWindowTextW = user32.func('int __stdcall GetWindowTextW(HWND hwnd, _Out_ uint8_t *buf, int max)');
const GetClassNameW = user32.func('int __stdcall GetClassNameW(HWND hwnd, _Out_ uint8_t *buf, int max)');
const GetWindowLongPtrW = user32.func('intptr_t __stdcall GetWindowLongPtrW(HWND hwnd, int index)');
const GetWindow = user32.func('HWND __stdcall GetWindow(HWND hwnd, uint32_t cmd)');
const GetWindowThreadProcessId = user32.func('DWORD __stdcall GetWindowThreadProcessId(HWND hwnd, _Out_ DWORD *pid)');
const GetWindowRect = user32.func('bool __stdcall GetWindowRect(HWND hwnd, _Out_ RECT *rect)');
const MonitorFromWindow = user32.func('HANDLE __stdcall MonitorFromWindow(HWND hwnd, uint32_t flags)');
const GetMonitorInfoW = user32.func('bool __stdcall GetMonitorInfoW(HANDLE mon, _Inout_ MONITORINFO *info)');
const EnumWindows = user32.func('bool __stdcall EnumWindows(EnumWindowsProc *cb, intptr_t lParam)');
const PostMessageW = user32.func('bool __stdcall PostMessageW(HWND hwnd, uint32_t msg, uintptr_t w, intptr_t l)');
const keybd_event = user32.func('void __stdcall keybd_event(uint8_t vk, uint8_t scan, uint32_t flags, uintptr_t extra)');
const LockWorkStation = user32.func('bool __stdcall LockWorkStation()');
const SystemParametersInfoW = user32.func('bool __stdcall SystemParametersInfoW(uint32_t action, uint32_t param, _Inout_ RECT *pv, uint32_t winIni)');
const GetShellWindow = user32.func('HWND __stdcall GetShellWindow()');
const OpenProcess = kernel32.func('HANDLE __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)');
const CloseHandle = kernel32.func('bool __stdcall CloseHandle(HANDLE h)');
const QueryFullProcessImageNameW = kernel32.func('bool __stdcall QueryFullProcessImageNameW(HANDLE h, uint32_t flags, _Out_ uint8_t *buf, _Inout_ uint32_t *size)');
const SHAppBarMessage = shell32.func('uintptr_t __stdcall SHAppBarMessage(uint32_t msg, _Inout_ APPBARDATA *data)');
const SetWindowPos = user32.func('bool __stdcall SetWindowPos(HWND hwnd, intptr_t after, int x, int y, int cx, int cy, uint32_t flags)');
const RegisterShellHookWindow = user32.func('bool __stdcall RegisterShellHookWindow(HWND hwnd)');
const DeregisterShellHookWindow = user32.func('bool __stdcall DeregisterShellHookWindow(HWND hwnd)');
const RegisterWindowMessageW = user32.func('uint32_t __stdcall RegisterWindowMessageW(const char16_t *name)');
const GetClipboardSequenceNumber = user32.func('uint32_t __stdcall GetClipboardSequenceNumber()');
const GetWindowPlacement = user32.func('bool __stdcall GetWindowPlacement(HWND hwnd, _Inout_ NocWINDOWPLACEMENT *wp)');
const SetWindowPlacement = user32.func('bool __stdcall SetWindowPlacement(HWND hwnd, const NocWINDOWPLACEMENT *wp)');
const RegGetValueW = advapi32.func('long __stdcall RegGetValueW(intptr_t hkey, const char16_t *sub, const char16_t *value, uint32_t flags, _Out_ uint32_t *type, _Out_ uint8_t *data, _Inout_ uint32_t *size)');
const GetSystemPowerStatus = kernel32.func('bool __stdcall GetSystemPowerStatus(_Out_ NocPOWERSTATUS *status)');
const ProcessIdToSessionId = kernel32.func('bool __stdcall ProcessIdToSessionId(uint32_t pid, _Out_ uint32_t *session)');
const DwmGetWindowAttribute = dwmapi.func('long __stdcall DwmGetWindowAttribute(HWND hwnd, uint32_t attr, _Out_ uint32_t *value, uint32_t size)');

const SW_HIDE = 0, SW_SHOWNA = 8, SW_MINIMIZE = 6, SW_RESTORE = 9;
const GWL_EXSTYLE = -20, WS_EX_TOOLWINDOW = 0x80, WS_EX_APPWINDOW = 0x40000, WS_EX_NOACTIVATE = 0x08000000;
const GW_OWNER = 4, DWMWA_CLOAKED = 14, MONITOR_DEFAULTTONEAREST = 2;
const SPI_GETWORKAREA = 0x30, SPI_SETWORKAREA = 0x2f, SPIF_SENDCHANGE = 0x2;
const WM_SYSCOMMAND = 0x0112, SC_RESTORE = 0xF120, WM_CLOSE = 0x10, KEYEVENTF_KEYUP = 0x2, VK_MENU = 0x12;
const SKIP_CLASSES = new Set(['Shell_TrayWnd', 'Shell_SecondaryTrayWnd', 'Progman', 'WorkerW', 'Windows.UI.Core.CoreWindow', 'XamlExplorerHostIslandWindow']);

const id = (h) => (h ? String(h) : null);
const ABM_NEW = 0, ABM_REMOVE = 1, ABM_QUERYPOS = 2, ABM_SETPOS = 3, ABM_GETSTATE = 4, ABM_SETSTATE = 10, ABE_BOTTOM = 3, ABS_AUTOHIDE = 1;
const APPBAR_SIZE = koffi.sizeof('APPBARDATA');
const fromBuf = (b) => (!Buffer.isBuffer(b) ? b : b.length >= 8 ? b.readBigUInt64LE(0) : BigInt(b.readUInt32LE(0)));
const appbars = new Set();   // handles (as strings) registered as app bars
const EDGES = { left: 0, top: 1, right: 2, bottom: 3 };
function shrinkTo(r, t, e) {
  const o = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  if (e === 3) o.top = o.bottom - t; else if (e === 1) o.bottom = o.top + t; else if (e === 0) o.right = o.left + t; else o.left = o.right - t;
  return o;
}
const blankAppbar = (hwnd) => ({ cbSize: APPBAR_SIZE, hWnd: hwnd, uCallbackMessage: 0, uEdge: 0, rc: { left: 0, top: 0, right: 0, bottom: 0 }, lParam: 0 });
function shMsg(msg, data, timeoutMs = 2500) {
  return new Promise((resolve, reject) => {
    let done = false;
    const t = setTimeout(() => { if (!done) { done = true; reject(new Error('Explorer did not answer app bar message ' + msg + ' in time')); } }, timeoutMs);
    SHAppBarMessage.async(msg, data, (err, res) => {
      if (done) return;
      done = true; clearTimeout(t);
      if (err) reject(err); else resolve({ res: Number(res), data });
    });
  });
}
const ptr = (s) => (s ? BigInt(s) : null);

function text16(fn, hwnd, max = 512) {
  const buf = Buffer.alloc(max * 2);
  const n = fn(hwnd, buf, max);
  return n > 0 ? buf.toString('utf16le', 0, n * 2) : '';
}

const exeCache = new Map();
function exePath(pid) {
  if (exeCache.has(pid)) return exeCache.get(pid);
  let path = '';
  const h = OpenProcess(0x1000, false, pid);
  if (h) {
    const buf = Buffer.alloc(1040);
    const size = [520];
    if (QueryFullProcessImageNameW(h, 0, buf, size)) path = buf.toString('utf16le', 0, size[0] * 2);
    CloseHandle(h);
  }
  exeCache.set(pid, path);
  if (exeCache.size > 500) exeCache.clear();
  return path;
}

function ownedByUs(h) { const p = [0]; GetWindowThreadProcessId(h, p); return p[0] === process.pid; }
function explorerTray() {
  let h = null;
  for (let i = 0; i < 8; i++) {
    h = FindWindowExW(null, h, 'Shell_TrayWnd', null);
    if (!h) return null;
    if (!ownedByUs(h)) return h;
  }
  return null;
}
function trayWindows() {
  const list = [];
  const main = explorerTray();
  if (main) list.push(main);
  let h = null;
  for (let i = 0; i < 8; i++) {
    h = FindWindowExW(null, h, 'Shell_SecondaryTrayWnd', null);
    if (!h) break;
    list.push(h);
  }
  return list;
}

function monitorRect(hwnd) {
  const info = { cbSize: 40, rcMonitor: {}, rcWork: {}, dwFlags: 0 };
  if (!GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), info)) return null;
  const m = info.rcMonitor;
  return { left: m.left, top: m.top, right: m.right, bottom: m.bottom, primary: !!(info.dwFlags & 1) };
}
function isCloaked(hwnd) {
  const v = [0];
  return DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, v, 4) === 0 && v[0] !== 0;
}

const HKCU = -2147483647;   // HKEY_CURRENT_USER, sign-extended as Windows does
const RRF_RT_REG_SZ = 0x02, RRF_RT_REG_BINARY = 0x08, ERROR_MORE_DATA = 234;
function regGet(sub, value, flags) {
  let size = [4096];
  let buf = Buffer.alloc(size[0]);
  let rc = RegGetValueW(HKCU, sub, value, flags, [0], buf, size);
  if (rc === ERROR_MORE_DATA && size[0] > 0 && size[0] < 1 << 20) { buf = Buffer.alloc(size[0]); rc = RegGetValueW(HKCU, sub, value, flags, [0], buf, size); }
  return rc === 0 ? buf.subarray(0, size[0]) : null;
}

function tapKeys(vks) {
  for (const vk of vks) keybd_event(vk, 0, 0, 0);
  for (const vk of [...vks].reverse()) keybd_event(vk, 0, KEYEVENTF_KEYUP, 0);
}

module.exports = {
  available: true,

  hideTaskbar(all) {
    const t = trayWindows();
    (all ? t : t.slice(0, 1)).forEach((h) => ShowWindow(h, SW_HIDE));
  },
  showTaskbar() { trayWindows().forEach((h) => ShowWindow(h, SW_SHOWNA)); },
  hideTaskbarIfVisible(all) { const t = trayWindows(); (all ? t : t.slice(0, 1)).forEach((h) => { if (IsWindowVisible(h)) ShowWindow(h, SW_HIDE); }); },
  isTaskbarVisible() { const h = explorerTray(); return !!h && IsWindowVisible(h); },
  explorerTrayHandle() { const h = explorerTray(); return h ? String(h) : null; },

  // App bar messages go through Explorer, which can be slow or stuck. Run them on a worker
  // thread with a time limit so Nocturne itself can never freeze waiting for an answer.
  getAutoHide() {
    return shMsg(ABM_GETSTATE, blankAppbar(null)).then((r) => (r.res & ABS_AUTOHIDE) !== 0);
  },
  setAutoHide(on) {
    const h = explorerTray();
    if (!h) return Promise.resolve();
    return shMsg(ABM_SETSTATE, { ...blankAppbar(h), lParam: on ? ABS_AUTOHIDE : 0 });
  },
  setAutoHideSync(on) {
    const h = explorerTray();
    if (h) SHAppBarMessage(ABM_SETSTATE, { ...blankAppbar(h), lParam: on ? ABS_AUTOHIDE : 0 });
  },
  // Register our bar as a proper app bar on the bottom edge; Windows keeps that strip free.
  // Resolves to the strip Windows actually gave us.
  // edge: 'bottom' | 'top' | 'left' | 'right'; rect: the monitor in physical pixels; thickness in pixels
  async appbarSet(handleBuf, rect, thickness, edge = 'bottom') {
    const hwnd = fromBuf(handleBuf);
    const e = EDGES[edge] ?? ABE_BOTTOM;
    const base = { ...blankAppbar(hwnd), uCallbackMessage: 0x0400 + 77, uEdge: e };
    const key = String(hwnd);
    if (!appbars.has(key)) { await shMsg(ABM_NEW, { ...base, rc: { ...rect } }); appbars.add(key); }
    const q = { ...base, rc: shrinkTo(rect, thickness, e) };
    await shMsg(ABM_QUERYPOS, q);
    q.rc = shrinkTo(q.rc, thickness, e);
    await shMsg(ABM_SETPOS, q);
    return q.rc;
  },
  appbarRemove(handleBuf) {
    const key = String(fromBuf(handleBuf));
    if (!appbars.has(key)) return Promise.resolve();
    appbars.delete(key);
    return shMsg(ABM_REMOVE, blankAppbar(fromBuf(handleBuf)));
  },
  appbarRemoveSync(handleBuf) {
    const key = String(fromBuf(handleBuf));
    if (!appbars.has(key)) return;
    appbars.delete(key);
    SHAppBarMessage(ABM_REMOVE, blankAppbar(fromBuf(handleBuf)));
  },
  isAppbarRegistered(handleBuf) { return handleBuf ? appbars.has(String(fromBuf(handleBuf))) : appbars.size > 0; },
  // Place a window exactly, in physical pixels, always on top, without activating it
  setWindowPos(handleBuf, r) { SetWindowPos(fromBuf(handleBuf), -1, r.x, r.y, r.width, r.height, 0x0010 | 0x0200); },
  getWindowRect(handleBuf) { const r = {}; return GetWindowRect(fromBuf(handleBuf), r) ? r : null; },

  getWorkArea() { const r = {}; return SystemParametersInfoW(SPI_GETWORKAREA, 0, r, 0) ? r : null; },
  setWorkArea(r) { SystemParametersInfoW(SPI_SETWORKAREA, 0, { ...r }, SPIF_SENDCHANGE); },

  // Top-level windows that would appear on a normal taskbar, front to back.
  listWindows(ownPid) {
    const out = [];
    const shell = GetShellWindow();
    EnumWindows((hwnd) => {
      try {
        if (!IsWindowVisible(hwnd) || hwnd === shell) return true;
        if (GetWindow(hwnd, GW_OWNER)) return true;
        const ex = Number(GetWindowLongPtrW(hwnd, GWL_EXSTYLE));
        if ((ex & WS_EX_TOOLWINDOW) && !(ex & WS_EX_APPWINDOW)) return true;
        if ((ex & WS_EX_NOACTIVATE) && !(ex & WS_EX_APPWINDOW)) return true;
        const cls = text16(GetClassNameW, hwnd, 256);
        if (SKIP_CLASSES.has(cls) || isCloaked(hwnd)) return true;
        const title = text16(GetWindowTextW, hwnd);
        if (!title) return true;
        const pidOut = [0];
        GetWindowThreadProcessId(hwnd, pidOut);
        if (pidOut[0] === ownPid) return true;
        out.push({ hwnd: id(hwnd), title, exe: exePath(pidOut[0]), pid: pidOut[0], minimized: IsIconic(hwnd), monitor: monitorRect(hwnd) });
      } catch (e) { /* skip a window that vanished mid-read */ }
      return true;
    }, 0);
    return out;
  },

  foreground() { return id(GetForegroundWindow()); },

  activate(h) {
    const hwnd = ptr(h);
    if (!hwnd || !IsWindow(hwnd)) return;
    if (IsIconic(hwnd)) {
      ShowWindow(hwnd, SW_RESTORE);
      if (IsIconic(hwnd)) PostMessageW(hwnd, WM_SYSCOMMAND, SC_RESTORE, 0);   // the way Windows' own taskbar asks
    }
    tapKeys([VK_MENU]); // lets a background app hand focus to another window
    SetForegroundWindow(hwnd);
    BringWindowToTop(hwnd);
  },
  minimize(h) { const hwnd = ptr(h); if (hwnd) ShowWindow(hwnd, SW_MINIMIZE); },
  restore(h) { const hwnd = ptr(h); if (hwnd) ShowWindow(hwnd, SW_RESTORE); },
  close(h) { const hwnd = ptr(h); if (hwnd) PostMessageW(hwnd, WM_CLOSE, 0, 0); },

  // True when the focused window covers its whole monitor (games, videos, presentations).
  isFullscreenForeground(ownPid) {
    const hwnd = GetForegroundWindow();
    if (!hwnd || hwnd === GetShellWindow()) return false;
    const cls = text16(GetClassNameW, hwnd, 256);
    if (SKIP_CLASSES.has(cls)) return false;
    const pidOut = [0];
    GetWindowThreadProcessId(hwnd, pidOut);
    if (pidOut[0] === ownPid) return false;
    if (!IsWindowVisible(hwnd) || isCloaked(hwnd)) return false;
    const ex = Number(GetWindowLongPtrW(hwnd, GWL_EXSTYLE));
    // Click-through overlays (game bars, recorders, screen dimmers) are not real full-screen apps
    if ((ex & 0x20) || ((ex & WS_EX_TOOLWINDOW) && !(ex & WS_EX_APPWINDOW))) return false;
    const r = {};
    if (!GetWindowRect(hwnd, r)) return false;
    const info = { cbSize: 40, rcMonitor: {}, rcWork: {}, dwFlags: 0 };
    if (!GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), info)) return false;
    const m = info.rcMonitor;
    const covers = r.left <= m.left && r.top <= m.top && r.right >= m.right && r.bottom >= m.bottom;
    return covers ? { cls, title: text16(GetWindowTextW, hwnd, 120), exe: exePath(pidOut[0]), monitor: { left: m.left, top: m.top, right: m.right, bottom: m.bottom } } : false;
  },

  // Ask Windows to tell our bar about window events (created, destroyed, flashing for attention).
  // Returns the message number those notifications arrive as, or 0 if it failed.
  registerShellHook(handleBuf) { return RegisterShellHookWindow(fromBuf(handleBuf)) ? RegisterWindowMessageW('SHELLHOOK') : 0; },
  unregisterShellHook(handleBuf) { DeregisterShellHookWindow(fromBuf(handleBuf)); },

  // Rectangle of the focused app window (physical pixels), or null for the desktop, our own windows, minimised ones
  foregroundRect(ownPid) {
    const hwnd = GetForegroundWindow();
    if (!hwnd || hwnd === GetShellWindow() || IsIconic(hwnd) || !IsWindowVisible(hwnd) || isCloaked(hwnd)) return null;
    if (SKIP_CLASSES.has(text16(GetClassNameW, hwnd, 256))) return null;
    const pidOut = [0];
    GetWindowThreadProcessId(hwnd, pidOut);
    if (pidOut[0] === ownPid) return null;
    const r = {};
    return GetWindowRect(hwnd, r) ? r : null;
  },

  // Where a window sits and whether it is maximised, to restore it later (workspace profiles)
  getPlacement(h) {
    const hwnd = ptr(h);
    if (!hwnd) return null;
    const wp = { length: koffi.sizeof('NocWINDOWPLACEMENT'), flags: 0, showCmd: 0, ptMinPosition: { x: 0, y: 0 }, ptMaxPosition: { x: 0, y: 0 }, rcNormalPosition: { left: 0, top: 0, right: 0, bottom: 0 } };
    if (!GetWindowPlacement(hwnd, wp)) return null;
    const r = wp.rcNormalPosition;
    return { maximized: wp.showCmd === 3, rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom } };
  },
  setPlacement(h, p) {
    const hwnd = ptr(h);
    if (!hwnd || !p || !p.rect) return false;
    const r = p.rect;
    if (!(r.right > r.left && r.bottom > r.top)) return false;
    const wp = { length: koffi.sizeof('NocWINDOWPLACEMENT'), flags: 0, showCmd: p.maximized ? 3 : 1, ptMinPosition: { x: -1, y: -1 }, ptMaxPosition: { x: -1, y: -1 }, rcNormalPosition: { left: r.left, top: r.top, right: r.right, bottom: r.bottom } };
    return SetWindowPlacement(hwnd, wp);
  },

  clipboardSeq() { return GetClipboardSequenceNumber(); },
  tapKeys,
  lock() { LockWorkStation(); },

  regBinary(sub, value) { try { return regGet(sub, value, RRF_RT_REG_BINARY); } catch (e) { return null; } },
  regString(sub, value) {
    try { const b = regGet(sub, value, RRF_RT_REG_SZ); return b ? b.toString('utf16le').replace(/\0+$/, '') : null; } catch (e) { return null; }
  },
  sessionId() { const s = [0]; try { return ProcessIdToSessionId(process.pid, s) ? s[0] : null; } catch (e) { return null; } },
  // { battery: false } on PCs without one
  powerStatus() {
    const st = {};
    if (!GetSystemPowerStatus(st)) return null;
    const noBattery = st.BatteryFlag === 128 || st.BatteryFlag === 255 || st.BatteryLifePercent === 255;
    return {
      battery: !noBattery, percent: noBattery ? null : st.BatteryLifePercent, pluggedIn: st.ACLineStatus === 1,
      charging: !!(st.BatteryFlag & 8), saver: st.SystemStatusFlag === 1,
      secondsLeft: st.BatteryLifeTime === 0xFFFFFFFF ? null : st.BatteryLifeTime,
    };
  },
};
