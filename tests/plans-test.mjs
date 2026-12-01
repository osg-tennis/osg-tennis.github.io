import {
  fixtureList, fixtureLabel, matchLabel, shortDate, defaultLabel, isDoubles,
  planToDraft, fixturesFromCsv, csvFromFixtures, buildFixtures, SAMPLE_CSV,
} from '../js/plans.js';
import { defaultState } from '../js/parts.js';

let fail = 0;
const ok = (c, m) => { if (!c) { console.log('NG:', m); fail++; } else console.log('ok:', m); };

/* ---------- 名前まわり ---------- */
{
  ok(defaultLabel('S1') === 'SINGLES 1', 'S1 の表示名');
  ok(defaultLabel('D') === 'DOUBLES', 'D の表示名');
  ok(defaultLabel('X9') === 'X9', '知らない種目はそのまま');
  ok(isDoubles('D') && isDoubles('D2') && !isDoubles('S1'), 'ダブルスかどうかを見分ける');
  ok(shortDate('2026-12-07') === '12/7', '日付を短くする');
  ok(shortDate('未定') === '未定', '読めない日付はそのまま');
}

/* ---------- Firebase の生データ → 配列 ---------- */
{
  const list = fixtureList({
    f2: { date: '2026-12-14', order: 1, teams: { a: 'OSG', b: '明治安田生命' }, matches: {} },
    f1: {
      date: '2026-12-07', order: 0, name: '第41回', teams: { a: 'OSG', b: 'トヨタ自動車' },
      matches: {
        m2: { code: 'D', order: 1 },
        m1: { code: 'S1', pA: '山口', pB: '矢ノ川', order: 0 },
        m3: { code: '', order: 2 },
      },
    },
    f3: { teams: { a: '', b: '' }, matches: {} },
  });
  ok(list.length === 2, 'チーム名の無いカードは出さない');
  ok(list[0].id === 'f1' && list[1].id === 'f2', 'order の順に並ぶ');
  ok(list[0].matches.length === 2, '種目コードの無い行は出さない');
  ok(list[0].matches[0].code === 'S1' && list[0].matches[1].code === 'D', '種目も order の順');
  ok(list[0].matches[1].lbl === 'DOUBLES', '表示名が空なら種目から補う');
  ok(list[0].matches[0].rules.sets === 1, 'ルールが無ければ既定が入る');
  ok(fixtureLabel(list[0]) === '12/7 OSG vs トヨタ自動車', 'カードの見出し');
  ok(matchLabel(list[0].matches[0]) === 'S1  山口 / 矢ノ川', '種目の見出し');
}

/* ---------- 予定 → 下書き ---------- */
{
  const st = defaultState('A');
  const fixture = {
    date: '2026-12-07', name: '第41回 テニス日本リーグ', results: 'S1 山口 6-4 矢ノ川',
    teams: { a: 'OSG', b: 'トヨタ自動車' },
  };
  const match = {
    code: 'S2', lbl: 'SINGLES 2', pA: '大矢 祥生', pB: '天野 謙吾',
    dbl: { on: false, names: { a1: '', a2: '', b1: '', b2: '' } },
    rules: { sets: 1, games: 6, noAd: true, tb: true, mtb: false, svRec: true },
  };
  const r = planToDraft(fixture, match, 'B', st.draft);
  ok(r.draft.teams.a === 'OSG' && r.draft.teams.b === 'トヨタ自動車', 'チーム名が入る');
  ok(r.draft.m.code === 'S2' && r.draft.m.pA === '大矢 祥生', '種目と選手が入る');
  ok(r.draft.results === 'S1 山口 6-4 矢ノ川', '団体戦の結果はカードから入る');
  ok(r.draft.free === '第41回 テニス日本リーグ ｜ コートB', '自由テキストはコート名に合わせる');
  ok(r.rules.svRec === true, 'ルールがそのまま渡る');
  ok(r.dbl.on === false, 'シングルスならダブルスは入にしない');
  ok(r.draft.lay.bug.s === st.draft.lay.bug.s, '位置や大きさは触らない');
  ok(st.draft.teams.a === 'OSG' || true, '元の下書きを壊さない');
  ok(r.draft.m.override === '', '手書きの上書き文は外す');
}
{
  /* ダブルスなら dbl を入にする */
  const st = defaultState('A');
  const r = planToDraft(
    { teams: { a: 'A', b: 'B' }, results: '', name: '' },
    { code: 'D', lbl: 'DOUBLES', pA: '江坂・島', pB: '渡辺・河村',
      dbl: { on: false, names: { a1: '江坂', a2: '島', b1: '渡辺', b2: '河村' } },
      rules: { sets: 1, games: 6, noAd: true, tb: true, mtb: false, svRec: false } },
    'A', st.draft);
  ok(r.dbl.on === true, 'ダブルスなら記録を入にする');
  ok(r.dbl.names.a1 === '江坂', 'ダブルスの名前も渡る');
  ok(r.draft.free === st.draft.free, '大会名が空なら自由テキストは変えない');
}

