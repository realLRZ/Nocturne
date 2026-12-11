'use strict';
// Virtual desktops. Windows has no public way to list or switch desktops, so Nocturne reads the list
// Explorer keeps in the registry and switches with Windows' own shortcuts (Ctrl+Win+Left/Right).

const BASE = 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\VirtualDesktops';

function guid(buf, off = 0) {
  const h = (n, len) => n.toString(16).padStart(len, '0');
  const d1 = buf.readUInt32LE(off), d2 = buf.readUInt16LE(off + 4), d3 = buf.readUInt16LE(off + 6);
  const rest = [...buf.subarray(off + 8, off + 16)].map((b) => h(b, 2)).join('');
  return `{${h(d1, 8)}-${h(d2, 4)}-${h(d3, 4)}-${rest.slice(0, 4)}-${rest.slice(4)}}`.toUpperCase();
}
function guids(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) return [];
  const out = [];
  for (let i = 0; i + 16 <= buf.length; i += 16) out.push(guid(buf, i));
  return out;
}

// win: needs regBinary(subkey, value), regString(subkey, value), sessionId()
function read(win) {
  if (!win || !win.available || !win.regBinary) return null;
  const ids = guids(win.regBinary(BASE, 'VirtualDesktopIDs'));
  let cur = win.regBinary(BASE, 'CurrentVirtualDesktop');
  if (!cur && win.sessionId) {
    const sid = win.sessionId();
    if (sid !== null) cur = win.regBinary(`Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\SessionInfo\\${sid}\\VirtualDesktops`, 'CurrentVirtualDesktop');
  }
  const current = cur && cur.length >= 16 ? guid(cur) : null;
  if (!ids.length) return { desktops: [{ id: current || 'only', name: 'Desktop 1' }], current: 0 };
  const desktops = ids.map((id, i) => ({ id, name: (win.regString(`${BASE}\\Desktops\\${id}`, 'Name') || '').slice(0, 40) || `Desktop ${i + 1}` }));
  const index = Math.max(0, ids.indexOf(current));
  return { desktops, current: index };
}

module.exports = { read, guid, guids, BASE };
