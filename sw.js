// Keeps the app working offline: the app files are cached on first visit.
const CACHE = 'nwc-player-v3';
const FILES = ["./", "index.html", "app.js", "parser.js", "nwcbin.js", "vexflow.js", "logo.png", "logo-sm.png", "icon-192.png", "icon-512.png", "icon-maskable.png", "apple-touch-icon.png", "manifest.webmanifest", "sounds/drums/agogoh.mp3", "sounds/drums/agogol.mp3", "sounds/drums/belltree.mp3", "sounds/drums/bongoh.mp3", "sounds/drums/bongol.mp3", "sounds/drums/cabasa.mp3", "sounds/drums/china.mp3", "sounds/drums/clap.mp3", "sounds/drums/claves.mp3", "sounds/drums/congamute.mp3", "sounds/drums/congaopen.mp3", "sounds/drums/cowbell.mp3", "sounds/drums/crash.mp3", "sounds/drums/cuicam.mp3", "sounds/drums/cuicao.mp3", "sounds/drums/guirol.mp3", "sounds/drums/guiros.mp3", "sounds/drums/hhclosed.mp3", "sounds/drums/hhopen.mp3", "sounds/drums/hhpedal.mp3", "sounds/drums/htom.mp3", "sounds/drums/kick.mp3", "sounds/drums/ltom.mp3", "sounds/drums/ride.mp3", "sounds/drums/ridebell.mp3", "sounds/drums/rimshot.mp3", "sounds/drums/shaker.mp3", "sounds/drums/sidestick.mp3", "sounds/drums/sleigh.mp3", "sounds/drums/snare.mp3", "sounds/drums/splash.mp3", "sounds/drums/tamb.mp3", "sounds/drums/timbh.mp3", "sounds/drums/timbl.mp3", "sounds/drums/trim.mp3", "sounds/drums/trio.mp3", "sounds/drums/tumba.mp3", "sounds/drums/vibraslap.mp3", "sounds/drums/whistlel.mp3", "sounds/drums/whistles.mp3", "sounds/drums/woodh.mp3", "sounds/drums/woodl.mp3", "sounds/piano/A1.mp3", "sounds/piano/A2.mp3", "sounds/piano/A3.mp3", "sounds/piano/A4.mp3", "sounds/piano/A5.mp3", "sounds/piano/A6.mp3", "sounds/piano/C2.mp3", "sounds/piano/C3.mp3", "sounds/piano/C4.mp3", "sounds/piano/C5.mp3", "sounds/piano/C6.mp3", "sounds/piano/C7.mp3", "sounds/piano/Ds2.mp3", "sounds/piano/Ds3.mp3", "sounds/piano/Ds4.mp3", "sounds/piano/Ds5.mp3", "sounds/piano/Ds6.mp3", "sounds/piano/Fs2.mp3", "sounds/piano/Fs3.mp3", "sounds/piano/Fs4.mp3", "sounds/piano/Fs5.mp3", "sounds/piano/Fs6.mp3", "sounds/vp/vp_bell.mp3", "sounds/vp/vp_clap.mp3", "sounds/vp/vp_click.mp3", "sounds/vp/vp_crash.mp3", "sounds/vp/vp_hh_closed.mp3", "sounds/vp/vp_hh_open.mp3", "sounds/vp/vp_hh_pedal.mp3", "sounds/vp/vp_kick.mp3", "sounds/vp/vp_kick2.mp3", "sounds/vp/vp_ride.mp3", "sounds/vp/vp_rim.mp3", "sounds/vp/vp_shaker.mp3", "sounds/vp/vp_snare.mp3", "sounds/vp/vp_snare2.mp3", "sounds/vp/vp_stick.mp3", "sounds/vp/vp_tom1.mp3", "sounds/vp/vp_tom2.mp3", "sounds/vp/vp_tom3.mp3", "sounds/vp/vp_tom4.mp3", "sounds/vp/vp_tom5.mp3", "sounds/vp/vp_tom6.mp3"];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Network first (so updates arrive), falling back to the cache when offline.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.ok && new URL(e.request.url).origin === location.origin) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
      }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html')))
  );
});
