/* 操作画面の中身。試作版のスクリプトを、保存先 localStorage から
   Firebase Realtime Database に置き換えたもの。操作の流れは試作版と同じ。

   書き込みの分け方
     スコア操作（得点・取り消し・サーブ交代・リセット） → sc と hist に即時
     得点ルール（セット数・ノーアド・タイブレーク）     → rules に即時
     それ以外（チーム名・選手名・結果・自由テキスト・レイアウト） → draft に保存し、
       「配信に反映」で draft を pub にコピーして初めて視聴者に出る */

import {
  PARTS, ANCHOR, clone, oth, defaultState, emptyScore, normalize, serverPlayer, returnerPlayer, dblName,
  addPoint, ptText, setStr, resultLine,
  mountCanvas, renderCanvas, place, fit,
} from './parts.js';
import {
  isConfigured, courtId, watchCourt, watchConnection, watchPath, writeSub, writeMany, seedIfEmpty,
  saveScoreEvent, teamResultDisplay, newMatchId, updateMatchMeta, removeLastPoints, watchRoster, readFixture,
} from './db.js';
import { panelRows, setCount } from './stats.js';
import { rosterList, pairLabel } from './roster.js';
import { fixtureList, fixtureLabel, planToDraft } from './plans.js';
import { mountGate } from './auth.js';

const $ = id => document.getElementById(id);
/* 入力欄の数値を範囲内に収める。0 も有効な値なので || は使わない */
const num = (v, lo, hi, def) => {
  if (v === '' || v === null || v === undefined) return def;
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def;
};
const court = courtId();
const D = () => st.draft;

/* 名簿（teams.html で登録したチームと選手）。最初の描画より前に使うので、ここで用意しておく */
let roster = []; // [{id,name,kana,players:[{id,name,kana,no}]}]

const courtLabel = () => st.name.trim() || 'COURT ' + court;
$('overlayLink').href = `overlay.html?court=${court}`;
document.title = `OSG LIVEスコアボード（コート${court}）`;

/* ---------- 画面右下に出る短いお知らせ ---------- */
const toastBox = document.createElement('div');
toastBox.className = 'toast';
toastBox.hidden = true;
document.body.appendChild(toastBox);
let toastTimer = null;
function toast(msg) {
  toastBox.textContent = msg;
  toastBox.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toastBox.hidden = true), 6000);
  console.warn('[control]', msg);
}
/* 書き込みの失敗を拾う */
function send(p) {
  return Promise.resolve(p).catch(err => {
    const m = String(err && err.message || err);
    toast(m.includes('permission_denied') || m.includes('PERMISSION_DENIED')
      ? '書き込みが拒否されました。ログインし直してください。'
      : '保存できませんでした：' + m);
  });
}

if (!isConfigured) {
  toast('js/firebase-config.js に Firebase の接続情報が入っていません。');
}

/* ---------- 状態 ---------- */
let st = defaultState(court);
/* サーバーの内容をまだ一度も受け取っていない間は、手元の初期値で
   サーバーを上書きしてしまわないよう、書き込みを一切しない。 */
let loaded = false;
let signedIn = false;
let savedLayout = null;
let gestureActive = false;
let courtEmpty = false; // Firebase にこのコートのデータがまだ無い
let seeding = false;

/* ---------- 保存（Firebase への書き込み） ---------- */
/* 下書きは文字入力ごとに書かないよう、少しまとめてから送る */
let draftTimer = null;
let draftPending = false;
let nameTimer = null;
let dblTimer = null;
let standbyTimer = null;
let statsTimer = null;
let guideTimer = null;
let liveTimer = null;
let endTimer = null;
const dblFields = [['dA1', 'a1'], ['dA2', 'a2'], ['dB1', 'b1'], ['dB2', 'b2']];
/* 読み込みが終わるまでは書き込まない */
function tooEarly() {
  if (loaded) return false;
  toast('読み込み中です。表示が出てから操作してください。');
  return true;
}
function wDraft() {
  if (tooEarly()) return;
  draftPending = true;
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    draftTimer = null;
    draftPending = false;
    send(writeSub(court, 'draft', st.draft));
  }, 200);
}
const wPub = () => (tooEarly() ? null : send(writeSub(court, 'pub', st.pub)));
const wName = () => (tooEarly() ? null : send(writeSub(court, 'name', st.name)));
const wDbl = () => (tooEarly() ? null : send(writeSub(court, 'dbl', st.dbl)));
const wRules = () => (tooEarly() ? null : send(writeSub(court, 'rules', st.rules)));
const wSc = () => (tooEarly() ? null : send(writeSub(court, 'sc', st.sc)));
const wScHist = () =>
  tooEarly() ? null : send(writeMany(court, { sc: st.sc, hist: st.hist.length ? st.hist : null }));

/* 画面に反映してから保存する */
const commitDraft = () => { render(); wDraft(); };
const commitRules = () => { render(); wRules(); refreshMatchInfo(); };
const commitScore = () => { render(); wScHist(); };

/* ---------- キャンバス（下書き／配信中） ---------- */
const stages = { draft: $('draftStage'), live: $('liveStage') };
mountCanvas(stages.draft, { court: true, editable: true });
mountCanvas(stages.live, { court: true });

