/* 選手ページ。詳細な試合分析と同じポイント記録から描画する。 */
import { playerMatchStats, playerMetrics, ratePercent, summarizePlayer } from './player-stats.js';

const escape = value => String(value ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const date = timestamp => timestamp ? new Date(timestamp).toLocaleDateString('ja-JP', { timeZone:'Asia/Tokyo' }) : '日付不明';
const format = new Intl.NumberFormat('ja-JP', { maximumFractionDigits:1 });
const percent = rate => rate?.total ? format.format(ratePercent(rate)) + '%' : '—';
const sample = rate => rate?.total ? `${rate.won} / ${rate.total}` : '対象なし';
const result = ({ m, p }) => m.winner === p.side ? '勝利' : '敗戦';
const link = id => '?' + new URLSearchParams({ match:id });

/* 第41回テニス日本リーグのOSG公式プロフィール。試合記録の姓だけの表記にも対応する。 */
const osgPortraits = new Map([
  ['山口', 'yamaguchi'], ['山口雄矢', 'yamaguchi'],
  ['江坂', 'esaka'], ['江坂啓', 'esaka'],
  ['島', 'shima'], ['島康輔', 'shima'],
  ['安田', 'yasuda'], ['安田有賢', 'yasuda'],
  ['大矢', 'ooya'], ['大矢祥生', 'ooya'],
  ['渡邉', 'watanabe'], ['渡邉勇人', 'watanabe'],
  ['渡辺', 'watanabe'], ['渡辺勇人', 'watanabe'],
  ['冷水', 'shimizu'], ['冷水悠人', 'shimizu'],
  ['河村', 'kawamura'], ['河村陸斗', 'kawamura'],
]);

function avatar(team, name) {
  const key = name.normalize('NFKC').replace(/\s+/g, '');
  const portrait = team.normalize('NFKC').trim().toLowerCase() === 'osg' ? osgPortraits.get(key) : null;
  return `<span class="player-avatar" aria-hidden="true">${portrait
    ? `<img src="images/osg-players/${portrait}.jpg" width="64" height="64" alt="">` : ''}</span>`;
}

const trends = [
  ['serve','return','サービスとリターン'],
  ['serveFirst','serveSecond','1st・2ndサーブ'],
  ['returnFirst','returnSecond','相手の1st・2ndサーブ'],
  ['breakSave','breakConvert','ブレークポイント'],
];

function bar(key, rate, color = '') {
  return `<div class="player-bar ${color}">
    <div class="player-bar-label"><span>${playerMetrics[key]}</span><strong>${percent(rate)}</strong></div>
    ${rate?.total ? `<progress aria-label="${playerMetrics[key]}" max="100" value="${ratePercent(rate)}"></progress>` : '<div class="player-empty-bar"></div>'}
    <small>${sample(rate)}</small>
  </div>`;
}

function gauge(rate, shape = 'ring') {
  const range = shape === 'arc' ? 180 : 360;
  const sweep = (ratePercent(rate) ?? 0) * range / 100;
  return `<div class="player-gauge player-gauge--${shape}" style="--sweep:${sweep}deg">
    <strong>${percent(rate)}</strong></div>`;
}

function renderDashboard(rates) {
  const faults = rates.doubleFault;
  return `<div class="player-dashboard">
    <section class="card player-stat-card">
      <h2>サーブの安定性</h2>
      <div class="player-stat-pair">
        <div class="player-tile">
          <h3>1stサーブ確率</h3>
          ${gauge(rates.firstIn)}
          <small>${sample(rates.firstIn)}</small>
        </div>
        <div class="player-tile">
          <h3>ダブルフォルト</h3>
          <strong class="player-big-number">${faults.total ? faults.won + '<small>本</small>' : '—'}</strong>
          <small>${faults.total ? percent(faults) + ' · ' + sample(faults) : '対象なし'}</small>
        </div>
      </div>
    </section>
    <section class="card player-stat-card">
      <h2>サーブ時の得点率</h2>
      <div class="player-serve-bars">
        ${bar('serveFirst', rates.serveFirst)}
        ${bar('serveSecond', rates.serveSecond, 'player-cool')}
      </div>
    </section>
    <section class="card player-stat-card">
      <h2>勝負所</h2>
      <div class="player-stat-pair">
        <div class="player-tile">
          <h3>ブレークポイント<br>セーブ率</h3>
          ${gauge(rates.breakSave, 'arc')}
          <small>${sample(rates.breakSave)}</small>
        </div>
        <div class="player-tile">
          <h3>デュース時の得点率</h3>
          ${gauge(rates.deuce, 'arc')}
          <small>${sample(rates.deuce)}</small>
        </div>
      </div>
    </section>
  </div>`;
}

function comparison(rates) {
  const lines = [];
  for (const [one, two, context] of [
    ['serveFirst','serveSecond','自分のサーブ'],
    ['returnFirst','returnSecond','相手のサーブ'],
  ]) {
    if (rates[one].total < 15 || rates[two].total < 15) continue;
    const delta = ratePercent(rates[one]) - ratePercent(rates[two]);
    if (Math.abs(delta) < 5) continue;
    const higher = delta > 0 ? '1st' : '2nd';
    const lower = delta > 0 ? '2nd' : '1st';
    lines.push(`<li>${context}では、${higher}の得点率が${lower}より <strong>${format.format(Math.abs(delta))}ポイント</strong>高い（1st ${sample(rates[one])}、2nd ${sample(rates[two])}）。</li>`);
  }
  return lines.length ? `<div class="player-reading"><h3>得点率の差</h3><ul>${lines.join('')}</ul></div>` : '';
}

function trendRows(entries, index) {
  const [one,two] = trends[index];
  const recent = entries.filter(e => e.stats?.rates.points.total).slice(0,12).reverse();
  if (!recent.length) return '<p class="note">グラフに表示できるポイント記録がありません。</p>';
  return `<ol class="player-trend-list">${recent.map(e => {
    const { m, p, stats } = e;
    const opponent = p.side === 'a' ? 'b' : 'a';
    const name = m.players?.[opponent] || m.teams?.[opponent] || '対戦相手未登録';
    return `<li class="player-trend-row">
      <a class="player-match-link" href="${escape(link(m.id))}"><small>${date(m.startedAt)}　${escape(m.code)}　${result(e)}</small><strong>${escape(name)}</strong></a>
      <div>${bar(one,stats.rates[one])}${bar(two,stats.rates[two],'player-cool')}</div>
    </li>`;
  }).join('')}</ol>`;
}

function historyRows(entries) {
  return entries.map(e => {
    const { m,p,stats,failed } = e;
    const opponent = p.side === 'a' ? 'b' : 'a';
    const name = [m.players?.[opponent], m.teams?.[opponent]].filter(Boolean).join(' / ');
    return `<a class="mitem player-history" href="${escape(link(m.id))}"><div>
      <small>${date(m.startedAt)}　${escape(m.code)}　${result(e)}</small>
      <b>${escape(name || '対戦相手未登録')}</b>
      <small>${escape(m.score || '')}　${failed ? 'ポイント読み込み失敗' : stats?.rates.points.total ? stats.rates.points.total + 'ポイント集計' : '集計できるポイントなし'}</small>
      ${stats?.unforced != null ? `<small>アンフォースドエラー${p.doubles ? '（ペア）' : ''} ${stats.unforced}本</small>` : ''}
      </div><span>試合詳細 →</span></a>`;
  }).join('') || '<p class="note">対象の試合がありません。</p>';
}

export async function renderPlayerProfile(container, profileEntries, fetchPoints) {
  const entries = [...profileEntries].sort((a,b) => (b.m.startedAt || 0) - (a.m.startedAt || 0));
  const { m,p } = entries[0];
  const team = m.teams?.[p.side] || p.side.toUpperCase();
  const kinds = { singles: 'シングルス', doubles: 'ダブルス' };
  const requested = new URLSearchParams(location.search).get('kind');
  let selected = Object.hasOwn(kinds, requested) ? requested : p.doubles ? 'doubles' : 'singles';
  container.innerHTML = `<section class="card player-hero">
    <div class="player-identity">
      ${avatar(team, p.name)}
      <div><small>${escape(team)}</small><h2>${escape(p.name)}</h2></div>
    </div>
    <div class="tabs player-kind-tabs" role="tablist" aria-label="試合種目">
      ${Object.entries(kinds).map(([key, label]) => `<button type="button" id="player-${key}" role="tab" data-kind="${key}" aria-controls="player-panel">${label}</button>`).join('')}
    </div>
  </section>
  <div class="detail player-panel" id="player-panel" role="tabpanel" tabindex="0">
    <div class="player-record" id="player-record"></div>
    <div class="detail" id="player-analysis"></div>
    <section class="card"><h2>出場試合</h2><div class="mlist" id="player-history"></div></section>
  </div>`;

  const profilePhoto = container.querySelector('.player-avatar img');
  if (profilePhoto) {
    const showFallback = () => { profilePhoto.hidden = true; };
    profilePhoto.addEventListener('error', showFallback, { once: true });
    if (profilePhoto.complete && !profilePhoto.naturalWidth) showFallback();
  }

  const find = id => container.querySelector('#' + id);
  const tabs = [...container.querySelectorAll('.player-kind-tabs [role="tab"]')];
  const panel = find('player-panel');
  let loaded = false;
  let trend = 0;

  function render() {
    const shown = entries.filter(e => e.p.doubles === (selected === 'doubles'));
    const analysis = find('player-analysis');
    const record = find('player-record');
    const history = find('player-history');
    panel.setAttribute('aria-labelledby', 'player-' + selected);
    for (const tab of tabs) {
      const active = tab.dataset.kind === selected;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    }
    record.hidden = history.parentElement.hidden = !shown.length;
    if (!shown.length) {
      analysis.innerHTML = `<section class="card"><p class="note">${kinds[selected]}の出場記録がありません。</p></section>`;
      return;
    }

    const { rates,wins,losses,covered,noAssignment,aces,unforced,ueMatches,ueAverage } = summarizePlayer(shown);
    const showDoubles = shown.some(e => e.p.doubles);
    const errors = shown.filter(e => e.failed).length;
    const marks = [[wins,'勝利'],[losses,'敗戦']];
    record.innerHTML = marks.map(([n,label]) => `<div><strong>${n}</strong><span>${label}</span></div>`).join('');
    history.innerHTML = historyRows(shown);
    if (!loaded) {
      analysis.innerHTML = '<p class="note" role="status">ポイント記録を集計しています…</p>';
      return;
    }
    const notes = [];
    if (showDoubles) notes.push('ダブルスでは本人がサーブまたはリターンを担当したポイントを集計します。');
    if (noAssignment) notes.push(`ダブルス ${noAssignment}試合に本人の担当記録がありません。`);
    if (errors) notes.push(`${errors}試合のポイントを読み込めませんでした。ページを再読み込みすると再試行できます。`);
    analysis.innerHTML = `${rates.points.total ? renderDashboard(rates) : ''}
    <section class="card player-section">
      <h2>ポイントの集計</h2>
      <p class="note">${covered} / ${shown.length} 試合 · ${rates.points.total}ポイント。各率は全対象ポイントの合計から計算しています。${notes.join('')}</p>
      <div class="player-highlights">
        ${rates.points.total ? ['points','serve','return'].map(key => bar(key,rates[key],key === 'return' ? 'player-cool' : '')).join('') : ''}
        <div class="player-average-error">
          <div class="player-bar-label"><span>アンフォースドエラー${showDoubles ? '（ペア）' : ''}</span>
            <strong>${ueAverage == null ? '—' : format.format(ueAverage) + '本 / 試合'}</strong></div>
          <small>${ueMatches ? '合計 ' + unforced + '本 · 記録あり ' + ueMatches + '試合' : '対象となる記録なし'}</small>
        </div>
      </div>
    </section>${rates.points.total ? `<section class="card player-section">
      <div class="player-chart-head"><div><h2>試合ごとの推移</h2><p class="note">直近${Math.min(covered,12)}試合を古い順に表示</p></div>
      <label>表示する項目<select id="player-trend-select">${trends.map(([, ,title],i) => `<option value="${i}"${trend === i ? ' selected' : ''}>${title}</option>`).join('')}</select></label></div>
      <div id="player-trend">${trendRows(shown,trend)}</div>
    </section>
    <section class="card player-section"><h2>リターンと勝負所の内訳</h2>
      <div class="player-breakdown">
        <div><h3>リターン</h3>${['returnFirst','returnSecond','returnDeuce','returnAd'].map(key => bar(key,rates[key],'player-cool')).join('')}</div>
        <div><h3>勝負所</h3>${['breakConvert','tiebreak'].map(key => bar(key,rates[key])).join('')}</div>
      </div>
      ${comparison(rates)}
      ${aces ? `<p class="note">記録されたエース ${aces}本</p>` : ''}
    </section>` : ''}`;

    const selector = find('player-trend-select');
    if (selector) selector.onchange = () => {
      trend = Number(selector.value);
      find('player-trend').innerHTML = trendRows(shown,trend);
    };
  }

  function selectKind(tab) {
    selected = tab.dataset.kind;
    const url = new URL(location.href);
    url.searchParams.set('kind', selected);
    history.replaceState(null, '', url);
    render();
  }
  tabs.forEach((tab, i) => {
    tab.onclick = () => selectKind(tab);
    tab.onkeydown = event => {
      const target = { ArrowLeft: 1 - i, ArrowRight: 1 - i, Home: 0, End: 1 }[event.key];
      if (target == null) return;
      event.preventDefault();
      tabs[target].focus();
      selectKind(tabs[target]);
    };
  });
  render();
  for (let i = 0; i < entries.length; i += 6) {
    await Promise.all(entries.slice(i,i+6).map(async e => {
      try {
        e.stats = playerMatchStats(await fetchPoints(e.m.id), e.m, e.p);
      } catch {
        e.failed = true;
      }
    }));
  }
  loaded = true;
  render();
}

