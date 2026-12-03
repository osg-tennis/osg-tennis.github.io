/* 試合予定（対戦カードと、その中の種目）の整形と CSV の読み書き。

   Firebase には触らないので、node でそのままテストできる（tests/plans-test.mjs）。

   持ち方
     fixtures/{カードID} = {
       date, name, teams:{a,b}, results, order,
       matches: { 種目ID: { code, lbl, pA, pB, dbl, rules, order } }
     }

   「対戦カード」＝ 12/7 OSG vs トヨタ自動車 のような1日の団体戦。
   その下に S1・S2・D … という「種目」がぶら下がる。
   大会名と団体戦の結果はカード共通なので、1度入れれば全種目で使える。 */

import { parseCsv } from './roster.js';

export const CSV_HEAD = [
  '日付', '大会名', 'チームA', 'チームB', '種目', '表示名', '選手A', '選手B', 'セット数', 'ゲーム数', 'ノーアド',
];

/* 種目コードから既定の表示名を決める */
const LBL = {
  S1: 'SINGLES 1', S2: 'SINGLES 2', S3: 'SINGLES 3', S: 'SINGLES',
  D1: 'DOUBLES 1', D2: 'DOUBLES 2', D: 'DOUBLES',
};
export function defaultLabel(code) {
  const c = String(code || '').trim().toUpperCase();
  return LBL[c] || c;
}

/* ダブルスの種目かどうか */
export const isDoubles = code => /^D/i.test(String(code || '').trim());

const by = (a, b) => (a.order - b.order);

export function blankRules() {
  return { sets: 1, games: 6, noAd: true, tb: true, mtb: false, svRec: false };
}

function fixRules(r) {
  const src = r && typeof r === 'object' ? r : {};
  const sets = [1, 3, 5].includes(Number(src.sets)) ? Number(src.sets) : 1;
  return {
    sets,
    games: Number(src.games) === 8 ? 8 : 6,
    noAd: src.noAd === undefined ? true : !!src.noAd,
    tb: src.tb === undefined ? true : !!src.tb,
    mtb: !!src.mtb,
    svRec: !!src.svRec, ueRec: !!src.ueRec,
  };
}

function fixDbl(d) {
  const src = d && typeof d === 'object' ? d : {};
  const n = src.names && typeof src.names === 'object' ? src.names : {};
  const s = v => String(v == null ? '' : v).trim();
  return { on: !!src.on, names: { a1: s(n.a1), a2: s(n.a2), b1: s(n.b1), b2: s(n.b2) } };
}

/* Firebase の生データ → 画面で使う配列 */
export function fixtureList(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const s = v => String(v == null ? '' : v).trim();
  return Object.entries(src)
    .map(([id, f]) => ({
      id,
      date: s(f && f.date),
      name: s(f && f.name),
      results: String((f && f.results) || ''),
      order: Number((f && f.order) || 0),
      teams: { a: s(f && f.teams && f.teams.a), b: s(f && f.teams && f.teams.b) },
      matches: Object.entries((f && f.matches) || {})
         .map(([mid, m]) => {
          const dbl = fixDbl(m && m.dbl);
          const pair = side => {
            const original = s(m && m['p' + side.toUpperCase()]);
            if (!isDoubles(m && m.code)) return original;
            if (!(dbl.names[side+'1'] || dbl.names[side+'2'])) {
              const names = original.split('・');
              dbl.names[side+'1'] = names[0] || '';
              dbl.names[side+'2'] = names[1] || '';
            }
            return [dbl.names[side+'1'],dbl.names[side+'2']].filter(Boolean).join('・');
          };
          return {
          id: mid,
          code: s(m && m.code).toUpperCase(),
          lbl: s(m && m.lbl) || defaultLabel(m && m.code),
          pA: pair('a'),
          pB: pair('b'),
          dbl,
          rules: fixRules(m && m.rules),
          order: Number((m && m.order) || 0),
          };
        })
        .filter(m => m.code)
        .sort(by),
    }))
    .filter(f => f.teams.a || f.teams.b)
    .sort((x, y) => (x.order - y.order) || String(x.date).localeCompare(String(y.date)));
}

