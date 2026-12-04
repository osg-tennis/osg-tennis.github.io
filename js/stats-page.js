/* 合言葉は分析画面だけに使用する。試合記録は公開読み取りのまま。 */
import { isConfigured, listMatches, readPoints, readMatchMeta } from './db.js';
import { isFinishedMatch } from './stats.js';
import { renderSheet } from './stats-sheet.js';
import { findOsgPlayer } from './osg-players.js';
import { renderPlayerProfile } from './player-profile.js';

const $ = id => document.getElementById(id);
const detail = $('detail');
const params = new URLSearchParams(location.search);
const esc = value => String(value ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const url = (key, value) => '?' + new URLSearchParams({ [key]: value });
const message = text => '<section class="card"><p class="empty">' + esc(text) + '</p></section>';
const date = m => m.startedAt ? new Date(m.startedAt).toLocaleDateString('ja-JP') : '';
const team = (m, side) => m.teams?.[side] || side.toUpperCase();
const identity = value => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('ja-JP');
const playerKey = (club, name) => JSON.stringify([identity(club), identity(name)]);

function normalizePlayerLink(key) {
  try {
    const pair = JSON.parse(key);
    if (Array.isArray(pair) && pair.length === 2 && pair.every(value => typeof value === 'string')) {
      const [club, recordedName] = pair;
      return playerKey(club, findOsgPlayer(club, recordedName)?.name || recordedName);
    }
  } catch {}
  return key;
}


function participants(m) {
  const people = [];
  for (const side of ['a', 'b']) {
    const doubles = m.dbl?.on || /^D/i.test(m.code || '');
    const legacy = String(m.players?.[side] || '').split('・');
    const names = doubles ? [0,1].map(i => m.dbl?.names?.[side + (i+1)] || (legacy.length === 2 ? legacy[i] : '')) : [m.players?.[side]];
    const club = team(m, side);
    names.forEach((raw, index) => {
      const recordedName = String(raw || '').trim();
      if (!recordedName) return;
      const name = findOsgPlayer(club, recordedName)?.name || recordedName;
      people.push({ name, side, index, doubles, key: playerKey(club, name) });
    });
  }
  return people;
}

function matchRow(m) {
  const who = team(m, 'a') + ' vs ' + team(m, 'b');
  const players = ['a', 'b'].map(side => m.players?.[side] || participants(m).filter(p => p.side === side).map(p => p.name).join('・')).filter(Boolean);
  return `<a class="mitem" href="${esc(url('match', m.id))}"><small>${esc([date(m), m.code, m.courtName].filter(Boolean).join('　'))}</small>
    <b>${esc(who)}</b><span>${esc(players.join(' / '))}</span>
    <small>${esc(m.score || '試合終了')}</small></a>`;
}

function showProfile(matches, key) {
  const normalized = normalizePlayerLink(key);
  const entries = matches.flatMap(m => {
    const p = participants(m).find(player => player.key === normalized);
    return p ? [{ m,p }] : [];
  });
  if (!entries.length) { detail.innerHTML = message('この選手の記録はありません。'); return; }
  return renderPlayerProfile(detail, entries, readPoints);
}

async function openPage() {
  $('gate').hidden = true;
  $('app').hidden = false;
  detail.innerHTML = message('読み込み中…');
  try {
    if (!isConfigured) throw new Error('Firebase の接続情報がありません。');
    const id = params.get('match');
    if (id) {
      const meta = await readMatchMeta(id);
      if (!meta) { detail.innerHTML = message('試合が見つかりません。'); return; }
      if (!isFinishedMatch(meta)) { detail.innerHTML = message('勝敗が確定した試合の分析を表示します。'); return; }
      const points = await readPoints(id);
      if (!points.length) { detail.innerHTML = message('この試合にはポイントの記録がありません。'); return; }
      renderSheet(detail, points, meta, { shareUrl: location.href, onPick: () => location.assign('stats.html') });
      return;
    }
    const matches = (await listMatches(null)).filter(isFinishedMatch);
    if (params.has('player')) { await showProfile(matches, params.get('player')); return; }
    const byPlayer = params.get('view') === 'players';
    let rows;
    if (byPlayer) {
      const people = new Map();
      for (const m of matches) for (const p of participants(m)) {
        if (identity(team(m, p.side)) === 'osg' && !people.has(p.key)) people.set(p.key, p);
      }
      rows = [...people.values()].sort((a,b) => a.name.localeCompare(b.name,'ja')).map(p =>
        `<a class="mitem" href="${esc(url('player', p.key))}"><small>OSG</small><b>${esc(p.name)}</b></a>`);
    } else rows = matches.map(m => matchRow(m));
    const empty = byPlayer ? 'OSGの選手に終了済みの試合記録がありません。' : '終了済みの試合がありません。';
    detail.innerHTML = `<section class="card"><h2>${byPlayer ? '選手一覧' : '試合一覧'}</h2><div class="mlist">${rows.join('') || '<p class="empty">' + empty + '</p>'}</div></section>`;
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
