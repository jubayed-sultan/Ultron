# PROJECT ULTRON — GitHub-ready Windows + Android starter

This repository builds two clients:

- **Windows:** Electron desktop app, packaged as an NSIS installer (`.exe`) and a portable `.exe`.
- **Android:** Capacitor wrapper, built as a debug APK by GitHub Actions.
- **Backend:** Node.js + Express, local JSON storage, and an OpenAI-compatible AI adapter for FreeLLMAPI / OmniRoute.

No Firebase is used.

> **Important architecture note:** The Windows app includes and runs the local Node backend. The Android APK is a companion dashboard/client; it connects to a running ULTRON backend on your Windows PC or trusted server. It does not run the Node backend or AI model inside Android. The AI provider API key stays on the backend, not in the APK.

## 1. Upload to GitHub

1. Extract this ZIP.
2. Create a new GitHub repository named `PROJECT-ULTRON`.
3. Upload the contents of this folder to the repository root (not the ZIP file itself).
4. Do **not** upload `.env`, API keys, `node_modules`, or the `data` folder.
5. Open the repository's **Actions** tab and enable workflows if GitHub asks.

## 2. Build the Windows EXE

1. Open **Actions → Build Windows installers**.
2. Choose **Run workflow**.
3. When it finishes, open the workflow run and download the `PROJECT-ULTRON-Windows` artifact.
4. Extract it. It contains the setup installer and portable executable.

A tagged push such as `v1.1.0` also starts the Windows build:

```bash
git tag v1.1.0
git push origin v1.1.0
```

## 3. Build the Android APK

1. Open **Actions → Build Android APK**.
2. Choose **Run workflow**.
3. Download the `PROJECT-ULTRON-Android-APK` artifact from the completed run.
4. Extract `app-debug.apk` and install it on your Android device. Android may ask you to allow installation from the source you used.

The workflow creates the native Capacitor Android project during CI, syncs the web app, and builds the APK. This is a **debug APK for personal testing**, not a Play Store release. A signed release APK/AAB requires a private signing key and GitHub Actions secrets; never commit the signing key to the repository.

## 4. Configure the Windows backend

The first desktop launch creates a private configuration file in the app's user-data folder. On Windows this is normally:

```text
%APPDATA%/project-ultron/.env
```

Open that file with a text editor and set:

- `ULTRON_ADMIN_TOKEN` — already generated on first launch; keep it secret.
- `AI_BASE_URL` — the exact OpenAI-compatible base URL from your provider.
- `AI_API_KEY` — your provider key.

You can configure these directly inside the dashboard under **03 / AI Provider Configuration**: enter only the API Base URL and API Key, then choose **Save API Settings** and **Test Connection**. The backend tries the standard `/models` endpoint and automatically selects the first available model. If the provider does not expose a model list, it sends the chat request without a model field; providers that require an explicit model and do not support discovery will return a clear error. The key is written to the backend `.env` file and is never returned to the browser. Existing saved keys are masked; leaving the key field blank keeps the existing key. The settings apply immediately to the running backend.

In the app's **Operator Auth** box, paste the `ULTRON_ADMIN_TOKEN` value from that file. Never paste API keys or admin tokens into GitHub, screenshots, or public chats. The `.env` file is locally stored but not encrypted at rest, so protect your Windows account and device.

The adapter expects `POST {AI_BASE_URL}/chat/completions` with Bearer authentication and optionally discovers models using `GET {AI_BASE_URL}/models`. Provider formats vary; use the exact API Base URL from FreeLLMAPI or OmniRoute documentation.

## 5. Connect the Android app to your Windows backend

1. Start PROJECT ULTRON on the Windows PC.
2. Establish a private network between your own devices (for example, Tailscale or WireGuard).
3. Provide an HTTPS address for the Windows backend using a trusted reverse proxy/private-network HTTPS feature. Do not expose port 3030 directly to the public internet.
4. In the Android app, enter that HTTPS backend URL under **Server Connection**, then tap **Save server URL**.
5. Enter the same `ULTRON_ADMIN_TOKEN` in **Admin Access**.

The backend allows the Capacitor app's local WebView origins. If you host the web dashboard from a different web origin, add that exact origin to `ULTRON_CORS_ORIGINS` in the backend `.env` as a comma-separated list.

