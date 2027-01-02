# Try Hanging Out

Hanging Out is a Twitch watchlist app for Windows, macOS, and Linux. You can install the desktop app on your computer, or host the web version at a public HTTPS address.

## 1. Install the desktop app

1. Open the [latest release](https://github.com/ariboops/hanging-out-twitch-tracker/releases/latest).
2. Download the file for your computer:
   - **Windows:** `HangingOut-Setup-<version>-x64.exe`. Run the file and follow the steps.
   - **macOS:** `HangingOut-<version>-universal.dmg`. Open the file and drag Hanging Out to Applications.
   - **Linux:** `HangingOut-<version>-x86_64.AppImage` or `hanging-out_<version>_amd64.deb`. For the AppImage, make the file executable before you run it.
3. Open Hanging Out. Select **Create account**, or select **Explore the demo account** to try it first.

If the file for your system is not on the release page yet, check again later. The macOS DMG can arrive after the Windows and Linux files.

Release builds are code-signed and notarized when the signing secrets are set. Without them, the installers are unsigned. Windows SmartScreen can show a warning for a new app or publisher. If macOS blocks the app, right-click Hanging Out and select **Open**, or use **System Settings > Privacy & Security > Open Anyway**. Download the files only from the release page.

The app runs in demo mode until you add Twitch keys. To use live Twitch data and import the channels you follow, continue below.

## 2. Make a Twitch developer app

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

## 3. Add the keys to the desktop app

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

## 4. Option: host the web version on HTTPS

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
