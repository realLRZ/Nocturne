'use strict';
// Per-app volume mixer. Windows keeps one "audio session" per app; a small helper (PowerShell running a few
// lines of C#, compiled on the fly by Windows itself) lists the sessions and changes their volume.
// The helper is only started the first time the mixer is opened, and answers one JSON line per request.

const { spawn } = require('child_process');

const CS = String.raw`
using System; using System.Text; using System.Diagnostics; using System.Runtime.InteropServices;
namespace NocMix {
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCo {}
  [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator { [PreserveSig] int EnumAudioEndpoints(int a, int b, IntPtr c); [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice dev); }
  [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice { [PreserveSig] int Activate(ref Guid iid, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
  [Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionManager2 { [PreserveSig] int GetAudioSessionControl(IntPtr a, int b, IntPtr c); [PreserveSig] int GetSimpleAudioVolume(IntPtr a, int b, IntPtr c); [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator e); }
  [Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionEnumerator { [PreserveSig] int GetCount(out int n); [PreserveSig] int GetSession(int i, out IAudioSessionControl2 s); }
  [Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionControl2 {
    [PreserveSig] int GetState(out int s);
    [PreserveSig] int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string n);
    [PreserveSig] int SetDisplayName(IntPtr a, IntPtr b); [PreserveSig] int GetIconPath(IntPtr a); [PreserveSig] int SetIconPath(IntPtr a, IntPtr b);
    [PreserveSig] int GetGroupingParam(IntPtr a); [PreserveSig] int SetGroupingParam(IntPtr a, IntPtr b);
    [PreserveSig] int RegisterAudioSessionNotification(IntPtr a); [PreserveSig] int UnregisterAudioSessionNotification(IntPtr a);
    [PreserveSig] int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string s);
    [PreserveSig] int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string s);
    [PreserveSig] int GetProcessId(out uint pid);
    [PreserveSig] int IsSystemSoundsSession();
  }
  [Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ISimpleAudioVolume { [PreserveSig] int SetMasterVolume(float v, ref Guid ctx); [PreserveSig] int GetMasterVolume(out float v); [PreserveSig] int SetMute(bool m, ref Guid ctx); [PreserveSig] int GetMute(out bool m); }
  [Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioMeterInformation { [PreserveSig] int GetPeakValue(out float p); }
  [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioEndpointVolume {
    [PreserveSig] int RegisterControlChangeNotify(IntPtr a); [PreserveSig] int UnregisterControlChangeNotify(IntPtr a); [PreserveSig] int GetChannelCount(out int n);
    [PreserveSig] int SetMasterVolumeLevel(float l, ref Guid c); [PreserveSig] int SetMasterVolumeLevelScalar(float l, ref Guid c);
    [PreserveSig] int GetMasterVolumeLevel(out float l); [PreserveSig] int GetMasterVolumeLevelScalar(out float l);
    [PreserveSig] int SetChannelVolumeLevel(uint ch, float l, ref Guid c); [PreserveSig] int SetChannelVolumeLevelScalar(uint ch, float l, ref Guid c);
    [PreserveSig] int GetChannelVolumeLevel(uint ch, out float l); [PreserveSig] int GetChannelVolumeLevelScalar(uint ch, out float l);
    [PreserveSig] int SetMute(bool m, ref Guid c); [PreserveSig] int GetMute(out bool m);
  }
  public static class Mixer {
    static Guid none = Guid.Empty;
    static IMMDevice Device() { var e = (IMMDeviceEnumerator)(new MMDeviceEnumeratorCo()); IMMDevice d; Marshal.ThrowExceptionForHR(e.GetDefaultAudioEndpoint(0, 1, out d)); return d; }
    static object Act(IMMDevice d, string iid) { Guid g = new Guid(iid); object o; Marshal.ThrowExceptionForHR(d.Activate(ref g, 23, IntPtr.Zero, out o)); return o; }
    static string Esc(string s) { if (s == null) return ""; var b = new StringBuilder(); foreach (char c in s) { if (c == '"' || c == '\\') { b.Append('\\'); b.Append(c); } else if (c < 32) b.Append(' '); else b.Append(c); } return b.ToString(); }
    public static string List() {
      var d = Device();
      var ep = (IAudioEndpointVolume)Act(d, "5CDF2C82-841E-4546-9722-0CF74078229A");
      float mv; bool mm; ep.GetMasterVolumeLevelScalar(out mv); ep.GetMute(out mm);
      var mgr = (IAudioSessionManager2)Act(d, "77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F");
      IAudioSessionEnumerator en; mgr.GetSessionEnumerator(out en);
      int n; en.GetCount(out n);
      var sb = new StringBuilder();
      sb.Append("{\"master\":").Append(mv.ToString(System.Globalization.CultureInfo.InvariantCulture)).Append(",\"masterMute\":").Append(mm ? "true" : "false").Append(",\"apps\":[");
      bool first = true;
      for (int i = 0; i < n; i++) {
        IAudioSessionControl2 s; if (en.GetSession(i, out s) != 0 || s == null) continue;
        int state; s.GetState(out state); if (state == 2) continue;        // expired
        uint pid; s.GetProcessId(out pid);
        bool sys = s.IsSystemSoundsSession() == 0;
        var vol = (ISimpleAudioVolume)s; float v; bool m; vol.GetMasterVolume(out v); vol.GetMute(out m);
        float peak = 0; try { ((IAudioMeterInformation)s).GetPeakValue(out peak); } catch {}
        string name = "", path = "";
        if (sys) name = "System sounds";
        else { try { var p = Process.GetProcessById((int)pid); name = p.ProcessName; try { path = p.MainModule.FileName; var fd = p.MainModule.FileVersionInfo.FileDescription; if (!String.IsNullOrWhiteSpace(fd)) name = fd; } catch {} } catch { continue; } }
        if (!first) sb.Append(','); first = false;
        sb.Append("{\"pid\":").Append(pid).Append(",\"name\":\"").Append(Esc(name)).Append("\",\"path\":\"").Append(Esc(path))
          .Append("\",\"volume\":").Append(v.ToString(System.Globalization.CultureInfo.InvariantCulture)).Append(",\"mute\":").Append(m ? "true" : "false")
          .Append(",\"peak\":").Append(peak.ToString(System.Globalization.CultureInfo.InvariantCulture)).Append(",\"active\":").Append(state == 1 ? "true" : "false")
          .Append(",\"system\":").Append(sys ? "true" : "false").Append('}');
      }
      sb.Append("]}");
      return sb.ToString();
    }
    static void EachSession(uint pid, Action<ISimpleAudioVolume> f) {
      var mgr = (IAudioSessionManager2)Act(Device(), "77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F");
      IAudioSessionEnumerator en; mgr.GetSessionEnumerator(out en); int n; en.GetCount(out n);
      for (int i = 0; i < n; i++) { IAudioSessionControl2 s; if (en.GetSession(i, out s) != 0 || s == null) continue; uint p; s.GetProcessId(out p); if (p == pid) f((ISimpleAudioVolume)s); }
    }
    public static void SetVolume(uint pid, float v) { EachSession(pid, x => x.SetMasterVolume(Math.Max(0f, Math.Min(1f, v)), ref none)); }
    public static void SetMute(uint pid, bool m) { EachSession(pid, x => x.SetMute(m, ref none)); }
    public static void SetMaster(float v) { var ep = (IAudioEndpointVolume)Act(Device(), "5CDF2C82-841E-4546-9722-0CF74078229A"); ep.SetMasterVolumeLevelScalar(Math.Max(0f, Math.Min(1f, v)), ref none); }
    public static void SetMasterMute(bool m) { var ep = (IAudioEndpointVolume)Act(Device(), "5CDF2C82-841E-4546-9722-0CF74078229A"); ep.SetMute(m, ref none); }
  }
}
`;

