/* 試合予定ページの画面まわり。整形と CSV は js/plans.js にある。

   作りは名簿ページ（teams-page.js）と同じ。
   左で対戦カードを選び、右でその中身（大会名・チーム・種目）を直す。
   入力はその場で保存する（保存ボタンは無い）。 */

import {
  isConfigured, watchConnection, watchRoster,
  watchFixtures, readFixtures, newFixtureId, newPlanMatchId,
  writeFixture, patchFixture, removeFixture, removeMatch, writeFixtures,
} from './db.js';
import { rosterList } from './roster.js';
import {
  fixtureList, fixtureLabel, shortDate, defaultLabel, isDoubles,
  fixturesFromCsv, csvFromFixtures, buildFixtures, SAMPLE_CSV,
} from './plans.js';
import { auth, mountGate } from './auth.js';

const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let fixtures = [];
let roster = [];
let selected = null;
let loaded = false;
let needDetail = false;
let focusNext = null;

/* ---------- 画面の下に出るお知らせ ---------- */
let toastTimer = null;
function toast(msg) {
  const box = $('toast');
  box.textContent = msg;
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (box.hidden = true), 6000);
}
function send(p) {
  return Promise.resolve(p).catch(err => {
    const m = String((err && err.message) || err);
    toast(m.toLowerCase().includes('permission')
      ? '保存できませんでした。ログインし直してください。'
      : '保存できませんでした：' + m);
  });
}

/* ---------- つながっているかの表示 ---------- */
let connOk = null;
function paintConn() {
  const el = $('conn');
  if (!loaded) { el.className = 'state'; el.lastElementChild.textContent = '読み込み中…'; return; }
  el.className = 'state ' + (connOk === false ? 'off' : 'ok');
  el.lastElementChild.textContent = connOk === false ? '接続待ち（復帰後に自動で戻ります）' : '保存済み';
}

/* ---------- ログイン ---------- */
if (auth) {
  mountGate({ onUser: user => { if (user) start(); } });
} else {
  $('gate').hidden = true;
  $('flist').innerHTML = '<p class="empty">js/firebase-config.js に Firebase の接続情報が入っていません。</p>';
}

let started = false;
function start() {
  if (started || !isConfigured) return;
  started = true;
  watchConnection(ok => { connOk = ok; paintConn(); });
  watchRoster(raw => { roster = rosterList(raw); fillLists(); });
  watchFixtures(raw => {
    fixtures = fixtureList(raw);
    loaded = true;
    if (selected && !fixtures.some(f => f.id === selected)) selected = null;
    if (!selected && fixtures.length) selected = fixtures[0].id;
    paintConn();
    renderFixtures();
    scheduleDetail();
  });
}

/* 名簿の内容を入力候補に流し込む */
function fillLists() {
  const teams = roster.map(t => t.name);
  const players = [];
  for (const t of roster) for (const p of t.players) players.push(p.name);
  const set = (id, vals) => {
    const el = $(id);
    const want = vals.join('\u0000');
    if (el.dataset.v === want) return;
    el.dataset.v = want;
    el.innerHTML = vals.map(v => `<option value="${esc(v)}"></option>`).join('');
  };
  set('dlTeams', teams);
  set('dlPlayers', [...new Set(players)]);
}

/* 入力中に描き直すとカーソルが飛ぶので、手が離れるまで待つ */
function typingInDetail() {
  const el = document.activeElement;
  return !!el && /^(INPUT|TEXTAREA)$/.test(el.tagName) && $('detail').contains(el);
}
function scheduleDetail() {
  if (typingInDetail()) { needDetail = true; return; }
  needDetail = false;
  renderDetail();
}

/* ---------- 左：対戦カード一覧 ---------- */
function renderFixtures() {
  $('fxCount').textContent = fixtures.length ? `${fixtures.length}カード` : '';
  if (!fixtures.length) {
    $('flist').innerHTML = '<p class="empty">まだ予定がありません。<br>下の「対戦カードを追加」か、CSVの取り込みで登録してください。</p>';
    return;
  }
  $('flist').innerHTML = fixtures.map(f => `
    <button type="button" data-id="${esc(f.id)}" aria-pressed="${f.id === selected}">
      <span class="fx">
        <span class="d">${esc(shortDate(f.date) || '日付未定')}</span>
        <span class="t">${esc([f.teams.a, f.teams.b].filter(Boolean).join(' vs ') || '（チーム未入力）')}</span>
      </span>
      <span class="ct">${f.matches.length}</span>
    </button>`).join('');
  $('flist').querySelectorAll('button').forEach(b => {
    b.onclick = () => { selected = b.dataset.id; renderFixtures(); renderDetail(); };
  });
}

