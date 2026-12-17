// 生活費メモの Service Worker(オフラインで使えるようにする)
//
// ★アプリを更新したら、下の VERSION を必ず1つ上げてください★
//   (例: '1.0.0' → '1.0.1')。版番号はここ1か所だけで管理しています。
//   sw.js の中身が1文字でも変わると、スマホが「新しい版がある」と気づき、
//   新しいファイル一式を取り直して、古い版のキャッシュを丸ごと消します。
//   アプリの設定画面の一番下に、いま動いている版番号が出ます。
const VERSION = '1.5.2';
const CACHE = 'tanshin-v' + VERSION;
// レシート読み取りの部品(ocr/ フォルダ、数MB)は別の箱にしまう。
// アプリを更新しても毎回ダウンロードし直さないよう、VERSION とは別の番号にしている。
// ocr/ の中身(Tesseract.js)を入れ替えたときだけ、この番号を変える。
const OCR_CACHE = 'tanshin-ocr-7.0.0';

// オフライン用に覚えておくファイル(ファイルを増やしたらここにも足す)
const FILES = [
  './',
  'index.html',
  'style.css',
  'app.js',
  'db.js',
  'csv.js',
  'ocr.js',
  'ai.js',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon-v1.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // cache: 'reload' でブラウザ自身のキャッシュを通さず、必ずサーバーから最新を取る
    // (GitHub Pages は10分ほどファイルをブラウザに覚えさせるため、これが無いと古いJSを拾うことがある)
    await Promise.all(FILES.map(async (f) => {
      const res = await fetch(new Request(f, { cache: 'reload' }));
      if (!res.ok) throw new Error('取得失敗: ' + f);
      await cache.put(f, res);
    }));
    // 待たずにすぐ新しい版に切り替える
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // 古い版のキャッシュは全部消す
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((k) => (k.startsWith('tanshin-v') && k !== CACHE) || (k.startsWith('tanshin-ocr-') && k !== OCR_CACHE))
      .map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

// 画面から「いまの版は？」と聞かれたら答える(古い画面のまま残っていないか確かめるため)
self.addEventListener('message', (event) => {
  if (event.data === 'version' && event.ports && event.ports[0]) event.ports[0].postMessage(VERSION);
});

// 覚えているファイルはそれを出す(オフラインでも即表示)。無ければネットへ。
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // レシート読み取りの部品: 初めて使ったときにネットから取り、以後は端末に覚えたものを使う
  const scope = new URL(self.registration.scope);
  if (url.pathname.startsWith(scope.pathname + 'ocr/')) {
    event.respondWith((async () => {
      const cache = await caches.open(OCR_CACHE);
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) await cache.put(req, res.clone());
      return res;
    })());
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (req.mode === 'navigate') {
      // 画面を開くとき(?付きURLやホーム画面からの起動も含む)は index.html を出す
      return (await cache.match('index.html')) || fetch(req);
    }
    const hit = await cache.match(req, { ignoreSearch: true });
    return hit || fetch(req);
  })());
});
