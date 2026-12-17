// レシートを Google の Gemini(AI)に読んでもらう。
// APIキーは夫のスマホの中(IndexedDB)だけに保存し、写真は Google に直接送る(サーバーは使わない)。
const AiReceipt = (() => {
  const API = 'https://generativelanguage.googleapis.com/v1beta';

  const PROMPT = `これは日本のお店のレシートの写真です。内容を読み取って JSON で返してください。
- items: 買った品物の明細。レシートの上から順に、1行ずつ。
  - name: 品名。半角カタカナは全角カタカナに直し、読みやすくする(例:「ｿﾌﾄﾃｨｼｭｰｺﾝﾊﾟｸﾄ」→「ソフトティシューコンパクト」)。先頭の売り場番号・商品コード(087 など)や、末尾の軽減税率の印(※ 軽 * など)は除く。
  - amount: その品物に払った金額(円、整数)。「@198 2」のような数量×単価の行は、品物の行とまとめて1行にし、金額は合計(396 など)にする。
  - 値引き・割引・値下・クーポンは、それぞれ1行にして amount を負の数にする(例: まとめ売り値下 -60)。
  - 小計・合計・消費税・対象額・お預り・お釣り・ポイント・支払方法の行は items に入れない。
- total: お支払いの合計金額(「合計」の金額、円、整数)。
- date: 買った日(YYYY-MM-DD)。分からなければ空文字。
- store: お店の名前。分からなければ空文字。
写真から読めない文字は推測せず、読める範囲で書いてください。`;

  const SCHEMA = {
    type: 'OBJECT',
    properties: {
      store: { type: 'STRING' },
      date: { type: 'STRING' },
      total: { type: 'INTEGER' },
      items: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: { name: { type: 'STRING' }, amount: { type: 'INTEGER' } },
          required: ['name', 'amount'],
        },
      },
    },
    required: ['items', 'total'],
  };

  function errorText(status, body) {
    const msg = (body && body.error && body.error.message) || '';
    if (status === 400 && /API key/i.test(msg)) return 'APIキーが正しくないようです。設定で入れ直してください。';
    if (status === 403) return 'APIキーが使えない状態です。設定で入れ直してください。';
    if (status === 429) return '今日の無料の回数を使い切ったか、続けて読みすぎました。少し時間をおいてください。';
    return `AIの読み取りに失敗しました(${status})。`;
  }

  async function call(path, key, init, timeoutMs = 30000, outer) {
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
    let stopped = false;
    if (outer && ctl) {
      if (outer.aborted) { stopped = true; ctl.abort(); }
      else outer.addEventListener('abort', () => { stopped = true; ctl.abort(); });
    }
    let res;
    try {
      res = await fetch(`${API}/${path}`, {
        ...init,
        signal: ctl ? ctl.signal : undefined,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key, ...(init && init.headers) },
      });
    } catch (e) {
      const err = new Error(stopped ? 'AIを途中でやめました。' : e && e.name === 'AbortError'
        ? `AIの返事が${Math.round(timeoutMs / 1000)}秒たっても来ませんでした。`
        : 'AIにつながりませんでした（電波を確かめてください）。');
      err.status = e && e.name === 'AbortError' ? 'timeout' : 'network';
      err.detail = String((e && e.message) || e);
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
    let body = null;
    try { body = await res.json(); } catch { /* 空 */ }
    if (!res.ok) {
      const err = new Error(errorText(res.status, body));
      err.status = res.status;
      err.detail = (body && body.error && body.error.message) || '';
      throw err;
    }
    return body;
  }

  // 使えるモデルの中から、新しい Flash を選ぶ(モデル名は年々変わるので決め打ちしない)
  async function chooseModels(key) {
    const out = [];
    let token = '';
    for (let page = 0; page < 5; page++) {
      const b = await call(`models?pageSize=200${token ? '&pageToken=' + encodeURIComponent(token) : ''}`, key, { method: 'GET' });
      for (const m of b.models || []) {
        const name = (m.name || '').replace(/^models\//, '');
        const methods = m.supportedGenerationMethods || [];
        if (!methods.includes('generateContent')) continue;
        if (!/^gemini-/.test(name)) continue;
        if (/(image|tts|audio|live|embedding|native|robotics|computer|thinking|exp)/.test(name)) continue;
        out.push(name);
      }
      token = b.nextPageToken;
      if (!token) break;
    }
    // 速くて無料枠の多い Flash を先に。新しい版ほど前、lite・preview・pro は後ろ
    const ver = (n) => Number((n.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1]) || 0;
    const rank = (n) => ver(n) * 10
      + (/flash/.test(n) ? 100 : 0)
      - (/lite/.test(n) ? 3 : 0) - (/preview/.test(n) ? 1 : 0) - (/-\d{3}$/.test(n) ? 0.5 : 0)
      - (/pro|ultra/.test(n) ? 200 : 0);
    return [...new Set(out)].sort((a, b) => rank(b) - rank(a));
  }

  function toBase64(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result).split(',')[1]);
      fr.onerror = () => reject(fr.error);
      fr.readAsDataURL(blob);
    });
  }

  function clean(r) {
    const items = (Array.isArray(r.items) ? r.items : [])
      .map((it) => ({ name: String(it.name || '').trim().slice(0, 60), amount: Math.round(Number(it.amount) || 0) }))
      .filter((it) => it.name && it.amount);
    const total = Math.round(Number(r.total) || 0);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(r.date || '') ? r.date : null;
    return { items, total: total > 0 ? total : null, date, store: String(r.store || '').trim() };
  }

  // 写真 → { amount, date, items, store, model, diag }。models: 保存済みの候補(無ければ探す)
  async function read(file, key, models, onModels, onStep, signal) {
    const diag = [];
    onStep && onStep('写真を準備中');
    const { blob, info } = await Receipt.cropForAI(file);
    diag.push(`AI用の画像 ${info} ${Math.round(blob.size / 1024)}KB`);
    const data = await toBase64(blob);
    let list = models && models.length ? models : (onStep && onStep('AIを選んでいます'), await chooseModels(key));
    if (!models || !models.length) onModels && onModels(list);
    if (!list.length) throw new Error('使えるAIのモデルが見つかりませんでした。');
    let lastErr = null;
    for (const model of list.slice(0, 6)) {
      const t0 = Date.now();
      try {
        onStep && onStep('AIに送って返事を待っています');
        // 考えすぎて遅くならないよう「軽く考える」を頼む。対応していないモデルなら付けずにやり直す
        const send = (thinking) => call(`models/${model}:generateContent`, key, {
          method: 'POST',
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: PROMPT }, { inline_data: { mime_type: 'image/jpeg', data } }] }],
            generationConfig: {
              responseMimeType: 'application/json', responseSchema: SCHEMA, temperature: 0,
              ...(thinking ? { thinkingConfig: { thinkingLevel: 'low' } } : {}),
            },
          }),
        }, 110000, signal);
        let b;
        try {
          b = await send(true);
        } catch (e1) {
          if (e1.status !== 400 || !/think/i.test(e1.detail || '')) throw e1;
          diag.push(`モデル ${model}: 軽く考える指定は使えないので外します`);
          b = await send(false);
        }
        const text = (((b.candidates || [])[0] || {}).content || {}).parts?.map((p) => p.text || '').join('') || '';
        const r = clean(JSON.parse(text));
        diag.push(`モデル ${model} ${Math.round((Date.now() - t0) / 1000)}秒 品目${r.items.length} 合計${r.total}`);
        // うまくいったモデルを先頭に
        if (list[0] !== model) onModels && onModels([model, ...list.filter((x) => x !== model)]);
        return { amount: r.total, date: r.date, items: r.items, store: r.store, how: 'ai', model, diag: diag.join('\n') };
      } catch (e) {
        lastErr = e;
        diag.push(`モデル ${model} ${Math.round((Date.now() - t0) / 1000)}秒 失敗: ${e.status || ''} ${e.detail || e.message}`);
        // キーの問題ならほかのモデルでも同じなのでやめる
        if (e.status === 400 && /API key/i.test(e.detail || '')) break;
        if (e.status === 403 || e.status === 'timeout' || e.status === 'network' || (signal && signal.aborted)) break;
        if (e.status && e.status !== 404 && e.status !== 429 && e.status !== 500 && e.status !== 503) break;
      }
    }
    const err = lastErr || new Error('AIの読み取りに失敗しました。');
    err.diag = diag.join('\n');
    throw err;
  }

  // キーを試す(設定で保存するとき)
  async function check(key) {
    const list = await chooseModels(key);
    if (!list.length) throw new Error('このキーで使えるAIのモデルが見つかりませんでした。');
    return list;
  }

  return { read, check };
})();
