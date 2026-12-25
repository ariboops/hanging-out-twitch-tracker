// Builds the Windows x64 NSIS installer from any supported host.
// On Linux, electron-builder normally runs the first-pass installer under Wine
// to create the uninstaller. This helper uses electron-builder's own
// UninstallerReader extractor instead (the same fallback electron-builder uses
// on macOS Catalina), so no Wine install or temporary Wine shim is needed.
// After a successful build, older Windows installer and .blockmap files are
// removed from the output folder and filename pattern configured in
// electron-builder.cjs, leaving only the current version's installers.
// Run with: npm run dist:win
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readPackageJson() {
  return JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
}

function electronBuilderRequire() {
  return createRequire(require.resolve('electron-builder'));
}

function loadBuilderConfig() {
  const configPath = require.resolve(path.join(rootDir, 'electron-builder.cjs'));
  // Read the config fresh so cleanup follows config changes, even in one process.
  delete require.cache[configPath];
  let builderConfig = require(configPath);
  if (typeof builderConfig === 'function') {
    builderConfig = builderConfig({ packageKey: 'build', configFilename: 'electron-builder', projectDir: rootDir });
  }
  if (builderConfig && typeof builderConfig.then === 'function') {
    throw new Error('electron-builder.cjs must export a config object or a synchronous function for Windows installer cleanup.');
  }
  if (!builderConfig || typeof builderConfig !== 'object' || Array.isArray(builderConfig)) {
    throw new Error('electron-builder.cjs must export a config object for Windows installer cleanup.');
  }
  return builderConfig;
}

function resolveArtifactName(builderConfig, appInfo) {
  const configured = builderConfig.nsis?.artifactName || builderConfig.win?.artifactName || builderConfig.artifactName;
  if (typeof configured === 'string' && configured.trim()) return configured.trim();
  if (configured != null && configured !== '' && typeof configured !== 'string') {
    throw new Error('electron-builder.cjs artifactName must be a string.');
  }
  if (!appInfo.sanitizedProductName) {
    throw new Error('electron-builder.cjs needs a productName, win.artifactName, or package.json name for Windows installer cleanup.');
  }
  // Match electron-builder's default NSIS installer name for an x64 build.
  const defaultArch = builderConfig.win?.defaultArch || builderConfig.defaultArch || 'x64';
  const archSuffix = defaultArch === 'x64' ? '' : '-x64';
  return `${appInfo.sanitizedProductName} Setup \${version}${archSuffix}.$\{ext}`;
}

function loadCleanupConfig() {
  const builderConfig = loadBuilderConfig();
  const builderRequire = electronBuilderRequire();
  const { AppInfo } = builderRequire('app-builder-lib/out/appInfo.js');
  const { expandMacro } = builderRequire('app-builder-lib/out/util/macroExpander.js');
  const { normalizePackageData } = builderRequire('app-builder-lib/out/util/normalizePackageData.js');
  const packageJson = readPackageJson();
  const metadata = { ...packageJson };
  normalizePackageData(metadata);
  const appInfo = new AppInfo({ metadata, config: builderConfig, devMetadata: metadata, framework: {} }, null, builderConfig.win ?? null, false);
  const output = builderConfig.directories?.output ?? 'dist';
  if (typeof output !== 'string' || !output.trim()) {
    throw new Error('electron-builder.cjs directories.output must be a non-empty string for Windows installer cleanup.');
  }
  const expandedOutput = expandMacro(output, null, appInfo, { os: 'win' });
  if (!expandedOutput.trim()) throw new Error('electron-builder.cjs directories.output resolves to an empty path.');
  return {
    version: appInfo.version,
    directory: path.resolve(rootDir, expandedOutput),
    artifactName: resolveArtifactName(builderConfig, appInfo),
  };
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function createWindowsInstallerMatcher(artifactName) {
  const versionTokenCount = artifactName.split('${version}').length - 1;
  if (versionTokenCount !== 1) {
    throw new Error(`electron-builder.cjs artifactName must include \${version} once (received "${artifactName}").`);
  }
  const pattern = artifactName
    .split(/(\$\{[^}]+\})/)
    .map((part) => {
      if (!/^\$\{[^}]+\}$/.test(part)) return escapeRegExp(part);
      const token = part.slice(2, -1).trim();
      if (token === 'version') return '(?<version>.+?)';
      if (token === 'arch') return '(?:x64|ia32|arm64|armv7l|universal)';
      if (token === 'ext') return 'exe';
      return '.+?';
    })
    .join('');
  return new RegExp(`^${pattern}(?:\\.blockmap)?$`, 'i');
}

/**
 * Remove older Windows setup installers and block maps.
 * Cleanup runs only when a current-version installer exists, so a failed or
 * unpacked-only (--dir) build cannot delete the last usable installer.
 * The output folder and installer name pattern come from electron-builder.cjs
 * unless directory and artifactName are passed explicitly.
 */
export function removeOlderWindowsInstallers({ directory, version, artifactName } = {}) {
  const cleanupConfig = directory == null || artifactName == null || version == null ? loadCleanupConfig() : null;
  const targetDirectory = directory ?? cleanupConfig.directory;
  const installerArtifactName = artifactName ?? cleanupConfig.artifactName;
  const targetVersion = String(version ?? cleanupConfig.version).toLowerCase();
  const matcher = createWindowsInstallerMatcher(installerArtifactName);
  let entries;
  try {
    entries = fs.readdirSync(targetDirectory, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
  const installerEntries = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const match = matcher.exec(entry.name);
    if (match) installerEntries.push({ entry, versionInName: match.groups.version });
  }
  const isCurrentVersion = (versionInName) => versionInName.toLowerCase() === targetVersion;
  const hasCurrentInstaller = installerEntries.some(
    ({ entry, versionInName }) => isCurrentVersion(versionInName) && !entry.name.toLowerCase().endsWith('.blockmap'),
  );
  if (!hasCurrentInstaller) return [];
  const removed = [];
  for (const { entry, versionInName } of installerEntries) {
    if (isCurrentVersion(versionInName)) continue;
    fs.rmSync(path.join(targetDirectory, entry.name));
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
  const builderRequire = electronBuilderRequire();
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