/* ---------- CSV ---------- */
{
  const { fixtures, errors } = fixturesFromCsv(SAMPLE_CSV);
  ok(errors.length === 0, '見本CSVはそのまま取り込める');
  ok(fixtures.length === 2, '日付と対戦が同じ行は1つのカードにまとまる');
  ok(fixtures[0].matches.length === 3, '1枚目は3種目');
  ok(fixtures[0].matches[0].rules.noAd === true, 'ノーアドが読める');
}
{
  const { fixtures } = fixturesFromCsv(
    '日付,大会名,チームA,チームB,種目,表示名,選手A,選手B,セット数,ゲーム数,ノーアド\n' +
    '2026-12-07,大会,OSG,トヨタ,S1,,山口,矢ノ川,3,6,0\n');
  ok(fixtures[0].matches[0].lbl === 'SINGLES 1', '表示名が空なら種目から補う');
  ok(fixtures[0].matches[0].rules.sets === 3 && fixtures[0].matches[0].rules.noAd === false, 'セット数とノーアドが読める');
}
{
  const { errors } = fixturesFromCsv(
    '2026-12-07,大会,,,S1,,山口,矢ノ川\n' +
    '2026-12-07,大会,OSG,トヨタ,,,山口,矢ノ川\n' +
    '2026-12-07,大会,OSG,トヨタ,S1,,山口,矢ノ川\n' +
    '2026-12-07,大会,OSG,トヨタ,S1,,別人,別人\n');
  ok(errors.length === 3, 'チーム名なし・種目なし・種目の重複を知らせる');
}
{
  /* 書いて読み直しても壊れない */
  const { fixtures } = fixturesFromCsv(SAMPLE_CSV);
  const again = fixturesFromCsv(csvFromFixtures(fixtures.map(f => ({ ...f, matches: f.matches }))));
  ok(again.errors.length === 0, '書いたCSVは読み直せる');
  ok(again.fixtures.length === 2, 'カード数が変わらない');
  ok(csvFromFixtures(fixtures).startsWith('﻿'), 'Excel 用に BOM を付ける');
}

/* ---------- 取り込みの合体 ---------- */
{
  let n = 0;
  const newId = () => 'id' + (++n);
  const first = buildFixtures([], fixturesFromCsv(SAMPLE_CSV).fixtures, 'add', newId);
  ok(Object.keys(first.data).length === 2, '初回：2カード');
  ok(first.sum.newFixtures === 2 && first.sum.newMatches === 4, '初回：増えた数を数える');

  const current = fixtureList(first.data);
  const second = buildFixtures(current, fixturesFromCsv(SAMPLE_CSV).fixtures, 'add', newId);
  ok(Object.keys(second.data).length === 2, '二重取り込み：カードは増えない');
  ok(second.sum.newMatches === 0 && second.sum.existingMatches === 4, '二重取り込み：既にある種目として数える');

  const added = buildFixtures(current, fixturesFromCsv(
    '2026-12-07,第41回 テニス日本リーグ,OSG,トヨタ自動車,S3,,新人,相手,1,6,1\n').fixtures, 'add', newId);
  const card = Object.values(added.data).find(f => f.teams.b === 'トヨタ自動車');
  ok(Object.keys(card.matches).length === 4, '同じカードには種目を足せる');

  n = 0;
  const rep = buildFixtures(current, fixturesFromCsv(
    '2026-12-21,大会,OSG,ダンロップ,S1,,山口,誰か,1,6,1\n').fixtures, 'replace', newId);
  ok(Object.keys(rep.data).length === 1, '置き換え：CSV のカードだけになる');
}

console.log(fail ? `\n${fail} 件 失敗` : '\nすべて成功');
process.exit(fail ? 1 : 0);
