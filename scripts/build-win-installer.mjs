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

function readPackageVersion() {
  return readPackageJson().version;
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

function expandOutputDirectory(output, packageJson, builderConfig) {
  const productName = builderConfig.productName || packageJson.productName || packageJson.name || '';
  const authorName = typeof packageJson.author === 'string' ? packageJson.author : packageJson.author?.name || '';
  const macros = {
    name: packageJson.name || '',
    version: packageJson.version || '',
    productName,
    productFilename: productName,
    author: authorName,
    companyName: authorName,
  };
  // electron-builder expands directories.output without an arch. Mirror its
  // arch separator removal, then expand the common output path macros.
  const withoutArch = output
    .replace('-${arch}', '')
    .replace(' ${arch}', '')
    .replace('_${arch}', '')
    .replace('/${arch}', '');
  const expanded = withoutArch.replace(/\$\{([_a-zA-Z./*+]+)\}/g, (match, token) => {
    if (token === 'os') return 'win';
    if (token === 'arch') return '';
    if (token === 'platform') return process.platform;
    if (token === 'channel') return 'latest';
    if (token.startsWith('env.')) {
      const envName = token.slice('env.'.length);
      const value = process.env[envName];
      if (value == null) throw new Error(`electron-builder.cjs directories.output needs environment variable ${envName}.`);
      return value;
    }
    if (Object.prototype.hasOwnProperty.call(macros, token)) return macros[token];
    throw new Error(`electron-builder.cjs directories.output uses unsupported macro ${match}.`);
  });
  if (!expanded.trim()) throw new Error('electron-builder.cjs directories.output resolves to an empty path.');
  return expanded.trim();
}

function resolveArtifactName(builderConfig, packageJson) {
  const configured = builderConfig.nsis?.artifactName || builderConfig.win?.artifactName || builderConfig.artifactName;
  if (typeof configured === 'string' && configured.trim()) return configured.trim();
  if (configured != null && configured !== '' && typeof configured !== 'string') {
    throw new Error('electron-builder.cjs artifactName must be a string.');
  }
  const productName = builderConfig.productName || packageJson.productName || packageJson.name;
  if (typeof productName !== 'string' || !productName.trim()) {
    throw new Error('electron-builder.cjs needs a productName, win.artifactName, or package.json name for Windows installer cleanup.');
  }
  // Match electron-builder's default NSIS installer name for an x64 build.
  const defaultArch = builderConfig.win?.defaultArch || builderConfig.defaultArch || 'x64';
  const archSuffix = defaultArch === 'x64' ? '' : '-x64';
  return '${productName} Setup ${version}' + archSuffix + '.${ext}';
}

function loadCleanupConfig() {
  const builderConfig = loadBuilderConfig();
  const packageJson = readPackageJson();
  const output = builderConfig.directories?.output ?? 'dist';
  if (typeof output !== 'string' || !output.trim()) {
    throw new Error('electron-builder.cjs directories.output must be a non-empty string for Windows installer cleanup.');
  }
  return {
    directory: path.resolve(rootDir, expandOutputDirectory(output.trim(), packageJson, builderConfig)),
    artifactName: resolveArtifactName(builderConfig, packageJson),
  };
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function createWindowsInstallerMatcher(artifactName) {
  const placeholderPattern = /\$\{([^}]+)\}/g;
  let regexSource = '';
  let cursor = 0;
  let captureCount = 0;
  let versionCapture = -1;
  for (const match of artifactName.matchAll(placeholderPattern)) {
    regexSource += escapeRegExp(artifactName.slice(cursor, match.index));
    const token = match[1].trim();
    if (token === 'ext') {
      regexSource += 'exe';
    } else {
      captureCount += 1;
      if (token === 'version') {
        versionCapture = captureCount;
        // Greedy matching keeps prerelease versions such as 1.0.1-beta intact.
        regexSource += '(.+)';
      } else {
        regexSource += '([^/]+?)';
      }
    }
    cursor = match.index + match[0].length;
  }
  regexSource += escapeRegExp(artifactName.slice(cursor));
  if (versionCapture === -1) {
    throw new Error(`electron-builder.cjs win.artifactName must include \${version} (received "${artifactName}").`);
  }
  return {
    versionCapture,
    pattern: new RegExp(`^${regexSource}(?:\\.blockmap)?$`, 'i'),
  };
}

/**
 * Remove older Windows setup installers and block maps.
 * Cleanup runs only when a current-version installer exists, so a failed or
 * unpacked-only (--dir) build cannot delete the last usable installer.
 * The output folder and installer name pattern come from electron-builder.cjs
 * unless directory and artifactName are passed explicitly.
 */
export function removeOlderWindowsInstallers({ directory, version = readPackageVersion(), artifactName } = {}) {
  const cleanupConfig = directory == null || artifactName == null ? loadCleanupConfig() : null;
  const targetDirectory = directory ?? cleanupConfig.directory;
  const installerArtifactName = artifactName ?? cleanupConfig.artifactName;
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
    const match = matcher.pattern.exec(entry.name);
    if (match) installerEntries.push({ entry, versionInName: match[matcher.versionCapture] });
  }
  const currentVersion = String(version).toLowerCase();
  const isCurrentVersion = (versionInName) => versionInName.toLowerCase() === currentVersion;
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
