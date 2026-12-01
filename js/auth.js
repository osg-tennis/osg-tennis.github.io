/* ログインまわりを1か所にまとめたもの。control / stats / teams の3ページが使う。

   このアプリはページが分かれている（操作画面・名簿・スコア分析）ので、
   ページを移るたびに読み込み直しになり、そのつど
   「保存されたログイン状態」を読み戻している。

   ここが iPad でつまずきやすい。ホーム画面に追加したアプリ（スタンドアロン）は
   Safari とは別の保存領域を使い、localStorage が使えないことがある。
   保存できないと、ページを移るたびにログイン画面へ戻る（ループ）。

   そこで次の3つをやっている。

     1. 保存先を IndexedDB → localStorage → メモリ の順に試す
        （IndexedDB のほうが、ホーム画面アプリでは生き残りやすい）
     2. 保存されたログイン状態を読み終わるまで、ログイン画面を出さない
        （待たずに出すと、ログイン済みでも一瞬ログイン画面が見える）
     3. メモリにしか保存できなかったときは、画面上で理由を知らせる
        （黙って毎回ログインを求められると、故障にしか見えないため） */

import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut,
  setPersistence, indexedDBLocalPersistence, browserLocalPersistence, inMemoryPersistence,
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import { app } from './db.js';

export const auth = app ? getAuth(app) : null;

/* どれで保存できたか。'memory' のときはページを移るとログインが外れる */
export let storageUsed = '';

/* setPersistence は、保存先が実際には使えなくても成功を返すことがある
   （手元で IndexedDB と localStorage の両方を塞いで確かめた）。
   なので当てにせず、こちらで一度書いて読んで確かめる。 */
async function canIndexedDB() {
  try {
    const idb = self.indexedDB;
    if (!idb) return false;
    await new Promise((resolve, reject) => {
      const req = idb.open('osg-storage-probe', 1);
      const timer = setTimeout(() => reject(new Error('応答なし')), 3000);
      req.onsuccess = () => { clearTimeout(timer); try { req.result.close(); } catch (e) {} resolve(); };
      req.onerror = () => { clearTimeout(timer); reject(req.error || new Error('開けません')); };
      req.onblocked = () => { clearTimeout(timer); reject(new Error('ふさがれています')); };
    });
    try { idb.deleteDatabase('osg-storage-probe'); } catch (e) {}
    return true;
  } catch (err) {
    console.warn('[auth] IndexedDB は使えません', err);
    return false;
  }
}

function canLocalStorage() {
  try {
    const key = '__osg_storage_probe__';
    self.localStorage.setItem(key, '1');
    const ok = self.localStorage.getItem(key) === '1';
    self.localStorage.removeItem(key);
    return ok;
  } catch (err) {
    console.warn('[auth] localStorage は使えません', err);
    return false;
  }
}

async function pickPersistence() {
  let name = 'memory';
  let mode = inMemoryPersistence;
  if (await canIndexedDB()) { name = 'indexedDB'; mode = indexedDBLocalPersistence; }
  else if (canLocalStorage()) { name = 'localStorage'; mode = browserLocalPersistence; }
  try {
    await setPersistence(auth, mode);
  } catch (err) {
    console.warn(`[auth] ${name} を指定できませんでした`, err);
    try { await setPersistence(auth, inMemoryPersistence); } catch (e) {}
    name = 'memory';
  }
  return (storageUsed = name);
}

/* 保存先を決めてから、保存されていたログイン状態を読み終わるまで待つ。
   最初の1回だけ走らせて、どのページからも同じものを await する。 */
export const authReady = auth
  ? (async () => {
      await pickPersistence();
      return new Promise(resolve => {
        let done = false;
        const finish = user => { if (done) return; done = true; try { stop(); } catch (e) {} resolve(user); };
        /* 読み戻しが返ってこないときに画面が止まらないよう、念のため打ち切る */
        const timer = setTimeout(() => { console.warn('[auth] 読み戻しが遅いので未ログイン扱いにします'); finish(null); }, 8000);
        const stop = onAuthStateChanged(
          auth,
          user => { clearTimeout(timer); finish(user); },
          err => { clearTimeout(timer); console.error('[auth] ログイン状態を読めませんでした', err); finish(null); },
        );
      });
    })()
  : Promise.resolve(null);

