// レシート読み取り(スマホの中だけで文字を読む。写真はどこにも送らない)
//  - 文字読み取りは Tesseract.js(ocr/ フォルダに同梱。初回だけ数MBを読み込み、以後はオフラインでも動く)
//  - 読み取った文字から「合計金額」「日付」「品目(品名と金額)」を拾う
const Receipt = (() => {
  // ---------- 文字から合計・日付を拾う(画面に依存しない部分) ----------

  // 全角→半角、スペースの整理。Tesseract の日本語は文字の間にスペースを入れがちなので詰める
  function normalizeLine(line) {
    return line.normalize('NFKC')
      .replace(/[\\]/g, '¥')                 // ¥ が \ と読まれることがある
      // 行の最後の「v238」「yi28」「W1,980」のように、¥ が英字に読まれた金額を直す
      .replace(/(^|\s)[vVyYwW¥]\s?([\dIilLoO|][\d,.IilLoO|]*)\s*$/, (m, sp, num) =>
        (/\d/.test(num) ? sp + '¥' + num.replace(/[IilL|]/g, '1').replace(/[oO]/g, '0') : m))
      // 数字のとなりの O は 0、数字にはさまれた l I | は 1(古いiPhoneでも動くよう後読みは使わない)
      .replace(/[OoＯ]/g, (c, i, s) => (/\d/.test(s[i - 1] || '') || /\d/.test(s[i + 1] || '') ? '0' : c))
      .replace(/[lI|]/g, (c, i, s) => (/\d/.test(s[i - 1] || '') && /\d/.test(s[i + 1] || '') ? '1' : c))
      // 「!2日」「1!月」のように 1 が ! と読まれたもの
      .replace(/[!！]/g, (c, i, s) => (/\d/.test(s[i - 1] || '') || /\d/.test(s[i + 1] || '') ? '1' : c))
      .replace(/\s+/g, '')
      // 3けた区切りの読み間違い(「2.,580」「2,,580」「2 .580」など)を「2,580」に
      .replace(/(\d)[.,、。]{1,3}(?=\d{3}(?!\d))/g, '$1,');
  }

  // 1行の中の金額らしい数字(カンマ区切り含む)を取り出す。点数・%・時刻・電話番号っぽいものは除く
  function amountsIn(line) {
    const out = [];
    const re = /(\d{1,3}(?:[,.]\d{3})+|\d+)(点|個|%|:|-|円)?/g;
    let m;
    while ((m = re.exec(line))) {
      if (m[2] && m[2] !== '円') continue;
      const before = line[m.index - 1];
      if (before === ':' || before === '-') continue;
      const n = Number(m[1].replace(/[,.]/g, ''));
      if (n > 0 && n < 10000000) out.push({ n, yen: before === '¥' || m[2] === '円', idx: m.index });
    }
    return out;
  }

  // その行の金額。¥ や 円 が付いているものを優先、無ければ行の一番うしろの数字
  function lineAmount(line) {
    const a = amountsIn(line);
    if (!a.length) return null;
    const withYen = a.filter((x) => x.yen);
    return (withYen.length ? withYen[withYen.length - 1] : a[a.length - 1]).n;
  }

  const TOTAL_WORDS = /(総合計|税込合計|お?買上(げ)?合?計|御買上計|合.?計|合言十|お会計|ご?請求額|領収金額|お?支払(い)?(金額|合計)|ご利用金額)/;
  const NOT_TOTAL = /(小計|対象|消費税|内税|税額|外税|点数|お?預|釣|値引|割引|ポイント)/;

  function findTotal(lines) {
    const candidates = [];
    lines.forEach((line, i) => {
      if (!TOTAL_WORDS.test(line) || NOT_TOTAL.test(line)) return;
      // 「合計」と金額が別の行に分かれることがあるので、無ければ次の行も見る
      let n = lineAmount(line.replace(TOTAL_WORDS, ' '));
      if (n == null && lines[i + 1] && !NOT_TOTAL.test(lines[i + 1])) n = lineAmount(lines[i + 1]);
      if (n != null) candidates.push(n);
    });
    if (candidates.length) return { amount: Math.max(...candidates), how: 'total' };

    // 合計が読めないとき: お預り − お釣り
    let paid = null; let change = null;
    for (const line of lines) {
      if (/預/.test(line) && paid == null) paid = lineAmount(line);
      if (/釣/.test(line) && change == null) change = lineAmount(line);
    }
    if (paid != null && change != null && paid > change) return { amount: paid - change, how: 'paid-change' };

    // それも無理なら小計
    for (const line of lines) {
      if (/小計/.test(line)) {
        const n = lineAmount(line);
        if (n != null) return { amount: n, how: 'subtotal' };
      }
    }
    return null;
  }

  function validDate(y, m, d, today) {
    const dt = new Date(y, m - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
    const t = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const diff = (t - dt) / 86400000;
    if (diff < -1 || diff > 400) return null; // 明日以降や1年以上前は読み間違いとみなす
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  function findDate(lines, today = new Date()) {
    const text = lines.join('\n');
    const pats = [
      [/(20\d{2})[年/.\-](\d{1,2})[月/.\-](\d{1,2})/g, (m) => [+m[1], +m[2], +m[3]]],
      [/令和(\d{1,2}|元)年(\d{1,2})月(\d{1,2})/g, (m) => [(m[1] === '元' ? 1 : +m[1]) + 2018, +m[2], +m[3]]],
      [/R(\d{1,2})[./](\d{1,2})[./](\d{1,2})/g, (m) => [+m[1] + 2018, +m[2], +m[3]]],
      [/(?:^|\D)(\d{2})[/.](\d{1,2})[/.](\d{1,2})(?!\d)/g, (m) => [2000 + +m[1], +m[2], +m[3]]],
    ];
    for (const [re, conv] of pats) {
      let m;
      while ((m = re.exec(text))) {
        const [y, mo, d] = conv(m);
        const s = validDate(y, mo, d, today);
        if (s) return s;
      }
    }
    return null;
  }

  // ---------- 品目 ----------
  const SKIP_LINE = /(TEL|電話|領収|登録番号|レジ|担当|No\.|〒|http|www|ポイント|残高|カード|クレジット|現金|お?預|釣|対象|消費税|内税|外税|税額)/;
  const QTY_LINE = /([@×xX*]\s*¥?\d|単価?\d|\d+(個|コ|点)[@×xX*])/;
  const DISCOUNT = /(値引|割引|引き|クーポン)/;
  const LETTER = /[A-Za-z\u3040-\u30ff\u3400-\u9fff]/;

  function cleanName(s) {
    return s
      .replace(/[¥]+$/, '')
      .replace(/^[\d\-#*※]{4,}/, '')           // 先頭の商品コード
      .replace(/[※*#軽外内税非]+$/, '')          // 軽減税率などの印
      .replace(/^[※*#・.,:;\-]+|[・.,:;\-]+$/g, '')
      .trim();
  }

  // 行の金額と、その金額が始まる位置(品名との切れ目)
  function priceIn(line) {
    const a = amountsIn(line);
    if (!a.length) return null;
    const withYen = a.filter((x) => x.yen);
    const p = withYen.length ? withYen[withYen.length - 1] : a[a.length - 1];
    let cut = p.idx;
    while (cut > 0 && /[¥\s]/.test(line[cut - 1])) cut--;
    return { n: p.n, cut };
  }

  function findItems(lines) {
    // 品目は「小計」「合計」より上にある
    let end = lines.findIndex((l) => /小計/.test(l) || (TOTAL_WORDS.test(l) && !/点数/.test(l)));
    if (end < 0) end = lines.length;
    const items = [];
    let pendingName = null; // 金額が次の行(数量×単価の行)にある品名
    for (let i = 0; i < end; i++) {
      const line = lines[i];
      if (SKIP_LINE.test(line)) { pendingName = null; continue; }
      if (/\d{2,4}-\d{2,4}-\d{3,4}/.test(line)) continue;           // 電話番号
      if (/\d{1,2}:\d{2}/.test(line) || /(20\d{2}|令和).{0,2}\d{1,2}.\d{1,2}/.test(line)) continue; // 日付・時刻
      if (DISCOUNT.test(line)) {
        const m = line.match(/(\d{1,3}(?:,\d{3})+|\d+)(?!.*\d)/);
        if (m) items.push({ name: cleanName(line.slice(0, m.index).replace(/[-−▲△]+$/, '')) || '値引', amount: -Number(m[1].replace(/,/g, '')) });
        pendingName = null;
        continue;
      }
      const p = priceIn(line);
      if (QTY_LINE.test(line)) {
        // 「2個×単198 ¥396」: 前の行の品名と組み合わせる
        if (p && pendingName) items.push({ name: pendingName, amount: p.n });
        pendingName = null;
        continue;
      }
      if (!p) {
        const name = cleanName(line);
        pendingName = LETTER.test(name) ? name : null;
        continue;
      }
      const name = cleanName(line.slice(0, p.cut));
      if (LETTER.test(name)) items.push({ name, amount: p.n });
      pendingName = null;
    }
    return items.filter((it) => it.name && it.amount !== 0).slice(0, 60);
  }

  function parse(rawText, today) {
    const lines = rawText.split(/\r?\n/).map(normalizeLine).filter(Boolean);
    const total = findTotal(lines);
    return {
      amount: total ? total.amount : null,
      how: total ? total.how : null,
      date: findDate(lines, today),
      items: findItems(lines),
      lines,
    };
  }

  // ---------- ここから下はブラウザでの読み取り ----------
  let workerP = null;
  let onProgress = () => {};

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      if (typeof Tesseract !== 'undefined') { resolve(); return; }
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error('読み取りの準備に失敗しました。電波のあるところで、もう一度ためしてください。'));
      document.head.appendChild(s);
    });
  }

  async function getWorker() {
    if (workerP) return workerP;
    workerP = (async () => {
      await loadScript('ocr/tesseract.min.js');
      const base = new URL('ocr/', location.href).href;
      return Tesseract.createWorker('jpn', 1, {
        workerPath: base + 'worker.min.js',
        corePath: base + 'core',
        langPath: base + 'lang',
        workerBlobURL: false,
        logger: (m) => onProgress(m),
      });
    })();
    workerP.catch(() => { workerP = null; }); // 失敗したら次はやり直す
    return workerP;
  }

  // 写真を読み込み、向きを直し、ほどよい大きさの白黒寄りの画像にする
  async function loadImage(file) {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      const url = URL.createObjectURL(file);
      try {
        const img = new Image();
        img.src = url;
        await img.decode();
        return img;
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    }
  }

  // 小さく縮めた画像で「白っぽい紙」の範囲を探す(机や床の上に置いて撮っても、レシートだけを切り出す)
  function findPaper(img, w0, h0) {
    const k = Math.min(1, 360 / Math.max(w0, h0));
    const w = Math.max(1, Math.round(w0 * k)); const h = Math.max(1, Math.round(h0 * k));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);
    const px = ctx.getImageData(0, 0, w, h).data;
    // 紙らしさ = 明るさ − 色の濃さ(木目や机は色がついている)
    const v = new Uint8Array(w * h); const hist = new Uint32Array(256);
    for (let i = 0, j = 0; j < v.length; i += 4, j++) {
      const r = px[i]; const g = px[i + 1]; const bl = px[i + 2];
      const mx = Math.max(r, g, bl); const mn = Math.min(r, g, bl);
      const x = Math.max(0, Math.min(255, (r + g + bl) / 3 - (mx - mn) * 1.5)) | 0;
      v[j] = x; hist[x]++;
    }
    // 大津の方法で紙と背景の境目を決める
    let sum = 0; for (let t = 0; t < 256; t++) sum += t * hist[t];
    let sumB = 0; let wB = 0; let best = 0; let th = 128;
    for (let t = 0; t < 256; t++) {
      wB += hist[t]; if (!wB) continue;
      const wF = v.length - wB; if (!wF) break;
      sumB += t * hist[t];
      const d = sumB / wB - (sum - sumB) / wF;
      const between = wB * wF * d * d;
      if (between > best) { best = between; th = t; }
    }
    // 明るい部分のうち、いちばん大きなかたまりの外枠
    const seen = new Uint8Array(w * h); const stack = [];
    let bestBox = null; let bestN = 0;
    for (let s0 = 0; s0 < v.length; s0++) {
      if (seen[s0] || v[s0] <= th) continue;
      let n = 0; let x0 = w; let y0 = h; let x1 = 0; let y1 = 0;
      stack.push(s0); seen[s0] = 1;
      while (stack.length) {
        const q = stack.pop(); const x = q % w; const y = (q / w) | 0; n++;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        const nb = [q - 1, q + 1, q - w, q + w];
        for (let m = 0; m < 4; m++) {
          const z = nb[m];
          if (z < 0 || z >= v.length || seen[z] || v[z] <= th) continue;
          if ((m === 0 && x === 0) || (m === 1 && x === w - 1)) continue;
          seen[z] = 1; stack.push(z);
        }
      }
      if (n > bestN) { bestN = n; bestBox = [x0, y0, x1, y1]; }
    }
    if (!bestBox) return null;
    const [x0, y0, x1, y1] = bestBox;
    const boxArea = (x1 - x0 + 1) * (y1 - y0 + 1);
    // 小さすぎる・ほぼ全面(背景も白い)のときは切り出さない
    if (bestN < w * h * 0.04 || boxArea > w * h * 0.85) return null;
    const mx = (x1 - x0 + 1) * 0.04 + 2; const my = (y1 - y0 + 1) * 0.02 + 2;
    const X0 = Math.max(0, (x0 - mx) / k); const Y0 = Math.max(0, (y0 - my) / k);
    const X1 = Math.min(w0, (x1 + 1 + mx) / k); const Y1 = Math.min(h0, (y1 + 1 + my) / k);
    // 紙のかたまりを1マス広げた印(切り出した中の、紙の外側を白く塗るため)
    const mask = new Uint8Array(w * h);
    for (let q = 0; q < v.length; q++) {
      if (!seen[q] || v[q] <= th) continue;
      const x = q % w; const y = (q / w) | 0;
      if (x < x0 || x > x1 || y < y0 || y > y1) continue;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx; const yy = y + dy;
        if (xx >= 0 && xx < w && yy >= 0 && yy < h) mask[yy * w + xx] = 1;
      }
    }
    return { x: X0, y: Y0, w: X1 - X0, h: Y1 - Y0, mask, mw: w, mh: h, k };
  }

  async function prepare(file) {
    const img = await loadImage(file);
    const w0 = img.width; const h0 = img.height;
    const box = findPaper(img, w0, h0) || { x: 0, y: 0, w: w0, h: h0 };
    // 文字が小さいままだと読めないので、切り出したレシートの幅を 1600px 前後にそろえる
    // (縮めすぎない・2倍以上は広げない・全体で約900万画素まで)
    let scale = Math.min(2, 1600 / box.w);
    scale = Math.min(scale, Math.sqrt(9e6 / (box.w * box.h)), 10000 / box.h);
    const w = Math.max(1, Math.round(box.w * scale)); const h = Math.max(1, Math.round(box.h * scale));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, box.x, box.y, box.w, box.h, 0, 0, w, h);
    if (img.close) img.close();
    const data = ctx.getImageData(0, 0, w, h);
    const px = data.data;
    const n = w * h;
    const g = new Float32Array(n);
    for (let i = 0, j = 0; j < n; i += 4, j++) g[j] = (px[i] * 299 + px[i + 1] * 587 + px[i + 2] * 114) / 1000;
    // 影やムラを消す: まわりの平均の明るさで割って、紙の白さをそろえる
    const W1 = w + 1; const sat = new Float64Array(W1 * (h + 1));
    for (let y = 0; y < h; y++) {
      let row = 0;
      for (let x = 0; x < w; x++) { row += g[y * w + x]; sat[(y + 1) * W1 + x + 1] = sat[y * W1 + x + 1] + row; }
    }
    const r = Math.max(8, Math.round(w / 24));
    const out = new Uint8ClampedArray(n); const hist = new Uint32Array(256);
    for (let y = 0; y < h; y++) {
      const ya = Math.max(0, y - r); const yb = Math.min(h, y + r + 1);
      for (let x = 0; x < w; x++) {
        const xa = Math.max(0, x - r); const xb = Math.min(w, x + r + 1);
        const s2 = sat[yb * W1 + xb] - sat[ya * W1 + xb] - sat[yb * W1 + xa] + sat[ya * W1 + xa];
        const mean = s2 / ((yb - ya) * (xb - xa)) + 1;
        const t = Math.min(255, (g[y * w + x] / mean) * 235) | 0;
        out[y * w + x] = t; hist[t]++;
      }
    }
    // うすい感熱紙の文字が濃くなるようにコントラストを広げる
    let lo = 0; let hi = 255; let acc = 0;
    while (lo < 255 && (acc += hist[lo]) < n * 0.005) lo++;
    acc = 0;
    while (hi > 0 && (acc += hist[hi]) < n * 0.2) hi--;
    const range = Math.max(1, hi - lo);
    for (let i = 0, j = 0; j < n; i += 4, j++) {
      const v = Math.max(0, Math.min(255, ((out[j] - lo) * 255) / range));
      px[i] = px[i + 1] = px[i + 2] = v;
    }
    if (box.mask) {
      // 紙の外(机・床)は白にして、木目などを文字とまちがえないようにする
      for (let y = 0; y < h; y++) {
        const my = Math.min(box.mh - 1, ((box.y + y / scale) * box.k) | 0);
        for (let x = 0; x < w; x++) {
          const mx = Math.min(box.mw - 1, ((box.x + x / scale) * box.k) | 0);
          if (!box.mask[my * box.mw + mx]) { const i = (y * w + x) * 4; px[i] = px[i + 1] = px[i + 2] = 255; }
        }
      }
    }
    ctx.putImageData(data, 0, 0);
    return c;
  }

  // 写真ファイル → { amount, date, how, text }
  async function read(file, progress) {
    onProgress = progress || (() => {});
    const canvas = await prepare(file);
    const worker = await getWorker();
    const { data } = await worker.recognize(canvas);
    return { ...parse(data.text || ''), text: data.text || '' };
  }

  return { parse, read, prepare };
})();

if (typeof module !== 'undefined') module.exports = Receipt;
