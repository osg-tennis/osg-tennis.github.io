import { defaultState, addPoint, oth } from "../js/parts.js";
import { analyse, groupGames, winsGameIf, courtSide, panelRows, toCsv, setCount, pointsOfSet, setLabel } from "../js/stats.js";

let fail=0;
const ok=(c,m)=>{ if(!c){console.log("NG:",m);fail++} else console.log("ok:",m) };

/* control.js と同じ手順でポイント記録を作る。
   'a'/'b' … その側が得点、'F' … フォルト（2回続けるとダブルフォールト）
   'E' … サービスエース、'S' … サービスポイント（どちらもサーブ側の得点） */
function run(actions, rules={}) {
  const st = defaultState("A");
  Object.assign(st.rules, rules);
  const recs = [];
  for (let act of actions) {
    let df = false, tag = "";
    if (act === "F") {
      if (!st.sc.fault) { st.sc.fault = true; continue; }
      act = oth(st.sc.srv); df = true;
    }
    if (act === "E" || act === "S") { tag = act === "E" ? "ace" : "svp"; act = st.sc.srv; }
    const before = JSON.parse(JSON.stringify(st.sc));
    if (!addPoint(st, act)) continue;
    st.sc.fault = false;
    const rec = { t: 1000*recs.length, w: act, s: before.srv, sv: before.fault?2:1,
      set: before.done.length, ga: before.g.a, gb: before.g.b, pa: before.p.a, pb: before.p.b };
    if (before.tb) rec.tb = true;
    if (before.mtb) rec.mtb = true;
    if (df) rec.df = true;
    if (tag === "ace") rec.ace = true;
    else if (tag === "svp") rec.svp = true;
    recs.push(rec);
  }
  return { st, recs };
}
const meta = r => ({ teams:{a:"A",b:"B"}, rules:{sets:3,games:6,noAd:false,tb:true,mtb:false, ...r} });

// 1) サーバーが4連取＝キープ
let { recs } = run(["a","a","a","a"]);
let r = analyse(recs, meta());
ok(r.stats.a.hold.games===1 && r.stats.a.hold.held===1, "キープ 1/1");
ok(r.stats.a.bp.faced===0, "ブレークポイントなし");
ok(r.stats.a.serve.total===4 && r.stats.a.serve.firstWon===4, "サーブ4本すべて獲得");
ok(r.stats.a.serve.firstPct===100, "ファーストサーブ確率100%");

// 2) 0-40から相手が取る＝ブレーク（0-40のポイントが1本のブレークポイント）
({ recs } = run(["b","b","b","b"]));
r = analyse(recs, meta());
ok(r.stats.a.hold.games===1 && r.stats.a.hold.held===0, "キープ 0/1");
ok(r.stats.a.bp.faced===1 && r.stats.a.bp.lost===1, "ブレークポイント 1本を失う");
ok(r.stats.b.bp.chances===1 && r.stats.b.bp.converted===1, "ブレーク成功 1/1");
ok(r.stats.a.bp.savePct===0 && r.stats.b.bp.convPct===100, "セーブ率0% / 獲得率100%");

// 3) ブレークポイントをしのぐ（0-40 →デュース→サーバーが取る）
({ recs } = run(["b","b","b","a","a","a","a","a"]));
r = analyse(recs, meta());
ok(r.stats.a.bp.faced===3 && r.stats.a.bp.lost===0, "0-40・15-40・30-40の3本をしのぐ");
ok(r.stats.a.bp.savePct===100, "セーブ率100%");
ok(r.stats.a.hold.held===1, "しのいでキープ");
ok(r.stats.a.key.deuce===1, "デュースを1回通過");

// 4) フォルトとセカンドサーブ
({ recs } = run(["F","a","a","a","a"]));
r = analyse(recs, meta());
ok(r.stats.a.serve.total===4 && r.stats.a.serve.first===3, "4本中3本がファーストサーブ");
ok(r.stats.a.serve.firstPct===75, "ファーストサーブ確率75%");
ok(r.stats.a.serve.secondWon===1 && r.stats.a.serve.secondWonPct===100, "セカンドサーブ獲得率100%");
ok(r.stats.b.ret.secondFaced===1, "リターン側のセカンド本数");

// 5) ダブルフォールト
({ recs } = run(["F","F","a","a","a","a"]));
r = analyse(recs, meta());
ok(r.stats.a.serve.df===1, "ダブルフォールト1本");
ok(recs[0].w==="b" && recs[0].df===true && recs[0].sv===2, "ダブルフォールトは相手の得点として2ndで記録");
ok(r.stats.a.hold.held===1, "そのあとキープ");

