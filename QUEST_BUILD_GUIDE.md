# LUCID: THE HOLLOW — Meta Quest build guide

This project is a **WebXR game**. The intended Quest route is an **immersive WebXR Progressive Web App (PWA)**, not a generic Android WebView wrapper. A generic WebView APK can show the site but is not a safe assumption for Quest controller tracking / immersive WebXR.

## What was added for Quest

- `public/manifest.webmanifest` — installable web-app manifest.
- `public/icons/lucid-192.png` and `public/icons/lucid-512.png` — PWA icons.
- `public/sw.js` — small app-shell service worker.
- The game requests the WebXR `dom-overlay` feature so the room lobby, voting board, and controls can remain interactive while immersive.
- Meta immersive PWA launch detection: when launched as a Meta immersive PWA, it attempts to enter `immersive-vr` after initialization. Normal desktop / regular website visits still show the normal lobby and Enter VR button.
- The Node server serves `.webmanifest` with the correct manifest MIME type.

The service worker only caches the app shell and icons. Multiplayer still requires an internet connection to the Node server.

## A. Test the game on a Quest now (no APK required)

1. Host the whole `lucid_the_hollow` folder on a public web host that supports **Node.js and WebSockets**.
2. Put the server behind **HTTPS**. The game uses secure `wss://` automatically when opened over HTTPS. WebXR requires a secure origin, except localhost development.
3. Set a strong `ADMIN_KEY` on the server and start it with `npm start`.
4. On the Meta Quest, open **Meta Quest Browser** and visit your HTTPS game URL.
5. Create or join a room. Press **ENTER VR**. Allow the headset session prompt if it appears.
6. Test both Touch controllers, arm-push movement, turning, the lobby UI, and a multiplayer room with another player.

For friends to join, they must open the same public HTTPS URL and enter the same six-character room code. Do not use `localhost` as the public URL.

## B. Build a Quest APK using Meta's official PWA route

This part must be completed after the game is hosted at a public HTTPS domain. Bubblewrap needs to fetch the live web manifest, and the final signed APK needs Digital Asset Links on that same domain.

### 1. Create a Meta developer app

1. Sign in at <https://developers.meta.com/vr/dashboard/>
2. Create a developer organization if needed.
3. Click **Create a New App** and choose the Meta Horizon Store platform.
4. Keep the created app page / app ID for your records.

### 2. Install Meta Quest Bubblewrap

Use Node.js 18 or newer and Java 17. On a PC with Android SDK tools available, run:

```bash
npm install --global @meta-quest/bubblewrap-cli
bubblewrap --version
```

### 3. Initialize the immersive WebXR package

Replace `https://YOUR-DOMAIN.example/manifest.webmanifest` with the actual public manifest URL:

```bash
mkdir lucid-quest-pwa
cd lucid-quest-pwa
bubblewrap init --manifest=https://YOUR-DOMAIN.example/manifest.webmanifest --metaquest
```

When prompted:

- Choose **immersive** app mode (not 2D).
- Choose a unique Android package ID, for example `com.yourstudio.lucidthehollow` (change `yourstudio` to a name you control).
- Keep the generated signing keystore, alias, and passwords safe. Every future update must use the same signing key.

After initialization, check `twa-manifest.json` and confirm `horizonOSAppMode` is `immersive`.

### 4. Set up Digital Asset Links

The PWA package uses a Trusted Web Activity. The game domain must verify the Android package and signing certificate.

Get the SHA-256 certificate fingerprint:

```bash
keytool -list -v -keystore PATH-TO-YOUR-KEYSTORE -alias YOUR-ALIAS
```

Then, from your Bubblewrap project, run:

```bash
bubblewrap fingerprint add YOUR_SHA256_FINGERPRINT
```

This generates `assetlinks.json`. Upload it to the game server at exactly:

```text
https://YOUR-DOMAIN.example/.well-known/assetlinks.json
```

Make sure that URL returns the generated JSON publicly over HTTPS. Do not use a sample or placeholder fingerprint.

### 5. Build the APK

```bash
bubblewrap build
```

The signed APK should be generated as `app-release-signed.apk` in the Bubblewrap project directory.

### 6. Sideload it for testing

Enable Developer Mode for your paired headset in the Meta Horizon mobile app, connect the Quest to the computer with a USB-C data cable, accept USB debugging inside the headset, then run:

```bash
adb devices
adb install app-release-signed.apk
```

Open the installed app from **Unknown Sources** in the headset library. Test the immersive launch, controller movement, DOM-overlay UI, reconnecting, and room-code multiplayer before submitting it.

## C. Publish on the Meta Horizon Store

1. In the Meta Horizon Developer Dashboard, open the app you created.
2. Upload the signed APK under **Builds**.
3. Complete the app metadata, category, content labels, store art, screenshots, and trailer.
4. Complete Meta's **Data Use Checkup** and the relevant **Virtual Reality Checks (VRCs)** / content and privacy requirements.
5. Submit the app for review. Approval is not automatic; Meta can require changes before it is accepted.
6. After approval, choose the release channel / Store availability and publish.

Meta's submission guidance recommends planning for review at least two weeks before the target launch date. Store review and acceptance are controlled by Meta, not by this project.

## Important project limitations before public release

- The WebXR locomotion has not yet been tested on a physical Quest headset. This code package is Quest-prepared, not hardware-certified.
- Test performance on the exact Quest model you plan to support. Keep the frame rate stable to avoid VR discomfort.
- Multiplayer currently depends on one running Node server. It must be hosted publicly with WebSockets enabled.
- Profile XP / quests are still local to the browser/device in this build, not a cloud account. Do not advertise cross-device progression until it is implemented.
- Add a privacy policy and accurate data-use declarations for any player data collected by the live service before a Store submission.

## Official Meta documentation

- Meta VR Browser / WebXR distribution: <https://developers.meta.com/vr/documentation/web/>
- Meta Progressive Web Apps: <https://developers.meta.com/vr/documentation/web/pwa-overview/>
- Getting started with WebXR PWAs: <https://developers.meta.com/vr/documentation/web/pwa-webxr/>
- Package a PWA with Bubblewrap: <https://developers.meta.com/vr/documentation/web/pwa-packaging/>
- Submit your app: <https://developers.meta.com/vr/resources/publish-submit/>
