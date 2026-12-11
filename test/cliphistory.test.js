'use strict';
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { ClipHistory, isPrivate, MAX_ITEMS } = require('../src/cliphistory');
const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'clip')), 'pinned.json');
let h = new ClipHistory(file);
assert.strictEqual(h.add({ kind: 'text', text: '  ' }), false);
assert.strictEqual(h.add({ kind: 'text', text: 'hello' }), true);
assert.strictEqual(h.add({ kind: 'text', text: 'hello' }), false, 'same thing twice is ignored');
h.add({ kind: 'text', text: 'world' });
h.add({ kind: 'text', text: 'hello' });                          // moves to top
assert.deepStrictEqual(h.view().map((x) => x.text), ['hello', 'world']);
const id = h.view().find((x) => x.text === 'world').id;
h.pin(id, true);
assert.strictEqual(h.view()[0].text, 'world', 'pinned first');
for (let i = 0; i < 40; i++) h.add({ kind: 'text', text: 'item ' + i });
assert.strictEqual(h.items.filter((x) => !x.pinned).length, MAX_ITEMS);
assert.ok(h.items.some((x) => x.text === 'world'), 'pinned survives trimming');
for (let i = 0; i < 10; i++) h.add({ kind: 'image', image: 'data:image/png;base64,AA', key: 'k' + i });
assert.ok(h.items.filter((x) => x.kind === 'image').length <= 6);
h.clear();
assert.deepStrictEqual(h.view().map((x) => x.text), ['world'], 'clear keeps pinned');
h = new ClipHistory(file);
assert.deepStrictEqual(h.view().map((x) => x.text), ['world'], 'pinned saved between restarts');
h.remove(h.view()[0].id);
assert.strictEqual(new ClipHistory(file).view().length, 0);
// private content from password managers (older sync clipboard and the new Promise-based one)
(async () => {
  const fake = (formats, bufs = {}) => ({ availableFormats: () => formats, readBuffer: (f) => bufs[f] || Buffer.alloc(0) });
  assert.strictEqual(await isPrivate(fake(['text/plain'])), false);
  assert.strictEqual(await isPrivate(fake(['text/plain', 'ExcludeClipboardContentFromMonitorProcessing'])), true);
  assert.strictEqual(await isPrivate(fake(['text/plain'], { CanIncludeInClipboardHistory: Buffer.from([0, 0, 0, 0]) })), true);
  assert.strictEqual(await isPrivate(fake(['text/plain'], { CanIncludeInClipboardHistory: Buffer.from([1, 0, 0, 0]) })), false);
  const OS = (f) => `electron application/osclipboard;format="${f}"`;
  const fakeNew = (present, allowVal) => ({
    has: async (t) => present.some((f) => OS(f) === t),
    read: async () => [{ getType: async (t) => { if (t === OS('CanIncludeInClipboardHistory') && allowVal != null) { const b = new ArrayBuffer(4); new DataView(b).setUint32(0, allowVal, true); return { arrayBuffer: async () => b }; } throw new Error('no'); } }],
  });
  assert.strictEqual(await isPrivate(fakeNew([])), false);
  assert.strictEqual(await isPrivate(fakeNew(['ExcludeClipboardContentFromMonitorProcessing'])), true);
  assert.strictEqual(await isPrivate(fakeNew(['CanIncludeInClipboardHistory'], 0)), true);
  assert.strictEqual(await isPrivate(fakeNew(['CanIncludeInClipboardHistory'], 1)), false);
  console.log('clipboard history tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