// 6) ゲームのまとまりとサーブ交代
({ recs } = run(["a","a","a","a", "b","b","b","b"]));
let games = groupGames(recs);
ok(games.length===2, "2ゲームに分かれる");
ok(games[0].server==="a" && games[1].server==="b", "ゲームごとにサーバーが入れ替わる");
ok(games[0].winner==="a" && games[1].winner==="b", "どちらもキープ");
r = analyse(recs, meta());
ok(r.stats.a.hold.pct===100 && r.stats.b.hold.pct===100, "両者キープ率100%");

// 7) タイブレークはキープの対象外
const long=[]; for(let i=0;i<6;i++){ for(let k=0;k<4;k++) long.push("a"); for(let k=0;k<4;k++) long.push("b"); }
({ recs } = run(long));
r = analyse(recs, meta());
ok(r.stats.a.hold.games===6 && r.stats.b.hold.games===6, "12ゲームぶんのサービスゲーム");
const tbPts=[]; for(let i=0;i<7;i++) tbPts.push("a");
({ recs } = run([...long, ...tbPts]));
games = groupGames(recs);
ok(games[games.length-1].tb===true, "最後のまとまりがタイブレーク");
r = analyse(recs, meta());
ok(r.stats.a.hold.games===6, "タイブレークはキープ率に入らない");
ok(r.stats.a.serve.total+r.stats.b.serve.total===recs.length, "サーブ本数の合計＝総ポイント数");

// 8) 連続ポイント
({ recs } = run(["a","a","a","b","b","b","b"]));
r = analyse(recs, meta());
ok(r.stats.a.streak===3 && r.stats.b.streak===4, "最多連続ポイント");

// 9) ノーアドバンテージ
({ recs } = run(["a","b","a","b","a","b","b"], {noAd:true}));
r = analyse(recs, meta({noAd:true}));
ok(r.stats.a.bp.faced===1 && r.stats.a.bp.lost===1, "ノーアドの40-40はブレークポイント");

// 10) 合計の整合
({ recs } = run(long));
r = analyse(recs, meta());
ok(r.stats.a.won + r.stats.b.won === recs.length, "獲得ポイントの合計が一致");
ok(r.total===recs.length, "総ポイント数が一致");


// 11) コートサイド（デュース＝偶数、アド＝奇数）
ok(courtSide({pa:0,pb:0})==="deuce" && courtSide({pa:1,pb:0})==="ad", "0-0はデュース、15-0はアド");
ok(courtSide({pa:1,pb:1})==="deuce" && courtSide({pa:3,pb:3})==="deuce", "15-15と40-40はデュースサイド");
ok(courtSide({pa:4,pb:3})==="ad", "アドバンテージはアドサイド");

({ recs } = run(["a","a","a","a"]));
r = analyse(recs, meta());
ok(r.stats.a.side.deuce.served===2 && r.stats.a.side.ad.served===2, "4ポイントでデュース2本・アド2本");
ok(r.stats.a.side.deuce.servePct===100 && r.stats.a.side.ad.servePct===100, "両サイドとも獲得率100%");
ok(r.stats.b.side.deuce.ret===2 && r.stats.b.side.ad.retPct===0, "リターン側もサイド別に数える");

// タイブレークも1ポイントごとに入れ替わる
({ recs } = run([...long, ...tbPts]));
const tb = recs.filter(p=>p.tb);
ok(tb.length>0 && courtSide(tb[0])==="deuce" && courtSide(tb[1])==="ad", "タイブレークもサイドが交互");

// サイド別の合計が総ポイント数と一致
({ recs } = run(long));
r = analyse(recs, meta());
const sum = ["a","b"].reduce((t,s)=>t+r.stats[s].side.deuce.served+r.stats[s].side.ad.served,0);
ok(sum===recs.length, "サイド別サーブ本数の合計が総ポイント数と一致");


// 12) ゲーム途中でサーブ交代を押して直した場合は、多かったほうをサーバーとみなす
//     （実際の記録で、1ゲーム目だけ両チームにまたがっていた）
const mixed = [
  { w:'a', s:'a', sv:1, set:0, ga:0, gb:0, pa:0, pb:0 },
  { w:'b', s:'a', sv:1, set:0, ga:0, gb:0, pa:1, pb:0 },
  { w:'b', s:'b', sv:1, set:0, ga:0, gb:0, pa:1, pb:1 },
  { w:'b', s:'b', sv:1, set:0, ga:0, gb:0, pa:1, pb:2 },
  { w:'b', s:'b', sv:1, set:0, ga:0, gb:0, pa:1, pb:3 },
].map((p,i)=>({t:i*1000, ...p}));
let gs = groupGames(mixed);
ok(gs.length===1 && gs[0].server==="b", "多かったほうをサーバーとする");
r = analyse(mixed, meta());
ok(r.stats.b.hold.games===1 && r.stats.a.hold.games===0, "サービスゲームは修正後の側に数える");

