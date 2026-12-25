// Builds the Windows x64 NSIS installer from any supported host.
// On Linux, electron-builder normally runs the first-pass installer under Wine
// to create the uninstaller. This helper uses electron-builder's own
// UninstallerReader extractor instead (the same fallback electron-builder uses
// on macOS Catalina), so no Wine install or temporary Wine shim is needed.
// After a successful build, older HangingOut-Setup-*.exe and *.exe.blockmap
// files are removed from release, leaving only the current version's installers.
// Run with: npm run dist:win
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const releaseDir = path.join(rootDir, 'release');
const windowsInstallerPattern = /^HangingOut-Setup-.*\.exe(?:\.blockmap)?$/i;

function readPackageVersion() {
  return JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8')).version;
}

/**
 * Remove older Windows setup installers and block maps.
 * Cleanup runs only when a current-version installer exists, so a failed or
 * unpacked-only (--dir) build cannot delete the last usable installer.
 */
export function removeOlderWindowsInstallers({ directory = releaseDir, version = readPackageVersion() } = {}) {
  let entries;
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
  const keepPrefix = `HangingOut-Setup-${version}-`.toLowerCase();
  const setupEntries = entries.filter((entry) => entry.isFile() && windowsInstallerPattern.test(entry.name));
  const currentInstallerReady = setupEntries.some((entry) => {
    const name = entry.name.toLowerCase();
    return name.startsWith(keepPrefix) && name.endsWith('.exe');
  });
  if (!currentInstallerReady) return [];
  const removed = [];
  for (const entry of setupEntries) {
    if (entry.name.toLowerCase().startsWith(keepPrefix)) continue;
    fs.rmSync(path.join(directory, entry.name));
    removed.push(entry.name);
  }
  return removed;
}

function logRemovedInstallerFiles() {
  for (const name of removeOlderWindowsInstallers()) {
    console.log(`  • removed older Windows installer file: ${name}`);
  }
}

function runBuild() {
  const electronBuilderVersion = require('electron-builder/package.json').version;
  const builderRequire = createRequire(require.resolve('electron-builder'));
  const { WineVmManager } = builderRequire('app-builder-lib/out/vm/WineVm.js');
  const { UninstallerReader } = builderRequire('app-builder-lib/out/targets/nsis/nsisUtil.js');

  if (process.platform === 'linux') {
    // Targeted at electron-builder 26.18.0: NsisTarget's uninstaller pass calls
    // WineVmManager.exec() with __COMPAT_LAYER=RunAsInvoker.
    if (typeof WineVmManager?.prototype?.exec !== 'function' || typeof UninstallerReader?.exec !== 'function') {
      throw new Error(
        `The Linux Windows-installer fallback needs electron-builder internals from 26.18.0 (loaded ${electronBuilderVersion}).`,
      );
    }
    const originalExec = WineVmManager.prototype.exec;
    WineVmManager.prototype.exec = async function exec(file, args = [], options = {}, isLogOutIfDebug = true) {
      // NsisTarget calls exec() with these options to run the uninstaller generator installer.
      const isNsisUninstallerRun =
        args.length === 0 &&
        typeof file === 'string' &&
        file.toLowerCase().endsWith('.exe') &&
        options?.env?.__COMPAT_LAYER === 'RunAsInvoker';
      if (isNsisUninstallerRun) {
        const uninstallerPath = path.join(path.dirname(file), `${path.basename(file, 'exe')}__uninstaller.exe`);
        await UninstallerReader.exec(file, uninstallerPath);
        console.log(`  • extracted NSIS uninstaller with electron-builder UninstallerReader (no Wine): ${path.basename(uninstallerPath)}`);
        return '';
      }
      return originalExec.call(this, file, args, options, isLogOutIfDebug);
    };
  }

  const cliPath = require.resolve('electron-builder/cli.js');
  const extraArgs = process.argv.slice(2);
  const wantsHelp = extraArgs.some((arg) => arg === '--help' || arg === '-h');
  if (!wantsHelp) {
    process.once('beforeExit', () => {
      if ((process.exitCode ?? 0) !== 0) return;
      logRemovedInstallerFiles();
    });
  }
  process.argv = [process.argv[0], cliPath, '--win', '--x64', '--publish', 'never', ...extraArgs];
  require(cliPath);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runBuild();
}