/* 「12/7 OSG vs トヨタ自動車」。日付が無ければチーム名だけ */
export function fixtureLabel(f) {
  if (!f) return '';
  const d = shortDate(f.date);
  const vs = [f.teams.a, f.teams.b].filter(Boolean).join(' vs ');
  return [d, vs].filter(Boolean).join(' ');
}

/* 2026-12-07 → 12/7。読めない形ならそのまま返す */
export function shortDate(v) {
  const s = String(v == null ? '' : v).trim();
  const m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  return m ? `${Number(m[2])}/${Number(m[3])}` : s;
}

/* 「S1 山口 雄矢 / 矢ノ川 歩」 */
export function matchLabel(m) {
  if (!m) return '';
  const who = [m.pA, m.pB].filter(Boolean).join(' / ');
  return [m.code, who].filter(Boolean).join('  ');
}

/* 予定 → 操作画面の下書きに入れる内容。
   base には今の draft を渡す。位置や大きさなど、予定が持たない項目はそのまま残す。 */
export function planToDraft(fixture, match, court, base) {
  const draft = JSON.parse(JSON.stringify(base || {}));
  draft.teams = { ...(draft.teams || {}), a: fixture.teams.a, b: fixture.teams.b };
  draft.m = {
    ...(draft.m || {}),
    code: match.code,
    lbl: match.lbl || defaultLabel(match.code),
    pA: isDoubles(match.code) ? ([match.dbl?.names?.a1,match.dbl?.names?.a2].filter(Boolean).join('・') || match.pA) : match.pA,
    pB: isDoubles(match.code) ? ([match.dbl?.names?.b1,match.dbl?.names?.b2].filter(Boolean).join('・') || match.pB) : match.pB,
    override: '', // 予定を読んだら、手書きの上書き文は外す
  };
  draft.results = fixture.results || '';
  if (fixture.name) draft.free = `${fixture.name} ｜ コート${court}`;
  const dbl = fixDbl(match.dbl);
  dbl.on = isDoubles(match.code);
  if (dbl.on) for (const side of ['a','b']) {
    const names = (draft.m['p' + side.toUpperCase()] || '').split('・');
    if (!dbl.names[side+'1']) dbl.names[side+'1'] = names[0] || '';
    if (!dbl.names[side+'2']) dbl.names[side+'2'] = names[1] || '';
  }
  return {
    draft,
    rules: { ...match.rules },
    dbl,
  };
}

/* ---------- CSV ---------- */

function isHeaderRow(r) {
  const a = String(r[0] || '').trim();
  return a === '日付' || a.toLowerCase() === 'date';
}

const yn = v => {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  if (!s) return null;
  return ['1', 'はい', 'o', '○', 'yes', 'true', 'y'].includes(s);
};

/* CSV → [{ date, name, teams, matches:[...] }] と、読めなかった行の説明。
   同じ「日付＋チームA＋チームB」の行は1つの対戦カードにまとめる。 */
export function fixturesFromCsv(text) {
  const rows = parseCsv(text);
  const out = [];
  const found = new Map();
  const errors = [];
  rows.forEach((r, i) => {
    if (i === 0 && isHeaderRow(r)) return;
    const line = i + 1;
    const g = n => String(r[n] || '').trim();
    const date = g(0), name = g(1), ta = g(2), tb = g(3), code = g(4).toUpperCase();
    if (!ta && !tb) { errors.push(`${line}行目：チーム名が両方とも空です`); return; }
    if (!code) { errors.push(`${line}行目：種目（S1 や D）が空です`); return; }
    const key = `${date}\u0000${ta}\u0000${tb}`;
    let f = found.get(key);
    if (!f) {
      f = { date, name, teams: { a: ta, b: tb }, results: '', matches: [] };
      found.set(key, f);
      out.push(f);
    }
    if (name && !f.name) f.name = name;
    if (f.matches.some(m => m.code === code)) { errors.push(`${line}行目：${ta} vs ${tb} に ${code} が2回出てきます`); return; }
    const noAd = yn(g(10));
    f.matches.push({
      code,
      lbl: g(5) || defaultLabel(code),
      pA: g(6),
      pB: g(7),
      dbl: fixDbl(null),
      rules: fixRules({
        sets: g(8) || 1,
        games: g(9) || 6,
        noAd: noAd === null ? true : noAd,
      }),
    });
  });
  if (!out.length) errors.push('取り込める行がありませんでした。見本CSVと同じ形になっているか確認してください。');
  return { fixtures: out, errors };
}

