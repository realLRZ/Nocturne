'use strict';
// Notification-area ("tray") icons.
//
// Apps add tray icons with Shell_NotifyIcon, which finds the window of class "Shell_TrayWnd" and sends it
// a WM_COPYDATA message. Nocturne creates its own always-on-top "Shell_TrayWnd" so those messages reach it
// first, keeps its own list of icons, and passes every message on to Explorer's real taskbar too, so
// Explorer stays in sync and nothing is lost when Nocturne quits. Every other message that arrives
// (for example app bar requests from other docks) is passed straight to Explorer as well.
// This is the same approach used by RetroBar / ManagedShell.

const isWin = process.platform === 'win32';
const { parseTrayData, makeLong } = require('./trayparse');

if (!isWin) {
  module.exports = { available: false, start() { return false; }, stop() {}, list() { return []; }, click() {}, keepOnTop() {} };
  return;
}

const koffi = require('koffi');
const user32 = koffi.load('user32.dll');
const gdi32 = koffi.load('gdi32.dll');
const kernel32 = koffi.load('kernel32.dll');

const type = (name, make) => { try { return koffi.type(name); } catch (e) { return make(); } };
const HANDLE = type('HANDLE', () => koffi.pointer('HANDLE', koffi.opaque()));
type('HWND', () => koffi.alias('HWND', HANDLE));
const WNDPROC = koffi.proto('intptr_t __stdcall NocWndProc(HWND hwnd, uint32_t msg, uintptr_t wParam, intptr_t lParam)');
koffi.struct('NocWNDCLASSEXW', {
  cbSize: 'uint32_t', style: 'uint32_t', lpfnWndProc: koffi.pointer(WNDPROC), cbClsExtra: 'int', cbWndExtra: 'int',
  hInstance: 'HANDLE', hIcon: 'HANDLE', hCursor: 'HANDLE', hbrBackground: 'HANDLE',
  lpszMenuName: 'const char16_t *', lpszClassName: 'const char16_t *', hIconSm: 'HANDLE',
});
koffi.struct('NocICONINFO', { fIcon: 'int32_t', xHotspot: 'uint32_t', yHotspot: 'uint32_t', hbmMask: 'HANDLE', hbmColor: 'HANDLE' });
koffi.struct('NocBITMAP', { bmType: 'int32_t', bmWidth: 'int32_t', bmHeight: 'int32_t', bmWidthBytes: 'int32_t', bmPlanes: 'uint16_t', bmBitsPixel: 'uint16_t', bmBits: 'void *' });