// 同数なら、あとから直したほう（最後のポイント）を採る
const tie = [
  { w:'a', s:'a', sv:1, set:0, ga:0, gb:0, pa:0, pb:0 },
  { w:'a', s:'b', sv:1, set:0, ga:0, gb:0, pa:1, pb:0 },
].map((p,i)=>({t:i*1000, ...p}));
ok(groupGames(tie)[0].server==="b", "同数なら最後のポイントのサーバー");

// 交互にサーブしていれば 10ゲームで 5/5 になる
const alt=[]; for(let i=0;i<10;i++){ const s=i%2?'b':'a'; for(let k=0;k<4;k++) alt.push(s); }
({ recs } = run(alt));
r = analyse(recs, meta());
ok(r.stats.a.hold.games===5 && r.stats.b.hold.games===5, "10ゲームなら5回ずつ");

/* ---------- 配信画面に出すスタッツの表 ---------- */
/* 得点がまだ1つも無くても行を返すこと。
   返さないと「スタッツを出す」を押しても画面に何も出ず、壊れたように見える。 */
/* 行の並び順が変わっても壊れないよう、項目名で引く */
const cell = (rows, label) => rows.find(r => r[0] === label);
{
  const rows = panelRows([], meta());
  ok(rows.length===8, "ポイント0件でも8行返す");
  ok(rows.every(r=>r.length===3), "どの行も［項目, A, B］の3つ");
  ok(cell(rows,"1stサーブ確率")[1]==="–", "0件のときの割合は – になる");
  ok(cell(rows,"獲得ポイント")[1]==="0", "0件のときの獲得ポイントは 0");
  ok(cell(rows,"ダブルフォルト")[1]==="0", "0件のときのダブルフォルトは 0");
}
{
  const { recs } = run(["a","a","a","a","b","b","b","b"]);
  const rows = panelRows(recs, meta());
  ok(rows.length===8, "記録があっても8行");
  ok(cell(rows,"獲得ポイント")[1]==="4" && cell(rows,"獲得ポイント")[2]==="4", "獲得ポイントを数える");
  ok(panelRows(null, meta()).length===8, "null を渡しても落ちない");
  ok(!rows.some(r=>r[0].includes("機会")), "「ブレーク成功 / 機会」はもう使わない");
  ok(!!cell(rows,"ブレークポイント"), "ブレークポイントの行がある");
}
{
  /* 足した2項目。A は4本すべてキープ、B はダブルフォールト1本で落とす */
  const { recs } = run(["a","a","a","a","F","F","b","b","b"]);
  const rows = panelRows(recs, meta());
  const r = analyse(recs, meta());
  ok(r.stats.b.serve.df===1, "ダブルフォルトを1本数える");
  ok(cell(rows,"ダブルフォルト")[1]==="0" && cell(rows,"ダブルフォルト")[2]==="1", "表にダブルフォルトが出る");
  ok(cell(rows,"サーブ時の得点率")[1]==="100%", "A はサーブ時に全部取っている");
  /* B のサーブは4本（ダブルフォルトで1本落とし、3本取る）＝75% */
  ok(cell(rows,"サーブ時の得点率")[2]==="75%", "B のサーブ時の得点率は75%");
}

/* ---------- サービスエースとサービスポイント ---------- */
{
  /* A のサーブゲーム。エース2本、サービスポイント1本、ふつうに1本 */
  const { recs } = run(["E","S","E","a"]);
  const r = analyse(recs, meta({svRec:true}));
  ok(r.stats.a.serve.ace===2, "エースを2本数える");
  ok(r.stats.a.serve.svp===1, "サービスポイントを1本数える");
  ok(r.stats.b.serve.ace===0 && r.stats.b.serve.svp===0, "相手側は0のまま");
  ok(r.stats.a.won===4, "4本ともサーブ側の得点になる");
  ok(r.stats.a.serve.firstWon===4, "サーブの獲得数にも入る");
  ok(r.stats.a.hold.held===1, "キープとして数える");
}
{
  /* 記録していない試合でも落ちず、0のまま */
  const { recs } = run(["a","a","a","a"]);
  const r = analyse(recs, meta());
  ok(r.stats.a.serve.ace===0 && r.stats.a.serve.svp===0, "記録していなければ0");
}
{
  /* セカンドサーブのエースも数える */
  const { recs } = run(["F","E"]);
  const r = analyse(recs, meta({svRec:true}));
  ok(r.stats.a.serve.ace===1, "2ndのエースも数える");
  ok(recs[0].sv===2, "その記録は2ndとして残る");
}
{
  /* 切替が入のときだけ、配信の表に2行増える */
  const { recs } = run(["E","S"]);
  ok(panelRows(recs, meta({svRec:true})).length===10, "記録するときは10行");
  ok(panelRows(recs, meta()).length===8, "記録しないときは8行のまま");
  const rows = panelRows(recs, meta({svRec:true}));
  ok(cell(rows,"サービスエース")[1]==="1", "エースの行が入る");
  ok(cell(rows,"サービスポイント")[1]==="1", "サービスポイントの行が入る");
}
{
  /* CSV にも残る */
  const { recs } = run(["E","S","a"]);
  const lines = toCsv(recs, meta({svRec:true})).split(/\r?\n/);
  ok(lines[0].includes("サーブで決着"), "CSV に列が増える");
  ok(lines[1].includes("エース"), "1本目はエース");
  ok(lines[2].includes("サービスポイント"), "2本目はサービスポイント");
  ok(lines[3].split(",")[9]==="", "ふつうの得点は空欄");
}

