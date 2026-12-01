# Memora Android app

A real Android app (an APK) that is **only the patient's section**: the patient signs in with their patient code and PIN, then talks to Memora with the one-button Voice Diary and sees their own vault, family web and data. Caregivers and the Memora team use the website (`/caregiver`, `/admin`); they are not in this app.

The APK is a **thin shell** that opens the live Memora app from the server (`/app`). It adds what a website cannot do: it records the patient's voice for the Voice Diary, and it can read a watch's daily numbers (sleep, steps, heart rate and more) from **Health Connect** on the phone.

Watch data: the watch syncs to its own app (for the Amazfit Bip 5, the Zepp app), the watch app writes to Health Connect, and the **Watch** tab reads it. The patient's section is read-only on the server, so saving watch data from the patient's app is not allowed yet; that needs a decision on who may sync.

## Updates: no new APK needed

The app opens `https://memora-app.deploygrid.net/app/`. The server serves the app's screens there (the build made by `npm run build` in the repo root, into `web/dist-app`). So **every web or server change reaches every phone the next time the app is opened**: deploy the site and reopen the app. The page itself is never cached; its files are fingerprinted, so they download once.

Install a new APK only when something native changes: a permission, a Capacitor plugin, the icon, or the address above. With no internet the app shows a friendly offline page and a Try again button.

The app signs in with a session token (sent as `Authorization: Bearer`) kept on the phone, because it is a separate client from the website, not because of CORS: the screens come from the same server they call.

To open another server (for example a laptop on the same Wi-Fi), build with `MEMORA_URL=http://192.168.1.20:3000/app/`. To pack the screens inside the APK instead (works offline, but every change needs a new APK), build with `MEMORA_BUNDLED=1` after `npm run build:web`.

## Get the APK (no Android Studio needed)

1. On GitHub open **Actions → Android app → Run workflow** (it also runs when `mobile/` changes). You only need to do this once now, and again only when something native changes.
2. When it finishes, download the **memora-debug-apk** artifact from the run and unzip it.
3. Copy `app-debug.apk` to the phone and open it. Allow "install unknown apps" when asked.

To open another server, set a repository variable `MEMORA_URL` (Settings → Variables) before running.

## Set up the phone

1. Android 14 or newer has Health Connect built in. On older phones install **Health Connect by Android** from the Play Store.
2. In the watch app, link Health Connect (Zepp: Profile → 3rd-party account linking → Health Connect) and allow it to write the data you want.
3. Open Memora, sign in, open the patient, and go to **Watch**. Tap **Allow access**, then **Sync now**.
   The patient's wearable consent must be switched on first (Memora team, under Consent).

The Watch tab lists, per data type, how many days Health Connect returned. That shows what the watch really writes.

## Build it yourself

You need JDK 21 and the Android SDK (Android Studio installs both).

```
cd mobile
npm install
npm run build:web                          # builds the screens into ../web/dist-app (MEMORA_API=... to change the server)
npx cap sync android
cd android && ./gradlew assembleDebug      # APK: android/app/build/outputs/apk/debug/app-debug.apk
```

`npm run apk` does all of it in one go.

**Live mode** (the app loads the website, so a web change needs no new install):
`MEMORA_URL=https://memora-app.deploygrid.net npx cap sync android`, then build the APK as above.

## Status

Written and tested for the parts that run anywhere: the reader that turns Health Connect samples into daily rows, the
server API, and the bearer-token sign-in with its cross-origin rules (automated tests). The bundled screens were also
checked in a browser against a local server from the same kind of origin the phone uses: sign-in, admin lists and the
live stream all work. The Android build, the Health Connect permission flow and the phone sensors have **not yet been
run on a real phone**.
