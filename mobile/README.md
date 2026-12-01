# Memora Android app

A real Android app (an APK) that is **the patient's voice agent and nothing else**: the patient signs in with their patient code and PIN, then there is one big button to talk to Memora (the Voice Diary: it answers from what Memora knows, writes down what they want remembered, helps them recall people, and is always supportive). They can change the voice and how fast it speaks. The vault, family web, portfolio and data are on the website's patient section (`/patient`); caregivers and the Memora team use `/caregiver` and `/admin`. None of those is in this app.

The APK is a **thin shell** that opens the live Memora app from the server (`/app`). It adds what a website cannot do: it records the patient's voice from the phone's microphone.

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

1. Install the APK and open it.
2. Sign in with the patient code and PIN (the Memora team sets the PIN, and switches on "Allow the voice diary" in onboarding).
3. Allow the microphone when Android asks. Then tap the big button and talk.

The watch and Health Connect reader is still in the app's code for the caregiver side of the website, but is not part of the patient app.
