'use strict';
// "Now playing": reads Windows' media sessions (the same source as the Windows volume flyout)
// through a small PowerShell helper that prints one JSON line whenever something changes.
// Controls (play/pause, next, previous) use the media keys, which act on the same session.

const { spawn } = require('child_process');

const SCRIPT = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation` + '`' + String.raw`1' })[0]
function Await($op, [Type]$t) { $task = $asTaskGeneric.MakeGenericMethod($t).Invoke($null, @($op)); if ($task.Wait(3000)) { $task.Result } else { $null } }
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
$mgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
if (-not $mgr) { Write-Output '{"error":"no media manager"}'; exit 1 }
$last = ''; $lastArtKey = ''; $art = ''
while ($true) {
  $s = $mgr.GetCurrentSession()
  $o = @{ playing = $false; title = ''; artist = ''; app = ''; art = '' }
  if ($s) {
    $p = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
    $info = $s.GetPlaybackInfo()
    $o.app = $s.SourceAppUserModelId
    if ($p) { $o.title = $p.Title; $o.artist = $p.Artist }
    if ($info) { $o.playing = ($info.PlaybackStatus -eq 4) }
    $artKey = "$($o.app)|$($o.title)|$($o.artist)"
    if ($artKey -ne $lastArtKey) {
      $lastArtKey = $artKey; $art = ''
      if ($p -and $p.Thumbnail) {
        $stream = Await ($p.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
        if ($stream -and $stream.Size -lt 600000) {
          $net = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($stream)
          $ms = New-Object System.IO.MemoryStream
          $net.CopyTo($ms)
          $art = 'data:' + $stream.ContentType + ';base64,' + [Convert]::ToBase64String($ms.ToArray())
          $ms.Dispose(); $net.Dispose()
        }
      }
    }
    $o.art = $art
  }
  $line = $o | ConvertTo-Json -Compress
  if ($line -ne $last) { $last = $line; [Console]::Out.WriteLine($line); [Console]::Out.Flush() }
  Start-Sleep -Milliseconds 900
}
`;

function encoded() { return Buffer.from(SCRIPT, 'utf16le').toString('base64'); }

let child = null, restartTimer = null, stopped = true, failures = 0;

function start({ log, onChange }) {
  if (process.platform !== 'win32' || child) return;
  stopped = false;
  const run = () => {
    if (stopped) return;
    let buf = '';
    try {
      child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded()], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) { log('media: could not start helper', e); return; }
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line) continue;
        try {
          const o = JSON.parse(line);
          if (o.error) { log('media helper:', o.error); continue; }
          failures = 0;
          onChange({ playing: !!o.playing, title: String(o.title || ''), artist: String(o.artist || ''), app: String(o.app || ''), art: typeof o.art === 'string' && o.art.startsWith('data:image/') ? o.art : '' });
        } catch (e) { /* ignore partial or odd lines */ }
      }
    });
    child.stderr.on('data', () => {});
    child.on('exit', (code) => {
      child = null;
      if (stopped) return;
      failures++;
      if (failures > 5) { log('media helper keeps stopping; now playing turned off for this session'); onChange(null); return; }
      restartTimer = setTimeout(run, 3000 * failures);
    });
  };
  run();
}

function stop() {
  stopped = true;
  clearTimeout(restartTimer);
  if (child) { try { child.kill(); } catch (e) { /* ignore */ } child = null; }
}

module.exports = { start, stop, SCRIPT };
