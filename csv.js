// CSV・バックアップ(JSON)の作成と、共有/ダウンロード
const FileOut = (() => {
  const PAY_LABEL = { cash: '現金', card: 'カード', emoney: '電子マネー' };

  function csvCell(v) {
    const s = String(v ?? '');
    // カンマ・ダブルクォート・改行を含むときは "..." で囲み、" は "" にする
    if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  // 列：日付, カテゴリ, 金額, 支払い方法, メモ / UTF-8(BOM付き) / 改行CRLF(Excelで開きやすい)
  function buildCsv(expenses, catById) {
    const rows = [['日付', 'カテゴリ', '金額', '支払い方法', 'メモ']];
    const sorted = [...expenses].sort((a, b) =>
      a.date === b.date ? (a.createdAt < b.createdAt ? -1 : 1) : (a.date < b.date ? -1 : 1));
    for (const e of sorted) {
      const cat = catById[e.categoryId];
      rows.push([
        e.date,
        cat ? cat.name : '（不明）',
        String(Math.round(e.amount)),
        PAY_LABEL[e.payment] || '',
        (e.memo || '').replace(/\r?\n/g, ' '),
      ]);
    }
    return '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }

  function buildBackup(categories, expenses) {
    return JSON.stringify({
      app: 'tanshin-kakeibo',
      format: 1,
      exportedAt: new Date().toISOString(),
      categories,
      expenses,
    }, null, 1);
  }

  // 読み込んだバックアップが正しい形か確かめる。おかしければ Error を投げる
  function parseBackup(text) {
    let d;
    try { d = JSON.parse(text); } catch { throw new Error('ファイルが読めませんでした（バックアップのファイルではないようです）'); }
    if (!d || d.app !== 'tanshin-kakeibo' || !Array.isArray(d.categories) || !Array.isArray(d.expenses)) {
      throw new Error('このアプリのバックアップファイルではないようです');
    }
    const okDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
    for (const c of d.categories) {
      if (!c || typeof c.id !== 'string' || typeof c.name !== 'string') throw new Error('カテゴリのデータが壊れています');
      c.order = Number(c.order) || 0;
      c.hidden = !!c.hidden;
    }
    for (const e of d.expenses) {
      if (!e || typeof e.id !== 'string' || !okDate(e.date) || !Number.isFinite(Number(e.amount))) {
        throw new Error('支出のデータが壊れています');
      }
      e.amount = Number(e.amount);
      e.memo = typeof e.memo === 'string' ? e.memo : '';
      if (!PAY_LABEL[e.payment]) e.payment = 'cash';
      // レシートの品目(1.2.0から)。無い・壊れているものは空にする
      e.items = Array.isArray(e.items)
        ? e.items.filter((it) => it && typeof it.name === 'string' && Number.isFinite(Number(it.amount)))
          .map((it) => ({ name: it.name, amount: Number(it.amount) }))
        : [];
    }
    return d;
  }

  // 共有ボタン(Web Share API)で送る。使えなければダウンロード。
  // 戻り値: 'shared' | 'downloaded' | 'cancelled'
  async function shareOrDownload(text, filename, mime) {
    const blob = new Blob([text], { type: mime });
    let file = null;
    try { file = new File([blob], filename, { type: mime }); } catch { /* 古い端末 */ }
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: filename });
        return 'shared';
      } catch (err) {
        if (err && err.name === 'AbortError') return 'cancelled';
        // それ以外の失敗はダウンロードに切り替える
      }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return 'downloaded';
  }

  return { PAY_LABEL, buildCsv, buildBackup, parseBackup, shareOrDownload };
})();