const RegisterClassExW = user32.func('uint16_t __stdcall RegisterClassExW(const NocWNDCLASSEXW *wc)');
const UnregisterClassW = user32.func('bool __stdcall UnregisterClassW(const char16_t *cls, HANDLE inst)');
const CreateWindowExW = user32.func('HWND __stdcall CreateWindowExW(uint32_t ex, const char16_t *cls, const char16_t *name, uint32_t style, int x, int y, int w, int h, HWND parent, HANDLE menu, HANDLE inst, void *param)');
const DestroyWindow = user32.func('bool __stdcall DestroyWindow(HWND hwnd)');
const DefWindowProcW = user32.func('intptr_t __stdcall DefWindowProcW(HWND hwnd, uint32_t msg, uintptr_t wParam, intptr_t lParam)');
const SendMessageTimeoutW = user32.func('intptr_t __stdcall SendMessageTimeoutW(HWND hwnd, uint32_t msg, uintptr_t wParam, intptr_t lParam, uint32_t flags, uint32_t timeout, _Out_ uintptr_t *result)');
const PostMessageW = user32.func('bool __stdcall PostMessageW(HWND hwnd, uint32_t msg, uintptr_t wParam, intptr_t lParam)');
const SendNotifyMessageW = user32.func('bool __stdcall SendNotifyMessageW(intptr_t hwnd, uint32_t msg, uintptr_t wParam, intptr_t lParam)');
const RegisterWindowMessageW = user32.func('uint32_t __stdcall RegisterWindowMessageW(const char16_t *name)');
const FindWindowW = user32.func('HWND __stdcall FindWindowW(const char16_t *cls, const char16_t *name)');
const FindWindowExW = user32.func('HWND __stdcall FindWindowExW(HWND parent, HWND after, const char16_t *cls, const char16_t *name)');
const SetWindowPos = user32.func('bool __stdcall SetWindowPos(HWND hwnd, intptr_t after, int x, int y, int cx, int cy, uint32_t flags)');
const GetWindowThreadProcessId = user32.func('uint32_t __stdcall GetWindowThreadProcessId(HWND hwnd, _Out_ uint32_t *pid)');
const AllowSetForegroundWindow = user32.func('bool __stdcall AllowSetForegroundWindow(uint32_t pid)');
const IsWindow = user32.func('bool __stdcall IsWindow(HWND hwnd)');
const GetIconInfo = user32.func('bool __stdcall GetIconInfo(HANDLE icon, _Out_ NocICONINFO *info)');
const GetDC = user32.func('HANDLE __stdcall GetDC(HWND hwnd)');
const ReleaseDC = user32.func('int __stdcall ReleaseDC(HWND hwnd, HANDLE dc)');
const GetObjectW = gdi32.func('int __stdcall GetObjectW(HANDLE h, int size, _Out_ NocBITMAP *bm)');
const GetDIBits = gdi32.func('int __stdcall GetDIBits(HANDLE dc, HANDLE bm, uint32_t start, uint32_t lines, uint8_t *bits, uint8_t *info, uint32_t usage)');
const DeleteObject = gdi32.func('bool __stdcall DeleteObject(HANDLE h)');
const GetModuleHandleW = kernel32.func('HANDLE __stdcall GetModuleHandleW(const char16_t *name)');

const WM_COPYDATA = 0x004a, HWND_TOPMOST = -1, SWP_TOPMOST_ONLY = 0x0001 | 0x0002 | 0x0010; // NOSIZE|NOMOVE|NOACTIVATE
const CLASS = 'Shell_TrayWnd';

let hwndOurs = null, wndProcPtr = null, hInstance = null, msgTaskbarCreated = 0;
let log = () => {}, onChange = () => {}, toImage = null;
const icons = new Map();   // key -> icon record
let order = 0, changeTimer = null;

const asPtr = (v) => (typeof v === 'bigint' ? v : BigInt(v));

function explorerTray() {
  let h = null;
  for (let i = 0; i < 8; i++) {
    h = FindWindowExW(null, h, CLASS, null);
    if (!h) return null;
    const p = [0];
    GetWindowThreadProcessId(h, p);
    if (p[0] !== process.pid) return h;
  }
  return null;
}

// Copies memory another process handed us. (koffi.view is not allowed inside Electron, so copy instead.)
function copyMem(ptr, n) { return Buffer.from(koffi.decode(ptr, 'uint8_t', n)); }
let lastErrAt = 0;
function logOnce(what, e) { const t = Date.now(); if (t - lastErrAt > 30000) { lastErrAt = t; log(what, e); } }

function forward(msg, wParam, lParam) {
  const ex = explorerTray();
  if (!ex) return 0;
  const out = [0];
  return SendMessageTimeoutW(ex, msg, wParam, lParam, 0x0002 /* SMTO_ABORTIFHUNG */, 1500, out) ? Number(out[0]) : 0;
}