/* ---------- 描画 ---------- */
const draftDisplay = teamResultDisplay(render), publishedDisplay = teamResultDisplay(render);
const dirty = () => JSON.stringify(st.draft) !== JSON.stringify(st.pub);
function render() {
  const panel = { on: st.statsPanel.on, opa: st.statsPanel.opa, set: st.statsPanel.set, rows: [] };
  if (panel.on) {
    panel.rows = panelRows(panelPoints, { teams: st.pub.teams, rules: st.rules, dbl: st.dbl, set: st.statsPanel.set });
  }
  renderCanvas(stages.draft, draftDisplay(st.draft), st.sc, st.rules, st.standby, panel, st.guide, st.ending);
  renderCanvas(stages.live, publishedDisplay(st.pub), st.sc, st.rules, st.standby, panel, st.guide, st.ending);
  followMatchPoints();
  const sc = st.sc, t = st.pub.teams, m = st.pub.m;
  $('ptAn').textContent = t.a; $('ptBn').textContent = t.b;
  $('ptAp').textContent = m.pA; $('ptBp').textContent = m.pB;
  const scores = sc.done.map(setStr);
  if (sc.manual && (sc.g.a || sc.g.b || !scores.length)) scores.push(sc.g.a + '-' + sc.g.b);
  const sets = scores.join('  ');
  $('readout').textContent = sc.win
    ? `${t[sc.win]} の勝利　${sets}`
    : `${sets ? sets + '  ｜  ' : ''}${sc.g.a}-${sc.g.b}  ｜  ${ptText(st, 'a')}-${ptText(st, 'b')}${sc.tb ? (sc.mtb ? '  (10pt TB)' : '  (TB)') : ''}${sc.fault ? '  ｜  2ndサーブ' : ''}`;
  $('courtTag').textContent = courtLabel();
  document.title = `OSG LIVEスコアボード（${courtLabel()}）`;
  $('undo').disabled = !st.hist.length;
  $('fault').classList.toggle('on', !!sc.fault);
  $('fault').textContent = sc.fault ? 'もう一度押すとダブルフォルト' : 'フォルト（続けて2回でダブルフォルト）';
  $('fault').disabled = !!sc.win;
  /* サーブで決まったポイントのボタン。いまサーブしている側の名前を出す */
  $('svRow').hidden = !st.rules.svRec;
  if (st.rules.svRec) {
    const who = t[sc.srv] || (sc.srv === 'a' ? 'A' : 'B');
    $('svAce').textContent = `サービスエース（${who}）`;
    $('svWin').textContent = `サービスポイント（${who}）`;
    $('svAce').disabled = $('svWin').disabled = !!sc.win;
  }
  $('tbLbl').textContent = `${st.rules.games}-${st.rules.games}でタイブレーク`;
  $('dblBox').hidden = !st.dbl.on;
  $('ueRow').hidden = !st.rules.ueRec;
  for (const side of ['a','b']) {
    const k = side.toUpperCase();
    $('ue' + k).textContent = t[side] + ' のエラー';
    $('finish' + k).textContent = t[side] + ' の勝利';
    $('ue' + k).disabled = $('pt' + k).disabled = !!sc.win;
  }
  $('finish').disabled = $('srv2').disabled = !!sc.win;
  for (const id of ['pA','pB']) $(id).closest('label').hidden = st.dbl.on;
  renderNowBar(sc);
  $('endBtn').textContent = st.ending.on ? '終了画面を消す' : '終了画面を出す';
  $('endBtn').classList.toggle('on', st.ending.on);
  $('endHint').hidden = !(st.ending.on && st.ending.res && !publishedDisplay(st.pub).results.trim());
  $('standbyBtn').textContent = st.standby.on ? '待機画面を消す' : '待機画面を出す';
  $('standbyBtn').classList.toggle('on', st.standby.on);
  $('guideBtn').textContent = st.guide.on ? '案内を消す' : '案内を出す';
  $('guideBtn').classList.toggle('on', st.guide.on);
  $('guideHint').hidden = !st.guide.on;
  $('statsBtn').textContent = st.statsPanel.on ? 'スタッツを消す' : 'スタッツを出す';
  $('statsBtn').classList.toggle('on', st.statsPanel.on);
  /* 出しているのに記録が無いときだけ、数字が「–」になる理由を知らせる */
  $('statsHint').hidden = !(st.statsPanel.on && !panelPoints.length);
  renderStatsSet();
  const dt = dirty();
  $('pubBar').classList.toggle('dirty', dt);
  $('pubMsg').textContent = dt
    ? '未反映の変更があります。下書きを確認して「配信に反映」を押してください'
    : '下書きと配信中の表示は同じです';
  $('publish').disabled = !dt;
  $('discard').disabled = !dt;
  renderLay();
  renderRoster();
}

/* 右上の状態表示。読み込み中はそちらを優先して出す */
let connOk = null;
function paintConn() {
  const el = $('conn');
  if (!loaded) {
    el.className = 'state';
    el.lastElementChild.textContent = '読み込み中…';
    return;
  }
  el.className = 'state ' + (connOk === false ? 'off' : 'ok');
  el.lastElementChild.textContent = connOk === false ? '接続待ち（復帰後に自動で戻ります）' : '同期中';
}

/* 読み込みが終わるまで操作できないようにする */
function setLoaded(v) {
  loaded = v;
  $('app').classList.toggle('locked', !v);
  paintConn();
}
setLoaded(false);

/* ---------- Firebase と同期 ---------- */
if (isConfigured) {
  watchConnection(ok => { connOk = ok; paintConn(); });

  watchCourt(court, raw => {
    courtEmpty = raw === null;
    if (courtEmpty) { maybeSeed(); return; }
    savedLayout = raw.savedLayout || null;
    $('loadLayout').disabled = !savedLayout;
    const next = normalize(raw, court);
    // 自分がいま入力している下書きは、送信待ちの間だけ手元の内容を優先する。
    // ただし最初の1回はサーバーの内容をそのまま受け取る（手元はまだ初期値のため）
    if (loaded && (draftPending || gestureActive)) next.draft = st.draft;
    if (loaded && nameTimer) next.name = st.name;
    if (loaded && dblTimer) next.dbl = st.dbl;
    if (loaded && standbyTimer) next.standby = st.standby;
    if (loaded && statsTimer) next.statsPanel = st.statsPanel;
    if (loaded && guideTimer) next.guide = st.guide;
    if (loaded && liveTimer) next.live = st.live;
    if (loaded && endTimer) next.ending = st.ending;
    st = next;
    setLoaded(true);
    fillForm();
    render();
    applyPlan();
  });
} else {
  setLoaded(true); // Firebase 未設定のときは手元だけで動かす
}


async function maybeSeed() {
  if (!signedIn || !courtEmpty || seeding) return;
  seeding = true;
  try {
    await seedIfEmpty(court, defaultState(court));
  } catch (err) {
    toast('コートの初期データを作れませんでした：' + (err.message || err));
  } finally {
    seeding = false;
  }
}

/* ---------- ログイン ----------
   中身は js/auth.js にまとめてある。ここでは
   「ログインできたら何をするか」だけを渡す。 */
let onSignedIn = () => {};
mountGate({
  onUser: user => {
    signedIn = !!user;
    if (signedIn) { maybeSeed(); onSignedIn(); }
  },
});

/* いま誰がサーブ／リターンしているかの帯。
   ダブルスのときはペアのどちらかまで出し、その場で直せるようにする。 */
