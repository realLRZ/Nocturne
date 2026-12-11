'use strict';
// Wi-Fi and Bluetooth radios, and paired Bluetooth devices, through Windows' own device APIs.
// A small PowerShell helper (started the first time a panel needs it) answers one JSON line per request:
//   state            -> { wifi: 'On'|'Off'|null, bluetooth: 'On'|'Off'|null }
//   set <kind> <on>  -> { ok, status }          kind: wifi | bluetooth
//   devices          -> { devices: [{ name, connected }] }   paired Bluetooth devices

const { spawn } = require('child_process');

const PS = String.raw`
$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation` + '`' + String.raw`1' })[0]
function Await($op, [Type]$t) { $task = $asTaskGeneric.MakeGenericMethod($t).Invoke($null, @($op)); if ($task.Wait(5000)) { $task.Result } else { $null } }
try {
  $null = [Windows.Devices.Radios.Radio, Windows.System.Devices, ContentType = WindowsRuntime]
  $null = [Windows.Devices.Enumeration.DeviceInformation, Windows.Devices.Enumeration, ContentType = WindowsRuntime]
} catch { [Console]::Out.WriteLine('{"fatal":"' + ($_.Exception.Message -replace '[^A-Za-z0-9 .:_-]', '') + '"}'); [Console]::Out.Flush() }
function Radios() { Await ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]]) }
function Find($kind) { Radios() | Where-Object { $_.Kind -eq $kind } | Select-Object -First 1 }
$props = [string[]]@('System.Devices.Aep.IsConnected', 'System.Devices.Aep.IsPaired')
# Classic Bluetooth and Bluetooth LE association endpoints that are paired
$aqs = '(System.Devices.Aep.ProtocolId:="{e0cbf06c-cd8b-4647-bb8a-263b43f0f974}" OR System.Devices.Aep.ProtocolId:="{bb7bb05e-5972-42b5-94fc-76eaa7084d49}") AND System.Devices.Aep.IsPaired:=System.StructuredQueryType.Boolean#True'
[Console]::Out.WriteLine('{"ready":true}'); [Console]::Out.Flush()
while ($null -ne ($line = [Console]::In.ReadLine())) {
  try {
    $p = $line.Split(' ')
    switch ($p[0]) {
      'state' {
        $w = Find 'WiFi'; $b = Find 'Bluetooth'
        $o = @{ wifi = $(if ($w) { [string]$w.State } else { $null }); bluetooth = $(if ($b) { [string]$b.State } else { $null }) }
        [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress))
      }
      'set' {
        $r = Find $(if ($p[1] -eq 'wifi') { 'WiFi' } else { 'Bluetooth' })
        if (-not $r) { [Console]::Out.WriteLine('{"ok":false,"status":"none"}') }
        else {
          $want = $(if ($p[2] -eq '1') { [Windows.Devices.Radios.RadioState]::On } else { [Windows.Devices.Radios.RadioState]::Off })
          $s = Await ($r.SetStateAsync($want)) ([Windows.Devices.Radios.RadioAccessStatus])
          [Console]::Out.WriteLine((@{ ok = ([string]$s -eq 'Allowed'); status = [string]$s } | ConvertTo-Json -Compress))
        }
      }
      'devices' {
        $list = Await ([Windows.Devices.Enumeration.DeviceInformation]::FindAllAsync($aqs, $props, [Windows.Devices.Enumeration.DeviceInformationKind]::AssociationEndpoint)) ([Windows.Devices.Enumeration.DeviceInformationCollection])
        $seen = @{}; $out = @()
        foreach ($d in $list) {
          if (-not $d.Name -or $seen.ContainsKey($d.Name)) { continue }
          $seen[$d.Name] = 1
          $out += @{ name = $d.Name; connected = [bool]$d.Properties['System.Devices.Aep.IsConnected'] }
        }
        [Console]::Out.WriteLine((@{ devices = @($out) } | ConvertTo-Json -Compress -Depth 3))
      }
      default { [Console]::Out.WriteLine('{"error":"unknown"}') }
    }
  } catch { [Console]::Out.WriteLine('{"error":"' + ($_.Exception.Message -replace '[^A-Za-z0-9 .:_-]', '') + '"}') }
  [Console]::Out.Flush()
}
`;

let child = null, buf = '', queue = [], log = () => {}, dead = false, readyWait = null, failures = 0;

function start(opts = {}) {
  if (process.platform !== 'win32' || child || dead) return;
  if (opts.log) log = opts.log;
  try {
    child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(PS, 'utf16le').toString('base64')], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (e) { log('radios: could not start helper', e); dead = true; return; }
  let errText = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (d) => { if (errText.length < 2000) errText += d; });
  let readyResolve;
  readyWait = new Promise((r) => { readyResolve = r; });
  const readyTimer = setTimeout(() => readyResolve(false), 15000);
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      let o = null; try { o = JSON.parse(line); } catch (e) { continue; }
      if (o.ready) { clearTimeout(readyTimer); readyResolve(true); continue; }
      if (o.fatal) { log('radios helper could not load Windows device APIs:', o.fatal); continue; }
      if (o.error) log('radios helper:', o.error);
      const q = queue.shift(); if (q) { clearTimeout(q.t); q.resolve(o.error ? null : o); }
    }
  });
  child.on('exit', (code) => {
    log('radios helper stopped, code', code, errText ? '- ' + errText.replace(/\s+/g, ' ').slice(0, 600) : '');
    child = null; buf = ''; errText = '';
    readyResolve && readyResolve(false);
    queue.splice(0).forEach((q) => { clearTimeout(q.t); q.resolve(null); });
    if (++failures > 4) { dead = true; log('radios helper keeps stopping; Wi-Fi and Bluetooth switches turned off for this session'); }
  });
}

async function send(cmd, timeout = 6000) {
  if (!child) start();
  if (!child || !readyWait) return null;
  if (!(await readyWait)) return null;
  return new Promise((resolve) => {
    const q = { resolve, t: setTimeout(() => { const i = queue.indexOf(q); if (i >= 0) queue.splice(i, 1); resolve(null); }, timeout) };
    queue.push(q);
    try { child.stdin.write(cmd + '\n'); } catch (e) { resolve(null); }
  });
}

const onOff = (v) => (v === 'On' ? true : v === 'Off' ? false : null);
module.exports = {
  available: process.platform === 'win32',
  start,
  async state() { const r = await send('state'); return r ? { wifi: onOff(r.wifi), bluetooth: onOff(r.bluetooth) } : null; },
  async set(kind, on) {
    if (!['wifi', 'bluetooth'].includes(kind)) return null;
    return send(`set ${kind} ${on ? 1 : 0}`, 10000);
  },
  async devices() {
    const r = await send('devices', 10000);
    if (!r || !Array.isArray(r.devices)) return null;
    return r.devices.map((d) => ({ name: String(d.name || '').slice(0, 80), connected: !!d.connected })).filter((d) => d.name)
      .sort((a, b) => (b.connected - a.connected) || a.name.localeCompare(b.name));
  },
  stop() { if (child) { try { child.kill(); } catch (e) { /* ignore */ } child = null; } },
  PS,
};
