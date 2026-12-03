/* Firebase Realtime Database への接続と読み書き。
   データの置き場所： courts/{コートID}/ の下に draft, pub, sc, rules, hist

     draft … 下書き（操作画面で編集中の内容。視聴者には見えない）
     pub   … 配信中の内容（overlay.html が読む。「配信に反映」で draft からコピー）
     sc    … スコア（即時反映）
     rules … 得点ルール（即時反映）
     hist  … 取り消し用の履歴

   接続が切れても SDK が自動で再接続し、つながった時点で最新状態に戻る。 */

import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import {
  getDatabase, ref, onValue, set, update, get, push, remove, query, orderByChild, limitToLast,
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js';
import { firebaseConfig } from './firebase-config.js';

/* firebase-config.js がまだ書き換えられていないかどうか */
export const isConfigured = !!(
  firebaseConfig &&
  firebaseConfig.apiKey &&
  firebaseConfig.databaseURL &&
  !String(firebaseConfig.apiKey).startsWith('ここに')
);

export const app = isConfigured ? initializeApp(firebaseConfig) : null;
export const db = app ? getDatabase(app) : null;

/* URL の ?court=A からコートIDを決める。大文字に統一し、使える文字だけ通す */
export function courtId() {
  const raw = (new URLSearchParams(location.search).get('court') || 'A').toUpperCase();
  return /^[A-Z0-9_-]{1,20}$/.test(raw) ? raw : 'A';
}

export function courtRef(court, path) {
  return ref(db, `courts/${court}` + (path ? `/${path}` : ''));
}

/* コートのデータ全体を監視する。変化のたびに cb(値) が呼ばれる */
export function watchCourt(court, cb) {
  return onValue(courtRef(court), snap => cb(snap.val()), err => console.error('[db] 読み込みに失敗', err));
}

/* courts/{court}/{path} だけを監視する（配信用ページは pub と sc だけを読む） */
export function watchSub(court, path, cb) {
  return onValue(courtRef(court, path), snap => cb(snap.val()), err => console.error(`[db] ${path} の読み込みに失敗`, err));
}

/* つながっているかどうかを監視する */
export function watchConnection(cb) {
  return onValue(ref(db, '.info/connected'), snap => cb(!!snap.val()));
}

/* courts/{court}/{path} をまるごと置き換える */
export function writeSub(court, path, value) {
  return set(courtRef(court, path), value);
}

/* 複数の枝を一度に（途中で分かれない形で）書き込む */
export function writeMany(court, obj) {
  return update(courtRef(court), obj);
}

/* 得点・記録・試合結果を同じ更新にまとめる。取り消しも同じ経路を使う。 */
export function saveScoreEvent(court, st, { meta = {}, result, point, removedKey }) {
  const root = 'courts/' + court;
  const path = 'matchPoints/' + st.matchId;
  const patch = {};
  if (point) {
    const key = push(ref(db, path)).key;
    st.sc.pointKey = key;
    patch[path + '/' + key] = point;
  }
  if (removedKey) patch[path + '/' + removedKey] = null;
  patch[root + '/matchId'] = st.matchId;
  patch[root + '/sc'] = st.sc;
  patch[root + '/hist'] = st.hist.length ? st.hist : null;
  for (const [key,value] of Object.entries(meta)) patch['matchList/' + st.matchId + '/' + key] = value;
  if (result !== undefined && st.pub.fixtureId && st.pub.fixtureMatch)
    patch['teamResults/' + st.pub.fixtureId + '/' + st.pub.fixtureMatch] = result;
  return update(ref(db), patch);
}

/* 予定が同じ配信だけに、そのカードの確定結果を重ねる。 */
export function teamResultDisplay(redraw) {
  let current = '', stop, lines = {};
  return display => {
    const id = display.fixtureId;
    if (current !== id) {
      if (stop) stop();
      current = id;
      lines = {};
      if (id) stop = watchPath('teamResults/' + id, value => {
        if (current === id) { lines = value || {}; redraw(); }
      });
    }
    const rows = String(display.results || '').split('\n').filter(Boolean);
    for (const entry of Object.values(lines)) {
      if (!entry?.code || !entry.line) continue;
      const i = rows.findIndex(row => row.startsWith(entry.code + ' '));
      if (i < 0) rows.push(entry.line); else rows[i] = entry.line;
    }
    return { ...display, results: rows.join('\n') };
  };
}

/* コートの表示名だけを読む（入口ページ用） */
export async function readCourtName(court) {
  try {
    const snap = await get(courtRef(court, 'name'));
    return typeof snap.val() === 'string' ? snap.val() : '';
  } catch (e) {
    return '';
  }
}

/* コートのデータがまだ無ければ初期値を入れる（ログイン済みのときだけ成功する） */
export async function seedIfEmpty(court, initial) {
  const snap = await get(courtRef(court));
  if (snap.exists()) return false;
  await set(courtRef(court), initial);
  return true;
}


/* ---------- スコア分析用の記録 ----------
   matchList/{試合ID}        … 試合の見出し（日時・チーム・選手・ルール）。一覧に使う
   matchPoints/{試合ID}/{キー} … 1ポイント1件の記録
   見出しと中身を分けてあるので、一覧を出すときに全ポイントを読み込まずに済む。 */

/* A-20261103-143015 のような、読んで分かる試合ID */
export function newMatchId(court) {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${court}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function writeMatchMeta(matchId, meta) {
  return set(ref(db, `matchList/${matchId}`), meta);
}

export function updateMatchMeta(matchId, patch) {
  return update(ref(db, `matchList/${matchId}`), patch);
}

/* 1ポイント追加。戻り値の key で、取り消しのときに消せる */
export function appendPoint(matchId, rec) {
  return push(ref(db, `matchPoints/${matchId}`), rec);
}

/* 取り消し用に、最後の n ポイントを消す */
export async function removeLastPoints(matchId, n = 1) {
  if (!matchId || n <= 0) return;
  const snap = await get(query(ref(db, `matchPoints/${matchId}`), limitToLast(n)));
  const v = snap.val();
  if (!v) return;
  const patch = {};
  for (const k of Object.keys(v)) patch[k] = null;
  await update(ref(db, `matchPoints/${matchId}`), patch);
}

/* 試合の一覧（新しい順） */
export async function listMatches(limit = 200) {
  const path = ref(db, 'matchList');
  const snap = await get(limit == null ? path : query(path, orderByChild('startedAt'), limitToLast(limit)));
  const v = snap.val() || {};
  return Object.entries(v)
    .map(([id, m]) => ({ id, ...m }))
    .sort((x, y) => (y.startedAt || 0) - (x.startedAt || 0));
}

/* 1試合の見出しだけを読む（共有リンクで直接開くときに使う） */
export async function readMatchMeta(matchId) {
  const snap = await get(ref(db, `matchList/${matchId}`));
  const v = snap.val();
  return v ? { id: matchId, ...v } : null;
}

/* 好きな場所を監視する（配信ページが試合のポイントを追うのに使う） */
export function watchPath(path, cb) {
  return onValue(ref(db, path), snap => cb(snap.val()), err => console.error(`[db] ${path} の読み込みに失敗`, err));
}

/* 1試合ぶんのポイント（古い順） */
export async function readPoints(matchId) {
  const snap = await get(ref(db, `matchPoints/${matchId}`));
  const v = snap.val() || {};
  return Object.keys(v).sort().map(k => v[k]);
}


/* ---------- 名簿（チームと選手） ----------
   roster/{チームID} = { name, kana, order, players: { 選手ID: { name, kana, no, order } } }
   読み書きともログインが必要（配信用ページは使わない）。 */

export function watchRoster(cb) {
  return onValue(ref(db, 'roster'), snap => cb(snap.val()), err => console.error('[db] 名簿の読み込みに失敗', err));
}

export async function readRoster() {
  const snap = await get(ref(db, 'roster'));
  return snap.val() || {};
}

/* ID を作る（Firebase の push キー。時刻順に並ぶ） */
export function newRosterId() {
  return push(ref(db, 'roster')).key;
}

/* 1チームぶんを置き換える */
export function writeTeam(teamId, data) {
  return set(ref(db, `roster/${teamId}`), data);
}

/* 1チームの一部だけを直す */
export function patchTeam(teamId, patch) {
  return update(ref(db, `roster/${teamId}`), patch);
}

export function removeTeam(teamId) {
  return remove(ref(db, `roster/${teamId}`));
}

export function removePlayer(teamId, playerId) {
  return remove(ref(db, `roster/${teamId}/players/${playerId}`));
}

/* CSV の取り込み。名簿をまるごと置き換える */
export function writeRoster(data) {
  return set(ref(db, 'roster'), data);
}

/* ---------- 試合予定（対戦カードと種目） ----------
   fixtures/{カードID} = { date, name, teams, results, order, matches:{...} }
   名簿と同じく、ログインした人だけが読み書きできる。 */

export function watchFixtures(cb) {
  return onValue(ref(db, 'fixtures'), snap => cb(snap.val()), err => console.error('[db] 試合予定の読み込みに失敗', err));
}
export async function readFixtures() {
  const snap = await get(ref(db, 'fixtures'));
  return snap.val() || {};
}
export async function readFixture(id) {
  const snap = await get(ref(db, `fixtures/${id}`));
  return snap.val();
}
export function newFixtureId() {
  return push(ref(db, 'fixtures')).key;
}
export function newPlanMatchId(fixtureId) {
  return push(ref(db, `fixtures/${fixtureId}/matches`)).key;
}
export function writeFixture(id, data) {
  return set(ref(db, `fixtures/${id}`), data);
}
export function patchFixture(id, patch) {
  return update(ref(db, `fixtures/${id}`), patch);
}
export function removeFixture(id) {
  return remove(ref(db, `fixtures/${id}`));
}
export function removeMatch(fixtureId, matchId) {
  return remove(ref(db, `fixtures/${fixtureId}/matches/${matchId}`));
}
export function writeFixtures(data) {
  return set(ref(db, 'fixtures'), data);
}
