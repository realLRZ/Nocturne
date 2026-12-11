'use strict';
// Builds the Windows x64 app folder and zip: node build/package.js
const { packager } = require('@electron/packager');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const root = path.join(__dirname, '..');
const out = path.join(root, 'dist');
// The Windows build of koffi (the native bridge) is a separate npm package; fetch it once into build/.cache
function koffiWindowsPackage() {
  if (process.env.KOFFI_WIN) return process.env.KOFFI_WIN;
  const ver = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'node_modules', 'koffi', 'package.json'), 'utf8')).version;
  const cache = path.join(__dirname, '.cache', `koffi-win32-x64-${ver}`);
  if (fs.existsSync(path.join(cache, 'win32_x64', 'koffi.node'))) return cache;
  fs.mkdirSync(path.dirname(cache), { recursive: true });
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'koffi-'));
  const tgz = execSync(`npm pack @koromix/koffi-win32-x64@${ver} --silent`, { cwd: tmp }).toString().trim().split('\n').pop();
  execSync(`tar xzf "${tgz}"`, { cwd: tmp });
  fs.rmSync(cache, { recursive: true, force: true });
  fs.cpSync(path.join(tmp, 'package'), cache, { recursive: true });
  return cache;
}
const koffiWin = koffiWindowsPackage();

(async () => {
  // Refuse to build if the Windows code path is broken
  execSync('node "' + path.join(__dirname, 'check-windows.js') + '"', { stdio: 'inherit' });
  fs.rmSync(out, { recursive: true, force: true });
  const [dir] = await packager({
    dir: root, out, platform: 'win32', arch: 'x64', overwrite: true, asar: false, prune: true,
    name: 'Nocturne', executableName: 'Nocturne', icon: path.join(__dirname, 'icon.ico'),
    appCopyright: 'MIT licence', appVersion: require('../package.json').version,
    win32metadata: { CompanyName: 'Nocturne', FileDescription: 'Nocturne taskbar', ProductName: 'Nocturne' },
    ignore: [/^\/dist/, /^\/docs/, /^\/LICENSE$/, /^\/\.gitignore$/, /^\/build/, /^\/test/, /^\/\.git/, /\.md$/],
  });
  // Keep only the runtime dependency (koffi) and swap in its Windows binary
  const nm = path.join(dir, 'resources', 'app', 'node_modules');
  for (const d of fs.readdirSync(nm)) if (d !== 'koffi') fs.rmSync(path.join(nm, d), { recursive: true, force: true });
  fs.rmSync(path.join(nm, 'koffi', 'vendor'), { recursive: true, force: true });
  fs.rmSync(path.join(nm, 'koffi', 'doc'), { recursive: true, force: true });
  const mods = path.join(dir, 'resources', 'app', 'node_modules', '@koromix');
  fs.rmSync(mods, { recursive: true, force: true });
  fs.mkdirSync(mods, { recursive: true });
  fs.cpSync(koffiWin, path.join(mods, 'koffi-win32-x64'), { recursive: true });
  fs.copyFileSync(path.join(__dirname, 'Restore Windows taskbar.cmd'), path.join(dir, 'Restore Windows taskbar.cmd'));
  fs.copyFileSync(path.join(__dirname, 'READ ME FIRST.txt'), path.join(dir, 'READ ME FIRST.txt'));
  const final = path.join(out, 'Nocturne');
  fs.renameSync(dir, final);
  execSync(`cd "${out}" && zip -qr -9 "Nocturne-${require('../package.json').version}-windows-x64.zip" Nocturne`);
  // Small update file for auto-updates (just resources/app) and its checksum
  const ver = require('../package.json').version;
  const appZip = `nocturne-app-${ver}.zip`;
  execSync(`cd "${path.join(final, 'resources', 'app')}" && zip -qr -9 "${path.join(out, appZip)}" .`);
  const sha = require('crypto').createHash('sha256').update(fs.readFileSync(path.join(out, appZip))).digest('hex');
  fs.writeFileSync(path.join(out, appZip + '.sha256'), `${sha}  ${appZip}\n`);
  console.log('Update file', appZip, (fs.statSync(path.join(out, appZip)).size / 1e6).toFixed(1) + ' MB');
  console.log('Built', final);
})().catch((e) => { console.error(e); process.exit(1); });