**Do not use public plain HTTP for admin/device tokens.** This starter defaults to localhost on Windows and refuses non-local binding unless explicitly enabled. Keep remote access behind a private VPN and HTTPS. If you intentionally bind to a VPN interface, set `ALLOW_REMOTE_BIND=true` and `HOST` to the VPN interface address; configure firewall rules accordingly.

## 6. Run from source (developer mode)

Requirements: Node.js 20+, npm, and (for local Android builds) Android Studio / Android SDK + Java 21.

```bash
npm install
cp .env.example .env
# Edit .env with a strong ULTRON_ADMIN_TOKEN and provider values
npm start
```

Windows desktop development:

```bash
npm run desktop
```

Android native project locally:

```bash
npx cap add android
npx cap sync android
```

Then open the `android` folder in Android Studio and build the APK.

## Dashboard design and API settings

The dashboard uses a technical/mechanical command-deck layout with system diagnostics, AI console, local memory, device matrix, API Base URL/API Key configuration, and browser-based voice input/output controls. Voice input uses the Web Speech API where supported; voice output uses SpeechSynthesis where supported. Android WebView and some desktop browsers may not provide both APIs, so the dashboard reports unsupported states instead of pretending voice works. Provider settings are admin-authenticated. API keys are stored only in the backend `.env` file with restrictive file permissions where supported; they are not stored in browser localStorage and are never returned by the settings API. This is local file protection, not encryption at rest.

## Included capabilities and boundaries

- AI chat through a backend-configured OpenAI-compatible provider.
- Local JSON memory and conversation history.
- Short-lived pairing codes, revocable device tokens, and a small companion-agent allowlist.
- Companion agent actions are limited to `get_status` and `show_message`.
- No Firebase dependency.

This is a starter, not a finished unrestricted remote-control product. It does not include screen streaming, arbitrary shell execution, hidden monitoring, or unrestricted Android control. Android device-control features require a separate native companion implementation and Android permissions. Keep device actions narrow, visible, and owner-authorized.

## Data and backups

- Windows app data is stored in the Electron user-data directory under `%APPDATA%/project-ultron/`.
- Source/development backend data is stored in `data/ultron-store.json` unless `ULTRON_DATA_DIR` is set.
- Protect `.env` and the data directory with your operating-system account permissions.
- This starter does not encrypt the JSON database at rest or implement multi-user accounts.

## Troubleshooting

- **AI not configured:** verify `AI_BASE_URL` and `AI_API_KEY` in `.env`, then restart the backend/app. If the provider requires a model identifier and does not expose `/models`, automatic selection may fail.
- **Android says server unavailable:** verify the PC backend is running and the HTTPS URL is reachable from the phone over the private network.
- **Unauthorized:** confirm the admin token matches the backend `.env`.
- **Build failed:** open the failed GitHub Actions job and inspect the first error. Use Node.js 22 in local builds to match CI.


## Live preview on Render (before building EXE/APK)

1. Upload the **contents** of this folder (including `render.yaml`) to the root of a GitHub repository. Do not upload the outer ZIP or leave the files nested one extra folder deep.
2. In Render, choose **New → Blueprint**, connect the GitHub repository, and deploy the `render.yaml` blueprint.
3. Wait for the service to become Live. Open the Render service URL to view the dashboard.
4. In Render → your service → **Environment**, reveal/copy the generated `ULTRON_ADMIN_TOKEN`. Enter it in the dashboard's **Operator Auth** panel.
5. Enter the API Base URL and API Key in the dashboard only if you want to test an AI provider. Never commit either value to GitHub.

### Preview limitations and security

- This is a public internet preview. The generated admin token protects management endpoints; keep it private and do not share it.
- Use a test API key only. Do not put personal or sensitive data into this preview.
- The free Render filesystem is ephemeral: saved API settings and local JSON data may be lost after a restart/redeploy. This preview is for UI and basic connection checks, not production use.
- Browser microphone access requires HTTPS; Render's service URL provides HTTPS. Speech recognition support depends on the browser/device.
- GitHub Pages alone cannot run this Express backend. Use Render Blueprint for the full dashboard preview.
- Do not start EXE/APK builds until the preview checks are complete.
