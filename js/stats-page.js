/* 合言葉は分析画面だけに使用する。試合記録は公開読み取りのまま。 */
import { isConfigured, listMatches, readPoints, readMatchMeta } from './db.js';
import { renderSheet } from './stats-sheet.js';
import { analyse } from './stats.js';

const $ = id => document.getElementById(id);
const detail = $('detail');
const params = new URLSearchParams(location.search);
const esc = value => String(value ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const url = (key, value) => '?' + new URLSearchParams({ [key]: value });
const message = text => '<section class="card"><p class="empty">' + esc(text) + '</p></section>';
const date = m => m.startedAt ? new Date(m.startedAt).toLocaleDateString('ja-JP') : '';
const team = (m, side) => m.teams?.[side] || side.toUpperCase();

function participants(m) {
  const people = [];
  for (const side of ['a', 'b']) {
    const doubles = m.dbl?.on || /^D/i.test(m.code || '');
    const legacy = String(m.players?.[side] || '').split('・');
    const names = doubles ? [0,1].map(i => m.dbl?.names?.[side + (i+1)] || (legacy.length === 2 ? legacy[i] : '')) : [m.players?.[side]];
    names.forEach((raw, index) => {
      const name = String(raw || '').trim();
      if (name) people.push({ name, side, index, doubles, key: JSON.stringify([team(m, side), name]) });
    });
  }
  return people;
}

function matchRow(m, result = '') {
  const who = team(m, 'a') + ' vs ' + team(m, 'b');
  const players = ['a', 'b'].map(side => m.players?.[side] || participants(m).filter(p => p.side === side).map(p => p.name).join('・')).filter(Boolean);
  return `<a class="mitem" href="${esc(url('match', m.id))}"><small>${esc([date(m), m.code, m.courtName].filter(Boolean).join('　'))}</small>
    <b>${esc(who)}</b><span>${esc(players.join(' / '))}</span>
    <small>${esc([result, m.score || (m.endedAt ? '記録終了' : '記録中')].filter(Boolean).join('　'))}</small></a>`;
}

async function showProfile(matches, key) {
  const entries = matches.flatMap(m => participants(m).filter(p => p.key === key).slice(0, 1).map(p => ({ m, p })));
  if (!entries.length) { detail.innerHTML = message('この選手の記録はありません。'); return; }
  const { m, p } = entries[0];
  const wins = entries.filter(({ m, p }) => m.winner === p.side).length;
  const finished = entries.filter(({ m }) => ['a','b'].includes(m.winner)).length;
  const rows = entries.map(({ m, p }) => matchRow(m, !['a','b'].includes(m.winner) ? '勝敗未確定' : m.winner === p.side ? '勝利' : '敗戦'));
  detail.innerHTML = `<section class="card"><small>${esc(team(m, p.side))}</small><h2>${esc(p.name)}</h2>
    <p>通算 <strong>${wins}勝 ${finished - wins}敗</strong>　勝敗未確定 ${entries.length - finished}試合</p>
    <h3>試合ごとの平均</h3><div id="averages">ポイント記録を集計中…</div></section>
    <section class="card"><h2>出場試合</h2><div class="mlist">${rows.join('')}</div></section>`;
  const metrics = ['1stサーブ確率', 'サーブ時の得点率', 'リターン時の得点率'].map(label => ({ label, sum: 0, count: 0 }));
  let failed = 0;
  for (let i = 0; i < entries.length; i += 6) {
    await Promise.all(entries.slice(i, i + 6).map(async ({ m, p }) => {
      try {
        const a = analyse(await readPoints(m.id), m);
        const v = p.doubles ? a.players?.[p.side][p.index] : a.stats[p.side];
        if (!v) return;
        const r = v.ret, s = v.serve;
        const totals = [[s.first, s.total], [s.firstWon + s.secondWon, s.total],
          p.doubles ? [r.won, r.faced] : [r.firstWon + r.secondWon, r.firstFaced + r.secondFaced]];
        totals.forEach(([n, d], j) => { if (d) { metrics[j].sum += 100*n/d; metrics[j].count++; } });
      } catch { failed++; }
    }));
  }
  $('averages').innerHTML = metrics.map(({ label, sum, count }) => {
    const percent = count ? Math.round(sum / count) : 0;
    return `<div class="metric"><span>${label}</span><strong>${count ? percent + '%' : '—'}</strong>
      <progress aria-label="${label}" max="100" value="${percent}"></progress><small>対象 ${count}試合</small></div>`;
  }).join('') + (failed ? `<p>${failed}試合の記録を読み込めませんでした。再読み込みで再試行できます。</p>` : '');
}

async function openPage() {
  $('gate').hidden = true;
  $('app').hidden = false;
  detail.innerHTML = message('読み込み中…');
  try {
    if (!isConfigured) throw new Error('Firebase の接続情報がありません。');
    const id = params.get('match');
    if (id) {
      const [meta, points] = await Promise.all([readMatchMeta(id), readPoints(id)]);
      if (!points.length) { detail.innerHTML = message('この試合にはポイントの記録がありません。'); return; }
      renderSheet(detail, points, meta || { id }, { shareUrl: location.href, onPick: () => location.assign('stats.html') });
      return;
    }
    const matches = await listMatches(null);
    if (params.has('player')) { await showProfile(matches, params.get('player')); return; }
    const byPlayer = params.get('view') === 'players';
    let rows;
    if (byPlayer) {
      const people = new Map();
      for (const m of matches) for (const p of participants(m)) people.set(p.key, { ...p, team: team(m, p.side) });
      rows = [...people.values()].sort((a,b) => a.team.localeCompare(b.team,'ja') || a.name.localeCompare(b.name,'ja')).map(p =>
        `<a class="mitem" href="${esc(url('player', p.key))}"><small>${esc(p.team)}</small><b>${esc(p.name)}</b></a>`);
    } else rows = matches.map(m => matchRow(m));
    detail.innerHTML = `<section class="card"><h2>${byPlayer ? '選手一覧' : '試合一覧'}</h2><div class="mlist">${rows.join('') || '<p>まだ記録がありません。</p>'}</div></section>`;
  } catch (err) {
    detail.innerHTML = message('記録を読み込めませんでした。' + (err.message || err));
  }
}

$('loginForm').addEventListener('submit', event => {
  event.preventDefault();
  if ($('pass').value !== '0227') {
    $('loginErr').textContent = '合言葉を確認してください。';
    $('pass').select();
    return;
  }
  try { sessionStorage.setItem('osg-stats-viewer', '1'); } catch {}
  $('pass').value = '';
  openPage();
});
try { if (sessionStorage.getItem('osg-stats-viewer') === '1') openPage(); } catch {}