function renderNowBar(sc) {
  const srv = sc.srv, ret = oth(srv);
  const team = t => (st.pub.teams[t] || t.toUpperCase());
  const dbl = st.dbl.on;

  if (sc.win) {
    $('nbServe').textContent = '試合終了';
    $('nbRet').hidden = true;
    $('swapSrv').hidden = true;
    return;
  }
  $('nbRet').hidden = false;
  $('swapSrv').hidden = !dbl;

  $('nbServe').textContent = dbl
    ? `${team(srv)}　${dblName(st.dbl, srv, serverPlayer(sc, st.dbl))}`
    : team(srv);
  $('srv2').textContent = `${team(ret)}のサーブにする`;

  if (dbl) {
    // フォアサイド＝デュースサイド、バックサイド＝アドサイド
    $('nbDeuce').textContent = dblName(st.dbl, ret, st.dbl.deuce[ret]);
    $('nbAd').textContent = dblName(st.dbl, ret, 1 - st.dbl.deuce[ret]);
    $('swapRet').hidden = false;
  } else {
    $('nbDeuce').textContent = team(ret);
    $('nbAd').textContent = team(ret);
    $('swapRet').hidden = true;
  }
}

/* ---------- 下書き画面のドラッグ移動・拡大縮小 ---------- */
let editing = false;
const stage = stages.draft;
const fingers = new Map();
let part, start;
function measure() {
  const [a,b] = [...fingers.values()];
  return b ? { x:(a.x+b.x)/2, y:(a.y+b.y)/2, distance:Math.hypot(a.x-b.x,a.y-b.y) } : a;
}
function beginGesture() {
  start = { ...measure(), ...D().lay[part.dataset.id] };
}
stage.addEventListener('pointerdown', e => {
  if (!editing || fingers.size >= 2) return;
  if (!fingers.size) {
    part = e.target.closest('.w');
    if (!part) return;
    part.dataset.resize = String(e.target.classList.contains('hdl'));
  }
  e.preventDefault();
  gestureActive = true;
  stage.setPointerCapture(e.pointerId);
  fingers.set(e.pointerId,{ x:e.clientX, y:e.clientY });
  beginGesture();
});
stage.addEventListener('pointermove', e => {
  if (!fingers.has(e.pointerId)) return;
  fingers.set(e.pointerId,{ x:e.clientX, y:e.clientY });
  const now = measure(), id = part.dataset.id, L = D().lay[id];
  const dx = (now.x-start.x)/stage.S, dy = (now.y-start.y)/stage.S;
  if (fingers.size === 2 || part.dataset.resize !== 'true') {
    L.dx = clampOff(start.dx + dx,1800); L.dy = clampOff(start.dy + dy,1000);
  }
  if (fingers.size === 2 && start.distance > 0) L.s = num(start.s * now.distance/start.distance,.3,3,1);
  else if (part.dataset.resize === 'true') L.s = num(start.s + dx*(ANCHOR[id].h === 'right' ? -1 : 1)/part.offsetWidth,.3,3,1);
  place(part,L);
});
function endGesture(e) {
  if (!fingers.delete(e.pointerId)) return;
  if (fingers.size) { part.dataset.resize = 'false'; beginGesture(); }
  else { gestureActive = false; commitDraft(); }
}
stage.addEventListener('lostpointercapture',endGesture);
stage.addEventListener('pointerup',endGesture);
stage.addEventListener('pointercancel',endGesture);

const layoutFields = ['lay','bugNameSize','bugNameW','playerBand','playerBandOpa','playerBandH','freeBand','resBand'];
$('saveLayout').onclick = async () => {
  if (tooEarly() || (savedLayout && !confirm('保存済みの配置を上書きしますか？'))) return;
  const layout = Object.fromEntries(layoutFields.map(k => [k,clone(D()[k])]));
  try { await writeSub(court,'savedLayout',layout); toast('このコートの配置を保存しました。'); }
  catch (err) { toast('配置を保存できませんでした：' + err.message); }
};
$('loadLayout').onclick = () => {
  if (!savedLayout || tooEarly()) return;
  const restored = normalize({ draft:savedLayout },court).draft;
  layoutFields.forEach(k => { D()[k] = restored[k]; });
  fillForm(); commitDraft(); toast('保存した配置を下書きに読み込みました。');
};
$('editBtn').onclick = () => {
  editing = !editing;
  stage.style.touchAction = editing ? "none" : "";
  stages.draft.classList.toggle('edit', editing);
  $('monitors').classList.toggle('editing', editing);
  $('editBtn').classList.toggle('on', editing);
  $('editBtn').textContent = editing ? '編集を終了' : 'レイアウト編集';
};

/* 位置は「初期位置からのずれ」で持つ。0 が初期位置で、
   プラスにすると右・下へ動く（配信画面 1920x1080 換算のピクセル） */
const CORNER = { stats: '中央上', guide: '左上', results: '左上', bug: '右上', player: '右下', free: '左下' };
const clampOff = (v, max) => Math.round(Math.max(-max, Math.min(max, Number(v) || 0)));

function renderLay() {
  const box = $('lay');
  if (!box.childElementCount) {
    PARTS.forEach(([id, name]) => {
      const row = document.createElement('div');
      row.className = 'lay-row';
      row.innerHTML = `
        <label class="chk"><input type="checkbox" id="v_${id}">${name}<small>${CORNER[id]}が基準</small></label>
        <div class="lay-ctl">
          <label>横のずれ<input type="number" id="x_${id}" step="10" inputmode="numeric"></label>
          <label>縦のずれ<input type="number" id="y_${id}" step="10" inputmode="numeric"></label>
          <label>大きさ %<input type="number" id="p_${id}" step="5" min="30" max="300" inputmode="numeric"></label>
          <button type="button" id="r_${id}">初期位置</button>
        </div>
        <input type="range" class="lay-range" id="s_${id}" min=".3" max="3" step=".01" aria-label="${name}の大きさ">`;
      box.appendChild(row);

      const redraw = () => place(stages.draft.querySelector(`.w[data-id=${id}]`), D().lay[id]);
      $('v_' + id).onchange = e => { D().lay[id].v = e.target.checked; commitDraft(); };
      $('x_' + id).oninput = e => { D().lay[id].dx = clampOff(e.target.value, 1800); redraw(); };
      $('y_' + id).oninput = e => { D().lay[id].dy = clampOff(e.target.value, 1000); redraw(); };
      $('x_' + id).onchange = commitDraft;
      $('y_' + id).onchange = commitDraft;
      const setScale = v => {
        D().lay[id].s = Math.min(3, Math.max(0.3, v));
        $('s_' + id).value = D().lay[id].s;
        $('p_' + id).value = Math.round(D().lay[id].s * 100);
        redraw();
      };
      // スライダーと % の入力欄は同じ値を指す
      $('s_' + id).oninput = e => setScale(+e.target.value);
      $('s_' + id).onchange = commitDraft;
      $('p_' + id).oninput = e => { D().lay[id].s = Math.min(3, Math.max(0.3, (Number(e.target.value) || 100) / 100)); $('s_' + id).value = D().lay[id].s; redraw(); };
      $('p_' + id).onchange = commitDraft;
      $('r_' + id).onclick = () => {
        const L = D().lay[id];
        L.dx = 0; L.dy = 0; L.s = 1;
        commitDraft();
      };
    });
  }
  PARTS.forEach(([id]) => {
    const L = D().lay[id];
    $('v_' + id).checked = L.v;
    $('s_' + id).value = L.s;
    if (document.activeElement !== $('p_' + id)) $('p_' + id).value = Math.round(L.s * 100);
    // 入力中の欄は書き換えない
    if (document.activeElement !== $('x_' + id)) $('x_' + id).value = L.dx;
    if (document.activeElement !== $('y_' + id)) $('y_' + id).value = L.dy;
  });
}

