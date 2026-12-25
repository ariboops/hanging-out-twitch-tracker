// Write shared/update-default.json with this repository's GitHub Releases feed.
// The desktop-installers workflow runs this before building, so installers built
// from any GitHub repository check that repository's releases by default.
//
// Run locally with: node scripts/write-update-default.mjs
// The repository comes from GITHUB_REPOSITORY, the git origin remote, package.json,
// or the built-in default repository.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_UPDATE_REPOSITORY,
  githubReleasesFeedUrl,
  githubRepositoryName,
} from '../server/update.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function gitRemoteRepository() {
  try {
    const remote = execFileSync('git', ['remote', 'get-url', 'origin'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return githubRepositoryName(remote) || '';
  } catch {
    return '';
  }
}

function packageRepository() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    const raw = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
    return githubRepositoryName(raw) || '';
  } catch {
    return '';
  }
}

const repository =
  githubRepositoryName(process.env.GITHUB_REPOSITORY) ||
  gitRemoteRepository() ||
  packageRepository() ||
  DEFAULT_UPDATE_REPOSITORY;
const feedUrl = githubReleasesFeedUrl(repository);
if (!feedUrl) {
  console.error(`Could not build a GitHub release feed URL for "${repository}".`);
  process.exit(1);
}

const file = path.join(root, 'shared', 'update-default.json');
fs.writeFileSync(file, `${JSON.stringify({ repository, feedUrl }, null, 2)}\n`);
console.log(`Default update feed: ${feedUrl}`);
