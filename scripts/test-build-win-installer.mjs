// Checks Windows installer cleanup after successful builds and skips cleanup after failed builds.
// Run: npm run test:win-helper
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Keep the temp project inside the repo so Node finds the installed electron-builder package.
const tempRoot = fs.mkdtempSync(path.join(ROOT, '.tmp-win-helper-test-'));
const helperPath = path.join(tempRoot, 'scripts', 'build-win-installer.mjs');
const packagePath = path.join(tempRoot, 'package.json');
const configPath = path.join(tempRoot, 'electron-builder.cjs');

let passed = 0;
const failures = [];
function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`PASS ${name}`);
  } else {
    failures.push(name);
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function writeProject({ version, config, packageJson = {} }) {
  fs.writeFileSync(packagePath, JSON.stringify({ name: 'helper-test-app', productName: 'Helper Test App', version, ...packageJson }));
  fs.writeFileSync(configPath, Array.isArray(config) ? `${config.join('\n')}\n` : config);
}

function writeFiles(relativeDir, files) {
  const dir = path.join(tempRoot, relativeDir);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const file of files) fs.writeFileSync(path.join(dir, file), 'x');
  return dir;
}

const sameList = (actual, expected) => JSON.stringify(actual) === JSON.stringify(expected);

function checkCleanup(cleanup, label, dir, expectedRemoved, expectedLeft) {
  const removed = cleanup().sort();
  check(`${label} removes old Windows installers`, sameList(removed, expectedRemoved), JSON.stringify(removed));
  const left = fs.readdirSync(dir).sort();
  check(`${label} keeps current files and metadata`, sameList(left, expectedLeft), JSON.stringify(left));
}

try {
  fs.mkdirSync(path.dirname(helperPath), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'scripts', 'build-win-installer.mjs'), helperPath);
  const { removeOlderWindowsInstallers } = await import(pathToFileURL(helperPath).href);

  // A changed config folder, placeholder path, and installer prefix.
  writeProject({
    version: '2.3.4',
    config: [
      'module.exports = {',
      "  directories: { output: 'out/${os}/${arch}' },",
      "  win: { artifactName: 'Custom-Setup-${version}-${arch}.${ext}' },",
      '};',
    ],
  });
  const customDir = writeFiles('out/win', [
    'Custom-Setup-2.3.3-x64.exe',
    'Custom-Setup-2.3.3-x64.exe.blockmap',
    'Custom-Setup-2.3.4-x64.exe',
    'Custom-Setup-2.3.4-x64.exe.blockmap',
    'HangingOut-Setup-1.0.0-x64.exe',
    'latest.yml',
  ]);
  checkCleanup(
    removeOlderWindowsInstallers,
    'config changes',
    customDir,
    ['Custom-Setup-2.3.3-x64.exe', 'Custom-Setup-2.3.3-x64.exe.blockmap'],
    ['Custom-Setup-2.3.4-x64.exe', 'Custom-Setup-2.3.4-x64.exe.blockmap', 'HangingOut-Setup-1.0.0-x64.exe', 'latest.yml'],
  );

  // The same imported helper picks up a new config with output and name defaults.
  writeProject({ version: '2.3.4', packageJson: { productName: 'Demo: App' }, config: "module.exports = { productName: 'Demo: App' };\n" });
  const defaultDir = writeFiles('dist', [
    'Demo App Setup 2.3.3.exe',
    'Demo App Setup 2.3.3.exe.blockmap',
    'Demo App Setup 2.3.4.exe',
    'Demo App Setup 2.3.4.exe.blockmap',
    'latest.yml',
  ]);
  checkCleanup(
    removeOlderWindowsInstallers,
    'defaults',
    defaultDir,
    ['Demo App Setup 2.3.3.exe', 'Demo App Setup 2.3.3.exe.blockmap'],
    ['Demo App Setup 2.3.4.exe', 'Demo App Setup 2.3.4.exe.blockmap', 'latest.yml'],
  );

  // A failed build must leave the previous installer files in place.
  writeProject({
    version: '2.3.4',
    config: [
      'module.exports = {',
      "  directories: { output: 'failed-out' },",
      "  win: { artifactName: 'HangingOut-Setup-${version}-${arch}.${ext}' },",
      '};',
    ],
  });
  const failedDir = writeFiles('failed-out', [
    'HangingOut-Setup-2.3.3-x64.exe',
    'HangingOut-Setup-2.3.3-x64.exe.blockmap',
    'HangingOut-Setup-2.3.4-x64.exe',
  ]);
  const env = { ...process.env };
  delete env.TWITCH_CLIENT_ID;
  delete env.TWITCH_CLIENT_SECRET;
  delete env.UPDATE_FEED_URL;
  const failedBuild = spawnSync(process.execPath, [helperPath, '--definitely-invalid-test-flag'], {
    cwd: tempRoot,
    env,
    encoding: 'utf8',
    timeout: 60000,
  });
  check(
    'a failed build exits with an error',
    failedBuild.status !== 0 && !failedBuild.error,
    failedBuild.error ? failedBuild.error.message : `status=${failedBuild.status}`,
  );
  const failedLeft = fs.readdirSync(failedDir).sort();
  check(
    'a failed build keeps old and current installer files',
    sameList(failedLeft, ['HangingOut-Setup-2.3.3-x64.exe', 'HangingOut-Setup-2.3.3-x64.exe.blockmap', 'HangingOut-Setup-2.3.4-x64.exe']),
    JSON.stringify(failedLeft),
  );
  const failedLog = `${failedBuild.stdout || ''}${failedBuild.stderr || ''}`;
  check('a failed build does not run cleanup', !failedLog.includes('removed older Windows installer file'));
} catch (error) {
  failures.push(`unexpected error: ${error.stack || error.message}`);
  console.error('Unexpected test error:', error);
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}

console.log(failures.length === 0 ? `\nAll ${passed} Windows helper cleanup checks passed.` : `\n${failures.length} check(s) failed, ${passed} passed.`);
process.exit(failures.length === 0 ? 0 : 1);
