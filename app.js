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

  // ---------- カテゴリボタン・支払いボタン ----------
  function renderCatButtons(container, selectedId, onPick, includeId) {
    container.innerHTML = '';
    for (const c of state.cats) {
      if (c.hidden && c.id !== includeId) continue;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cat-btn' + (c.id === selectedId ? ' selected' : '');
      // 「交通費（帰省を含む）」のようなカッコ書きは2行目に小さく
      const m = c.name.match(/^(.+?)[（(](.+)[）)]$/);
      if (m) b.innerHTML = `${esc(m[1])}<span class="cat-note">（${esc(m[2])}）</span>`;
      else b.textContent = c.name;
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
    state.catById = Object.fromEntries(state.cats.map((c) => [c.id, c]));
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
  }

  function updateMoreSummary() {
    const d = $('date').value;
    const parts = [];
    parts.push(!d || d === today() ? '今日' : dayLabel(d));
    parts.push(FileOut.PAY_LABEL[state.payment]);
    $('moreSummary').textContent = parts.join('・');
  }

  $('amount').addEventListener('input', (e) => formatAmountInput(e.target));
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

  $('receiptBtn').addEventListener('click', () => $('receiptFile').click());
  $('receiptClear').addEventListener('click', clearReceipt);
  $('receiptThumb').addEventListener('click', () => {
    $('photoBig').src = receiptUrl;
    $('photoView').classList.remove('hidden');
  });
  $('photoView').addEventListener('click', () => $('photoView').classList.add('hidden'));

  $('receiptFile').addEventListener('change', async (ev) => {
    const file = ev.target.files[0];
    ev.target.value = '';
    if (!file || ocrRunning) return;
    ocrRunning = true;
    clearReceipt();
    receiptUrl = URL.createObjectURL(file);
    const firstTime = !(await DB.getMeta('ocrReady'));
    showBusy('読み取りの準備中…', firstTime ? '初めてのときだけ、準備に少し時間がかかります（電波のあるところで）' : '');
    try {
      const r = await Receipt.read(file, (m) => {
        const label = OCR_STEP[m.status];
        if (!label) return;
        const pct = m.status === 'recognizing text' ? ` ${Math.round((m.progress || 0) * 100)}%` : '';
        showBusy(label + pct, m.status === 'recognizing text' ? '10秒ほどかかります' : $('busySub').textContent);
      });
      await DB.setMeta('ocrReady', true);
      hideBusy();
      $('receiptThumb').src = receiptUrl;
      $('receiptResult').classList.remove('hidden');
      state.items = (r.items || []).map((it) => ({ name: it.name, amount: it.amount }));
      renderReceiptItems();
      const parts = [];
      if (r.amount) {
        $('amount').value = r.amount.toLocaleString('ja-JP');
        parts.push(`金額 ${yen(r.amount)}`);
      }
      if (r.date) {
        $('date').value = r.date;
        parts.push(`日付 ${dayLabel(r.date)}`);
        if (r.date !== today()) $('moreBox').open = true;
      }
      updateMoreSummary();
      let msg;
      if (r.amount) {
        msg = `読み取りました：${parts.join('・')}。写真と見くらべて、合っていればカテゴリを押してください。`;
        if (state.items.length) msg += '下の品目も一緒に残ります。';
        if (r.how === 'paid-change') msg += '（「合計」が読めなかったので、お預り−お釣りで計算しました）';
        if (r.how === 'subtotal') msg += '（「合計」が読めなかったので、小計を入れました）';
      } else {
        msg = '金額が読み取れませんでした。写真を押すと大きく見られるので、見ながら手で入れてください。';
      }
      $('receiptMsg').textContent = msg;
      window.scrollTo(0, 0);
    } catch (err) {
      hideBusy();
      console.error(err);
      clearReceipt();
      alert((err && err.message && /電波/.test(err.message)) ? err.message
        : 'レシートを読み取れませんでした。\n初めてのときは、電波のあるところで、もう一度ためしてください。');
    } finally {
      ocrRunning = false;
    }
  });

  function entryLi(e, showDate) {
    const li = document.createElement('li');
    li.className = 'entry';
    const cat = state.catById[e.categoryId];
    li.innerHTML = `
      <div class="entry-main">
        <div class="entry-cat">${esc(cat ? cat.name : '（不明）')}</div>
        <div class="entry-sub">${showDate ? esc(dayLabel(e.date)) + '・' : ''}${esc(FileOut.PAY_LABEL[e.payment] || '')}${e.items && e.items.length ? '・🧾' + e.items.length + '品' : ''}${e.memo ? '・' + esc(e.memo) : ''}</div>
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
    if (!list.length) { ul.innerHTML = '<li class="empty">まだ記録がありません</li>'; return; }
    list.slice(0, 5).forEach((e) => ul.appendChild(entryLi(e, true)));
  }

  async function renderTopbar() {
    const m = ym(new Date());
    const list = await DB.expensesInMonth(m);
    $('topMonth').textContent = `${Number(m.slice(5))}月`;
    $('topTotal').textContent = yen(list.reduce((s, e) => s + e.amount, 0));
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
    $('listCount').textContent = list.length ? `（${list.length}件）` : '';

    // カテゴリ別(カテゴリの並び順で、0円は出さない)
    const sums = {};
    list.forEach((e) => { sums[e.categoryId] = (sums[e.categoryId] || 0) + e.amount; });
    const max = Math.max(1, ...Object.values(sums));
    const ul = $('catSums');
    ul.innerHTML = '';
    const ids = [...state.cats.map((c) => c.id), ...Object.keys(sums).filter((id) => !state.catById[id])];
    for (const id of ids) {
      if (!sums[id]) continue;
      const li = document.createElement('li');
      const name = state.catById[id] ? state.catById[id].name : '（不明）';
      li.innerHTML = `
        <div class="cs-row"><span>${esc(name)}</span><strong>${yen(sums[id])}</strong></div>
        <div class="cs-bar"><span style="width:${(sums[id] / max) * 100}%"></span></div>`;
      ul.appendChild(li);
    }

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
        h.innerHTML = `<span>${esc(dayLabel(curDate))}</span><span>${yen(dayTotal)}</span>`;
        box.appendChild(h);
        curUl = document.createElement('ul');
        curUl.className = 'entry-list';
        box.appendChild(curUl);
      }
      curUl.appendChild(entryLi(e, false));
    }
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
  async function renderSettings() {
    const last = await DB.getMeta('lastBackupAt');
    $('lastBackup').textContent = last ? dayLabel(ymd(new Date(last))) + ` ${new Date(last).getFullYear()}年` : 'まだしていません';
    renderCatEdit();
    // 版番号: Service Worker のキャッシュ名(tanshin-v番号)から読む。版番号は sw.js の1か所だけで管理
    let v = '';
    try {
      const keys = await caches.keys();
      const k = keys.find((x) => x.startsWith('tanshin-v'));
      if (k) v = k.replace('tanshin-v', '');
    } catch { /* caches が使えない環境 */ }
    $('versionLabel').textContent = v ? `アプリの版：${v}` : 'アプリの版：（未保存）';
  }

  function renderCatEdit() {
    const ul = $('catEdit');
    ul.innerHTML = '';
    state.cats.forEach((c, i) => {
      const li = document.createElement('li');
      li.className = 'cat-edit-row' + (c.hidden ? ' is-hidden' : '');
      li.innerHTML = `
        <button type="button" class="ce-name">${esc(c.name)}${c.hidden ? '<span class="muted small">（非表示）</span>' : ''}</button>
        <button type="button" class="ce-btn" data-act="up" ${i === 0 ? 'disabled' : ''} aria-label="上へ">▲</button>
        <button type="button" class="ce-btn" data-act="down" ${i === state.cats.length - 1 ? 'disabled' : ''} aria-label="下へ">▼</button>
        <button type="button" class="ce-btn wide" data-act="hide">${c.hidden ? '表示' : 'かくす'}</button>`;
      li.querySelector('.ce-name').addEventListener('click', () => renameCat(c));
      li.querySelectorAll('.ce-btn').forEach((b) => b.addEventListener('click', () => catAction(c, i, b.dataset.act)));
      ul.appendChild(li);
    });
  }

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
    await DB.put('categories', { id: DB.newId(), name, order: state.cats.length, hidden: false });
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

  $('restoreBtn').addEventListener('click', () => $('restoreFile').click());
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
    // ただし入力の途中なら、入力が消えないよう、アプリを閉じた(裏に回した)ときに読み直す
    const busy = () => !!state.editing || !!$('amount').value || !!$('memo').value || ocrRunning || !!receiptUrl;
    const reloadNow = () => { if (reloading) return; reloading = true; location.reload(); };
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) { hadController = true; return; }
      if (!busy()) { reloadNow(); return; }
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') reloadNow();
      });
    });
    navigator.serviceWorker.register('sw.js').then((reg) => {
      // アプリを開き直すたびに新しい版が無いか確認
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => {});
      });
    }).catch(() => {});
  }
})();