/* ログインに失敗したときの文面。3ページで同じものを使う */
export function loginError(err) {
  const c = (err && err.code) || '';
  if (c.includes('invalid-email')) return 'メールアドレスの形式が正しくありません。';
  if (c.includes('invalid-credential') || c.includes('wrong-password') || c.includes('user-not-found'))
    return 'メールアドレスかパスワードが違います。';
  if (c.includes('too-many-requests')) return '失敗が続いたため一時的に止められています。少し待ってからもう一度。';
  if (c.includes('network-request-failed')) return 'ネットワークにつながりません。通信を確認してください。';
  if (c.includes('operation-not-allowed')) return 'Firebase でメール／パスワードのログインが有効になっていません。';
  return 'ログインできませんでした：' + (err && (err.message || c));
}

/* 保存できなかったときだけ、画面の上に理由を出す。
   出しっぱなしにするのは、ページを移るたびに起きる現象だから。 */
function warnIfNotStored() {
  if (storageUsed === 'indexedDB' || storageUsed === 'localStorage') return;
  if (document.getElementById('authWarn')) return;
  const el = document.createElement('div');
  el.id = 'authWarn';
  el.className = 'auth-warn';
  el.textContent = 'この端末ではログイン状態を保存できません。ページを移るたびにログインが必要になります。'
    + 'ブラウザのプライベートモードを切るか、Safari で開き直すと直ることがあります。';
  document.body.prepend(el);
}

/* ホーム画面アプリ（スタンドアロン）として開かれているか */
export const isStandalone = () =>
  window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;

/* iPad のホーム画面アプリでは、入力欄を触ってキーボードや自動入力が出たときに
   WebView ごと作り直されることがある。重いページほど起きやすく、
   そうなると最初のページに戻るので「真っ白→ログイン画面」になる。
   そこで、このままログイン画面を出す代わりに、軽い login.html へ回す。
   万一そちらでも入れなかったときに往復し続けないよう、1回だけにする。 */
const SENT = 'osg-login-sent';
function toLightLogin() {
  try {
    if (sessionStorage.getItem(SENT) === '1') return false;
    sessionStorage.setItem(SENT, '1');
  } catch (e) { return false; }
  const here = location.pathname.split('/').pop() + location.search;
  location.replace('login.html?next=' + encodeURIComponent(here));
  return true;
}

/* ログイン画面を組み立てる。ページごとに違うのは次の2つだけ。
     onUser … ログイン状態が変わったときにやること（null なら未ログイン）
     skip   … ログイン画面を出さなくてよいとき（分析ページの共有リンクなど） */
export async function mountGate({ onUser, skip } = {}) {
  const $ = id => document.getElementById(id);
  const gate = $('gate');
  const call = onUser || (() => {});
  const hidden = skip || (() => false);

  if (!auth) { if (gate) gate.hidden = true; call(null); return null; }

  let lastUid;
  let first = true;
  const paint = user => {
    const uid = user ? user.uid : null;
    if (user) { try { sessionStorage.removeItem(SENT); } catch (e) {} }
    /* ログインが要る場面で、ホーム画面アプリなら軽いページへ回す */
    if (!user && !hidden() && isStandalone() && toLightLogin()) return;
    if (gate) gate.hidden = !!user || hidden();
    if (user && $('loginErr')) $('loginErr').textContent = '';
    if (user && $('pass')) $('pass').value = '';
    /* 同じ状態の再通知（トークンの更新など）では、ページ側を動かさない */
    if (!first && uid === lastUid) return;
    first = false;
    lastUid = uid;
    call(user);
  };

  /* 送信の受け口を先に付ける。待ってから付けると、その隙に送信されたときに
     ブラウザが素のまま送ってしまい、ページが再読み込みされて
     ログイン画面へ戻る（しかもパスワードが URL に残る）。 */
  const form = $('loginForm');
  if (form) {
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const btn = $('loginBtn');
      if (btn) btn.disabled = true;
      if ($('loginErr')) $('loginErr').textContent = '';
      try {
        await signInWithEmailAndPassword(auth, $('email').value.trim(), $('pass').value);
        /* ここでページを読み込み直さない。読み込み直すと、保存できない端末では
           そのままログイン画面に戻ってしまう（これがループの正体） */
      } catch (err) {
        if ($('loginErr')) $('loginErr').textContent = loginError(err);
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  }
  const out = $('logout');
  if (out) out.onclick = () => signOut(auth);

  await authReady; // ← 読み戻しを待ってから出す。待たないとログイン済みでも一瞬ログイン画面が見える
  warnIfNotStored();
  onAuthStateChanged(auth, paint); // 登録した時点で、いまの状態がすぐ1回流れてくる
  return auth;
}

/* 動作チェックのページから使う。ログインそのものを試すため */
export function signIn(email, pass) {
  return signInWithEmailAndPassword(auth, String(email == null ? '' : email).trim(), String(pass == null ? '' : pass));
}
export function signOutNow() {
  return signOut(auth);
}