// HICON -> data URL (PNG). Handles icons with and without an alpha channel.
function iconToDataUrl(hIcon) {
  if (!hIcon || !toImage) return '';
  const ii = {};
  if (!GetIconInfo(asPtr(hIcon), ii)) return '';
  try {
    if (!ii.hbmColor) return '';
    const bm = {};
    if (!GetObjectW(ii.hbmColor, koffi.sizeof('NocBITMAP'), bm)) return '';
    const w = bm.bmWidth, h = Math.abs(bm.bmHeight);
    if (w <= 0 || h <= 0 || w > 256 || h > 256) return '';
    const bmi = Buffer.alloc(44);
    bmi.writeUInt32LE(40, 0); bmi.writeInt32LE(w, 4); bmi.writeInt32LE(-h, 8);
    bmi.writeUInt16LE(1, 12); bmi.writeUInt16LE(32, 14); bmi.writeUInt32LE(0, 16);
    const px = Buffer.alloc(w * h * 4);
    const dc = GetDC(null);
    try {
      if (!GetDIBits(dc, ii.hbmColor, 0, h, px, bmi, 0)) return '';
      let hasAlpha = false;
      for (let i = 3; i < px.length; i += 4) if (px[i]) { hasAlpha = true; break; }
      if (!hasAlpha && ii.hbmMask) {
        const mask = Buffer.alloc(w * h * 4);
        const mbmi = Buffer.from(bmi);
        if (GetDIBits(dc, ii.hbmMask, 0, h, mask, mbmi, 0)) {
          for (let i = 0; i < px.length; i += 4) px[i + 3] = mask[i] ? 0 : 255;   // mask white = transparent
        } else for (let i = 3; i < px.length; i += 4) px[i] = 255;
      }
    } finally { ReleaseDC(null, dc); }
    return toImage(px, w, h);
  } finally {
    if (ii.hbmMask) DeleteObject(ii.hbmMask);
    if (ii.hbmColor) DeleteObject(ii.hbmColor);
  }
}

function changed() {
  clearTimeout(changeTimer);
  changeTimer = setTimeout(() => { try { onChange(list()); } catch (e) { log('tray onChange', e); } }, 60);
}

function apply(data) {
  const { message, nid } = data;
  const key = nid.key;
  let rec = icons.get(key);
  if (message === 2) { if (icons.delete(key)) changed(); return 1; }                 // NIM_DELETE
  if (message === 4) { if (rec) { rec.version = nid.version; } return 1; }            // NIM_SETVERSION
  if (message !== 0 && message !== 1) return 1;                                       // NIM_SETFOCUS etc.
  if (!rec) { rec = { key, order: order++, hwnd: nid.hwnd, uID: nid.uID, callback: 0, version: 0, tip: '', icon: '', hidden: false }; icons.set(key, rec); }
  rec.hwnd = nid.hwnd; rec.uID = nid.uID;
  if (nid.callback != null) rec.callback = nid.callback;
  if (nid.tip != null) rec.tip = nid.tip;
  if (nid.hidden != null) rec.hidden = nid.hidden;
  if (nid.hIcon != null) { const url = iconToDataUrl(nid.hIcon); if (url) rec.icon = url; }
  changed();
  return 1;
}

function wndProc(hwnd, msg, wParam, lParam) {
  try {
    if (msg === WM_COPYDATA && lParam) {
      const cds = new DataView(copyMem(asPtr(lParam), 24).buffer);
      const dwData = Number(cds.getBigUint64(0, true));
      const cb = cds.getUint32(8, true);
      const ptr = cds.getBigUint64(16, true);
      if (dwData === 1 && ptr && cb >= 32) {
        const data = parseTrayData(copyMem(ptr, Math.min(cb, 65536)));
        forward(msg, wParam, lParam);                     // keep Explorer's own tray in sync
        if (data) return apply(data);
        return 1;
      }
      return forward(msg, wParam, lParam);                // app bar and other shell requests
    }
  } catch (e) {
    logOnce('tray wndproc', e);
    if (msg === WM_COPYDATA) { try { return forward(msg, wParam, lParam); } catch (e2) { /* fall through */ } }   // never swallow an app's taskbar request
  }
  return DefWindowProcW(hwnd, msg, wParam, lParam);
}