/* ---------- セットごとに見る ---------- */
{
  /* 1セット6ゲームで、第1セットは b が 6-0、第2セットは a が先に4ポイント取る */
  const acts = [];
  for (let g = 0; g < 6; g++) for (let i = 0; i < 4; i++) acts.push("b"); // 第1セットを b が取る
  acts.push("a","a","a","a");                                            // 第2セットの最初のゲーム
  const { recs } = run(acts, { sets: 3, games: 6 });

  ok(setCount(recs) === 2, "2セット分の記録があると数えられる");
  ok(setCount([]) === 0, "記録が無ければ0セット");
  ok(pointsOfSet(recs, 0).length === 24, "第1セットは24ポイント");
  ok(pointsOfSet(recs, 1).length === 4, "第2セットは4ポイント");
  ok(pointsOfSet(recs, -1).length === recs.length, "-1 なら全部");
  ok(pointsOfSet(recs, null).length === recs.length, "null でも全部");
  ok(setLabel(-1) === "全体" && setLabel(1) === "第2セット", "セットの名前");

  const all = analyse(recs, meta());
  const s1 = analyse(pointsOfSet(recs, 0), meta());
  const s2 = analyse(pointsOfSet(recs, 1), meta());
  ok(all.stats.a.won === 4 && all.stats.b.won === 24, "全体の獲得ポイント");
  ok(s1.stats.a.won === 0 && s1.stats.b.won === 24, "第1セットは b が全部取っている");
  ok(s2.stats.a.won === 4 && s2.stats.b.won === 0, "第2セットは a が全部取っている");
  ok(s1.games.length === 6, "第1セットは6ゲーム");

  /* 配信の表もセットで絞れる */
  const rAll = panelRows(recs, meta());
  const r2 = panelRows(recs, { ...meta(), set: 1 });
  const cellOf = (rows, label) => rows.find(x => x[0] === label);
  ok(cellOf(rAll, "獲得ポイント")[1] === "4", "全体では a は4ポイント");
  ok(cellOf(r2, "獲得ポイント")[1] === "4" && cellOf(r2, "獲得ポイント")[2] === "0", "第2セットだけなら 4-0");
  ok(cellOf(panelRows(recs, { ...meta(), set: 0 }), "獲得ポイント")[1] === "0", "第1セットだけなら a は0");
  ok(panelRows(recs, { ...meta(), set: -1 }).length === rAll.length, "-1 は全体と同じ行数");
  ok(panelRows([], { ...meta(), set: 0 }).length === 8, "記録が無くても行は返す");
}

{
  const point = { s:'a', w:'b', ue:true, sv:1, set:0, ga:0, gb:0, pa:0, pb:0, t:0 };
  const r = analyse([point], meta({ueRec:true}));
  ok(r.stats.a.ue === 1 && r.stats.b.won === 1, 'エラーは失点側、ポイントは相手側に記録');
  ok(panelRows([point], meta({ueRec:false})).some(row => row[0] === 'アンフォースドエラー'), '途中で記録を切っても既存のエラーを表示');
  const normal = { ...point, ue:false, set:1 };
  const row = (points, rules, set) => panelRows(points, { ...meta(rules), set }).find(([name]) => name === 'アンフォースドエラー');
  ok(!row([normal], {ueRec:false}), '記録を使っていない試合は項目が出ない');
  ok(row([normal], {ueRec:true})?.slice(1).join('-') === '0-0', '記録ありでエラーが無い場合も0を表示する');
  ok(row([point,normal], {ueRec:false}, 1)?.slice(1).join('-') === '0-0', 'エラーが別セットでも行を表示する');
  ok(row([{ ...normal,ueRecorded:true }], {ueRec:false})?.slice(1).join('-') === '0-0', '記録をオフにした後も0を表示する');

}

console.log(fail?`\n${fail} 件 失敗`:"\nすべて成功");
process.exit(fail?1:0);
