'use strict';
// Auto-updates from GitHub Releases.
//
// Each release carries a small "nocturne-app-X.Y.Z.zip" (just Nocturne's own code, a few MB) and a matching
// ".sha256" file. Nocturne downloads the zip in the background, checks it against the SHA-256, and when you
// restart, a short PowerShell step swaps the new code in (after Nocturne has closed) and starts it again.
// The Electron runtime itself is not replaced by these updates; a new runtime would need the full download.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const APP_ASSET = /^nocturne-app-(\d+\.\d+\.\d+)\.zip$/i;

function cmpVersion(a, b) {
  const pa = String(a).replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1; }
  return 0;
}

const validRepo = (r) => typeof r === 'string' && /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(r);

// Pick the update from a GitHub "latest release" response
function pickRelease(json, current) {
  if (!json || !Array.isArray(json.assets)) return { available: false, reason: 'No release found' };
  const app = json.assets.find((a) => APP_ASSET.test(a.name || ''));
  if (!app) return { available: false, reason: 'The latest release has no update file' };
  const version = APP_ASSET.exec(app.name)[1];
  if (cmpVersion(version, current) <= 0) return { available: false, version, reason: 'Up to date' };
  const sha = json.assets.find((a) => a.name === app.name + '.sha256');
  if (!sha) return { available: false, reason: 'The latest release has no checksum file' };
  const url = String(app.browser_download_url || '');
  const shaUrl = String(sha.browser_download_url || '');
  if (!/^https:\/\/github\.com\//.test(url) || !/^https:\/\/github\.com\//.test(shaUrl)) return { available: false, reason: 'Unexpected download address' };
  return { available: true, version, url, shaUrl, size: app.size || 0, notes: String(json.body || '').slice(0, 2000), name: app.name };
}

class Updater {
  constructor({ net, app, log, onState }) {
    this.net = net; this.app = app; this.log = log; this.onState = onState;
    this.state = { status: 'idle', message: '', version: null };
    this.dir = path.join(app.getPath('userData'), 'updates');
    this.ready = null;    // { version, zip }
    this.busy = false;
  }
  set(status, message, extra = {}) { this.state = { status, message, ...extra }; try { this.onState(this.state); } catch (e) { /* ignore */ } }

  async check(repo, { download = true } = {}) {
    if (this.busy) return this.state;
    if (!validRepo(repo)) { this.set('off', 'Add your GitHub repository (owner/name) to turn on updates'); return this.state; }
    if (this.ready) { this.set('ready', `Version ${this.ready.version} is ready — restart to install`, { version: this.ready.version }); return this.state; }
    this.busy = true;
    try {
      this.set('checking', 'Checking for updates…');
      const res = await this.net.fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Nocturne-updater' } });
      if (res.status === 404) { this.set('none', `No releases on ${repo} yet`); return this.state; }
      if (!res.ok) { this.set('error', `GitHub answered ${res.status}; will try again later`); return this.state; }
      const pick = pickRelease(await res.json(), this.app.getVersion());
      if (!pick.available) { this.set('none', pick.reason === 'Up to date' ? `You're up to date (${this.app.getVersion()})` : pick.reason); return this.state; }
      if (!download) { this.set('available', `Version ${pick.version} is available`, { version: pick.version }); return this.state; }
      await this.download(pick);
      return this.state;
    } catch (e) {
      this.log('update check failed', e);
      this.set('error', 'Could not reach GitHub; will try again later');
      return this.state;
    } finally { this.busy = false; }
  }

  async download(pick) {
    fs.mkdirSync(this.dir, { recursive: true });
    this.set('downloading', `Downloading version ${pick.version}…`, { version: pick.version });
    const shaRes = await this.net.fetch(pick.shaUrl, { headers: { 'User-Agent': 'Nocturne-updater' } });
    if (!shaRes.ok) throw new Error('checksum download ' + shaRes.status);
    const expected = (await shaRes.text()).trim().split(/\s+/)[0].toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(expected)) throw new Error('bad checksum file');
    const res = await this.net.fetch(pick.url, { headers: { 'User-Agent': 'Nocturne-updater' } });
    if (!res.ok) throw new Error('download ' + res.status);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 80 * 1024 * 1024) throw new Error('update file is unexpectedly large');
    const got = crypto.createHash('sha256').update(buf).digest('hex');
    if (got !== expected) { this.set('error', 'The download was damaged; will try again later'); this.log('update checksum mismatch', got, expected); return; }
    const zip = path.join(this.dir, `nocturne-app-${pick.version}.zip`);
    fs.writeFileSync(zip, buf);
    this.ready = { version: pick.version, zip };
    this.set('ready', `Version ${pick.version} is ready — restart to install`, { version: pick.version, notes: pick.notes });
    this.log('update downloaded', pick.version, buf.length, 'bytes');
  }

  // Close Nocturne and let a helper swap in the new code, then start Nocturne again
  install() {
    if (!this.ready || process.platform !== 'win32' || !this.app.isPackaged) return false;
    const appDir = path.join(process.resourcesPath, 'app');
    const script = path.join(this.dir, 'apply-update.ps1');
    fs.writeFileSync(script, APPLY_PS1, 'utf8');
    const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', script,
      '-ProcId', String(process.pid), '-Zip', this.ready.zip, '-AppDir', appDir, '-Exe', process.execPath, '-Log', path.join(this.dir, 'apply-update.log')];
    spawn('powershell.exe', args, { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    this.log('update: handing over to the installer for', this.ready.version);
    return true;
  }

  // After an update: remove the previous copy that the installer kept as a backup
  cleanupOld() {
    try { fs.rmSync(path.join(process.resourcesPath || '', 'app-old'), { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
}

// Runs after Nocturne has closed. Keeps the old copy until the new one is in place, and always restarts Nocturne.
const APPLY_PS1 = `param([int]$ProcId, [string]$Zip, [string]$AppDir, [string]$Exe, [string]$Log)
function Note($m) { Add-Content -LiteralPath $Log -Value ((Get-Date -Format s) + ' ' + $m) }
try {
  Note "waiting for Nocturne ($ProcId) to close"
  Wait-Process -Id $ProcId -Timeout 30 -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 800
  $parent = Split-Path -Parent $AppDir
  $new = Join-Path $parent 'app-new'
  $old = Join-Path $parent 'app-old'
  Remove-Item -LiteralPath $new -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $old -Recurse -Force -ErrorAction SilentlyContinue
  Expand-Archive -LiteralPath $Zip -DestinationPath $new -Force
  if (-not (Test-Path -LiteralPath (Join-Path $new 'package.json'))) { throw 'update file has no package.json' }
  $moved = $false
  for ($i = 0; $i -lt 20 -and -not $moved; $i++) {
    try { Rename-Item -LiteralPath $AppDir -NewName 'app-old' -ErrorAction Stop; $moved = $true } catch { Start-Sleep -Milliseconds 500 }
  }
  if (-not $moved) { throw 'could not move the old version out of the way' }
  Rename-Item -LiteralPath $new -NewName 'app' -ErrorAction Stop
  Note 'update installed'
} catch {
  Note ('update failed: ' + $_)
  $parent = Split-Path -Parent $AppDir
  if (-not (Test-Path -LiteralPath $AppDir) -and (Test-Path -LiteralPath (Join-Path $parent 'app-old'))) { Rename-Item -LiteralPath (Join-Path $parent 'app-old') -NewName 'app' }
}
Start-Process -FilePath $Exe
`;

module.exports = { Updater, cmpVersion, pickRelease, validRepo, APPLY_PS1 };
