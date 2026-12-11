'use strict';
// Parses the data Windows sends to the tray window for each Shell_NotifyIcon call
// (WM_COPYDATA with dwData = 1). Handles are passed as 32-bit values in this message.
//
// Layout (byte offsets):           NOTIFYICONDATA (starts at 8)
//   0  magic 0x34753423             +0  cbSize        +4  hWnd           +8  uID
//   4  dwMessage (NIM_*)            +12 uFlags        +16 uCallbackMsg   +20 hIcon
//                                   +24 szTip[128]    +280 dwState       +284 dwStateMask
//                                   +288 szInfo[256]  +800 uVersion      +804 szInfoTitle[64]
//                                   +932 dwInfoFlags  +936 guidItem      +952 hBalloonIcon

const MAGIC = 0x34753423;
const NIF_MESSAGE = 0x1, NIF_ICON = 0x2, NIF_TIP = 0x4, NIF_STATE = 0x8, NIF_GUID = 0x20;
const NID = 8;

function wstr(buf, off, chars) {
  const end = Math.min(buf.length, off + chars * 2);
  let i = off;
  while (i + 1 < end && (buf[i] || buf[i + 1])) i += 2;
  return off < end ? buf.toString('utf16le', off, i) : '';
}

function parseTrayData(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < NID + 24) return null;
  if (buf.readUInt32LE(0) !== MAGIC) return null;
  const message = buf.readUInt32LE(4);
  const len = buf.length;
  const has = (rel, size) => NID + rel + size <= len;
  const flags = buf.readUInt32LE(NID + 12);
  const nid = {
    hwnd: buf.readUInt32LE(NID + 4),
    uID: buf.readUInt32LE(NID + 8),
    flags,
  };
  if (flags & NIF_MESSAGE) nid.callback = buf.readUInt32LE(NID + 16);
  if (flags & NIF_ICON) nid.hIcon = buf.readUInt32LE(NID + 20);
  if ((flags & NIF_TIP) && has(24, 2)) nid.tip = wstr(buf, NID + 24, 128);
  if ((flags & NIF_STATE) && has(284, 4)) {
    const state = buf.readUInt32LE(NID + 280), mask = buf.readUInt32LE(NID + 284);
    if (mask & 1) nid.hidden = !!(state & 1);
  }
  if (message === 4 && has(800, 4)) nid.version = buf.readUInt32LE(NID + 800);
  let guid = '';
  if ((flags & NIF_GUID) && has(936, 16)) {
    const g = buf.subarray(NID + 936, NID + 952);
    if (g.some((b) => b)) guid = g.toString('hex');
  }
  nid.key = guid ? 'g:' + guid : `h:${nid.hwnd}:${nid.uID}`;
  return { message, nid };
}

const makeLong = (lo, hi) => ((((hi & 0xffff) << 16) | (lo & 0xffff)) >>> 0);

module.exports = { parseTrayData, makeLong, MAGIC };