/* ---------- 入力欄との結びつけ ---------- */
$('code').addEventListener('change', e => {
  const code = e.target.value.trim().toUpperCase();
  if (/^(S|D)[0-9]*$/.test(code)) {
    $('dblOn').checked = code.startsWith('D');
    $('dblOn').dispatchEvent(new Event('change'));
  }
});
const binds = [
  ['tA', v => D().teams.a = v, () => D().teams.a],
  ['tB', v => D().teams.b = v, () => D().teams.b],
  ['pA', v => D().m.pA = v, () => D().m.pA],
  ['pB', v => D().m.pB = v, () => D().m.pB],
  ['code', v => { D().m.code = v; }, () => D().m.code],
  ['lbl', v => D().m.lbl = v, () => D().m.lbl],
  ['bugNameSize', v => (D().bugNameSize = Math.min(64, Math.max(20, Number(v) || 48))), () => D().bugNameSize],
  ['bugNameW', v => (D().bugNameW = Math.min(480, Math.max(120, Number(v) || 190))), () => D().bugNameW],
  ['playerBandOpa', v => (D().playerBandOpa = num(v, 0, 100, 100)), () => D().playerBandOpa],
  ['playerBandH', v => (D().playerBandH = num(v, 0, 120, 10)), () => D().playerBandH],
  ['pOverride', v => D().m.override = v, () => D().m.override],
  ['results', v => D().results = v, () => D().results],
  ['free', v => D().free = v, () => D().free],
];
binds.forEach(([id, set, get]) => $(id).addEventListener('input', e => {
  if (['code','tA','tB'].includes(id) && e.target.value !== get()) {
    D().fixtureId = ''; D().fixtureMatch = '';
  }
  set(e.target.value);
  commitDraft();
}));

/* スタッツ表示用に、いまの試合のポイントを追いかける（出しているときだけ読む） */
let panelPoints = [];
let panelWatching = null;
let stopPanel = null;
function followMatchPoints() {
  const want = st.statsPanel.on && st.matchId ? st.matchId : null;
  if (want === panelWatching) return;
  if (stopPanel) { stopPanel(); stopPanel = null; }
  panelWatching = want;
  panelPoints = [];
  if (!want) return;
  stopPanel = watchPath(`matchPoints/${want}`, v => {
    panelPoints = v ? Object.keys(v).sort().map(k => v[k]) : [];
    render();
  });
}

/* 見せるセットの選択肢。記録のあるセットぶんだけ並べる */
function renderStatsSet() {
  const sel = $('statsSet');
  const n = Math.max(setCount(panelPoints), (st.sc.done || []).length + 1);
  const want = [-1, ...Array.from({ length: n }, (_, i) => i)].join(',');
  if (sel.dataset.v !== want) {
    sel.dataset.v = want;
    sel.innerHTML = `<option value="-1">全体</option>`
      + Array.from({ length: n }, (_, i) => `<option value="${i}">第${i + 1}セット</option>`).join('');
  }
  if (document.activeElement !== sel) sel.value = String(st.statsPanel.set);
}
$('statsSet').addEventListener('change', e => {
  if (tooEarly()) { e.target.value = String(st.statsPanel.set); return; }
  st.statsPanel.set = Number(e.target.value);
  render();
  wStatsPanel();
});

/* スタッツ表示。押した瞬間に配信へ出す */
const wStatsPanel = () => (tooEarly() ? null : send(writeSub(court, 'statsPanel', st.statsPanel)));
$('statsBtn').onclick = () => {
  if (tooEarly()) return;
  st.statsPanel.on = !st.statsPanel.on;
  render();
  wStatsPanel();
};
$('statsOpa').addEventListener('input', e => {
  if (tooEarly()) { e.target.value = st.statsPanel.opa; return; }
  st.statsPanel.opa = num(e.target.value, 0, 100, 70);
  render();
  clearTimeout(statsTimer);
  statsTimer = setTimeout(() => { statsTimer = null; wStatsPanel(); }, 300);
});

/* ほかのコートの案内。待機画面と同じく、押した瞬間に配信へ出る */
const wGuide = () => (tooEarly() ? null : send(writeSub(court, 'guide', st.guide)));
const saveGuideSoon = () => {
  clearTimeout(guideTimer);
  guideTimer = setTimeout(() => { guideTimer = null; wGuide(); }, 400);
};
$('guideBtn').onclick = () => {
  if (tooEarly()) return;
  st.guide.on = !st.guide.on;
  render();
  wGuide();
};
$('guideText').addEventListener('input', e => {
  if (tooEarly()) return;
  st.guide.text = e.target.value;
  render();
  saveGuideSoon();
});
$('guideUrl').addEventListener('input', e => {
  if (tooEarly()) return;
  st.guide.url = e.target.value.trim();
  render();
  saveGuideSoon();
});
$('guideSize').addEventListener('input', e => {
  if (tooEarly()) return;
  st.guide.size = num(e.target.value, 14, 80, 32);
  render();
  saveGuideSoon();
});
$('guideQr').addEventListener('change', e => {
  if (tooEarly()) return;
  st.guide.qr = e.target.checked;
  render();
  wGuide();
});
$('guideShowUrl').addEventListener('change', e => {
  if (tooEarly()) return;
  st.guide.showUrl = e.target.checked;
  render();
  wGuide();
});
/* 行き先に「配信中のコート一覧」を入れる。どのコートでも同じURLなので、
   QR を貼り替えずに使い回せる */
$('guideHere').onclick = () => {
  if (tooEarly()) return;
  st.guide.url = location.href.replace(/\/[^/]*$/, '/') + 'live.html';
  fillForm();
  render();
  wGuide();
};

