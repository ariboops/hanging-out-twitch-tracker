const fs = require('node:fs');
const path = require('node:path');

const SAMPLE_CONFIG = [
  '# Hanging Out - Twitch app keys',
  '# Create or open your app at https://dev.twitch.tv/console/apps',
  '# Copy the Client ID and Client Secret into the two lines below.',
  '# Save this file, then restart Hanging Out.',
  'TWITCH_CLIENT_ID=',
  'TWITCH_CLIENT_SECRET=',
  '',
].join('\n');

function configFilePath(userDataDir) {
  return path.join(path.resolve(userDataDir), 'config.env');
}

function createSampleConfig(userDataDir) {
  const file = configFilePath(userDataDir);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, SAMPLE_CONFIG, { encoding: 'utf8', flag: 'wx' });
    return { ok: true, created: true, path: file };
  } catch (error) {
    if (error?.code === 'EEXIST') {
      return { ok: true, created: false, path: file };
    }
    return { ok: false, path: file, error: error?.message || String(error) };
  }
}

async function openConfigFolder(userDataDir, shell) {
  const dir = path.resolve(userDataDir);
  try {
    fs.mkdirSync(dir, { recursive: true });
    const error = await shell.openPath(dir);
    if (error) return { ok: false, path: dir, error: String(error) };
    return { ok: true, path: dir };
  } catch (error) {
    return { ok: false, path: dir, error: error?.message || String(error) };
  }
}

module.exports = { configFilePath, createSampleConfig, openConfigFolder };
