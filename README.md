<p align="center">
  <img src="build/icon.png" alt="Hanging Out app icon" width="112">
</p>

<h1 align="center">Hanging Out</h1>

<p align="center">A cozy Twitch watchlist with live timers, follow import, friendly alerts, and a system tray companion.</p>

Hanging Out is a desktop and web app for keeping up with your favorite Twitch streamers. See who is live, track your hangouts, and keep your watchlist in one calm place.

## Setup guide for a friend

Sending Hanging Out to a friend? Share these steps. The same guide is in [FRIEND-SETUP.md](FRIEND-SETUP.md).

### 1. Install the desktop app

1. Open the [latest release](https://github.com/ariboops/hanging-out-twitch-tracker/releases/latest).
2. Download the file for your computer:
   - **Windows:** `HangingOut-Setup-<version>-x64.exe`. Run the file and follow the steps.
   - **macOS:** `HangingOut-<version>-universal.dmg`. Open the file and drag Hanging Out to Applications.
   - **Linux:** `HangingOut-<version>-x86_64.AppImage` or `hanging-out_<version>_amd64.deb`. For the AppImage, make the file executable before you run it.
3. Open Hanging Out. Select **Create account**, or select **Explore the demo account** to try it first.

If the file for your system is not on the release page yet, check again later. The macOS DMG can arrive after the Windows and Linux files.

Release builds are code-signed and notarized when the signing secrets are set. Without them, the installers are unsigned. Windows SmartScreen can show a warning for a new app or publisher. If macOS blocks the app, right-click Hanging Out and select **Open**, or use **System Settings > Privacy & Security > Open Anyway**. Download the files only from the release page.

The app runs in demo mode until you add Twitch keys. To use live Twitch data and import the channels you follow, continue below.

### 2. Make a Twitch developer app

1. Sign in at https://dev.twitch.tv/console/apps.
2. Select **Register Your Application**.
3. Fill in the form:
   - **Name:** any name you like.
   - **OAuth Redirect URL:** `http://localhost:43117/api/twitch/import/callback`
   - **Category:** the closest match, such as **Application Integration**.
   - **Client Type:** **Confidential**.
4. Select **Create**.
5. Open the app and copy the **Client ID**. Select the button to create or view the **Client Secret**, then copy it too.

Use the callback URL exactly as shown. Keep the Client Secret private. Do not post it or commit it to Git. If it leaks, create a new secret.

### 3. Add the keys to the desktop app

Open or create `config.env` in the app's user data folder:

- **Windows:** `%APPDATA%\Hanging Out\config.env`. Press Win+R, enter `%APPDATA%\Hanging Out`, and press Enter.
- **macOS:** `~/Library/Application Support/Hanging Out/config.env`. In Finder, select **Go > Go to Folder** and enter the folder path.
- **Linux:** `~/.config/Hanging Out/config.env`.

If `config.env` is missing, create it with a text editor. Add these two lines:

```dotenv
TWITCH_CLIENT_ID=your_client_id
TWITCH_CLIENT_SECRET=your_client_secret
```

Replace `your_client_id` and `your_client_secret` with the values from your Twitch app. Do not use quotes. Save the file.

Closing the window only hides the app in the tray. Right-click the Hanging Out tray icon and select **Quit**, then open the app again. Sign in and open **Settings**. The **Twitch key check** at the top shows **Ready** when `config.env` is found and both keys are read. Then select **Import follows** in Settings, and select **Connect Twitch and import**. Approve access on Twitch.

If Twitch shows a redirect URL error, compare the URL in your Twitch app with the address in the Import window. Every character must match, including `http`, `localhost`, port `43117`, and the path. Do not add a trailing slash.

### 4. Option: host the web version on HTTPS

HTTPS is the secure web address that starts with `https://`. Use this option to open Hanging Out in a browser from a public HTTPS address. You need a host that runs Node.js 22. [Render](https://render.com) is one example.

1. Fork this project on GitHub, or copy it to a Git repository your host can read.
2. Create a new **Web Service** on your host and connect the repository.
3. Use these settings:
   - **Runtime:** Node.js 22
   - **Build command:** `npm ci && npm run build`
   - **Start command:** `npm run start`
   - **Port:** use the port your host sets in `PORT`. Render sets it for you.
   - **Persistent disk:** add one and mount it at `/var/data`. A persistent disk keeps your data when the server restarts or deploys. Some hosts charge for it.
4. Add these environment variables in your host's settings:

```dotenv
TWITCH_CLIENT_ID=your_client_id
TWITCH_CLIENT_SECRET=your_client_secret
PUBLIC_URL=https://your-app.example.com
COOKIE_SECURE=true
DATA_DIR=/var/data
NODE_VERSION=22
```

Replace the example URL with your real public HTTPS address. Do not add a trailing slash or a path to `PUBLIC_URL`. `DATA_DIR` stores your accounts and watchlists on the persistent disk. Without a persistent disk, the data can be lost.

5. Deploy the app. If you set or change `PUBLIC_URL` after the first deploy, save the change and redeploy.
6. In your Twitch developer app, add this OAuth Redirect URL:

```text
https://your-app.example.com/api/twitch/import/callback
```

Replace the example with your real public HTTPS address. It must match `PUBLIC_URL` and end with `/api/twitch/import/callback`. You can add this URL to the same Twitch app as the desktop callback, or make a separate Twitch app for the web version. Save the Twitch app.

7. Open your public address, create an account, open **Settings**, select **Import follows**, and select **Connect Twitch and import**. Approve access on Twitch.

Keep your Twitch keys in the host's environment settings. Do not put them in a committed `.env` file.

## Download

Download the latest installers from [GitHub Releases](https://github.com/ariboops/hanging-out-twitch-tracker/releases/latest):

- **Windows:** `HangingOut-Setup-<version>-x64.exe`. The installer lets you pick an install folder and adds desktop and Start menu shortcuts. By default, it installs for the current user. You can choose to install for all users instead. It keeps your data when you uninstall.
- **macOS:** `HangingOut-<version>-universal.dmg`. Open the disk image and drag Hanging Out to Applications. It runs on Apple silicon and Intel Macs.
- **Linux:** `HangingOut-<version>-x86_64.AppImage` or the Debian package `hanging-out_<version>_amd64.deb`. Make the AppImage executable before you run it.

Release installers are code-signed when the build has signing secrets, and the macOS app and DMG are notarized and stapled when notarization secrets are set. Without those secrets, the installers are unsigned. Windows SmartScreen can still show a security warning for a new app or publisher until the certificate builds a reputation. If macOS still blocks the first open of the app, right-click the app and choose Open, or use System Settings > Privacy & Security > Open Anyway.

## Features

- **Watchlist:** Add channels by name or Twitch link. See live status, live timers, average stream length, usual start times, likely end times, and last hangout or lurk times.
- **Search and sorting:** Search all friends, filter by All, Live now, or Favorites, and choose from six sort orders.
- **Hangout and lurk timers:** Press **Watch** to start a hangout timer, copy a ready-to-paste hangout statement, and mark a visit. Press **Lurk** to start a lurk timer in one of two lurk slots. Each lurk slot has its own copyable lurk statement and can end on its own. You can run two lurks when no hangout is active, or one lurk during a hangout. If both lurk slots are busy, pressing **Watch** asks which lurk to replace. Undo up to 10 recent actions.
- **Follow import:** Open **Settings** and select **Import follows** to connect Twitch and import every channel you follow, or paste up to 500 channel names or links.
- **Twitch key check:** The top of Settings shows whether both Twitch keys were read, and whether the desktop app found `config.env`.
- **Favorites and alerts:** Star favorites, choose alerts for favorites or everyone, and turn sounds or desktop notifications on or off.
- **Recap, recommendations, and stream streaks:** See a weekly recap with hangout and lurk totals, a 60-day hangout log, and a Recommended card with **Hangouts** and **Lurks** tabs. The **Recommended hangouts** tab uses last hangout history, and **Recommended lurks** uses last lurk history. Both use stream length and your recommendation rules. Each friend has a stream streak: press **Watch** or **Lurk** while they are live to count that stream. Watching or lurking on the same stream again does not add more, and a live stream that ends without Watch or Lurk resets the streak. You can also edit a streak's current and best counts, or reset it by hand, from the streak manager in the watchlist snapshot.
- **Personal touches:** Choose from 8 character pictures or 8 color initials, 5 color themes plus System, streamer nicknames, and resizable columns.
- **Local accounts:** Create an account with a username and password. Add an email to reset a forgotten password by link, or make a one-time recovery code. Back up or restore your watchlist, favorites and stream streaks.
- **Desktop companion:** Minimizing or closing hides the app in the tray while alerts keep working. On Windows, you can start the app when you sign in.
- **Demo mode:** Try the demo account with 12 sample streamers and live timers. Simulate a stream going live from Settings.
- **Update check:** Use **Check for updates** in Settings to compare your version with the latest GitHub Release.

## Run the web app

You need Node.js 22 and npm. CI uses Node.js 22.

```bash
npm ci
npm run dev
```

Open http://localhost:3000. Without Twitch API keys, the app runs in demo mode with friendly sample data.

For a production web server:

```bash
npm run build
npm run start
```

`npm run start` serves the built app from `dist/` at http://localhost:3000. Set `PORT` to listen on another port, such as the one your host assigns. Set `DATA_DIR` to a folder that keeps its files across deploys, such as a mounted data disk.

## Desktop app

```bash
npm run desktop
```

This builds the web app and opens the Electron window. The desktop app runs its own server on `http://localhost:43117` because Twitch needs a fixed callback address.

- Closing or minimizing the window hides it in the system tray. Click the heart icon to open it again, or use the tray menu to quit.
- Live alerts keep checking while the window is hidden.
- The **Start with Windows** setting opens the app at sign-in in the tray.

The desktop app keeps `config.env` and its `data` folder in one of these user data folders:

- Windows: `%APPDATA%\Hanging Out`
- macOS: `~/Library/Application Support/Hanging Out`
- Linux: `~/.config/Hanging Out`

## Connect Twitch

1. Create an app in the [Twitch developer console](https://dev.twitch.tv/console/apps).
2. Add the callback address for the version you use:
   - **Desktop app:** `http://localhost:43117/api/twitch/import/callback`
   - **Web app:** `<PUBLIC_URL>/api/twitch/import/callback`. For local development with no `PUBLIC_URL`, use `http://localhost:3000/api/twitch/import/callback`.

   The Import window shows the exact callback address for your running app. Copy it from there if you are unsure.
3. Add your Client ID and Client Secret:
   - **Web app:** Copy `.env.example` to `.env` and fill in `TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET`.
   - **Installed desktop app:** Save the lines below in `config.env` inside the user data folder listed in [Desktop app](#desktop-app), then restart the app:

```dotenv
TWITCH_CLIENT_ID=your_client_id
TWITCH_CLIENT_SECRET=your_client_secret
```

With keys set, live status comes from Twitch and updates arrive through Twitch EventSub. Follow import uses the `user:read:follows` Twitch scope.

## Password reset by email

Users can add an email address in Settings or when they create an account. When an email service is set up, **Forgot password?** sends a single-use link that expires after 1 hour. The recovery code still works without email.

Hanging Out sends reset emails through [Resend](https://resend.com). Set `RESEND_API_KEY` and `EMAIL_FROM` to a sender address you verified in Resend:

- **Web app:** Put both lines in `.env` or your host's environment settings. Set `PUBLIC_URL` to the public address of the app so reset links point there. Local addresses such as `http://localhost:3000` work without `PUBLIC_URL`; other hosts need it before the server sends reset emails.
- **Installed desktop app:** Put both lines in `config.env` in the user data folder, then restart the app.

Without these lines, the email option is hidden and users reset passwords with a recovery code. After a reset, the old password and recovery code stop working, and other signed-in sessions end.

## Configuration

| Variable | Used by | Purpose |
| --- | --- | --- |
| `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET` | Web and desktop | Turn on real Twitch data and follow import. Leave empty for demo mode. |
| `PUBLIC_URL` | Web | Public address of the web app, such as `https://your-app.example.com`. Sets the Twitch callback to `<PUBLIC_URL>/api/twitch/import/callback` and the base of password reset links. The desktop app ignores this value. |
| `COOKIE_SECURE` | Web | Set to `true` when the web app is served over HTTPS. |
| `RESEND_API_KEY`, `EMAIL_FROM` | Web and desktop | Turn on password reset emails through Resend. `EMAIL_FROM` is the sender address, such as `Hanging Out <you@example.com>`. Leave both empty to use recovery codes only. |
| `EMAIL_API_URL` | Web and desktop | Optional. Use a Resend-compatible email endpoint instead of `https://api.resend.com/emails`. |
| `TRUST_PROXY` | Web | Set to the number of reverse proxies, such as `1`, only when a proxy you control adds `X-Forwarded-For`. |
| `DATA_DIR` | Web | Folder for the JSON database. Defaults to `./data`, which stores `data/app.json`. |
| `UPDATE_FEED_URL` | Web and desktop | Override the update feed. By default, the app checks this repository's latest GitHub Release. |

See [.env.example](.env.example) for more notes about each setting.

## Build installers

Build output goes to `release/`, which git ignores.

| Command | Result |
| --- | --- |
| `npm run dist:win` | Windows x64 NSIS installer, `.blockmap`, and `latest.yml` |
| `npm run dist:mac` | macOS universal DMG |
| `npm run dist:linux` | Linux AppImage and `.deb` |
| `npm run dist` | Installer for the current platform |

`npm run dist:win` also runs on Linux without Wine. It uses electron-builder's own extractor to make the uninstaller, then removes older installer files from `release/`.

Signing is optional, including for tagged releases. Unsigned builds work for testing and personal use. When signing credentials are set, the build fails if signing cannot complete instead of making an unsigned installer. Partial credentials also stop the build with an error. On macOS, notarization runs when notarization credentials are set; a signed build without them is not notarized.

- **Windows:** Set `WIN_CSC_LINK` (a base64 `.pfx`, a file path, or an HTTPS URL) and `WIN_CSC_KEY_PASSWORD` (or `CSC_LINK` and `CSC_KEY_PASSWORD`). The app and NSIS installer are signed with SHA-256 and an RFC 3161 timestamp.
- **macOS:** Set `CSC_LINK` (a base64 `.p12` with a Developer ID Application certificate and private key) and `CSC_KEY_PASSWORD`, or `CSC_NAME` for a certificate already in a keychain. Hardened runtime and Electron's default entitlements are used. `scripts/notarize-mac.cjs` notarizes and staples the app and the DMG, with retries for temporary Apple service errors. Notarization needs one of these sets:
  - `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, and `APPLE_TEAM_ID`
  - `APPLE_API_KEY` (path to the `.p8` key), `APPLE_API_KEY_ID`, and `APPLE_API_ISSUER`
  - `APPLE_KEYCHAIN_PROFILE` and, if needed, `APPLE_KEYCHAIN`
- Without a macOS certificate, the build uses an ad-hoc signature.

### GitHub Actions

The [Build desktop installers](.github/workflows/desktop-installers.yml) workflow runs in these cases:

- **A tag that starts with `v` is pushed:** It builds Windows, macOS, and Linux installers. When the Windows and Linux builds pass, it creates or updates the GitHub Release for that same tag. The macOS build runs in its own job: it adds the DMG to the release when it finishes, so a slow or missing macOS runner does not hold up the release. When GitHub cancels the macOS job without a runner, the [Retry macOS installer build](.github/workflows/retry-macos.yml) workflow starts a new attempt (up to 20) until a runner frees up.
- **A manual run from a branch:** It builds the installers as downloadable files in the workflow run. It does not publish a release.
- **A manual run from a tag that starts with `v`:** It builds the installers and updates the release for that tag.

The workflow runs `node scripts/write-update-default.mjs` before building. This saves this repository's GitHub Releases address in the build, so update checks use it by default. If you fork this project and build locally, run that script before packaging so your installers check your repository's releases.

Optional repository secrets: `TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET` turn on the live Twitch checks (the checks skip when the secrets are empty).

Signing secrets for installer builds:

| Secret | Used by | Value |
| --- | --- | --- |
| `WINDOWS_CSC_LINK` | Windows | Base64-encoded `.pfx` certificate, file path, or HTTPS URL |
| `WINDOWS_CSC_KEY_PASSWORD` | Windows | `.pfx` password |
| `MAC_CSC_LINK` | macOS | Base64-encoded `.p12` with a Developer ID Application certificate and private key |
| `MAC_CSC_KEY_PASSWORD` | macOS | `.p12` password |
| `APPLE_ID` | macOS | Apple Developer account email |
| `APPLE_APP_SPECIFIC_PASSWORD` | macOS | App-specific password for notarization |
| `APPLE_TEAM_ID` | macOS | Apple Developer team ID |

When these secrets are missing, tagged `v*` and manual builds stay unsigned (Windows and Linux) or ad-hoc signed (macOS). Partial secrets fail the build. When the secrets are set, the workflow verifies the Windows installer signature and the timestamp, then checks the macOS signature, hardened runtime, Gatekeeper assessment, and stapled app and DMG tickets. The release upload waits for the release and retries failed uploads.

## Tests

```bash
npm run build             # TypeScript check and production web build
npm run test:import       # All offline test suites
npm run test:live-twitch  # Live Twitch API checks; skips without keys
```

`npm run test:import` runs the offline checks for Twitch import, recap, EventSub, recommendations, the UI, password reset, the desktop main process, and the Windows installer helper. You can run narrower checks with `npm run test:ui`, `npm run test:desktop`, `npm run test:win-helper`, and the other scripts in [package.json](package.json).

## Project structure

```text
.github/workflows/desktop-installers.yml  Build and release workflow
.github/workflows/retry-macos.yml         Retry a macOS build that got no runner
build/             App icons for installers
electron/          Electron main process, preload script, and tray behavior
src/               React and TypeScript interface
server/            Express server, Twitch client, EventSub, JSON store, update check
shared/            Shared helpers for themes, avatars, recap, layout, recommendations, and lurk slots
scripts/           Tests and build helpers
release/           Generated installers (not in git)
data/              Local JSON database (not in git)
```

## Your data

The web server saves accounts and watchlists in `data/app.json` (or `DATA_DIR/app.json`). The desktop app saves its data in the `data` folder inside its user data folder. Passwords are hashed with bcrypt. Keep your data folder and watchlist backup files private.