/* このコートの配信URL。配信の表示には出ないが、ほかのコートの案内から辿られる */
const wLive = () => (tooEarly() ? null : send(writeSub(court, 'live', st.live)));
$('liveOn').addEventListener('change', e => {
  if (tooEarly()) return;
  st.live.on = e.target.checked;
  wLive();
});
$('liveYt').addEventListener('input', e => {
  if (tooEarly()) return;
  st.live.yt = e.target.value.trim();
  clearTimeout(liveTimer);
  liveTimer = setTimeout(() => { liveTimer = null; wLive(); }, 400);
});

/* 終了画面。待機画面と同じく、押した瞬間に配信へ出る。
   待機画面と同時には出さない（出すと紛らわしいので、片方を消す） */
const wEnding = () => (tooEarly() ? null : send(writeSub(court, 'ending', st.ending)));
const saveEndSoon = () => {
  clearTimeout(endTimer);
  endTimer = setTimeout(() => { endTimer = null; wEnding(); }, 400);
};
$('endBtn').onclick = () => {
  if (tooEarly()) return;
  st.ending.on = !st.ending.on;
  if (st.ending.on && st.standby.on) { st.standby.on = false; send(writeSub(court, 'standby', st.standby)); }
  render();
  wEnding();
};
$('endTitle').addEventListener('input', e => {
  if (tooEarly()) return;
  st.ending.title = e.target.value;
  render();
  saveEndSoon();
});
$('endText').addEventListener('input', e => {
  if (tooEarly()) return;
  st.ending.text = e.target.value;
  render();
  saveEndSoon();
});
$('endRes').addEventListener('change', e => {
  if (tooEarly()) return;
  st.ending.res = e.target.checked;
  render();
  wEnding();
});

/* 待機画面。スコア操作と同じく、押した瞬間に配信へ出す */
const wStandby = () => (tooEarly() ? null : send(writeSub(court, 'standby', st.standby)));
$('standbyBtn').onclick = () => {
  if (tooEarly()) return;
  if (!st.standby.on && st.ending.on) { st.ending.on = false; send(writeSub(court, 'ending', st.ending)); }
  st.standby.on = !st.standby.on;
  if (st.standby.on && !st.standby.text.trim()) st.standby.text = 'まもなく試合開始です';
  render();
  fillForm();
  wStandby();
};
$('standbyText').addEventListener('input', e => {
  if (tooEarly()) { e.target.value = st.standby.text; return; }
  st.standby.text = e.target.value;
  render();
  clearTimeout(standbyTimer);
  standbyTimer = setTimeout(() => { standbyTimer = null; wStandby(); }, 300);
});

/* ダブルスの設定も配信には出ないので、下書きを通さず即時に保存する */
dblFields.forEach(([id, key]) => {
  $(id).addEventListener('input', e => {
    if (tooEarly()) { e.target.value = st.dbl.names[key]; return; }
    st.dbl.names[key] = e.target.value;
    const side = key[0];
    const field = 'p' + side.toUpperCase();
    D().m[field] = [st.dbl.names[side + '1'], st.dbl.names[side + '2']].filter(Boolean).join('・');
    $(field).value = D().m[field];
    wDraft();
    render();
    clearTimeout(dblTimer);
    dblTimer = setTimeout(() => { dblTimer = null; wDbl(); }, 300);
  });
});
$('dblOn').addEventListener('change', e => {
  if (tooEarly()) { e.target.checked = st.dbl.on; return; }
  st.dbl.on = e.target.checked;
  if (st.dbl.on) for (const side of ['a','b']) {
    const names = D().m['p' + side.toUpperCase()].split('・');
    if (!st.dbl.names[side + '1']) st.dbl.names[side + '1'] = names[0] || '';
    if (!st.dbl.names[side + '2']) st.dbl.names[side + '2'] = names[1] || '';
  }
  fillForm();
  render();
  wDbl();
});
$('swapSrv').onclick = () => {
  if (tooEarly() || !st.dbl.on) return;
  const t = st.sc.srv;
  st.dbl.srvFirst[t] = st.dbl.srvFirst[t] ? 0 : 1;
  render();
  wDbl();
};
$('swapRet').onclick = () => {
  if (tooEarly() || !st.dbl.on) return;
  const t = oth(st.sc.srv);
  st.dbl.deuce[t] = st.dbl.deuce[t] ? 0 : 1;
  render();
  wDbl();
};

/* コート表示名は配信には出ない表示用のラベルなので、下書きを通さず即時に保存する */
$('courtName').addEventListener('input', e => {
  if (tooEarly()) { e.target.value = st.name; return; }
  st.name = e.target.value;
  render();
  clearTimeout(nameTimer);
  nameTimer = setTimeout(() => { nameTimer = null; wName(); }, 300);
});

const draftChecks = [
  ['resBand', v => D().resBand = v, () => D().resBand],
  ['freeBand', v => D().freeBand = v, () => D().freeBand],
  ['freeOn', v => D().freeOn = v, () => D().freeOn],
  ['playerBand', v => D().playerBand = v, () => D().playerBand],
];
const ruleChecks = [
  ['tb', v => st.rules.tb = v, () => st.rules.tb],
  ['mtb', v => st.rules.mtb = v, () => st.rules.mtb],
  ['ueRec', v => st.rules.ueRec = v, () => st.rules.ueRec],
  ['svRec', v => st.rules.svRec = v, () => st.rules.svRec],
];
draftChecks.forEach(([id, set]) => $(id).addEventListener('change', e => { set(e.target.checked); commitDraft(); }));
ruleChecks.forEach(([id, set]) => $(id).addEventListener('change', e => { set(e.target.checked); commitRules(); }));
$('fmt').onchange = e => {
  // 値は「セット数-1セットのゲーム数-ノーアドかどうか」
  const [sets, games, noAd] = e.target.value.split('-').map(Number);
  st.rules.sets = sets;
  st.rules.games = games;
  st.rules.noAd = !!noAd;
  commitRules();
};

