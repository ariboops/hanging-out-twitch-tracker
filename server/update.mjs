// Small update check. The desktop or web server compares its own version with a
// JSON feed. Supported feed shapes: { version, url, notes } or a GitHub release
// ({ tag_name, html_url, body }).
//
// Normal installs check the latest GitHub Release of this project by default.
// Release builds bake the repository that built them into
// shared/update-default.json (see scripts/write-update-default.mjs). The
// UPDATE_FEED_URL setting overrides both the baked feed and the default below.

import fs from 'node:fs';

export const DEFAULT_UPDATE_REPOSITORY = 'ariboops/hanging-out-twitch-tracker';
export const DEFAULT_UPDATE_FEED_URL = `https://api.github.com/repos/${DEFAULT_UPDATE_REPOSITORY}/releases/latest`;

export function compareVersions(a, b) {
  const parse = (value) =>
    String(value ?? '')
      .trim()
      .replace(/^v/i, '')
      .split(/[^0-9]+/)
      .filter(Boolean)
      .map((part) => Number(part));
  const left = parse(a);
  const right = parse(b);
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    const x = left[i] ?? 0;
    const y = right[i] ?? 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

function cleanUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Read an "owner/repo" name or GitHub URL and return "owner/repo". */
export function githubRepositoryName(value) {
  const raw = String(value ?? '').trim();
  const match =
    raw.match(/github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/) ||
    raw.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/);
  if (!match) return null;
  const [, owner, repo] = match;
  if ([owner, repo].some((part) => part === '.' || part === '..')) return null;
  return `${owner}/${repo}`;
}

/** Turn an "owner/repo" name into its GitHub latest-release API URL. */
export function githubReleasesFeedUrl(repository) {
  const name = githubRepositoryName(repository);
  return name ? `https://api.github.com/repos/${name}/releases/latest` : null;
}

/** Read the feed saved at build time by scripts/write-update-default.mjs. */
export function readBakedUpdateFeed(file) {
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    return cleanUrl(saved?.feedUrl) || '';
  } catch {
    return '';
  }
}

/**
 * Pick the update feed: UPDATE_FEED_URL wins, then the feed baked at build time,
 * then the built-in GitHub Releases default.
 */
export function resolveUpdateFeedUrl({ envUrl, bakedUrl } = {}) {
  return cleanUrl(envUrl) || cleanUrl(bakedUrl) || DEFAULT_UPDATE_FEED_URL;
}

/** Read a release from either our own feed format or the GitHub releases API. */
export function parseUpdateFeed(data) {
  if (!data || typeof data !== 'object') return null;
  const version = String(data.version ?? data.tag_name ?? '').trim();
  // GitHub's release API puts its data address in url and the release page in html_url.
  // Prefer the release page, and keep url for our own { version, url, notes } feed.
  const url = cleanUrl(data.html_url) || cleanUrl(data.url);
  if (!version || !url) return null;
  const notes = typeof data.notes === 'string' ? data.notes : typeof data.body === 'string' ? data.body : '';
  return { version: version.replace(/^v/i, ''), url, notes: notes.trim().slice(0, 600) };
}

export async function checkForUpdate({
  currentVersion,
  feedUrl = DEFAULT_UPDATE_FEED_URL,
  fetchImpl = fetch,
}) {
  const current = String(currentVersion || '').replace(/^v/i, '');
  if (!cleanUrl(feedUrl)) {
    return { configured: false, currentVersion: current, updateAvailable: false };
  }
  try {
    const response = await fetchImpl(feedUrl, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) {
      return { configured: true, currentVersion: current, updateAvailable: false, error: 'Could not check for updates right now.' };
    }
    const release = parseUpdateFeed(await response.json());
    if (!release) {
      return { configured: true, currentVersion: current, updateAvailable: false, error: 'The update feed could not be read.' };
    }
    return {
      configured: true,
      currentVersion: current,
      latestVersion: release.version,
      url: release.url,
      notes: release.notes,
      updateAvailable: compareVersions(release.version, current) > 0,
    };
  } catch {
    return { configured: true, currentVersion: current, updateAvailable: false, error: 'Could not check for updates right now.' };
  }
}
