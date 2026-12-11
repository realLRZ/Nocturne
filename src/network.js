'use strict';
// Network status and Wi-Fi networks, read with Windows' own netsh tool (no extra permissions needed).
// Joining a network uses a saved Wi-Fi profile; new networks are joined through Windows' own network list.

const { execFile } = require('child_process');
const os = require('os');

function netsh(args, timeout = 6000) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') { resolve(''); return; }
    execFile('netsh', args, { windowsHide: true, timeout, maxBuffer: 1 << 20 }, (err, out) => resolve(err ? (out || '') : String(out || '')));
  });
}

// "    SSID                   : Home" -> ['SSID', 'Home']. Keys are English on English Windows;
// other languages fall back to the field positions netsh always uses.
function fields(block) {
  const out = [];
  for (const line of block.split(/\r?\n/)) {
    const m = /^\s{2,}([^:]+?)\s*:\s?(.*)$/.exec(line);
    if (m) out.push([m[1].trim().toLowerCase(), m[2].trim()]);
  }
  return out;
}
const pick = (f, ...names) => { for (const n of names) { const hit = f.find(([k]) => k === n); if (hit) return hit[1]; } return ''; };

function parseInterfaces(text) {
  // One block per Wi-Fi adapter; use the first that is connected, else the first one
  const blocks = text.split(/\r?\n\s*\r?\n/).map(fields).filter((f) => f.some(([k]) => k === 'name' || k === 'ssid' || k === 'state'));
  if (!blocks.length) return null;
  const parsed = blocks.map((f) => {
    const state = pick(f, 'state').toLowerCase();
    const ssid = pick(f, 'ssid');
    const signal = parseInt(pick(f, 'signal'), 10);
    return { connected: state === 'connected' || (!!ssid && Number.isFinite(signal)), ssid, signal: Number.isFinite(signal) ? signal : null, adapter: pick(f, 'name', 'description') };
  });
  return parsed.find((p) => p.connected) || parsed[0];
}

function parseNetworks(text) {
  const out = new Map();
  let cur = null;
  for (const line of text.split(/\r?\n/)) {
    const s = /^SSID \d+\s*:\s?(.*)$/.exec(line.trim());
    if (s) { cur = { ssid: s[1].trim(), signal: null, secure: true }; if (cur.ssid) out.set(cur.ssid, out.get(cur.ssid) || cur); continue; }
    if (!cur) continue;
    const m = /^\s*([^:]+?)\s*:\s?(.*)$/.exec(line);
    if (!m) continue;
    const k = m[1].trim().toLowerCase(), v = m[2].trim();
    const known = out.get(cur.ssid) || cur;
    if (k === 'signal') { const n = parseInt(v, 10); if (Number.isFinite(n)) known.signal = Math.max(known.signal || 0, n); }
    if (k === 'authentication') known.secure = !/^open$/i.test(v);
  }
  return [...out.values()].filter((n) => n.ssid).sort((a, b) => (b.signal || 0) - (a.signal || 0));
}

function parseProfiles(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*All User Profile\s*:\s?(.+)$/i.exec(line) || /^\s{4}[^:]*Profile[^:]*:\s?(.+)$/i.exec(line);
    if (m && m[1].trim()) out.push(m[1].trim());
  }
  return out;
}

function wired() {
  // Any non-internal IPv4 address on an adapter that doesn't look like Wi-Fi or a virtual switch
  const ifs = os.networkInterfaces();
  return Object.entries(ifs).some(([name, list]) => !/wi-?fi|wlan|wireless|vethernet|virtual|vmware|loopback|bluetooth/i.test(name)
    && (list || []).some((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')));
}

async function status() {
  const wifi = parseInterfaces(await netsh(['wlan', 'show', 'interfaces']));
  if (wifi && wifi.connected && wifi.ssid) return { kind: 'wifi', ssid: wifi.ssid, signal: wifi.signal, hasWifi: true };
  if (wired()) return { kind: 'ethernet', hasWifi: !!wifi };
  return { kind: 'none', hasWifi: !!wifi };
}

async function networks() {
  const [list, profiles, now] = await Promise.all([
    netsh(['wlan', 'show', 'networks', 'mode=bssid']).then(parseNetworks),
    netsh(['wlan', 'show', 'profiles']).then(parseProfiles),
    netsh(['wlan', 'show', 'interfaces']).then(parseInterfaces),
  ]);
  const saved = new Set(profiles);
  return list.slice(0, 20).map((n) => ({ ...n, saved: saved.has(n.ssid), current: !!(now && now.connected && now.ssid === n.ssid) }));
}

async function connect(ssid) {
  // Only saved networks, and only names netsh just told us about: nothing typed by a page reaches netsh
  const profiles = parseProfiles(await netsh(['wlan', 'show', 'profiles']));
  if (!profiles.includes(ssid)) return false;
  const out = await netsh(['wlan', 'connect', 'name=' + ssid], 10000);
  return /success|completed/i.test(out);
}
const disconnect = () => netsh(['wlan', 'disconnect']);

module.exports = { status, networks, connect, disconnect, parseInterfaces, parseNetworks, parseProfiles };