function fillForm() {
  binds.forEach(([id, , get]) => { if (document.activeElement !== $(id)) $(id).value = get(); });
  if (document.activeElement !== $('courtName')) $('courtName').value = st.name;
  if (document.activeElement !== $('standbyText')) $('standbyText').value = st.standby.text;
  if (document.activeElement !== $('endTitle')) $('endTitle').value = st.ending.title;
  if (document.activeElement !== $('endText')) $('endText').value = st.ending.text;
  $('endRes').checked = st.ending.res;
  if (document.activeElement !== $('statsOpa')) $('statsOpa').value = st.statsPanel.opa;
  if (document.activeElement !== $('guideText')) $('guideText').value = st.guide.text;
  if (document.activeElement !== $('guideUrl')) $('guideUrl').value = st.guide.url;
  if (document.activeElement !== $('guideSize')) $('guideSize').value = st.guide.size;
  $('guideQr').checked = st.guide.qr;
  $('guideShowUrl').checked = st.guide.showUrl;
  $('liveOn').checked = st.live.on;
  if (document.activeElement !== $('liveYt')) $('liveYt').value = st.live.yt;
  $('dblOn').checked = st.dbl.on;
  dblFields.forEach(([id, key]) => { if (document.activeElement !== $(id)) $(id).value = st.dbl.names[key]; });
  draftChecks.concat(ruleChecks).forEach(([id, , get]) => ($(id).checked = get()));
  const fmt = `${st.rules.sets}-${st.rules.games}-${st.rules.noAd ? 1 : 0}`;
  if ([...$('fmt').options].some(o => o.value === fmt)) $('fmt').value = fmt;
}

/* ---------- ボタン ---------- */
$('publish').onclick = () => {
  if (st.matchId && (st.pub.fixtureId !== st.draft.fixtureId || st.pub.fixtureMatch !== st.draft.fixtureMatch)) {
    toast('別の試合予定に切り替える前に、現在の試合をリセットしてください。'); return;
  }
  st.pub = clone(st.draft);
  render();
  wPub();
  refreshMatchInfo();
  $('pubMsg').textContent = '配信に反映しました';
};
$('discard').onclick = () => { st.draft = clone(st.pub); fillForm(); commitDraft(); };
/* ---------- スコア分析用の記録 ----------
   得点ボタンを押すたび、そのときの状況を1件ずつ残す。操作する側の手間は増えない。
   「試合をリセット」を押すと、そこから新しい試合として記録し直す。 */

function matchInfo() {
  const d = st.pub;
  return {
    court,
    courtName: st.name || '',
    teams: { a: d.teams.a, b: d.teams.b },
    players: { a: d.m.pA, b: d.m.pB },
    code: d.m.code,
    lbl: d.m.lbl,
    rules: { sets: st.rules.sets, games: st.rules.games, noAd: !!st.rules.noAd, tb: !!st.rules.tb, mtb: !!st.rules.mtb, svRec: !!st.rules.svRec, ueRec: !!st.rules.ueRec },
    dbl: st.dbl.on ? { on: true, names: { ...st.dbl.names } } : { on: false },
  };
}

function startMatchMeta() {
  if (st.matchId) return {};
  st.matchId = newMatchId(court);
  return { ...matchInfo(), startedAt: Date.now() };
}

/* 選手名やルールを変えたら、記録側の見出しも合わせておく */
function refreshMatchInfo() {
  if (!st.sc.win && st.matchId && loaded) send(updateMatchMeta(st.matchId, matchInfo()));
}

/* tag … 'ace'（サービスエース）/ 'svp'（サービスポイント）。どちらでもなければ空 */
function pointRecord(before, side, df, tag) {
  const rec = {
    t: Date.now(), // 時刻。配信動画の該当箇所を探すのにも使える
    w: side, //      ポイントを取った側
    s: before.srv, // サーバー
    sv: before.fault ? 2 : 1, // 1st か 2nd か
    set: before.done.length,
    ga: before.g.a, gb: before.g.b, // ポイント開始時のゲームカウント
    pa: before.p.a, pb: before.p.b, // ポイント開始時のポイント
  };
  if (before.tb) rec.tb = true;
  if (before.mtb) rec.mtb = true;
  if (df) rec.df = true;
  if (st.rules.ueRec) rec.ueRecorded = true;
  if (tag === 'ue') rec.ue = true;
  if (tag === 'ace') rec.ace = true;
  else if (tag === 'svp') rec.svp = true;
  if (st.dbl.on) {
    rec.sp = serverPlayer(before, st.dbl); // サーブした人（0 or 1）
    rec.rp = returnerPlayer(before, st.dbl); // リターンした人
  }
  return rec;
}

function scorePoint(side, df, tag) {
  if (tooEarly()) return;
  const before = clone(st.sc);
  if (!addPoint(st, side)) return;
  st.sc.fault = false;
  const event = { meta: startMatchMeta(), point: pointRecord(before, side, df, tag) };
  if (st.sc.win) finishEvent(event);
  else { send(saveScoreEvent(court, st, event)); render(); }
}

function finishEvent(event) {
  const winner = st.sc.win;
  const sets = st.sc.done.map(setStr);
  if (st.sc.manual && (st.sc.g.a || st.sc.g.b || !sets.length)) sets.push(st.sc.g.a + '-' + st.sc.g.b);
  const score = sets.join(' ') + (st.sc.manual ? '（手動終了）' : '');
  const line = resultLine(st, st.pub) + '　勝利：' + st.pub.teams[winner];
  Object.assign(event.meta, { endedAt: Date.now(), winner, score });
  event.result = { code: st.pub.m.code, line };
  const write = saveScoreEvent(court, st, event);
  render();
  send(write);
}

$('finish').onclick = () => { if (!tooEarly() && !st.sc.win) $('finishDialog').showModal(); };
$('finishCancel').onclick = () => $('finishDialog').close();
for (const side of ['a','b']) {
  $('finish' + side.toUpperCase()).onclick = () => {
    $('finishDialog').close();
    if (tooEarly() || st.sc.win) return;
    const meta = startMatchMeta();
    st.hist.push(JSON.stringify(st.sc));
    st.sc.win = side;
    st.sc.manual = true;
    finishEvent({ meta });
  };
}

$('ueA').onclick = () => scorePoint('b', false, 'ue');
$('ueB').onclick = () => scorePoint('a', false, 'ue');
$('ptA').onclick = () => scorePoint('a');
$('ptB').onclick = () => scorePoint('b');

/* サーブで決まったポイント。どちらも得点はサーブ側に入る。
   エース … 相手がラケットに当てられなかった
   サービスポイント … 当てたが返せなかった（エースは含めない） */
$('svAce').onclick = () => scorePoint(st.sc.srv, false, 'ace');
$('svWin').onclick = () => scorePoint(st.sc.srv, false, 'svp');

/* フォルト：1回押すとセカンドサーブ、続けて2回でダブルフォルト（相手に得点） */
$('fault').onclick = () => {
  if (tooEarly() || st.sc.win) return;
  if (!st.sc.fault) {
    st.sc.fault = true;
    render();
    wSc();
    return;
  }
  scorePoint(oth(st.sc.srv), true);
};