/* ---------- 右：選んだカードの中身 ---------- */
const FMT = [
  ['1-6-0', '1セットマッチ（6ゲーム先取）'],
  ['1-6-1', '1セットマッチ（6ゲーム先取・ノーアド）'],
  ['3-6-0', '3セットマッチ（2セット先取）'],
  ['3-6-1', '3セットマッチ（2セット先取・ノーアド）'],
  ['5-6-0', '5セットマッチ（3セット先取）'],
  ['5-6-1', '5セットマッチ（3セット先取・ノーアド）'],
  ['1-8-0', '8ゲームマッチ（8ゲーム先取）'],
  ['1-8-1', '8ゲームマッチ（8ゲーム先取・ノーアド）'],
];

function matchBlock(m) {
  const d = isDoubles(m.code);
  const fmt = `${m.rules.sets}-${m.rules.games}-${m.rules.noAd ? 1 : 0}`;
  const opt = FMT.map(([v, t]) => `<option value="${v}"${v === fmt ? ' selected' : ''}>${esc(t)}</option>`).join('');
  return `<div class="mt">
    <div class="mt-top">
      <label class="code">種目<input type="text" id="c_${m.id}" value="${esc(m.code)}" maxlength="4" autocomplete="off"></label>
      <label>画面に出す表示名<input type="text" id="l_${m.id}" value="${esc(m.lbl)}" autocomplete="off"></label>
      <button type="button" class="del" id="dm_${m.id}" aria-label="この種目を削除">×</button>
    </div>
    <div class="mt-who">
${!d ? `      <label>選手A<input type="text" id="pa_${m.id}" value="${esc(m.pA)}" list="dlPlayers" autocomplete="off"></label>
      <label>選手B<input type="text" id="pb_${m.id}" value="${esc(m.pB)}" list="dlPlayers" autocomplete="off"></label>` : ''}
    </div>
    ${d ? `<div class="mt-dbl">
      <label>A1<input type="text" id="a1_${m.id}" value="${esc(m.dbl.names.a1)}" list="dlPlayers" autocomplete="off"></label>
      <label>A2<input type="text" id="a2_${m.id}" value="${esc(m.dbl.names.a2)}" list="dlPlayers" autocomplete="off"></label>
      <label>B1<input type="text" id="b1_${m.id}" value="${esc(m.dbl.names.b1)}" list="dlPlayers" autocomplete="off"></label>
      <label>B2<input type="text" id="b2_${m.id}" value="${esc(m.dbl.names.b2)}" list="dlPlayers" autocomplete="off"></label>
    </div>
    <p class="mt-legend">種目が D で始まると、ダブルスとして記録します。4人の名前は試合設定と配信表示の下書きに引き継がれます。</p>` : ''}
    <div class="mt-opt">
      <label style="flex:1 1 220px">試合形式<select id="f_${m.id}">${opt}</select></label>
      <label class="chk"><input type="checkbox" id="tb_${m.id}"${m.rules.tb ? ' checked' : ''}>タイブレークあり</label>
      <label class="chk"><input type="checkbox" id="mt_${m.id}"${m.rules.mtb ? ' checked' : ''}>最終はマッチTB</label>
      <label class="chk"><input type="checkbox" id="sv_${m.id}"${m.rules.svRec ? ' checked' : ''}>エースも記録</label>
    </div>
  </div>`;
}

