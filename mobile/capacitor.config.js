// The APK is a thin shell: it opens the live Memora app from the server (https://memora-app.deploygrid.net/app/), so every change to
// the screens reaches every phone the next time the app is opened. There is no new APK to install for web or server changes. A new
// APK is only needed when something native changes (a permission, a plugin, the icon or the server address).
//
//   MEMORA_URL       another server to open (default: the deployed site), for example http://192.168.1.20:3000/app/
//   MEMORA_BUNDLED=1 pack the screens into the APK instead (works offline, but needs a new APK for every change; see README)
const bundled = process.env.MEMORA_BUNDLED === '1';
const url = process.env.MEMORA_URL || 'https://memora-app.deploygrid.net/app/';

module.exports = {
  appId: 'app.memora.mobile',
  appName: 'Memora',
  webDir: bundled ? '../web/dist-app' : 'www',
  server: bundled
    ? { androidScheme: 'https' }
    : { url, cleartext: url.startsWith('http://'), allowNavigation: [new URL(url).host], errorPath: 'offline.html' },
  android: { allowMixedContent: false },
};
