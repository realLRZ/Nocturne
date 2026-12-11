'use strict';
// Loads src/win.js as if on Windows (with simulated DLLs) and checks that every win.* function
// main.js uses exists and runs. Catches the mistakes the Linux preview can't. Run: node build/check-windows.js
const path = require('path');
const fs = require('fs');
const Module = require('module');
const realKoffi = require('koffi');

const calls = [];
let protoN = 0;
const fakeKoffi = Object.assign(Object.create(realKoffi), {
  load(dll) {
    return {
      func(proto) {
        realKoffi.proto(proto.replace(/__stdcall (\w+)\(/, (m, n) => `__stdcall CHK${protoN++}_${n}(`)); // must parse
        const name = /(\w+)\(/.exec(proto.replace(/^.*__stdcall /, ''))[1];
        const fn = (...args) => {
          calls.push(name);
          if (name === 'GetWindowRect' && args[1]) Object.assign(args[1], { left: 0, top: 0, right: 100, bottom: 100 });
          if (name === 'GetSystemPowerStatus' && args[0]) { Object.assign(args[0], { ACLineStatus: 0, BatteryFlag: 1, BatteryLifePercent: 64, SystemStatusFlag: 0, BatteryLifeTime: 3600, BatteryFullLifeTime: 0 }); return true; }
          if (/^(FindWindow|GetForegroundWindow|GetShellWindow|MonitorFromWindow|CreateWindowExW|GetModuleHandleW)/.test(name)) return 0x1234n;
          if (name === 'RegisterClassExW') return 1;
          return /^(EnumWindows|GetWindowRect|GetMonitorInfoW|SetWindowPos|ShowWindow|IsWindow)$/.test(name) ? true : 0;
        };
        fn.async = (...args) => { const cb = args.pop(); calls.push(name + '.async'); setTimeout(() => cb(null, 0), 5); };
        return fn;
      },
    };
  },
});
const origLoad = Module._load;
Module._load = function (req, ...rest) { return req === 'koffi' ? fakeKoffi : origLoad.call(this, req, ...rest); };
const realPlatform = process.platform;
Object.defineProperty(process, 'platform', { value: 'win32' });
const winPath = path.join(__dirname, '..', 'src', 'win.js');
const win = require(winPath);
const trayPath = path.join(__dirname, '..', 'src', 'tray.js');
const trayMod = require(trayPath);
Object.defineProperty(process, 'platform', { value: realPlatform });

let failures = 0;
const fail = (m) => { failures++; console.error('FAIL', m); };

// 1. Windows export must have everything the stub has
delete require.cache[winPath];
const stub = require(winPath);
for (const k of Object.keys(stub)) if (!(k in win)) fail(`Windows build is missing win.${k}`);
if (win.available !== true) fail('Windows build is not marked available');

// 1b. koffi.view makes an external buffer, which Electron refuses at run time ("This runtime does not support external buffers")
for (const f of fs.readdirSync(path.join(__dirname, '..', 'src'))) {
  if (f.endsWith('.js') && /koffi\.view\(/.test(fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8'))) fail(`src/${f} uses koffi.view(), which doesn't work inside Electron; use koffi.decode() to copy instead`);
}

// 2. Every win.* used in main.js must exist
const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
const used = [...new Set([...main.matchAll(/(?<![.\w])win\.(\w+)/g)].map((m) => m[1]))];
for (const k of used) if (!(k in win)) fail(`main.js uses win.${k} but the Windows build doesn't have it`);

// 3. Call each one the way main.js does
const handle = Buffer.alloc(8); handle.writeBigUInt64LE(0x5678n);
(async () => {
  const tries = [
    ['hideTaskbar', () => win.hideTaskbar(false)], ['hideTaskbarIfVisible', () => win.hideTaskbarIfVisible(false)],
    ['showTaskbar', () => win.showTaskbar()], ['getWorkArea', () => win.getWorkArea()],
    ['getAutoHide', () => win.getAutoHide()], ['setAutoHide', () => win.setAutoHide(true)], ['setAutoHideSync', () => win.setAutoHideSync(false)],
    ['appbarSet', () => win.appbarSet(handle, { left: 0, top: 0, right: 1920, bottom: 1080 }, 76)],
    ['appbarRemove', () => win.appbarRemove(handle)], ['appbarRemoveSync', () => win.appbarRemoveSync(handle)],
    ['setWindowPos', () => win.setWindowPos(handle, { x: 0, y: 520, width: 1920, height: 560 })], ['getWindowRect', () => win.getWindowRect(handle)],
    ['listWindows', () => win.listWindows(1)], ['foreground', () => win.foreground()], ['activate', () => win.activate('4660')],
    ['isFullscreenForeground', () => win.isFullscreenForeground(1)], ['registerShellHook', () => win.registerShellHook(handle)], ['unregisterShellHook', () => win.unregisterShellHook(handle)], ['foregroundRect', () => win.foregroundRect(1)], ['explorerTrayHandle', () => win.explorerTrayHandle()], ['appbarSetTop', () => win.appbarSet(handle, { left: 0, top: 0, right: 1920, bottom: 1080 }, 76, 'top')], ['appbarSetLeft', () => win.appbarSet(handle, { left: 0, top: 0, right: 1920, bottom: 1080 }, 76, 'left')], ['getPlacement', () => win.getPlacement('4660')], ['setPlacement', () => win.setPlacement('4660', { maximized: false, rect: { left: 0, top: 0, right: 800, bottom: 600 } })], ['clipboardSeq', () => win.clipboardSeq()], ['tapKeys', () => win.tapKeys([0x5b])], ['lock', () => win.lock()],
    ['regBinary', () => win.regBinary('Software\\X', 'Y')], ['regString', () => win.regString('Software\\X', 'Y')], ['sessionId', () => win.sessionId()], ['powerStatus', () => win.powerStatus()],
    ['desktops', () => { const d = require('../src/desktops').read(win); if (!d || !Array.isArray(d.desktops)) throw new Error('desktops.read gave ' + JSON.stringify(d)); }],
  ];
  for (const [name, f] of tries) {
    try { await f(); } catch (e) { fail(`win.${name}() threw: ${e.message}`); }
  }
  // Tray module: loads, starts, lists, clicks and stops without throwing
  try {
    if (trayMod.available !== true) fail('tray module is not marked available on Windows');
    const ok = trayMod.start({ log: () => {}, onChange: () => {}, toImage: () => '' });
    if (!ok) fail('tray.start() returned false with a working (simulated) Windows');
    trayMod.keepOnTop(); trayMod.list(); trayMod.click('none', 'left', 1, 1); trayMod.stop();
  } catch (e) { fail('tray module threw: ' + e.message); }
  if (failures) { console.error(`${failures} problem(s) in the Windows build`); process.exit(1); }
  console.log(`Windows check passed: ${Object.keys(win).length} functions, ${used.length} used by main.js, ${calls.length} native calls simulated`);
})();