function renderDetail() {
  const box = $('detail');
  const f = fixtures.find(x => x.id === selected);
  if (!f) {
    box.innerHTML = loaded && !fixtures.length
      ? '<p class="empty">まず対戦カードを追加してください。</p>'
      : '<p class="empty">左の一覧から対戦カードを選んでください。</p>';
    return;
  }

  box.innerHTML = `
    <h2>Card<span>${esc(fixtureLabel(f) || 'この対戦カード')}</span></h2>
    <div class="fx-head">
      <label>日付<input type="date" id="fxDate" value="${esc(f.date)}"></label>
      <label>大会名（配信画面の自由テキストに入ります）<input type="text" id="fxName" value="${esc(f.name)}" autocomplete="off"></label>
    </div>
    <div class="fx-head">
      <label>チームA<input type="text" id="fxA" value="${esc(f.teams.a)}" list="dlTeams" autocomplete="off"></label>
      <label>チームB<input type="text" id="fxB" value="${esc(f.teams.b)}" list="dlTeams" autocomplete="off"></label>
    </div>
    <label>団体戦の結果（この対戦カードの全種目で共通）
      <textarea id="fxRes" rows="3" placeholder="S1 山口雄矢(OSG) 6-4 矢ノ川歩(LUCENT)">${esc(f.results)}</textarea></label>

    <h2 style="margin-top:var(--u-2)">Matches<span>種目</span><span class="chip">${f.matches.length}</span></h2>
    <div id="mlist">${f.matches.map(matchBlock).join('') || '<p class="empty">種目がありません。下の「種目を追加」を押してください。</p>'}</div>
    <div class="row">
      <button type="button" class="primary" id="addMt">＋ 種目を追加</button>
      <button type="button" class="danger" id="delFx" style="flex:0 0 auto">このカードを削除</button>
    </div>`;

  bindText($('fxName'), v => patchFixture(f.id, { name: v.trim() }));
  bindText($('fxA'), v => patchFixture(f.id, { 'teams/a': v.trim() }));
  bindText($('fxB'), v => patchFixture(f.id, { 'teams/b': v.trim() }));
  bindText($('fxRes'), v => patchFixture(f.id, { results: v }));
  $('fxDate').onchange = e => send(patchFixture(f.id, { date: e.target.value }));

  for (const m of f.matches) {
    const at = p => `matches/${m.id}/${p}`;
    bindText($(`c_${m.id}`), v => {
      const code = v.trim().toUpperCase();
      if (!code) { $(`c_${m.id}`).value = m.code; toast('種目は空にできません。消すなら右の × を押してください。'); return null; }
      /* 種目を変えたら表示名も合わせる。ただし自分で書き換えていたらそのまま */
      const patch = { [at('code')]: code };
      if (!m.lbl || m.lbl === defaultLabel(m.code)) patch[at('lbl')] = defaultLabel(code);
      if (isDoubles(code) !== isDoubles(m.code)) patch[at('dbl/on')] = isDoubles(code);
      return patchFixture(f.id, patch);
    });
    bindText($(`l_${m.id}`), v => patchFixture(f.id, { [at('lbl')]: v.trim() }));
    if (!isDoubles(m.code)) bindText($(`pa_${m.id}`), v => patchFixture(f.id, { [at('pA')]: v.trim() }));
    if (!isDoubles(m.code)) bindText($(`pb_${m.id}`), v => patchFixture(f.id, { [at('pB')]: v.trim() }));
    for (const k of ['a1', 'a2', 'b1', 'b2']) {
      bindText($(`${k}_${m.id}`), v => {
        const names = { ...m.dbl.names, [k]: v.trim() }, side = k[0];
        const label = [names[side+'1'],names[side+'2']].filter(Boolean).join('・');
        return patchFixture(f.id, { [at('dbl/names/'+k)]: v.trim(), [at('p'+side.toUpperCase())]: label });
      });
    }
    $(`f_${m.id}`).onchange = e => {
      const [sets, games, noAd] = e.target.value.split('-').map(Number);
      send(patchFixture(f.id, { [at('rules/sets')]: sets, [at('rules/games')]: games, [at('rules/noAd')]: !!noAd }));
    };
    $(`tb_${m.id}`).onchange = e => send(patchFixture(f.id, { [at('rules/tb')]: e.target.checked }));
    $(`mt_${m.id}`).onchange = e => send(patchFixture(f.id, { [at('rules/mtb')]: e.target.checked }));
    $(`sv_${m.id}`).onchange = e => send(patchFixture(f.id, { [at('rules/svRec')]: e.target.checked }));
    $(`dm_${m.id}`).onclick = () => {
      if (!confirm(`「${m.code}」を削除します。よろしいですか？`)) return;
      send(removeMatch(f.id, m.id));
    };
  }

  $('addMt').onclick = () => {
    const id = newPlanMatchId(f.id);
    const used = f.matches.map(x => x.code);
    const code = ['S1', 'S2', 'S3', 'D', 'D2'].find(c => !used.includes(c)) || 'S';
    focusNext = `pa_${id}`;
    send(patchFixture(f.id, {
      [`matches/${id}`]: {
        code, lbl: defaultLabel(code), pA: '', pB: '',
        dbl: { on: isDoubles(code), names: { a1: '', a2: '', b1: '', b2: '' } },
        rules: { sets: 1, games: 6, noAd: true, tb: true, mtb: false, svRec: false },
        order: f.matches.length,
      },
    }));
  };

  $('delFx').onclick = () => {
    if (!confirm(`「${fixtureLabel(f)}」を種目ごと削除します。元に戻せません。よろしいですか？`)) return;
    send(removeFixture(f.id));
  };

  if (focusNext) {
    const el = $(focusNext);
    focusNext = null;
    if (el) { el.focus(); el.scrollIntoView({ block: 'center' }); }
  }
}

function bindText(el, save) {
  if (!el) return;
  let timer = null;
  let last = el.value;
  const flush = () => {
    clearTimeout(timer);
    timer = null;
    if (el.value === last) return;
    last = el.value;
    const p = save(el.value);
    if (p) send(p);
  };
  el.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(flush, 400); });
  el.addEventListener('blur', () => {
    flush();
    if (needDetail) setTimeout(() => { if (!typingInDetail()) scheduleDetail(); }, 0);
  });
}