const q = v => {
  const s = String(v == null ? '' : v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

export function csvFromFixtures(list) {
  const out = [CSV_HEAD.join(',')];
  for (const f of list || []) {
    for (const m of f.matches || []) {
      out.push([
        q(f.date), q(f.name), q(f.teams.a), q(f.teams.b),
        q(m.code), q(m.lbl), q(m.pA), q(m.pB),
        m.rules.sets, m.rules.games, m.rules.noAd ? 1 : 0,
      ].join(','));
    }
  }
  return '﻿' + out.join('\r\n') + '\r\n';
}

export const SAMPLE_CSV = csvFromFixtures([
  {
    date: '2026-12-07', name: '第41回 テニス日本リーグ', teams: { a: 'OSG', b: 'トヨタ自動車' },
    matches: [
      { code: 'S1', lbl: 'SINGLES 1', pA: '山口 雄矢', pB: '矢ノ川 歩', rules: fixRules({ sets: 1, games: 6, noAd: true }) },
      { code: 'S2', lbl: 'SINGLES 2', pA: '大矢 祥生', pB: '天野 謙吾', rules: fixRules({ sets: 1, games: 6, noAd: true }) },
      { code: 'D', lbl: 'DOUBLES', pA: '江坂・島', pB: '渡辺・河村', rules: fixRules({ sets: 1, games: 6, noAd: true }) },
    ],
  },
  {
    date: '2026-12-14', name: '第41回 テニス日本リーグ', teams: { a: 'OSG', b: '明治安田生命' },
    matches: [
      { code: 'S1', lbl: 'SINGLES 1', pA: '山口 雄矢', pB: '高橋 四郎', rules: fixRules({ sets: 1, games: 6, noAd: true }) },
    ],
  },
]);

/* 取り込んだ内容を、いまの予定と合わせる。
   'add'     … 同じ日付・同じ対戦のカードには種目を足す（同じ種目は上書きしない）
   'replace' … いまの予定を捨てて、CSV の内容だけにする */
export function buildFixtures(current, imported, mode, newId) {
  const base = mode === 'replace'
    ? []
    : (current || []).map(f => ({ ...f, teams: { ...f.teams }, matches: (f.matches || []).map(m => ({ ...m })) }));
  const key = f => `${f.date}\u0000${f.teams.a}\u0000${f.teams.b}`;
  const byKey = new Map(base.map(f => [key(f), f]));
  const sum = { newFixtures: 0, newMatches: 0, existingMatches: 0 };

  for (const it of imported || []) {
    let f = byKey.get(key(it));
    if (!f) {
      f = { id: newId(), date: it.date, name: it.name, results: '', order: base.length, teams: { ...it.teams }, matches: [] };
      base.push(f);
      byKey.set(key(it), f);
      sum.newFixtures++;
    }
    if (it.name) f.name = it.name;
    for (const m of it.matches || []) {
      const ex = f.matches.find(x => x.code === m.code);
      if (ex) { sum.existingMatches++; continue; }
      f.matches.push({ id: newId(), ...m, order: f.matches.length });
      sum.newMatches++;
    }
  }

  const data = {};
  base.forEach((f, i) => {
    const matches = {};
    f.matches.forEach((m, j) => {
      matches[m.id] = {
        code: m.code, lbl: m.lbl || defaultLabel(m.code), pA: m.pA || '', pB: m.pB || '',
        dbl: fixDbl(m.dbl), rules: fixRules(m.rules), order: j,
      };
    });
    data[f.id] = {
      date: f.date || '', name: f.name || '', results: f.results || '',
      teams: { a: f.teams.a || '', b: f.teams.b || '' }, order: i, matches,
    };
  });
  return { data, sum };
}
