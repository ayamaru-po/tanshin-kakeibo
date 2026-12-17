// 画面の動き
(() => {
  const $ = (id) => document.getElementById(id);
  const PAYMENTS = [['cash', '現金'], ['card', 'カード'], ['emoney', '電子マネー']];

  const state = {
    cats: [],            // 並び順どおりのカテゴリ
    catById: {},
    selectedCat: null,   // 記録画面で選んだカテゴリid
    payment: 'cash',
    listMonth: ym(new Date()),
    editing: null,       // 編集中の支出
    editCat: null,
    editPay: 'cash',
    items: [],           // 記録画面: レシートから読んだ品目 [{name, amount}]
    editItems: [],       // 編集シートの品目
  };

  // ---------- 小物 ----------
  function pad(n) { return String(n).padStart(2, '0'); }
  function ymd(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
  function ym(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; }
  function today() { return ymd(new Date()); }
  function yen(n) { return '¥' + Math.round(n).toLocaleString('ja-JP'); }
  function monthLabel(m) { const [y, mo] = m.split('-'); return `${y}年${Number(mo)}月`; }
  function shiftMonth(m, delta) {
    const [y, mo] = m.split('-').map(Number);
    return ym(new Date(y, mo - 1 + delta, 1));
  }
  function dayLabel(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const w = '日月火水木金土'[new Date(y, m - 1, d).getDay()];
    return `${m}/${d}（${w}）`;
  }
  // 全角数字・カンマ・円記号などを取り除いて数値にする
  function parseAmount(s) {
    const half = String(s).replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
    const digits = half.replace(/[^0-9]/g, '');
    return digits ? Number(digits) : 0;
  }
  function formatAmountInput(input) {
    const n = parseAmount(input.value);
    input.value = n ? n.toLocaleString('ja-JP') : '';
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  let toastTimer = null;
  function toast(msg, actionLabel, onAction) {
    $('toastMsg').textContent = msg;
    const btn = $('toastAction');
    if (actionLabel) {
      btn.textContent = actionLabel;
      btn.classList.remove('hidden');
      btn.onclick = () => { hideToast(); onAction(); };
    } else {
      btn.classList.add('hidden');
      btn.onclick = null;
    }
    $('toast').classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, actionLabel ? 6000 : 3000);
  }
  function hideToast() { $('toast').classList.add('hidden'); }

  // ---------- タブ ----------
  function showScreen(name) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === 'screen-' + name));
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.screen === name));
    window.scrollTo(0, 0);
    if (name === 'list') renderList();
    if (name === 'send') renderSend();
    if (name === 'settings') renderSettings();
  }
  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => showScreen(t.dataset.screen)));

  // ---------- カテゴリの絵と色 ----------
  const PALETTE = ['#f4a261', '#e76f51', '#e9c46a', '#8ab17d', '#5aa9e6', '#7fc8f8',
    '#b392d6', '#f28fad', '#2a9d8f', '#d4a373', '#ef6f6c', '#9aa5b1'];
  // 色を薄くする(背景用)
  function soft(hex, a = 0.18) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
  }
  // カテゴリの目じるし: 色つきの丸に、名前の1文字目(「交通費（帰省を含む）」→「交」)
  function initialOf(name) { return (name || '？').replace(/^[\s（(]+/, '').charAt(0) || '？'; }
  function catLook(id) {
    const c = state.catById[id];
    const color = (c && c.color) || '#9aa5b1';
    return { icon: (state.initials && state.initials[id]) || initialOf(c && c.name), color, soft: soft(color) };
  }
  function bubbleHtml(id, cls = 'bubble') {
    const look = catLook(id);
    return `<span class="${cls}" style="background:${look.soft};color:${look.color}">${esc(look.icon)}</span>`;
  }

  // ---------- カテゴリボタン・支払いボタン ----------
  function renderCatButtons(container, selectedId, onPick, includeId) {
    container.innerHTML = '';
    for (const c of state.cats) {
      if (c.hidden && c.id !== includeId) continue;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cat-btn' + (c.id === selectedId ? ' selected' : '');
      const look = catLook(c.id);
      b.style.setProperty('--c', look.color);
      b.style.setProperty('--c-soft', look.soft);
      // 「交通費（帰省を含む）」のようなカッコ書きは2行目に小さく
      const m = c.name.match(/^(.+?)[（(](.+)[）)]$/);
      b.innerHTML = `<span class="cat-ico">${esc(look.icon)}</span>`
        + (m ? `<span>${esc(m[1])}<span class="cat-note">（${esc(m[2])}）</span></span>` : `<span>${esc(c.name)}</span>`);
      b.addEventListener('click', () => onPick(c.id));
      container.appendChild(b);
    }
  }

  function renderPaySeg(container, value, onPick) {
    container.innerHTML = '';
    for (const [v, label] of PAYMENTS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'seg-btn' + (v === value ? ' selected' : '');
      b.textContent = label;
      b.addEventListener('click', () => onPick(v));
      container.appendChild(b);
    }
  }

  async function loadCats() {
    state.cats = await DB.categories();
    for (const [i, c] of state.cats.entries()) {
      if (c.color) continue;
      c.color = PALETTE[i % PALETTE.length];
      await DB.put('categories', c);
    }
    state.catById = Object.fromEntries(state.cats.map((c) => [c.id, c]));
    // 丸の中の1文字が重ならないように(交通費=「交」、交際費=「際」)
    const used = new Set();
    state.initials = {};
    for (const c of state.cats) {
      const chars = [...c.name.replace(/[（(].*$/, '').replace(/[・\s]/g, '')];
      const ch = chars.find((x) => !used.has(x)) || chars[0] || '？';
      used.add(ch);
      state.initials[c.id] = ch;
    }
  }

  // ---------- 品目リスト(レシートの中身) ----------
  // items を画面に出し、品名・金額を押すと直せる、×で消せる、＋で足せる。変わったら onChange()
  function renderItems(container, items, onChange, opts = {}) {
    container.innerHTML = '';
    if (!items.length && opts.hideWhenEmpty) return;
    const head = document.createElement('div');
    head.className = 'items-head';
    head.innerHTML = items.length
      ? `<div>品目（${items.length}）</div><span>押すと直せます</span>`
      : '<div>品目</div>';
    container.appendChild(head);
    if (!items.length) {
      const p = document.createElement('p');
      p.className = 'items-empty';
      p.textContent = 'なし（「米 5kg」のように足しておくと、あとで「さがす」で見つけられます）';
      container.appendChild(p);
    }
    const ul = document.createElement('ul');
    ul.className = 'items';
    items.forEach((it, i) => {
      const li = document.createElement('li');
      li.innerHTML = `
        <button type="button" class="it-name">${esc(it.name)}</button>
        <button type="button" class="it-amt${it.amount < 0 ? ' minus' : ''}">${it.amount < 0 ? '−' : ''}${yen(Math.abs(it.amount))}</button>
        <button type="button" class="it-del" aria-label="${esc(it.name)}を消す">×</button>`;
      li.querySelector('.it-name').addEventListener('click', () => {
        const v = prompt('品名', it.name);
        if (v == null || !v.trim()) return;
        it.name = v.trim();
        onChange();
      });
      li.querySelector('.it-amt').addEventListener('click', () => {
        const v = prompt('金額（値引きはマイナス、例: -50）', String(it.amount));
        if (v == null) return;
        const minus = /^\s*[-−ー▲]/.test(v);
        const n = parseAmount(v);
        if (!n) return;
        it.amount = minus ? -n : n;
        onChange();
      });
      li.querySelector('.it-del').addEventListener('click', () => {
        items.splice(i, 1);
        onChange();
      });
      ul.appendChild(li);
    });
    container.appendChild(ul);
    const foot = document.createElement('div');
    foot.className = 'items-foot';
    const sum = items.reduce((t, x) => t + x.amount, 0);
    foot.innerHTML = `<button type="button" class="link-btn">＋ 品目を足す</button><span>${items.length ? '品目の合計 ' + yen(sum) : ''}</span>`;
    foot.querySelector('button').addEventListener('click', () => {
      const name = (prompt('品名（例：米 5kg）') || '').trim();
      if (!name) return;
      const v = prompt(`「${name}」の金額`, '');
      if (v == null) return;
      const minus = /^\s*[-−ー▲]/.test(v);
      const n = parseAmount(v);
      items.push({ name, amount: minus ? -n : n });
      onChange();
    });
    container.appendChild(foot);
  }

  function renderReceiptItems() {
    renderItems($('receiptItems'), state.items, renderReceiptItems);
  }

  // ---------- 記録画面 ----------
  function renderRecordForm() {
    renderCatButtons($('catGrid'), state.selectedCat, (id) => {
      state.selectedCat = state.selectedCat === id ? null : id;
      renderRecordForm();
    });
    renderPaySeg($('paySeg'), state.payment, (v) => { state.payment = v; renderRecordForm(); });
    updateMoreSummary();
    updateSaveLabel();
  }

  // 金額とカテゴリがそろったら、登録ボタンに中身を出して目立たせる
  function updateSaveLabel() {
    const amount = parseAmount($('amount').value);
    const cat = state.catById[state.selectedCat];
    const ready = !!(amount && cat);
    $('saveBtn').classList.toggle('ready', ready);
    $('saveBtn').textContent = ready ? `${cat.name.replace(/[（(].*$/, '')} ${yen(amount)} を登録` : '登録する';
  }

  function updateMoreSummary() {
    const d = $('date').value;
    const parts = [];
    parts.push(!d || d === today() ? '今日' : dayLabel(d));
    parts.push(FileOut.PAY_LABEL[state.payment]);
    $('moreSummary').textContent = parts.join('・');
  }

  $('amount').addEventListener('input', (e) => { formatAmountInput(e.target); updateSaveLabel(); });
  $('editAmount').addEventListener('input', (e) => formatAmountInput(e.target));
  $('date').addEventListener('change', updateMoreSummary);
  // 決定キーでキーボードを閉じる
  ['amount', 'memo', 'editAmount', 'editMemo'].forEach((id) =>
    $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); }));

  $('saveBtn').addEventListener('click', async () => {
    const amount = parseAmount($('amount').value);
    if (!amount) { toast('金額を入れてください'); $('amount').focus(); return; }
    if (!state.selectedCat) { toast('カテゴリを選んでください'); return; }
    const date = $('date').value || today();
    const rec = await DB.addExpense({
      date, amount, categoryId: state.selectedCat, payment: state.payment, memo: $('memo').value.trim(),
      items: state.items.map((it) => ({ name: it.name, amount: it.amount })),
    });
    await DB.setMeta('lastPayment', state.payment);
    const catName = state.catById[rec.categoryId].name;
    cheer(rec);
    // 次の入力に備えて戻す(支払い方法はそのまま)
    $('amount').value = '';
    $('memo').value = '';
    $('date').value = today();
    state.selectedCat = null;
    $('moreBox').open = false;
    clearReceipt();
    renderRecordForm();
    if (navigator.vibrate) navigator.vibrate(30);
    toast(`${catName} ${yen(amount)} を登録しました`, '取り消す', async () => {
      await DB.del('expenses', rec.id);
      toast('取り消しました');
      refreshAll();
    });
    refreshAll();
  });

  // ---------- 登録したときのお祝い ----------
  const PRAISE = ['ナイス記録！', 'えらい！', 'その調子！', 'コツコツが一番！', 'いいね！', '記録の達人！', 'バッチリ！'];
  const MILESTONES = [3, 7, 14, 21, 30, 50, 100, 200, 365];
  let cheerTimer = null;

  async function cheer(rec) {
    const look = catLook(rec.categoryId);
    const all = await DB.allExpenses();
    const st = streakOf(all);
    const monthCount = all.filter((e) => e.date.slice(0, 7) === ym(new Date())).length;
    const firstToday = all.filter((e) => ymd(new Date(e.createdAt)) === today()).length === 1;
    let msg = PRAISE[Math.floor(Math.random() * PRAISE.length)];
    if (firstToday && MILESTONES.includes(st.days)) msg = `${st.days}日連続で記録！`;
    else if (monthCount === 1) msg = '今月はじめての記録！';
    else if (monthCount % 10 === 0) msg = `今月${monthCount}件目！すごい！`;
    $('cheerIco').style.background = look.color;
    $('cheerAmt').textContent = yen(rec.amount);
    $('cheerMsg').textContent = msg;
    const box = $('cheer');
    const card = box.querySelector('.cheer-card');
    card.querySelectorAll('.spark').forEach((x) => x.remove());
    // 紙ふぶき(色つきの小さな丸と四角)
    const colors = [look.color, '#f4a261', '#e9c46a', '#2a9d8f', '#f28fad'];
    for (let i = 0; i < 12; i++) {
      const sp = document.createElement('span');
      sp.className = 'spark' + (i % 2 ? ' sq' : '');
      sp.style.background = colors[i % colors.length];
      const ang = (Math.PI * 2 * i) / 12 + Math.random() * 0.4;
      const dist = 90 + Math.random() * 50;
      sp.style.setProperty('--dx', `${Math.cos(ang) * dist}px`);
      sp.style.setProperty('--dy', `${Math.sin(ang) * dist}px`);
      sp.style.setProperty('--rot', `${Math.round(Math.random() * 120 - 60)}deg`);
      card.appendChild(sp);
    }
    box.classList.remove('hidden', 'out');
    // 同じアニメーションを毎回最初から動かす
    card.style.animation = 'none'; void card.offsetWidth; card.style.animation = '';
    clearTimeout(cheerTimer);
    cheerTimer = setTimeout(() => {
      box.classList.add('out');
      cheerTimer = setTimeout(() => box.classList.add('hidden'), 300);
    }, 1300);
    $('topTotal').classList.remove('bump'); void $('topTotal').offsetWidth; $('topTotal').classList.add('bump');
  }

  // 連続記録: 記録をつけた日(登録した日)が今日(または昨日)から何日続いているか
  function streakOf(all) {
    const days = new Set(all.map((e) => ymd(new Date(e.createdAt))));
    const d = new Date();
    const todayDone = days.has(ymd(d));
    if (!todayDone) d.setDate(d.getDate() - 1);
    let n = 0;
    while (days.has(ymd(d))) { n++; d.setDate(d.getDate() - 1); }
    return { days: n, todayDone };
  }

  // ---------- レシート読み取り ----------
  let receiptUrl = null;
  let ocrRunning = false;
  const OCR_STEP = {
    'loading tesseract core': '読み取りの準備中…',
    'initializing tesseract': '読み取りの準備中…',
    'loading language traineddata': '日本語の文字データを準備中…',
    'initializing api': '読み取りの準備中…',
    'recognizing text': 'レシートを読んでいます…',
  };

  function showBusy(msg, sub) {
    $('busyMsg').textContent = msg;
    $('busySub').textContent = sub || '';
    $('busy').classList.remove('hidden');
  }
  function hideBusy() { $('busy').classList.add('hidden'); }

  function clearReceipt() {
    state.items = [];
    $('receiptItems').innerHTML = '';
    $('receiptResult').classList.add('hidden');
    $('receiptThumb').removeAttribute('src');
    $('photoBig').removeAttribute('src');
    if (receiptUrl) URL.revokeObjectURL(receiptUrl);
    receiptUrl = null;
  }

  $('receiptClear').addEventListener('click', clearReceipt);
  $('receiptThumb').addEventListener('click', () => {
    $('photoBig').src = receiptUrl;
    $('photoView').classList.remove('hidden');
  });
  $('photoView').addEventListener('click', () => $('photoView').classList.add('hidden'));

  // iPhone のホーム画面アプリは、カメラで撮って戻ると画面が読み直されて写真が消えることがある。
  // 写真を選びに行く前に印を残し、読み直された直後なら案内を出す。
  const PICK_KEY = 'tk-receipt-picking';
  $('receiptBtn').addEventListener('click', () => {
    try { localStorage.setItem(PICK_KEY, String(Date.now())); } catch {}
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      setTimeout(() => { try { localStorage.removeItem(PICK_KEY); } catch {} }, 3000);
    }
  });
  (() => {
    let t = 0;
    try { t = Number(localStorage.getItem(PICK_KEY)) || 0; localStorage.removeItem(PICK_KEY); } catch {}
    if (t && Date.now() - t < 10 * 60 * 1000) {
      setTimeout(() => alert('写真を受け取る前に、画面が最初から読み直されてしまいました。\n\n'
        + 'iPhone では、ここから「写真を撮る」を使うとこうなることがあります。\n'
        + '先にふつうのカメラでレシートを撮っておき、「レシートを読む」→「写真ライブラリ」から選んでください。'), 600);
    }
  })();

  $('receiptFile').addEventListener('change', async (ev) => {
    try { localStorage.removeItem(PICK_KEY); } catch {}
    const file = ev.target.files[0];
    ev.target.value = '';
    if (!file) return;
    if (ocrRunning) { toast('いま読み取り中です。少し待ってください'); return; }
    ocrRunning = true;
    clearReceipt();
    receiptUrl = URL.createObjectURL(file);
    const aiKey = await DB.getMeta('geminiKey');
    let aiNote = '';
    let aiDiag = '';
    try {
      let r = null;
      // AI のキーがあれば、まず AI で明細ごと読む
      if (aiKey && navigator.onLine !== false) {
        const started = Date.now();
        let step = '写真を準備中';
        const tick = () => showBusy(`AIがレシートを読んでいます… ${Math.round((Date.now() - started) / 1000)}秒`,
          `（${step}）長いレシートは1分ほどかかることがあります。`);
        tick();
        const timer = setInterval(tick, 1000);
        const ctl = new AbortController();
        const skip = () => ctl.abort();
        $('busySkip').classList.remove('hidden');
        $('busySkip').addEventListener('click', skip);
        // 何があっても2分半で切り上げる
        const hard = setTimeout(() => ctl.abort(), 150000);
        try {
          r = await Promise.race([
            AiReceipt.read(file, aiKey, await DB.getMeta('geminiModels'), (list) => DB.setMeta('geminiModels', list), (s2) => { step = s2; tick(); }, ctl.signal),
            new Promise((_, reject) => ctl.signal.addEventListener('abort', () => reject(new Error('AIを途中でやめました。')))),
          ]);
        } catch (e) {
          console.warn(e);
          aiDiag = (e && e.diag) || '';
          aiNote = `${(e && e.message) || 'AIで読めませんでした。'}かわりにスマホの中で読みました（明細は不正確です）。`;
        } finally {
          clearInterval(timer);
          clearTimeout(hard);
          $('busySkip').classList.add('hidden');
          $('busySkip').removeEventListener('click', skip);
          if (!aiDiag && !r) aiDiag = `AI: ${step}の途中で止めました（${Math.round((Date.now() - started) / 1000)}秒）`;
        }
      } else if (aiKey) {
        aiNote = '電波が無いので、スマホの中で読みました（明細は不正確です）。';
      }
      if (!r) {
        const firstTime = !(await DB.getMeta('ocrReady'));
        showBusy('読み取りの準備中…', firstTime ? '初めてのときだけ、準備に少し時間がかかります（電波のあるところで）' : '');
        r = await Receipt.read(file, (m) => {
          const label = OCR_STEP[m.status];
          if (!label) return;
          const pct = m.status === 'recognizing text' ? ` ${Math.round((m.progress || 0) * 100)}%` : '';
          showBusy(label + pct, m.status === 'recognizing text' ? '30秒ほどかかることがあります' : $('busySub').textContent);
        });
        await DB.setMeta('ocrReady', true);
        if (aiDiag) r.diag = `${aiDiag}\n${r.diag || ''}`;
      }
      hideBusy();
      $('receiptThumb').src = receiptUrl;
      $('receiptResult').classList.remove('hidden');
      state.items = (r.items || []).map((it) => ({ name: it.name, amount: it.amount }));
      renderReceiptItems();
      const parts = [];
      if (r.amount) {
        $('amount').value = r.amount.toLocaleString('ja-JP');
        updateSaveLabel();
        parts.push(`金額 ${yen(r.amount)}`);
      }
      if (r.date) {
        $('date').value = r.date;
        parts.push(`日付 ${dayLabel(r.date)}`);
        if (r.date !== today()) $('moreBox').open = true;
      }
      updateMoreSummary();
      let msg;
      if (r.store && !$('memo').value) { $('memo').value = r.store; updateMoreSummary(); }
      if (r.amount) {
        msg = `読み取りました${r.how === 'ai' ? '（AI）' : ''}：${parts.join('・')}。写真と見くらべて、合っていればカテゴリを押してください。`;
        if (state.items.length) msg += '下の品目も一緒に残ります。';
        if (r.how === 'ai' && state.items.length) {
          const sum = state.items.reduce((a, it) => a + it.amount, 0);
          if (sum !== r.amount) msg += `（品目を足すと ${yen(sum)} で、合計と ${yen(Math.abs(r.amount - sum))} ちがいます。税や読み落としがないか写真で確かめてください）`;
        }
        if (r.how === 'paid-change') msg += '（「合計」が読めなかったので、お預り−お釣りで計算しました）';
        if (r.how === 'subtotal') msg += '（「合計」が読めなかったので、小計を入れました）';
      } else {
        msg = '金額が読み取れませんでした。写真を押すと大きく見られるので、見ながら手で入れてください。';
      }
      if (aiNote) msg = aiNote + msg;
      $('receiptMsg').textContent = msg;
      $('receiptDiag').textContent = `版 ${await appVersion()}\n${r.diag || ''}`;
      window.scrollTo(0, 0);
    } catch (err) {
      hideBusy();
      console.error(err);
      clearReceipt();
      alert(((err && err.message && /電波/.test(err.message)) ? err.message
        : 'レシートを読み取れませんでした。\n初めてのときは、電波のあるところで、もう一度ためしてください。')
        + `\n\n（記録: 版 ${await appVersion()} / ${(err && (err.message || err)) || '?'}）`);
    } finally {
      ocrRunning = false;
    }
  });

  function entryLi(e, showDate) {
    const li = document.createElement('li');
    li.className = 'entry';
    const cat = state.catById[e.categoryId];
    li.innerHTML = `
      ${bubbleHtml(e.categoryId)}
      <div class="entry-main">
        <div class="entry-cat">${esc(cat ? cat.name : '（不明）')}</div>
        <div class="entry-sub">${showDate ? esc(dayLabel(e.date)) + '・' : ''}${esc(FileOut.PAY_LABEL[e.payment] || '')}${e.items && e.items.length ? '・品目' + e.items.length : ''}${e.memo ? '・' + esc(e.memo) : ''}</div>
      </div>
      <div class="entry-amt">${yen(e.amount)}</div>`;
    li.addEventListener('click', () => openEdit(e));
    return li;
  }

  async function renderRecent() {
    // 今月と先月から新しい順に5件
    const now = ym(new Date());
    const list = [...await DB.expensesInMonth(now), ...await DB.expensesInMonth(shiftMonth(now, -1))];
    list.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    const ul = $('recentList');
    ul.innerHTML = '';
    if (!list.length) { ul.innerHTML = '<li class="empty">まだ記録がありません。最初の1件を登録してみよう！</li>'; return; }
    list.slice(0, 5).forEach((e) => ul.appendChild(entryLi(e, true)));
  }

  async function renderTopbar() {
    const m = ym(new Date());
    const list = await DB.expensesInMonth(m);
    $('heroMonth').textContent = `${Number(m.slice(5))}月の生活費`;
    $('topTotal').textContent = yen(list.reduce((s, e) => s + e.amount, 0));
    const todaySum = list.filter((e) => e.date === today()).reduce((s, e) => s + e.amount, 0);
    $('heroSub').textContent = `記録 ${list.length}件 ・ 今日 ${yen(todaySum)}`;
    const st = streakOf(await DB.allExpenses());
    $('streak').textContent = st.todayDone ? `${st.days}日連続で記録中`
      : st.days ? `${st.days}日連続・今日もつなげよう` : '今日の記録をつけよう';
  }

  // ---------- 品目・メモでさがす ----------
  // ひらがな/カタカナ、全角/半角、大文字/小文字の違いは同じとみなす
  function fold(str) {
    return String(str).normalize('NFKC').toLowerCase()
      .replace(/[\u3041-\u3096]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
      .replace(/\s+/g, '');
  }
  function daysBetween(a, b) {
    const [y1, m1, d1] = a.split('-').map(Number);
    const [y2, m2, d2] = b.split('-').map(Number);
    return Math.round((new Date(y2, m2 - 1, d2) - new Date(y1, m1 - 1, d1)) / 86400000);
  }

  let searchTimer = null;
  $('itemSearch').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(renderSearch, 200);
  });
  $('itemSearch').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });

  async function renderSearch() {
    const q = fold($('itemSearch').value);
    $('searchView').classList.toggle('hidden', !q);
    $('monthView').classList.toggle('hidden', !!q);
    if (!q) return;
    const hits = []; // { e, name, amount }
    for (const e of await DB.allExpenses()) {
      const its = (e.items || []).filter((it) => fold(it.name).includes(q));
      its.forEach((it) => hits.push({ e, name: it.name, amount: it.amount }));
      if (!its.length && e.memo && fold(e.memo).includes(q)) hits.push({ e, name: e.memo, amount: e.amount });
    }
    hits.sort((a, b) => (a.e.date === b.e.date ? (a.e.createdAt < b.e.createdAt ? 1 : -1) : (a.e.date < b.e.date ? 1 : -1)));
    const label = $('itemSearch').value.trim();
    const sum = $('searchSum');
    const ul = $('searchList');
    ul.innerHTML = '';
    if (!hits.length) {
      sum.innerHTML = `「${esc(label)}」は見つかりませんでした。<p class="small muted">レシートの品目と、メモの中からさがします。</p>`;
      return;
    }
    const total = hits.reduce((t, h) => t + h.amount, 0);
    const dates = [...new Set(hits.map((h) => h.e.date))].sort();
    const last = dates[dates.length - 1];
    const ago = daysBetween(last, today());
    let html = `<p>「${esc(label)}」 <strong>${dates.length}回</strong>・合計 <strong>${yen(total)}</strong></p>`;
    html += `<p>前回：${esc(dayLabel(last))} ${dates.length && last.slice(0, 4) !== today().slice(0, 4) ? last.slice(0, 4) + '年' : ''}（${ago <= 0 ? '今日' : ago + '日前'}）</p>`;
    if (dates.length >= 2) {
      const avg = Math.round(daysBetween(dates[0], last) / (dates.length - 1));
      html += `<p>だいたい <strong>${avg}日</strong>ごとに買っています</p>`;
    }
    sum.innerHTML = html;
    for (const h of hits) {
      const li = document.createElement('li');
      li.className = 'entry';
      const cat = state.catById[h.e.categoryId];
      li.innerHTML = `
        ${bubbleHtml(h.e.categoryId)}
        <div class="entry-main">
          <div class="entry-cat">${esc(h.name)}</div>
          <div class="entry-sub">${esc(h.e.date.slice(0, 4))}年${esc(dayLabel(h.e.date))}・${esc(cat ? cat.name : '')}</div>
        </div>
        <div class="entry-amt">${h.amount < 0 ? '−' : ''}${yen(Math.abs(h.amount))}</div>`;
      li.addEventListener('click', () => openEdit(h.e));
      ul.appendChild(li);
    }
  }

  // ---------- 一覧画面 ----------
  $('prevMonth').addEventListener('click', () => { state.listMonth = shiftMonth(state.listMonth, -1); renderList(); });
  $('nextMonth').addEventListener('click', () => { state.listMonth = shiftMonth(state.listMonth, 1); renderList(); });

  async function renderList() {
    const m = state.listMonth;
    $('listMonthLabel').textContent = monthLabel(m);
    const list = await DB.expensesInMonth(m);
    const total = list.reduce((s, e) => s + e.amount, 0);
    $('listTotal').textContent = yen(total);
    $('listCount').textContent = list.length ? `${list.length}件の記録` : '記録なし';
    await renderCompare(m, total);

    // カテゴリ別(多い順、0円は出さない)
    const sums = {};
    list.forEach((e) => { sums[e.categoryId] = (sums[e.categoryId] || 0) + e.amount; });
    const ids = Object.keys(sums).filter((id) => sums[id] > 0).sort((a, b) => sums[b] - sums[a]);
    const topName = ids.length && state.catById[ids[0]] ? state.catById[ids[0]].name.replace(/[（(].*$/, '') : '';
    renderDonut(ids.map((id) => ({ color: catLook(id).color, value: sums[id] })), total, topName);
    const max = Math.max(1, ...Object.values(sums));
    const ul = $('catSums');
    ul.innerHTML = '';
    for (const id of ids) {
      const li = document.createElement('li');
      const name = state.catById[id] ? state.catById[id].name : '（不明）';
      const look = catLook(id);
      li.innerHTML = `
        ${bubbleHtml(id)}
        <div class="cs-main">
          <div class="cs-row"><span>${esc(name)}<span class="pct">${Math.round((sums[id] / total) * 100)}%</span></span><strong>${yen(sums[id])}</strong></div>
          <div class="cs-bar"><span style="width:${(sums[id] / max) * 100}%;background:${look.color}"></span></div>
        </div>`;
      ul.appendChild(li);
    }
    renderCalendar(m, list);

    // 明細(日付の新しい順)
    const box = $('listEntries');
    box.innerHTML = '';
    if (!list.length) { box.innerHTML = '<p class="empty">この月の記録はありません</p>'; return; }
    list.sort((a, b) => (a.date === b.date ? (a.createdAt < b.createdAt ? 1 : -1) : (a.date < b.date ? 1 : -1)));
    let curDate = null;
    let curUl = null;
    for (const e of list) {
      if (e.date !== curDate) {
        curDate = e.date;
        const dayTotal = list.filter((x) => x.date === curDate).reduce((s, x) => s + x.amount, 0);
        const h = document.createElement('div');
        h.className = 'day-head';
        h.id = 'day-' + curDate;
        h.innerHTML = `<span>${esc(dayLabel(curDate))}</span><span>${yen(dayTotal)}</span>`;
        box.appendChild(h);
        curUl = document.createElement('ul');
        curUl.className = 'entry-list';
        box.appendChild(curUl);
      }
      curUl.appendChild(entryLi(e, false));
    }
  }

  // 円グラフ(ドーナツ)。segs = [{color, value}]
  function renderDonut(segs, total, topName) {
    const r = 52; const C = 2 * Math.PI * r;
    let offset = 0;
    let rings = `<circle cx="66" cy="66" r="${r}" fill="none" stroke="#f3eee5" stroke-width="22"/>`;
    if (total > 0) {
      for (const sg of segs) {
        const len = (sg.value / total) * C;
        // すき間を少しあけて、区切りを見やすく
        const gap = segs.length > 1 ? Math.min(2, len / 3) : 0;
        rings += `<circle class="donut-seg" cx="66" cy="66" r="${r}" fill="none" stroke="${sg.color}" stroke-width="22"
          stroke-dasharray="${Math.max(0, len - gap)} ${C}" stroke-dashoffset="${-offset}"/>`;
        offset += len;
      }
    }
    $('donut').innerHTML = `<svg viewBox="0 0 132 132" aria-hidden="true">${rings}</svg><div class="donut-center">${topName ? `<span><span class="donut-k">いちばん</span>${esc(topName)}</span>` : ''}</div>`;
  }

  // 先月とくらべる(今月なら、先月の同じ日までとくらべる)
  async function renderCompare(m, total) {
    const prevList = await DB.expensesInMonth(shiftMonth(m, -1));
    const isNow = m === ym(new Date());
    const day = new Date().getDate();
    const prev = prevList.filter((e) => !isNow || Number(e.date.slice(8)) <= day).reduce((s, e) => s + e.amount, 0);
    const el = $('compare');
    el.className = 'compare';
    el.textContent = '';
    if (!prev || !total) return;
    const diff = total - prev;
    const when = isNow ? '先月の同じころより' : '先月より';
    if (diff <= 0) { el.classList.add('good'); el.textContent = `${when} ${yen(-diff)} 少なめ`; }
    else { el.classList.add('more'); el.textContent = `${when} ${yen(diff)} 多め`; }
  }

  // 毎日の支出カレンダー(多い日ほど濃い色)
  function shortYen(n) {
    if (n >= 10000) return (Math.round(n / 1000) / 10) + '万';
    if (n >= 1000) return (Math.round(n / 100) / 10) + '千';
    return String(n);
  }
  function renderCalendar(m, list) {
    const [y, mo] = m.split('-').map(Number);
    const first = new Date(y, mo - 1, 1).getDay();
    const daysIn = new Date(y, mo, 0).getDate();
    const perDay = {};
    list.forEach((e) => { perDay[e.date] = (perDay[e.date] || 0) + e.amount; });
    // 家賃のような大きい支出に引っぱられないよう、色の濃さは「上から2番目くらい」を基準に
    const vals = Object.values(perDay).sort((a, b) => b - a);
    const ref = Math.max(1, vals[Math.min(1, vals.length - 1)] || 1);
    const cal = $('cal');
    let html = '日月火水木金土'.split('').map((w, i) => `<div class="cal-wd${i === 0 ? ' sun' : i === 6 ? ' sat' : ''}">${w}</div>`).join('');
    for (let i = 0; i < first; i++) html += '<div class="cal-day blank"></div>';
    const t = today();
    for (let d = 1; d <= daysIn; d++) {
      const ds = `${m}-${pad(d)}`;
      const v = perDay[ds] || 0;
      const a = v ? 0.18 + 0.72 * Math.min(1, v / ref) : 0;
      const style = v ? `style="background:rgba(42,157,143,${a.toFixed(2)});${a > 0.55 ? 'color:#fff' : ''}"` : '';
      const cls = 'cal-day' + (ds === t ? ' today' : '') + (ds > t ? ' future' : '');
      html += `<button type="button" class="${cls}" data-day="${ds}" ${style}>${d}${v ? `<span class="cal-amt">${shortYen(v)}</span>` : ''}</button>`;
    }
    cal.innerHTML = html;
    cal.querySelectorAll('.cal-day[data-day]').forEach((b) => b.addEventListener('click', () => {
      const h = document.getElementById('day-' + b.dataset.day);
      if (!h) { toast(`${dayLabel(b.dataset.day)} の記録はありません`); return; }
      h.scrollIntoView({ behavior: 'smooth', block: 'start' });
      h.classList.remove('flash'); void h.offsetWidth; h.classList.add('flash');
    }));
  }

  // ---------- 編集シート ----------
  function openEdit(e) {
    state.editing = { ...e };
    state.editCat = e.categoryId;
    state.editPay = e.payment;
    $('editAmount').value = Math.round(e.amount).toLocaleString('ja-JP');
    $('editDate').value = e.date;
    $('editMemo').value = e.memo || '';
    state.editItems = (e.items || []).map((it) => ({ ...it }));
    renderEditItems();
    renderEditButtons();
    $('editSheet').classList.remove('hidden');
    document.body.classList.add('no-scroll');
  }
  function renderEditButtons() {
    renderCatButtons($('editCatGrid'), state.editCat, (id) => { state.editCat = id; renderEditButtons(); }, state.editing.categoryId);
    renderPaySeg($('editPaySeg'), state.editPay, (v) => { state.editPay = v; renderEditButtons(); });
  }
  function renderEditItems() {
    renderItems($('editItems'), state.editItems, renderEditItems);
  }
  function closeEdit() {
    $('editSheet').classList.add('hidden');
    document.body.classList.remove('no-scroll');
    state.editing = null;
  }
  $('editCancel').addEventListener('click', closeEdit);
  $('editSheet').addEventListener('click', (ev) => { if (ev.target.id === 'editSheet') closeEdit(); });
  $('editSave').addEventListener('click', async () => {
    const amount = parseAmount($('editAmount').value);
    if (!amount) { toast('金額を入れてください'); return; }
    const e = state.editing;
    e.amount = amount;
    e.categoryId = state.editCat;
    e.payment = state.editPay;
    e.date = $('editDate').value || e.date;
    e.memo = $('editMemo').value.trim();
    e.items = state.editItems.map((it) => ({ name: it.name, amount: it.amount }));
    await DB.updateExpense(e);
    closeEdit();
    toast('直しました');
    refreshAll();
  });
  $('editDelete').addEventListener('click', async () => {
    const e = state.editing;
    const name = state.catById[e.categoryId] ? state.catById[e.categoryId].name : '';
    if (!confirm(`${dayLabel(e.date)} ${name} ${yen(e.amount)} を削除しますか？`)) return;
    await DB.del('expenses', e.id);
    closeEdit();
    toast('削除しました', '元に戻す', async () => { await DB.put('expenses', e); toast('元に戻しました'); refreshAll(); });
    refreshAll();
  });

  // ---------- 送る画面 ----------
  async function renderSend() {
    const all = await DB.allExpenses();
    const months = new Set(all.map((e) => e.date.slice(0, 7)));
    months.add(ym(new Date()));
    months.add(shiftMonth(ym(new Date()), -1));
    const sorted = [...months].sort().reverse();
    const sel = $('sendMonth');
    const prev = sel.value;
    sel.innerHTML = sorted.map((m) => `<option value="${m}">${monthLabel(m)}</option>`).join('')
      + '<option value="all">全期間</option>';
    // 初めて開いたとき: 月の前半なら先月、後半なら今月を選んでおく(月初に先月分を送ることが多いため)
    sel.value = prev && [...sel.options].some((o) => o.value === prev) ? prev
      : (new Date().getDate() <= 10 ? shiftMonth(ym(new Date()), -1) : ym(new Date()));
    updateSendPreview();
  }
  async function sendTarget() {
    const v = $('sendMonth').value;
    if (v === 'all') return { list: await DB.allExpenses(), filename: `tanshin_all_${today()}.csv`, label: '全期間' };
    return { list: await DB.expensesInMonth(v), filename: `tanshin_${v}.csv`, label: monthLabel(v) };
  }
  async function updateSendPreview() {
    const { list, filename, label } = await sendTarget();
    const total = list.reduce((s, e) => s + e.amount, 0);
    $('sendPreview').innerHTML = `<div>${esc(label)}：<strong>${list.length}件</strong>・合計 <strong>${yen(total)}</strong></div>
      <div class="muted small">ファイル名：${esc(filename)}</div>`;
    $('sendNote').textContent = '';
  }
  $('sendMonth').addEventListener('change', updateSendPreview);
  $('sendBtn').addEventListener('click', async () => {
    const { list, filename } = await sendTarget();
    if (!list.length && !confirm('この月は記録が0件です。それでも送りますか？')) return;
    const csv = FileOut.buildCsv(list, state.catById);
    const r = await FileOut.shareOrDownload(csv, filename, 'text/csv');
    if (r === 'shared') toast('送りました');
    if (r === 'downloaded') {
      $('sendNote').textContent = `「${filename}」を保存しました。ファイルアプリ（ダウンロード）からLINEで送ってください。`;
    }
  });

  // ---------- 設定画面 ----------
  async function renderAi() {
    const key = await DB.getMeta('geminiKey');
    $('aiStatus').textContent = key ? 'AIで読む：オン（キー保存済み）' : 'AIで読む：オフ（まだ設定していません）';
    $('aiStatus').classList.toggle('on', !!key);
    $('aiKey').value = '';
    $('aiKey').placeholder = key ? `保存済み（…${key.slice(-4)}）。変えるときだけ貼りつけ` : 'APIキーを貼りつけ';
    $('aiRemove').classList.toggle('hidden', !key);
  }

  $('aiSave').addEventListener('click', async () => {
    const key = $('aiKey').value.replace(/\s+/g, '');
    if (!key) { toast('APIキーを貼りつけてください'); return; }
    showBusy('キーを確かめています…', '');
    try {
      const models = await AiReceipt.check(key);
      await DB.setMeta('geminiKey', key);
      await DB.setMeta('geminiModels', models);
      hideBusy();
      toast('保存しました。これからはAIでレシートを読みます');
    } catch (e) {
      hideBusy();
      alert(`保存できませんでした。\n${(e && e.message) || ''}\n\nキーをもう一度コピーして貼りつけてください。電波のあるところで試してください。`);
    }
    renderAi();
  });
  $('aiRemove').addEventListener('click', async () => {
    if (!confirm('AIのキーを消しますか？（スマホの中で読む方式に戻ります）')) return;
    await DB.setMeta('geminiKey', '');
    await DB.setMeta('geminiModels', []);
    renderAi();
  });

  async function renderSettings() {
    showVersion();
    renderAi();
    const last = await DB.getMeta('lastBackupAt');
    $('lastBackup').textContent = last ? dayLabel(ymd(new Date(last))) + ` ${new Date(last).getFullYear()}年` : 'まだしていません';
    renderCatEdit();
  }

  // 版番号。ふだんは保存済みのキャッシュ名(tanshin-v番号)から読み、無ければ sw.js を直接見にいく
  async function appVersion() {
    const notes = [];
    let v = '';
    try {
      const keys = await Promise.race([caches.keys(), new Promise((res) => setTimeout(() => res(null), 3000))]);
      if (keys == null) notes.push('保存の確認に時間切れ');
      const k = (keys || []).filter((x) => x.startsWith('tanshin-v')).sort().pop();
      if (k) v = k.replace('tanshin-v', '');
    } catch (e) { notes.push('保存が使えない'); }
    if (!v) {
      try {
        const t = await (await fetch('sw.js', { cache: 'no-store' })).text();
        const m = t.match(/VERSION = '([\d.]+)'/);
        if (m) v = m[1];
        notes.push('オフライン準備なし');
      } catch { /* 電波なし */ }
    }
    if (!('serviceWorker' in navigator)) notes.push('SW非対応');
    else if (!navigator.serviceWorker.controller) notes.push('SW未動作');
    if (window.navigator.standalone === false) notes.push('Safariで表示中');
    return (v || '?') + (notes.length ? `（${notes.join('・')}）` : '');
  }

  // 版番号: Service Worker のキャッシュ名(tanshin-v番号)から読む。版番号は sw.js の1か所だけで管理。
  // 読めないときも何かは出す(何も出ないと、更新できたか分からないため)
  async function showVersion() {
    const el = $('versionLabel');
    if (!el.textContent) el.textContent = 'アプリの版：確認中…';
    const live = await appVersion();
    const pv = window.__pageVersion;
    el.textContent = pv && !live.startsWith(pv) ? `アプリの版：${pv}（新しい版 ${live} あり・開き直してください）` : `アプリの版：${live}`;
  }


  function renderCatEdit() {
    const ul = $('catEdit');
    ul.innerHTML = '';
    state.cats.forEach((c, i) => {
      const li = document.createElement('li');
      li.className = 'cat-edit-row' + (c.hidden ? ' is-hidden' : '');
      const look = catLook(c.id);
      li.innerHTML = `
        <button type="button" class="ce-ico" style="background:${look.color}" aria-label="${esc(c.name)}の色を変える">${esc(look.icon)}</button>
        <button type="button" class="ce-name">${esc(c.name)}${c.hidden ? '<span class="muted small">（非表示）</span>' : ''}</button>
        <button type="button" class="ce-btn" data-act="up" ${i === 0 ? 'disabled' : ''} aria-label="上へ">▲</button>
        <button type="button" class="ce-btn" data-act="down" ${i === state.cats.length - 1 ? 'disabled' : ''} aria-label="下へ">▼</button>
        <button type="button" class="ce-btn wide" data-act="hide">${c.hidden ? '表示' : 'かくす'}</button>`;
      li.querySelector('.ce-name').addEventListener('click', () => renameCat(c));
      li.querySelector('.ce-ico').addEventListener('click', () => openIconPicker(c));
      li.querySelectorAll('.ce-btn').forEach((b) => b.addEventListener('click', () => catAction(c, i, b.dataset.act)));
      ul.appendChild(li);
    });
  }

  function openIconPicker(c) {
    $('iconTitle').textContent = `「${c.name}」の色`;
    const grid = $('iconGrid');
    grid.innerHTML = '';
    for (const col of PALETTE) {
      const b = document.createElement('button');
      b.type = 'button';
      b.style.background = col;
      b.setAttribute('aria-label', '色');
      if (col === c.color) b.className = 'selected';
      b.addEventListener('click', async () => {
        c.color = col;
        await DB.put('categories', c);
        $('iconSheet').classList.add('hidden');
        await loadCats();
        renderCatEdit();
        renderRecordForm();
        refreshAll();
      });
      grid.appendChild(b);
    }
    $('iconSheet').classList.remove('hidden');
  }
  $('iconCancel').addEventListener('click', () => $('iconSheet').classList.add('hidden'));
  $('iconSheet').addEventListener('click', (ev) => { if (ev.target.id === 'iconSheet') $('iconSheet').classList.add('hidden'); });

  async function saveCatOrder() {
    state.cats.forEach((c, i) => { c.order = i; });
    for (const c of state.cats) await DB.put('categories', c);
  }

  async function catAction(c, i, act) {
    if (act === 'up' || act === 'down') {
      const j = act === 'up' ? i - 1 : i + 1;
      [state.cats[i], state.cats[j]] = [state.cats[j], state.cats[i]];
      await saveCatOrder();
    } else if (act === 'hide') {
      if (!c.hidden && state.cats.filter((x) => !x.hidden).length <= 1) { toast('すべてはかくせません'); return; }
      c.hidden = !c.hidden;
      await DB.put('categories', c);
      if (c.hidden) toast(`「${c.name}」を記録画面から外しました（過去の記録は残ります）`);
    }
    await loadCats();
    renderCatEdit();
    renderRecordForm();
  }

  async function renameCat(c) {
    const name = (prompt('新しい名前', c.name) || '').trim();
    if (!name || name === c.name) return;
    if (state.cats.some((x) => x.name === name)) { toast('同じ名前がすでにあります'); return; }
    c.name = name;
    await DB.put('categories', c);
    await loadCats();
    renderCatEdit();
    renderRecordForm();
    toast('名前を変えました（過去の記録も新しい名前になります）');
  }

  $('addCatBtn').addEventListener('click', async () => {
    const name = (prompt('追加するカテゴリの名前') || '').trim();
    if (!name) return;
    if (state.cats.some((x) => x.name === name)) { toast('同じ名前がすでにあります'); return; }
    await DB.put('categories', {
      id: DB.newId(), name, order: state.cats.length, hidden: false,
      color: PALETTE[state.cats.length % PALETTE.length],
    });
    await loadCats();
    renderCatEdit();
    renderRecordForm();
    toast(`「${name}」を追加しました`);
  });

  // ---------- バックアップ ----------
  $('backupBtn').addEventListener('click', async () => {
    const json = FileOut.buildBackup(await DB.categories(), await DB.allExpenses());
    const r = await FileOut.shareOrDownload(json, `tanshin_backup_${today()}.json`, 'application/json');
    if (r === 'cancelled') return;
    await DB.setMeta('lastBackupAt', new Date().toISOString());
    toast(r === 'shared' ? 'バックアップを送りました' : 'バックアップを保存しました');
    renderSettings();
    renderBackupBanner();
  });

  $('restoreFile').addEventListener('change', async (ev) => {
    const f = ev.target.files[0];
    ev.target.value = '';
    if (!f) return;
    try {
      const d = FileOut.parseBackup(await f.text());
      const when = d.exportedAt ? ymd(new Date(d.exportedAt)) : '不明';
      const nowCount = (await DB.allExpenses()).length;
      if (!confirm(`${when} のバックアップ（記録${d.expenses.length}件）に戻します。\nいまの記録${nowCount}件は消えて、バックアップの内容に入れ替わります。よろしいですか？`)) return;
      await DB.replaceAll(d);
      await loadCats();
      state.selectedCat = null;
      toast('バックアップから戻しました');
      refreshAll();
      renderSettings();
    } catch (err) {
      alert(err.message || '読み込みに失敗しました');
    }
  });

  async function renderBackupBanner() {
    const last = await DB.getMeta('lastBackupAt');
    const base = last || (await DB.getMeta('firstUseAt'));
    const count = (await DB.allExpenses()).length;
    let show = false;
    if (base && count > 0) {
      const limit = new Date(base);
      limit.setMonth(limit.getMonth() + 1);
      show = new Date() >= limit;
    }
    $('backupBanner').classList.toggle('hidden', !show);
  }
  $('backupBanner').addEventListener('click', () => showScreen('settings'));

  // ---------- 全体の再描画 ----------
  function refreshAll() {
    renderTopbar();
    renderRecent();
    renderBackupBanner();
    if ($('screen-list').classList.contains('active')) { renderList(); renderSearch(); }
    if ($('screen-send').classList.contains('active')) updateSendPreview();
  }

  // 日付が変わったまま開きっぱなしでも「今日」がずれないように
  let lastDay = today();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (today() !== lastDay) {
      if ($('date').value === lastDay) $('date').value = today();
      lastDay = today();
      updateMoreSummary();
      refreshAll();
    }
  });

  // ---------- 起動 ----------
  async function start() {
    try {
      await DB.init();
    } catch (err) {
      document.body.innerHTML = '<p style="padding:24px;font-size:18px">データを保存する場所が使えません。<br>プライベートブラウズをやめるか、ホーム画面のアイコンから開いてください。</p>';
      return;
    }
    await loadCats();
    state.payment = await DB.getMeta('lastPayment', 'cash');
    $('date').value = today();
    renderRecordForm();
    refreshAll();
    // データをブラウザに消されにくくする(対応している端末のみ)
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  }
  start();

  // ---------- Service Worker(オフライン対応と更新) ----------
  if ('serviceWorker' in navigator) {
    // 初めて入ったときの切り替え(controller が無→有)は読み直し不要。それ以降の切り替えは新しい版
    let hadController = !!navigator.serviceWorker.controller;
    let reloading = false;
    // 新しい版に切り替わったら1回だけ読み直す(古いJSが残らないように)
    // 入力の途中なら消えないよう、すぐには読み直さず「新しい版にする」ボタンを出す
    const busy = () => !!state.editing || !!$('amount').value || !!$('memo').value || ocrRunning || !!receiptUrl;
    const reloadNow = () => { if (reloading) return; reloading = true; location.reload(); };
    const offerUpdate = () => {
      if (!busy()) { reloadNow(); return; }
      $('updateBar').classList.remove('hidden');
    };
    $('updateBtn').addEventListener('click', reloadNow);
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) { hadController = true; return; }
      offerUpdate();
    });
    // いま動いている Service Worker の版を聞く(古い版の SW は答えないので null)
    const askVersion = (sw) => new Promise((resolve) => {
      if (!sw) { resolve(null); return; }
      const ch = new MessageChannel();
      const t = setTimeout(() => resolve(null), 1500);
      ch.port1.onmessage = (e) => { clearTimeout(t); resolve(e.data); };
      try { sw.postMessage('version', [ch.port2]); } catch { clearTimeout(t); resolve(null); }
    });
    // この画面を読みこんだときの版
    const pageVersion = askVersion(navigator.serviceWorker.controller);
    pageVersion.then((v) => { if (v) window.__pageVersion = v; });
    // 動いている SW の版と、この画面の版がちがえば、古い画面が残っている
    const checkStale = async (reg) => {
      if (!hadController) return; // はじめて開いたときは比べない
      const pv = await pageVersion;
      const sw = reg.active || navigator.serviceWorker.controller;
      const av = await askVersion(sw);
      if (av && av !== pv) offerUpdate();
    };
    navigator.serviceWorker.register('sw.js').then((reg) => {
      checkStale(reg);
      // アプリを開き直すたびに新しい版が無いか確認
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return;
        reg.update().catch(() => {}).then(() => setTimeout(() => checkStale(reg), 1500));
      });
    }).catch(() => {});
  }
})();