/* ---------- 対戦カードを足す ---------- */
$('addFx').onclick = () => {
  const id = newFixtureId();
  const today = new Date();
  const p = n => String(n).padStart(2, '0');
  const last = fixtures[fixtures.length - 1];
  selected = id;
  send(writeFixture(id, {
    date: `${today.getFullYear()}-${p(today.getMonth() + 1)}-${p(today.getDate())}`,
    name: (last && last.name) || '', // 大会名は前のカードから引き継ぐ
    results: '',
    teams: { a: '', b: '' },
    order: fixtures.length,
    matches: {},
  }));
};

/* ---------- CSV ---------- */
function download(name, text) {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

$('sampleCsv').onclick = () => download('試合予定の見本.csv', SAMPLE_CSV);

$('exportCsv').onclick = () => {
  if (!fixtures.length) { toast('まだ予定がありません。'); return; }
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  download(`試合予定_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}.csv`, csvFromFixtures(fixtures));
};

let lastCsv = null;

$('csvFile').addEventListener('change', async e => {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;
  let text = '';
  try { text = await file.text(); }
  catch (err) { toast('ファイルを読めませんでした：' + (err.message || err)); return; }
  lastCsv = { name: file.name, text };
  showImport(lastCsv.name, lastCsv.text);
});

$('impMode').addEventListener('change', () => {
  if (lastCsv && !$('impBox').hidden) showImport(lastCsv.name, lastCsv.text);
});

function showImport(fileName, text) {
  const mode = $('impMode').value === 'replace' ? 'replace' : 'add';
  const { fixtures: imported, errors } = fixturesFromCsv(text);
  const box = $('impBox');
  box.hidden = false;

  if (!imported.length) {
    box.innerHTML = `<div class="imp">
      <h3>${esc(fileName)} は取り込めませんでした</h3>
      <p class="warn">${esc(errors.join('\n'))}</p>
      <p class="note">文字化けするときは、Excel の「名前を付けて保存」で <b>CSV UTF-8（コンマ区切り）</b> を選んでください。</p>
    </div>`;
    return;
  }

  const { sum } = buildFixtures(fixtures, imported, mode, () => 'x');
  const games = imported.reduce((n, f) => n + f.matches.length, 0);
  const prev = imported.slice(0, 8).map(f =>
    `<div><b>${esc(shortDate(f.date))} ${esc(f.teams.a)} vs ${esc(f.teams.b)}</b>　${f.matches.length}種目　${esc(f.matches.map(m => m.code).join('、'))}</div>`
  ).join('');

  box.innerHTML = `<div class="imp">
    <h3>${esc(fileName)} の中身</h3>
    <p class="sum">${mode === 'replace'
      ? `いまの予定を全部消して、<b>${imported.length}</b>カード / <b>${games}</b>種目に入れ替えます。`
      : `新しく増えるのは <b>${sum.newFixtures}</b>カード / <b>${sum.newMatches}</b>種目です。${sum.existingMatches ? `すでに登録済みの ${sum.existingMatches}種目 はそのまま残ります。` : ''}`}</p>
    ${errors.length ? `<p class="warn">次の行は読みとばします：\n${esc(errors.join('\n'))}</p>` : ''}
    <div class="prev">${prev}${imported.length > 8 ? `<div>ほか ${imported.length - 8} カード</div>` : ''}</div>
    <div class="row">
      <button type="button" class="primary" id="impRun">この内容で取り込む</button>
      <button type="button" class="ghost" id="impCancel" style="flex:0 0 auto">やめる</button>
    </div>
  </div>`;

  $('impCancel').onclick = () => { box.hidden = true; box.innerHTML = ''; };
  $('impRun').onclick = async () => {
    if (mode === 'replace' && !confirm(`いまの予定（${fixtures.length}カード）を全部消して入れ替えます。元に戻せません。よろしいですか？`)) return;
    $('impRun').disabled = true;
    try {
      /* 直前の状態を取り直してから合わせる（ほかの人の編集を消さないため） */
      const current = fixtureList(await readFixtures());
      const { data, sum: s } = buildFixtures(current, imported, mode, newFixtureId);
      await writeFixtures(data);
      toast(mode === 'replace'
        ? `予定を入れ替えました（${imported.length}カード）。`
        : `取り込みました（カード ${s.newFixtures} / 種目 ${s.newMatches} を追加）。`);
      box.hidden = true;
      box.innerHTML = '';
      lastCsv = null;
    } catch (err) {
      $('impRun').disabled = false;
      toast('取り込めませんでした：' + ((err && err.message) || err));
    }
  };
}
