// IndexedDB の読み書き。データはこのスマホのブラウザの中だけに保存されます。
//  expenses   : 支出 { id, date:'YYYY-MM-DD', amount:数値, categoryId, payment:'cash'|'card'|'emoney', memo, createdAt, updatedAt }
//  categories : カテゴリ { id, name, order, hidden }
//  meta       : 設定など { key, value }  (lastBackupAt, firstUseAt, lastPayment)
const DB = (() => {
  const NAME = 'tanshin-kakeibo';
  const VER = 1;
  let dbp = null;

  const DEFAULT_CATEGORIES = [
    '食費', '外食', '日用品', '家賃・管理費', '水道光熱費', '通信費',
    '交通費（帰省を含む）', '交際費', '趣味・娯楽', '衣服・美容', '医療', 'その他',
  ];

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, VER);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('expenses')) {
          const s = db.createObjectStore('expenses', { keyPath: 'id' });
          s.createIndex('date', 'date');
        }
        if (!db.objectStoreNames.contains('categories')) db.createObjectStore('categories', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbp;
  }

  function reqP(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function txDone(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('aborted'));
    });
  }

  async function store(name, mode = 'readonly') {
    const db = await open();
    return db.transaction(name, mode).objectStore(name);
  }

  function newId() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }

  async function getAll(name) { return reqP((await store(name)).getAll()); }
  async function put(name, obj) { return reqP((await store(name, 'readwrite')).put(obj)); }
  async function del(name, key) { return reqP((await store(name, 'readwrite')).delete(key)); }

  async function getMeta(key, fallback = null) {
    const r = await reqP((await store('meta')).get(key));
    return r ? r.value : fallback;
  }
  async function setMeta(key, value) { return put('meta', { key, value }); }

  // 初回だけ: 最初のカテゴリと使い始めた日を入れる
  async function init() {
    const cats = await getAll('categories');
    if (cats.length === 0) {
      const db = await open();
      const tx = db.transaction('categories', 'readwrite');
      DEFAULT_CATEGORIES.forEach((name, i) => tx.objectStore('categories').put({ id: newId(), name, order: i, hidden: false }));
      await txDone(tx);
    }
    if (!(await getMeta('firstUseAt'))) await setMeta('firstUseAt', new Date().toISOString());
  }

  async function categories() {
    return (await getAll('categories')).sort((a, b) => a.order - b.order);
  }

  async function expensesInMonth(ym) { // ym = 'YYYY-MM'
    const s = await store('expenses');
    const range = IDBKeyRange.bound(ym + '-01', ym + '-31￿');
    return reqP(s.index('date').getAll(range));
  }

  async function addExpense(e) {
    const now = new Date().toISOString();
    const rec = { id: newId(), createdAt: now, updatedAt: now, memo: '', ...e };
    await put('expenses', rec);
    return rec;
  }

  async function updateExpense(e) {
    e.updatedAt = new Date().toISOString();
    await put('expenses', e);
  }

  // バックアップから戻す: 今のデータを全部入れ替える(1回のトランザクションで、途中失敗なら何も変わらない)
  async function replaceAll(data) {
    const db = await open();
    const tx = db.transaction(['expenses', 'categories'], 'readwrite');
    const ex = tx.objectStore('expenses');
    const ca = tx.objectStore('categories');
    ex.clear();
    ca.clear();
    data.categories.forEach((c) => ca.put(c));
    data.expenses.forEach((e) => ex.put(e));
    await txDone(tx);
  }

  return {
    init, newId, getAll, put, del, getMeta, setMeta,
    categories, expensesInMonth, addExpense, updateExpense, replaceAll,
    allExpenses: () => getAll('expenses'),
  };
})();