$('undo').onclick = () => {
  const h = st.hist.pop();
  if (!h) return;
  const key = st.sc.pointKey;
  const wasFinished = !!st.sc.win;
  const beforeN = st.sc.n || 0;
  st.sc = JSON.parse(h);
  const removed = beforeN - (st.sc.n || 0);
  if (!st.matchId) { commitScore(); return; }
  if (removed > 0 && !key) send(removeLastPoints(st.matchId, removed));
  const event = wasFinished ? { meta:{ endedAt:null, winner:null, score:null }, result:null } : {};
  if (removed > 0 && key) event.removedKey = key;
  send(saveScoreEvent(court, st, event));
  render();
};
const swapServeTeam = () => { if (tooEarly()) return; st.sc.srv = oth(st.sc.srv); render(); wSc(); };

$('srv2').onclick = swapServeTeam;

let armed = null;
$('reset').onclick = () => {
  if (!armed) {
    $('reset').textContent = 'もう一度押すとリセット';
    armed = setTimeout(() => { armed = null; $('reset').textContent = '試合をリセット'; }, 3000);
    return;
  }
  clearTimeout(armed); armed = null; $('reset').textContent = '試合をリセット';
  st.hist = [];
  // ここまでを1試合として区切り、次のポイントから新しい試合として記録する
  if (!st.sc.win && st.matchId && (st.sc.n || 0) > 0) send(updateMatchMeta(st.matchId, { endedAt: Date.now() }));
  st.matchId = '';
  const previousFixture = st.pub.fixtureId, previousEvent = st.pub.fixtureMatch;
  st.sc = emptyScore();
  st.pub.fixtureId = st.pub.fixtureMatch = '';
  if (st.draft.fixtureId === previousFixture && st.draft.fixtureMatch === previousEvent) {
    st.draft.fixtureId = st.draft.fixtureMatch = '';
  }
  send(writeMany(court, { 'pub/fixtureId': '', 'pub/fixtureMatch': '', 'draft/fixtureId': st.draft.fixtureId, 'draft/fixtureMatch': st.draft.fixtureMatch, matchId: '', sc: st.sc, hist: null }));
  render();
};
$('addResult').onclick = () => {
  const d = D(), line = resultLine(st, d), code = d.m.code.trim();
  const lines = d.results.split('\n').filter(l => l.trim());
  const i = lines.findIndex(l => code && l.startsWith(code + ' '));
  if (i >= 0) lines[i] = line; else lines.push(line);
  d.results = lines.join('\n');
  fillForm();
  commitDraft();
};

/* 配信画面を読み込み直させる。
   PRISM や OBS は一度読んだページを持ち続けるため、アプリを新しくしても
   配信側だけ古いままになる。その入れ替え用。
   読み込み直す数秒のあいだ、配信の表示が消えるので確認を出す。 */
$('reloadOv').onclick = () => {
  if (tooEarly()) return;
  if (!confirm([
    '配信に出ているスコアボードを読み込み直します。',
    '',
    '数秒のあいだ表示が消えます。ポイントの切れ目やチェンジコートのときに押してください。',
    '',
    '続けますか？',
  ].join('\n'))) return;
  send(writeSub(court, 'reload', Date.now()));
  toast('配信画面に読み込み直しの合図を送りました。数秒で戻ります。');
};

/* 背景画像は位置合わせの目安。この画面だけのもので、配信には出ない */
$('bgBtn').onclick = () => $('bgFile').click();
$('bgFile').onchange = e => {
  const f = e.target.files[0];
  if (!f) return;
  const r = new FileReader();
  r.onload = () => document.querySelectorAll('.bgimg').forEach(i => { i.src = r.result; i.hidden = false; });
  r.readAsDataURL(f);
};

window.addEventListener('resize', () => { fit(stages.draft); fit(stages.live); });

fillForm();
render();

/* 文字の幅は書体が読み込まれると変わるので、読み込み後にもう一度描き直す */
if (document.fonts && document.fonts.ready) document.fonts.ready.then(render);


/* ---------- タブの切り替え ---------- */
const TAB_KEY = 'osg-control-tab';
const tabBtns = [...document.querySelectorAll('.tabs [role=tab]')];

function showTab(name) {
  for (const b of tabBtns) {
    const on = b.dataset.tab === name;
    b.setAttribute('aria-selected', String(on));
    $('tab-' + b.dataset.tab).hidden = !on;
  }
  if (name !== 'look' && editing) $('editBtn').click();
  try { localStorage.setItem(TAB_KEY, name); } catch (e) { /* 使えなくても困らない */ }
}

tabBtns.forEach((b, i) => {
  b.onclick = () => { showTab(b.dataset.tab); window.scrollTo(0,0); };
  // 左右キーでも切り替えられるようにする
  b.onkeydown = e => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const next = tabBtns[(i + d + tabBtns.length) % tabBtns.length];
    showTab(next.dataset.tab);
    next.focus();
  };
});

let startTab = 'live';
try {
  const v = localStorage.getItem(TAB_KEY);
  if (v && tabBtns.some(b => b.dataset.tab === v)) startTab = v;
} catch (e) { /* 既定のまま */ }
showTab(startTab);

/* ---------- 名簿の読み込みと、入力候補づくり ----------
   チーム名の欄と選手名の欄に入力候補を出し、「名簿から選ぶ」で一覧から選べるようにする。
   名簿が空でも今までどおり手入力できる。 */

if (isConfigured) {
  /* 名簿はログインしないと読めないので、ログインできてから読みに行く */
  let rosterStarted = false;
  const startRoster = () => {
    if (rosterStarted || !signedIn) return;
    rosterStarted = true;
    watchRoster(raw => { roster = rosterList(raw); renderRoster(); });
  };
  onSignedIn = () => { startRoster(); applyPlan(); }; // ログインできた時点で読みに行く
  startRoster();
}

/* ---------- 試合予定の読み込み ----------
   コート一覧から予定を選ぶと control.html?court=A&fx=…&mt=… で開かれる。
   内容は下書きにだけ入れる。配信に出すかどうかは「配信に反映」で決める。 */