const PS = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$cs = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(CS, 'utf8').toString('base64')}'))
try { Add-Type -TypeDefinition $cs -Language CSharp } catch { [Console]::Out.WriteLine('{"error":"compile"}'); exit 1 }
[Console]::Out.WriteLine('{"ready":true}'); [Console]::Out.Flush()
$inv = [System.Globalization.CultureInfo]::InvariantCulture
while ($null -ne ($line = [Console]::In.ReadLine())) {
  try {
    $p = $line.Split(' ')
    switch ($p[0]) {
      'list' { [Console]::Out.WriteLine([NocMix.Mixer]::List()) }
      'vol' { [NocMix.Mixer]::SetVolume([uint32]$p[1], [single]::Parse($p[2], $inv)); [Console]::Out.WriteLine('{"ok":true}') }
      'mute' { [NocMix.Mixer]::SetMute([uint32]$p[1], $p[2] -eq '1'); [Console]::Out.WriteLine('{"ok":true}') }
      'master' { [NocMix.Mixer]::SetMaster([single]::Parse($p[1], $inv)); [Console]::Out.WriteLine('{"ok":true}') }
      'mastermute' { [NocMix.Mixer]::SetMasterMute($p[1] -eq '1'); [Console]::Out.WriteLine('{"ok":true}') }
      default { [Console]::Out.WriteLine('{"error":"unknown"}') }
    }
  } catch { [Console]::Out.WriteLine('{"error":"' + ($_.Exception.Message -replace '[^A-Za-z0-9 .:_-]', '') + '"}') }
  [Console]::Out.Flush()
}
`;

let child = null, buf = '', queue = [], log = () => {}, dead = false, readyWait = null;

function start(opts) {
  if (process.platform !== 'win32' || child || dead) return;
  log = opts.log || log;
  try {
    child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(PS, 'utf16le').toString('base64')], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  } catch (e) { log('mixer: could not start helper', e); dead = true; return; }
  let readyResolve;
  readyWait = new Promise((r) => { readyResolve = r; });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      let o = null; try { o = JSON.parse(line); } catch (e) { continue; }
      if (o.ready) { readyResolve(true); continue; }
      if (o.error === 'compile') { log('mixer: helper could not compile'); dead = true; readyResolve(false); continue; }
      const q = queue.shift(); if (q) { clearTimeout(q.t); q.resolve(o); }
    }
  });
  child.on('exit', () => { child = null; readyResolve && readyResolve(false); queue.splice(0).forEach((q) => { clearTimeout(q.t); q.resolve(null); }); });
}

async function send(cmd) {
  if (!child) start({});
  if (!child || !readyWait) return null;
  if (!(await readyWait)) return null;
  return new Promise((resolve) => {
    const q = { resolve, t: setTimeout(() => { const i = queue.indexOf(q); if (i >= 0) queue.splice(i, 1); resolve(null); }, 4000) };
    queue.push(q);
    try { child.stdin.write(cmd + '\n'); } catch (e) { resolve(null); }
  });
}

const clamp = (v) => Math.max(0, Math.min(1, Number(v) || 0)).toFixed(3);
module.exports = {
  available: process.platform === 'win32',
  start,
  list: () => send('list'),
  setVolume: (pid, v) => send(`vol ${Number(pid) >>> 0} ${clamp(v)}`),
  setMute: (pid, m) => send(`mute ${Number(pid) >>> 0} ${m ? 1 : 0}`),
  setMaster: (v) => send(`master ${clamp(v)}`),
  setMasterMute: (m) => send(`mastermute ${m ? 1 : 0}`),
  stop() { if (child) { try { child.kill(); } catch (e) { /* ignore */ } child = null; } },
  CS,
};
