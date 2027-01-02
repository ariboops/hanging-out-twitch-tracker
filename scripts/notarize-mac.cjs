'use strict';

// electron-builder hooks for macOS notarization. The app is notarized and
// stapled after signing, then the finished DMG is notarized and stapled after
// the artifacts are built. Both steps retry transient Apple service errors.

const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { getNotarizationCredentials } = require('./signing-config.cjs');

const execFileAsync = promisify(execFile);

const TRANSIENT_NOTARIZATION_ERROR =
  /timed?\s*out|timeout|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|socket hang up|network is unreachable|temporarily unavailable|service unavailable|internal server error|bad gateway|gateway timeout|HTTP\s*(?:502|503|504)|NSURLErrorDomain/i;

function isTransientNotarizationError(error) {
  const message = error && error.message ? String(error.message) : String(error || '');
  return TRANSIENT_NOTARIZATION_ERROR.test(message);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function retryNotarization(action, options = {}) {
  const attempts = options.attempts ?? 3;
  const delays = options.delays ?? [15000, 30000];
  const isTransient = options.isTransient ?? isTransientNotarizationError;
  const sleepFn = options.sleep ?? sleep;
  const onRetry =
    options.onRetry ??
    ((error, attempt) => {
      console.warn(
        `macOS notarization attempt ${attempt} failed with a transient error; trying again. ${error.message || error}`,
      );
    });
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await action();
    } catch (error) {
      lastError = error;
      if (attempt >= attempts || !isTransient(error)) throw error;
      onRetry(error, attempt);
      await sleepFn(delays[Math.min(attempt - 1, delays.length - 1)] ?? 0);
    }
  }
  throw lastError;
}

function loadNotarize() {
  const { createRequire } = require('node:module');
  const builderRequire = createRequire(require.resolve('app-builder-lib/package.json'));
  return builderRequire('@electron/notarize').notarize;
}

async function verifyStaple(targetPath) {
  await execFileAsync('xcrun', ['stapler', 'validate', targetPath], {
    maxBuffer: 10 * 1024 * 1024,
  });
}

function appPathFromContext(context) {
  const appOutDir = context?.appOutDir;
  if (!appOutDir) throw new Error('Missing appOutDir in the macOS signing hook.');
  const productFilename = context?.packager?.appInfo?.productFilename || 'Hanging Out';
  return path.join(appOutDir, `${productFilename}.app`);
}

async function notarizeTarget(targetPath, deps = {}) {
  const credentials = deps.credentials ?? getNotarizationCredentials(deps.env ?? process.env);
  if (!credentials) return false;
  const notarize = deps.notarize ?? loadNotarize();
  const verify = deps.verify ?? verifyStaple;
  const { method: _method, ...notarizeCredentials } = credentials;
  await retryNotarization(
    () =>
      notarize({
        tool: 'notarytool',
        appPath: targetPath,
        ...notarizeCredentials,
      }),
    deps.retryOptions ?? {},
  );
  await verify(targetPath);
  return true;
}

async function notarizeApp(context, deps = {}) {
  // The hook is global; ignore non-macOS builds that also sign artifacts.
  if (context?.electronPlatformName && context.electronPlatformName !== 'darwin') return;
  const appPath = appPathFromContext(context);
  if (!fs.existsSync(appPath)) {
    throw new Error(`Missing signed macOS app for notarization: ${appPath}`);
  }
  const log = deps.log ?? console.log;
  const notarized = await notarizeTarget(appPath, deps);
  if (!notarized) {
    throw new Error('macOS notarization credentials are missing. Set them or remove the notarization hook.');
  }
  log(`Notarized and stapled macOS app: ${path.basename(appPath)}`);
}

async function afterAllArtifactBuild(buildResult, deps = {}) {
  const artifacts = Array.isArray(buildResult?.artifactPaths) ? buildResult.artifactPaths : [];
  const dmgs = artifacts.filter(
    (file) =>
      typeof file === 'string' &&
      file.toLowerCase().endsWith('.dmg') &&
      fs.existsSync(file),
  );
  if (dmgs.length === 0) return [];

  const credentials =
    deps.credentials ?? getNotarizationCredentials(deps.env ?? process.env);
  if (!credentials) {
    const warn = deps.warn ?? console.warn;
    warn('Skipping macOS disk image notarization because notarization credentials are not set.');
    return [];
  }

  const log = deps.log ?? console.log;
  for (const dmgPath of dmgs) {
    await notarizeTarget(dmgPath, { ...deps, credentials });
    log(`Notarized and stapled macOS disk image: ${path.basename(dmgPath)}`);
  }
  return [];
}

exports.afterSign = notarizeApp;
exports.afterAllArtifactBuild = afterAllArtifactBuild;
exports.isTransientNotarizationError = isTransientNotarizationError;
