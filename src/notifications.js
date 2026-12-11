'use strict';
// Recent Windows notifications, read from Windows' own notification history
// (%LOCALAPPDATA%\Microsoft\Windows\Notifications\wpndatabase.db).
// Windows only lets Store-packaged apps use its notification API, so Nocturne reads a private copy of
// the history file instead and never writes to it. "Dismiss" and "Clear all" hide notifications in
// Nocturne; Windows' own notification centre is still one click away.

const fs = require('fs');
const os = require('os');
const path = require('path');

const FILETIME_EPOCH = 11644473600000n;   // ms between 1601 and 1970
const dbDir = () => path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'Windows', 'Notifications');

function decodeXml(s) {
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

// Toast XML -> { title, body }. Takes the <text> elements of the first <binding>.
function parseToast(xml) {
  const s = xml instanceof Uint8Array ? Buffer.from(xml).toString('utf8') : String(xml || '');
  const binding = /<binding\b[\s\S]*?<\/binding>/i.exec(s);
  const scope = binding ? binding[0] : s;
  const texts = [...scope.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/gi)]
    .filter((m) => !/placement="attribution"/i.test(m[1]))
    .map((m) => decodeXml(m[2]).replace(/\s+/g, ' ').trim()).filter(Boolean);
  return { title: (texts[0] || '').slice(0, 200), body: texts.slice(1).join(' · ').slice(0, 400) };
}

// "Microsoft.WindowsStore_8wekyb3d8bbwe!App" / "com.squirrel.Discord.Discord" / "MSEdge" -> a readable name
const KNOWN = [
  [/discord/i, 'Discord'], [/msedge|microsoft\.?edge/i, 'Microsoft Edge'], [/chrome/i, 'Google Chrome'], [/firefox/i, 'Firefox'],
  [/spotify/i, 'Spotify'], [/steam/i, 'Steam'], [/teams/i, 'Microsoft Teams'], [/outlook|windowscommunicationsapps/i, 'Outlook'],
  [/whatsapp/i, 'WhatsApp'], [/slack/i, 'Slack'], [/windows\.?defender|securityhealth|SecHealthUI/i, 'Windows Security'],
  [/windowsstore/i, 'Microsoft Store'], [/explorer/i, 'File Explorer'], [/windows\.?update|WindowsUpdate/i, 'Windows Update'],
  [/xbox|gaming/i, 'Xbox'], [/nvidia/i, 'NVIDIA'], [/telegram/i, 'Telegram'], [/claude/i, 'Claude'],
];
function appName(aumid) {
  const id = String(aumid || '');
  for (const [re, name] of KNOWN) if (re.test(id)) return name;
  if (/\.exe$/i.test(id)) return path.win32.basename(id, path.win32.extname(id));
  const base = id.split('!')[0].split('_')[0];
  const parts = base.split(/[.\\/]/).filter((p) => p && !/^(com|org|net|microsoft|windows|app|squirrel)$/i.test(p));
  const n = parts.length ? parts[parts.length - 1] : base;
  return n ? n.replace(/([a-z])([A-Z])/g, '$1 $2').slice(0, 40) : 'App';
}

function filetimeToMs(v) {
  try { const n = BigInt(v); return n > 0n ? Number(n / 10000n - FILETIME_EPOCH) : 0; } catch (e) { return 0; }
}

let lastSig = '', lastList = [], tmp = null;
function snapshotSig() {
  try {
    return ['wpndatabase.db', 'wpndatabase.db-wal'].map((f) => { try { const s = fs.statSync(path.join(dbDir(), f)); return s.size + ':' + s.mtimeMs; } catch (e) { return '-'; } }).join('|');
  } catch (e) { return ''; }
}

// Reads the history. Returns null when the file isn't there or can't be read.
function read() {
  if (process.platform !== 'win32') return null;
  const sig = snapshotSig();
  if (sig && sig === lastSig) return lastList;
  let sqlite;
  try { sqlite = require('node:sqlite'); } catch (e) { return null; }
  if (!tmp) tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nocturne-wpn-'));
  const copy = path.join(tmp, 'wpn.db');
  try {
    // Copy the database and its write-ahead log so the read never locks Windows' own file
    fs.copyFileSync(path.join(dbDir(), 'wpndatabase.db'), copy);
    for (const ext of ['-wal', '-shm']) {
      const src = path.join(dbDir(), 'wpndatabase.db' + ext);
      try { fs.copyFileSync(src, copy + ext); } catch (e) { try { fs.rmSync(copy + ext, { force: true }); } catch (e2) { /* ignore */ } }
    }
  } catch (e) { return null; }
  let db = null;
  try {
    db = new sqlite.DatabaseSync(copy, { readOnly: false });   // read-write on our own copy, so the log can be applied
    const rows = db.prepare(`SELECT n.Id AS id, n.Payload AS payload, n.ArrivalTime AS arrival, n.Type AS type, h.PrimaryId AS app
      FROM Notification n LEFT JOIN NotificationHandler h ON h.RecordId = n.HandlerId
      WHERE n.Type = 'toast' ORDER BY n.ArrivalTime DESC LIMIT 60`);
    if (typeof rows.setReadBigInts === 'function') rows.setReadBigInts(true);   // FILETIMEs don't fit in a double exactly
    const all = rows.all();
    const list = [];
    for (const r of all) {
      const { title, body } = parseToast(r.payload);
      if (!title && !body) continue;
      list.push({ id: String(r.id), app: appName(r.app), appId: String(r.app || ''), title, body, time: filetimeToMs(r.arrival) });
    }
    lastSig = sig; lastList = list;
    return list;
  } catch (e) {
    return null;
  } finally {
    try { if (db) db.close(); } catch (e) { /* ignore */ }
  }
}

function cleanup() { if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignore */ } tmp = null; } }

module.exports = { read, parseToast, appName, filetimeToMs, cleanup };
