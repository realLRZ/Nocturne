'use strict';
// Clipboard history: the last 25 things you copied (text and pictures), plus pinned items that are kept
// between restarts. Pinned text is saved to a file in Nocturne's settings folder; nothing else is saved.

const fs = require('fs');
const crypto = require('crypto');

const MAX_ITEMS = 25, MAX_IMAGES = 6, MAX_TEXT = 20000;
const hash = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);

class ClipHistory {
  constructor(file) {
    this.file = file;
    this.items = [];   // newest first: { id, kind: 'text'|'image', text?, image?, pinned, at }
    this.loadPinned();
  }
  loadPinned() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (Array.isArray(raw)) this.items = raw.filter((x) => x && x.kind === 'text' && typeof x.text === 'string').slice(0, 50).map((x) => ({ id: hash('t' + x.text), kind: 'text', text: x.text.slice(0, MAX_TEXT), pinned: true, at: x.at || 0 }));
    } catch (e) { /* no pinned items yet */ }
  }
  savePinned() {
    try { fs.writeFileSync(this.file, JSON.stringify(this.items.filter((x) => x.pinned && x.kind === 'text').map(({ text, at }) => ({ kind: 'text', text, at })), null, 1)); } catch (e) { /* best effort */ }
  }
  // Returns true when the list changed
  add(entry) {
    let item;
    if (entry.kind === 'text') {
      const text = String(entry.text || '');
      if (!text.trim()) return false;
      item = { id: hash('t' + text), kind: 'text', text: text.slice(0, MAX_TEXT) };
    } else if (entry.kind === 'image' && entry.image && entry.key) {
      item = { id: hash('i' + entry.key), kind: 'image', image: entry.image, w: entry.w || 0, h: entry.h || 0 };
    } else return false;
    const existing = this.items.findIndex((x) => x.id === item.id);
    if (existing === 0) return false;                       // copied the same thing again
    let pinned = false;
    if (existing > 0) { pinned = this.items[existing].pinned; this.items.splice(existing, 1); }
    this.items.unshift({ ...item, pinned, at: Date.now() });
    this.trim();
    return true;
  }
  trim() {
    let images = 0, unpinned = 0;
    this.items = this.items.filter((x) => {
      if (x.pinned) return true;
      if (x.kind === 'image' && ++images > MAX_IMAGES) return false;
      return ++unpinned <= MAX_ITEMS;
    });
  }
  pin(id, on) { const x = this.items.find((i) => i.id === id); if (!x || x.kind !== 'text') return false; x.pinned = !!on; this.savePinned(); return true; }
  remove(id) { const n = this.items.length; this.items = this.items.filter((x) => x.id !== id); if (this.items.length !== n) { this.savePinned(); return true; } return false; }
  clear() { this.items = this.items.filter((x) => x.pinned); }
  get(id) { return this.items.find((x) => x.id === id) || null; }
  // What the bar needs (pinned first, then newest)
  view() {
    const pinned = this.items.filter((x) => x.pinned), rest = this.items.filter((x) => !x.pinned);
    return [...pinned, ...rest].map((x) => ({ id: x.id, kind: x.kind, text: x.kind === 'text' ? x.text.slice(0, 600) : undefined, image: x.kind === 'image' ? x.image : undefined, pinned: !!x.pinned, at: x.at }));
  }
}

// Password managers mark what they copy so clipboard tools leave it alone; respect that.
// Works with Electron's Promise-based clipboard (has / read) and the older sync one.
const OS = (f) => `electron application/osclipboard;format="${f}"`;
const PRIVATE = ['ExcludeClipboardContentFromMonitorProcessing', 'Clipboard Viewer Ignore'];
async function isPrivate(cb) {
  try {
    if (typeof cb.availableFormats === 'function' && typeof cb.readBuffer === 'function') {       // older Electron
      const formats = cb.availableFormats() || [];
      if (formats.some((f) => PRIVATE.some((p) => f.includes(p)))) return true;
      for (const f of PRIVATE) { const b = cb.readBuffer(f); if (b && b.length) return true; }
      const allow = cb.readBuffer('CanIncludeInClipboardHistory');
      return !!(allow && allow.length >= 4 && allow.readUInt32LE(0) === 0);
    }
    for (const f of PRIVATE) if (await cb.has(OS(f))) return true;
    if (await cb.has(OS('CanIncludeInClipboardHistory'))) {
      for (const item of await cb.read()) {
        try {
          const ab = await (await item.getType(OS('CanIncludeInClipboardHistory'))).arrayBuffer();
          if (ab.byteLength >= 4 && new DataView(ab).getUint32(0, true) === 0) return true;
        } catch (e) { /* not on this item */ }
      }
    }
  } catch (e) { /* if in doubt, treat as normal */ }
  return false;
}

module.exports = { ClipHistory, isPrivate, MAX_ITEMS };