let planDone = false;
async function applyPlan() {
  if (planDone || !loaded || !signedIn) return;
  const q = new URLSearchParams(location.search);
  const fx = q.get('fx'), mt = q.get('mt');
  if (!fx || !mt) { planDone = true; return; }
  planDone = true;
  /* 読み込んだあとに再読み込みしても、もう一度入らないようにする */
  const clean = `${location.pathname}?court=${encodeURIComponent(court)}`;
  try { history.replaceState(null, '', clean); } catch (e) {}

  try {
    const raw = await readFixture(fx);
    const f = raw ? fixtureList({ [fx]: raw })[0] : null;
    const m = f && f.matches.find(x => x.id === mt);
    if (!m) { toast('その予定が見つかりませんでした。消された可能性があります。'); return; }

    if (st.matchId && !st.sc.win && st.sc.n > 0) {
      toast('試合進行中です。次の予定は現在の試合を終了し、リセットしてから開いてください。'); return;
    }
    if ((st.sc.n || 0) > 0 && !confirm(
      `このコートは試合の途中です（${st.sc.n}ポイント記録済み）。
`
      + `「${fixtureLabel(f)} ${m.code}」の内容を下書きに読み込みますか？
`
      + 'スコアは消えません。配信の表示も、「配信に反映」を押すまで変わりません。')) return;

    const r = planToDraft(f, m, court, st.draft);
    st.draft = r.draft;
    st.draft.fixtureId = fx;
    st.draft.fixtureMatch = mt;
    st.rules = r.rules;
    st.dbl = normalize({ dbl:r.dbl },court).dbl;
    fillForm();
    render();
    send(writeMany(court, { draft: st.draft, rules: st.rules, dbl: st.dbl }));
    refreshMatchInfo();
    toast(`予定「${fixtureLabel(f)} ${m.code}」を読み込みました。内容を確かめて「配信に反映」を押してください。`);
  } catch (err) {
    toast('予定を読み込めませんでした：' + ((err && err.message) || err));
  }
}

/* チーム名から、その名簿のチームを探す（前後の空白は無視） */
function teamOf(name) {
  const key = String(name || '').trim();
  if (!key) return null;
  return roster.find(t => t.name === key) || null;
}

function fillList(id, values) {
  const dl = $(id);
  const next = values.map(v => `<option value="${v.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))}">`).join('');
  if (dl.innerHTML !== next) dl.innerHTML = next;
}

function renderRoster() {
  const has = roster.length > 0;
  $('pickRow').hidden = !has;
  $('pickNote').hidden = !has;
  if (!has) { fillList('dlTeams', []); fillList('dlPA', []); fillList('dlPB', []); return; }
  fillList('dlTeams', roster.map(t => t.name));
  const ta = teamOf(D().teams.a);
  const tb = teamOf(D().teams.b);
  fillList('dlPA', ta ? ta.players.map(p => p.name) : []);
  fillList('dlPB', tb ? tb.players.map(p => p.name) : []);
  $('pickA').disabled = !ta;
  $('pickB').disabled = !tb;
  $('pickA').textContent = ta ? `名簿から選ぶ（${ta.name}）` : 'チームAを名簿から選ぶと使えます';
  $('pickB').textContent = tb ? `名簿から選ぶ（${tb.name}）` : 'チームBを名簿から選ぶと使えます';
}

/* ---------- 名簿から選手を選ぶ画面 ---------- */
const picker = $('picker');
let pickSide = 'a';
let pickTeam = null;
let picked = [];

function openPicker(side) {
  const team = teamOf(side === 'a' ? D().teams.a : D().teams.b);
  if (!team) return;
  pickSide = side;
  pickTeam = team;
  picked = [];
  $('pickTitle').textContent = `${team.name} の選手`;
  $('pickHint').textContent = st.dbl.on
    ? '2人まで選べます。2人選ぶと「山田・佐藤」の形で入り、ダブルスの欄にも入ります。'
    : '1人選ぶと選手の欄に入ります。2人選ぶとダブルスの形（山田・佐藤）になります。';
  paintPicker();
  if (typeof picker.showModal === 'function') picker.showModal();
  else picker.setAttribute('open', '');
}

function paintPicker() {
  const list = $('pickList');
  if (!pickTeam.players.length) {
    list.innerHTML = '<p class="empty">このチームにはまだ選手が登録されていません。<br>画面右上の「名簿」から登録してください。</p>';
  } else {
    list.innerHTML = pickTeam.players.map(p => {
      const n = picked.indexOf(p.id);
      return `<button type="button" data-id="${p.id}" aria-pressed="${n >= 0}">
        <span class="no">${p.no ? p.no : ''}</span>
        <span class="nm">${p.name.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))}</span>
        <span class="pick">${n >= 0 ? n + 1 : ''}</span>
      </button>`;
    }).join('');
    list.querySelectorAll('button').forEach(b => {
      b.onclick = () => {
        const id = b.dataset.id;
        const at = picked.indexOf(id);
        if (at >= 0) picked.splice(at, 1);
        else if (picked.length < 2) picked.push(id);
        else picked = [picked[1], id]; // 3人目を押したら古いほうを外す
        paintPicker();
      };
    });
  }
  $('pickOk').disabled = !picked.length;
  $('pickOk').textContent = picked.length === 2 ? '2人を入れる' : picked.length === 1 ? '1人を入れる' : '決定';
}

function closePicker() {
  if (typeof picker.close === 'function') picker.close();
  else picker.removeAttribute('open');
}

$('pickA').onclick = () => openPicker('a');
$('pickB').onclick = () => openPicker('b');
$('pickClear').onclick = () => { picked = []; paintPicker(); };

$('pickOk').onclick = () => {
  if (tooEarly() || !picked.length) return;
  const names = picked.map(id => (pickTeam.players.find(p => p.id === id) || {}).name || '').filter(Boolean);
  const side = pickSide;

  /* 配信に出る名前。1人ならそのまま、2人なら「山田・佐藤」 */
  const label = names.length === 2 ? pairLabel(names[0], names[1]) : names[0];
  if (side === 'a') D().m.pA = label; else D().m.pB = label;
  $(side === 'a' ? 'pA' : 'pB').value = label;
  commitDraft();

  /* 2人選んだときは、分析用のダブルスの欄にも入れておく */
  if (names.length === 2 || st.dbl.on) {
    const keys = side === 'a' ? ['a1', 'a2'] : ['b1', 'b2'];
    const ids = side === 'a' ? ['dA1', 'dA2'] : ['dB1', 'dB2'];
    keys.forEach((k, i) => { st.dbl.names[k] = names[i] || ''; });
    ids.forEach((id, i) => { $(id).value = names[i] || ''; });
    st.dbl.on = true; fillForm(); render(); wDbl();
    toast('ダブルスの選手名を更新しました。');
  }
  closePicker();
};

/* 背景を押したときも閉じる */
picker.addEventListener('click', e => { if (e.target === picker) closePicker(); });
