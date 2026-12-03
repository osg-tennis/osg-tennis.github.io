/* 配信用ページの中身。
   courts/{コート}/pub・sc・rules・standby だけを読んで描画する。書き込みはしない。
   （rules はスコア枠の数、standby は待機画面に使う）
   直前の表示内容をブラウザに控えておき、配信を再起動した直後でもすぐ絵が出るようにしている。 */

import { mountCanvas, renderCanvas, normalize, defaultState } from './parts.js';
import { isConfigured, courtId, watchSub, watchPath, teamResultDisplay } from './db.js';
import { panelRows } from './stats.js';

const court = courtId();
const stage = document.getElementById('stage');
mountCanvas(stage, {}); // コート絵や編集用のつまみは入れない

const CACHE = 'osg-overlay-' + court;
let raw = {}; // Firebase から届いた生の値（pub と sc）

/* スタッツ表示用。いまの試合のポイント記録を追いかけて集計する */
let points = [];
let watching = null; // いま見ている試合ID
let stopPoints = null;

const publishedDisplay = teamResultDisplay(draw);

/* 前回の内容をすぐ描く */
try {
  const cached = localStorage.getItem(CACHE);
  if (cached) raw = JSON.parse(cached) || {};
} catch (e) {
  /* 使えなければ初期値のまま */
}
draw();
/* 文字の幅は書体が読み込まれると変わるので、読み込み後にもう一度描き直す */
if (document.fonts && document.fonts.ready) document.fonts.ready.then(draw);

function draw() {
  const st = Object.keys(raw).length ? normalize(raw, court) : defaultState(court);
  const panel = { on: st.statsPanel.on, opa: st.statsPanel.opa, set: st.statsPanel.set, rows: [] };
  if (panel.on) {
    panel.rows = panelRows(points, { teams: st.pub.teams, rules: st.rules, dbl: st.dbl, set: st.statsPanel.set });
  }
  renderCanvas(stage, publishedDisplay(st.pub), st.sc, st.rules, st.standby, panel, st.guide, st.ending);
  followMatch(st.matchId, st.statsPanel.on);
}

/* スタッツを出すときだけ、その試合のポイントを読む（ふだんは読まない） */
function followMatch(matchId, on) {
  const want = on && matchId ? matchId : null;
  if (want === watching) return;
  if (stopPoints) { stopPoints(); stopPoints = null; }
  watching = want;
  points = [];
  if (!want) return;
  stopPoints = watchPath(`matchPoints/${want}`, v => {
    points = v ? Object.keys(v).sort().map(k => v[k]) : [];
    draw();
  });
}

function onChange(key, val) {
  raw[key] = val;
  draw();
  try {
    localStorage.setItem(CACHE, JSON.stringify({ pub: raw.pub, sc: raw.sc, rules: raw.rules, dbl: raw.dbl, standby: raw.standby, ending: raw.ending, statsPanel: raw.statsPanel, guide: raw.guide, matchId: raw.matchId }));
  } catch (e) {
    /* 控えに失敗しても表示には影響しない */
  }
}

if (isConfigured) {
  watchSub(court, 'pub', v => onChange('pub', v));
  watchSub(court, 'sc', v => onChange('sc', v));
  watchSub(court, 'rules', v => onChange('rules', v));
  watchSub(court, 'dbl', v => onChange('dbl', v)); // ダブルスの集計を操作画面と揃えるために要る
  watchSub(court, 'standby', v => onChange('standby', v));
  watchSub(court, 'ending', v => onChange('ending', v));
  watchSub(court, 'statsPanel', v => onChange('statsPanel', v));
  watchSub(court, 'guide', v => onChange('guide', v));
  watchSub(court, 'matchId', v => onChange('matchId', v));
  /* 操作画面から「読み込み直す」の合図が来たら、自分で読み込み直す。
     PRISM や OBS は一度読んだページを持ち続けるので、
     こちらから入れ替える手立てがないと、新しくしても反映されない。
     最初の1回は、いまの値を覚えるだけで何もしない。 */
  let reloadSeen = null;
  watchSub(court, 'reload', v => {
    const n = Number(v) || 0;
    if (reloadSeen === null) { reloadSeen = n; return; }
    if (n !== reloadSeen) { reloadSeen = n; location.reload(); }
  });
} else {
  console.error('[overlay] js/firebase-config.js に Firebase の接続情報が入っていません');
}