function list() {
  return [...icons.values()]
    .filter((r) => !r.hidden && IsWindow(asPtr(r.hwnd)))
    .sort((a, b) => a.order - b.order)
    .map((r) => ({ key: r.key, tip: r.tip, icon: r.icon }));
}

module.exports = {
  available: true,

  start(opts) {
    if (hwndOurs) return true;
    log = opts.log || log; onChange = opts.onChange || onChange; toImage = opts.toImage || null;
    hInstance = GetModuleHandleW(null);
    wndProcPtr = koffi.register(wndProc, koffi.pointer(WNDPROC));
    const wc = { cbSize: koffi.sizeof('NocWNDCLASSEXW'), style: 0, lpfnWndProc: wndProcPtr, cbClsExtra: 0, cbWndExtra: 0, hInstance, hIcon: null, hCursor: null, hbrBackground: null, lpszMenuName: null, lpszClassName: CLASS, hIconSm: null };
    if (!RegisterClassExW(wc)) { log('tray: could not register window class'); koffi.unregister(wndProcPtr); wndProcPtr = null; return false; }
    hwndOurs = CreateWindowExW(0x00000008 | 0x00000080, CLASS, '', 0x80000000 | 0x04000000 | 0x02000000, 0, 0, 0, 0, null, null, hInstance, null);
    if (!hwndOurs) { log('tray: could not create window'); UnregisterClassW(CLASS, hInstance); koffi.unregister(wndProcPtr); wndProcPtr = null; return false; }
    SetWindowPos(hwndOurs, HWND_TOPMOST, 0, 0, 0, 0, SWP_TOPMOST_ONLY);
    msgTaskbarCreated = RegisterWindowMessageW('TaskbarCreated');
    // Ask every app to add its icons again; they now reach us first
    SendNotifyMessageW(0xffff, msgTaskbarCreated, 0, 0);
    log('step: tray started');
    return true;
  },

  // Explorer can push its taskbar above ours; if so, move ours back to the top of the pile
  keepOnTop() {
    if (!hwndOurs) return;
    const first = FindWindowW(CLASS, null);
    if (first && String(first) !== String(hwndOurs)) SetWindowPos(hwndOurs, HWND_TOPMOST, 0, 0, 0, 0, SWP_TOPMOST_ONLY);
  },

  stop() {
    if (!hwndOurs) return;
    try { DestroyWindow(hwndOurs); } catch (e) { /* ignore */ }
    try { UnregisterClassW(CLASS, hInstance); } catch (e) { /* ignore */ }
    hwndOurs = null;
    // Apps re-add their icons to Explorer (they are already there, so this is just a safety net)
    try { if (msgTaskbarCreated) SendNotifyMessageW(0xffff, msgTaskbarCreated, 0, 0); } catch (e) { /* ignore */ }
    if (wndProcPtr) { try { koffi.unregister(wndProcPtr); } catch (e) { /* ignore */ } wndProcPtr = null; }
  },

  list,

  // kind: 'left' | 'right' | 'double'; x, y: cursor position in physical pixels
  click(key, kind, x, y) {
    const r = icons.get(key);
    if (!r || !r.callback) return;
    const hwnd = asPtr(r.hwnd);
    const pid = [0];
    GetWindowThreadProcessId(hwnd, pid);
    if (pid[0]) AllowSetForegroundWindow(pid[0]);       // so the app's menu can come to the front
    const v4 = r.version >= 4;
    const send = (m) => {
      if (v4) PostMessageW(hwnd, r.callback, makeLong(x, y), makeLong(m, r.uID));
      else PostMessageW(hwnd, r.callback, r.uID, m);
    };
    if (kind === 'right') { send(0x0204); send(0x0205); if (v4) send(0x007b); }        // R down, up, WM_CONTEXTMENU
    else if (kind === 'double') { send(0x0203); send(0x0202); }                          // L double-click, up
    else { send(0x0201); send(0x0202); if (v4) send(0x0400); }                           // L down, up, NIN_SELECT
  },
};
