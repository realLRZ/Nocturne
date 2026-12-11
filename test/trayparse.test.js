'use strict';
const assert = require('assert');
const { parseTrayData, makeLong, MAGIC } = require('../src/trayparse');
function make({ message = 0, hwnd = 0x1234, uID = 7, flags = 0x7, cb = 0x8001, hIcon = 0x5678, tip = 'Discord', guid = null, state, mask, version }) {
  const b = Buffer.alloc(8 + 956);
  b.writeUInt32LE(MAGIC, 0); b.writeUInt32LE(message, 4);
  b.writeUInt32LE(956, 8); b.writeUInt32LE(hwnd, 12); b.writeUInt32LE(uID, 16); b.writeUInt32LE(flags, 20);
  b.writeUInt32LE(cb, 24); b.writeUInt32LE(hIcon, 28); b.write(tip, 32, 'utf16le');
  if (state != null) { b.writeUInt32LE(state, 8 + 280); b.writeUInt32LE(mask, 8 + 284); }
  if (version != null) b.writeUInt32LE(version, 8 + 800);
  if (guid) Buffer.from(guid, 'hex').copy(b, 8 + 936);
  return b;
}
let r = parseTrayData(make({}));
assert.deepStrictEqual([r.message, r.nid.hwnd, r.nid.uID, r.nid.callback, r.nid.hIcon, r.nid.tip, r.nid.key], [0, 0x1234, 7, 0x8001, 0x5678, 'Discord', 'h:4660:7']);
r = parseTrayData(make({ flags: 0x2 }));
assert.strictEqual(r.nid.tip, undefined); assert.strictEqual(r.nid.callback, undefined); assert.strictEqual(r.nid.hIcon, 0x5678);
r = parseTrayData(make({ flags: 0x8 | 0x20, guid: '00112233445566778899aabbccddeeff', state: 1, mask: 1 }));
assert.strictEqual(r.nid.hidden, true); assert.strictEqual(r.nid.key, 'g:00112233445566778899aabbccddeeff');
r = parseTrayData(make({ message: 4, flags: 0, version: 4 }));
assert.strictEqual(r.nid.version, 4);
const bad = make({}); bad.writeUInt32LE(1, 0); assert.strictEqual(parseTrayData(bad), null);
assert.strictEqual(parseTrayData(Buffer.alloc(10)), null);
// Short (old-style) structure: only the first fields present
r = parseTrayData(make({ tip: 'Old app' }).subarray(0, 8 + 88));
assert.strictEqual(r.nid.tip, 'Old app');
assert.strictEqual(makeLong(100, 200), (200 << 16) | 100);
assert.strictEqual(makeLong(-5, 3), ((3 << 16) | 0xfffb) >>> 0);
console.log('tray parser tests passed');
