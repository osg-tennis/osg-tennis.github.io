/* 選手別の分析に使う分子と分母。ダブルスでは担当が分かるポイントだけを集計する。 */
import { courtSide, fixDoubles, hasUnforcedErrorTracking, OTHER, winsGameIf } from './stats.js';

export const playerMetrics = {
  points: 'サーブ・リターン担当時の得点率',
  serve: 'サーブ時の得点率',
  serveFirst: '1stサーブ時の得点率',
  serveSecond: '2ndサーブ時の得点率',
  firstIn: '1stサーブ確率',
  doubleFault: 'ダブルフォルト率',
  return: 'リターン時の得点率',
  returnFirst: '相手の1stサーブ時の得点率',
  returnSecond: '相手の2ndサーブ時の得点率',
  returnDeuce: 'デュースサイドのリターン得点率',
  returnAd: 'アドサイドのリターン得点率',
  breakSave: 'ブレークポイントをしのいだ率',
  breakConvert: 'ブレークポイントを取った率',
  deuce: 'デュース時の得点率',
  tiebreak: 'タイブレークでの得点率',
};

const blank = () => Object.fromEntries(Object.keys(playerMetrics).map(key => [key, { won: 0, total: 0 }]));
const validSide = side => side === 'a' || side === 'b';

export function playerMatchStats(points, match, player) {
  const rates = blank();
  let recorded = 0, aces = 0, unforced = 0;
  const keep = (key, won) => {
    rates[key].total++;
    if (won) rates[key].won++;
  };

  for (const point of fixDoubles(points.filter(p => p && validSide(p.w) && validSide(p.s)))) {
    recorded++;
    if (point.ue && point.w !== player.side) unforced++;
    const serving = point.s === player.side;
    if (player.doubles && (serving ? point.sp : point.rp) !== player.index) continue;
    const won = point.w === player.side;
    const role = serving ? 'serve' : 'return';
    keep('points', won);
    keep(role, won);
    if (point.sv === 1 || point.sv === 2 || point.df) {
      const first = point.sv === 1 && !point.df;
      keep(role + (first ? 'First' : 'Second'), won);
      if (serving) keep('firstIn', first);
    }
    if (serving) {
      keep('doubleFault', point.df);
      if (point.ace) aces++;
    } else if (Number.isInteger(point.pa) && Number.isInteger(point.pb)) {
      keep(courtSide(point) === 'deuce' ? 'returnDeuce' : 'returnAd', won);
    }
    if (point.tb) {
      keep('tiebreak', won);
      continue;
    }
    if (Number.isInteger(point.pa) && point.pa >= 3 && point.pa === point.pb) keep('deuce', won);
    if (match.rules && winsGameIf(OTHER(point.s), point, match.rules)) {
      keep(serving ? 'breakSave' : 'breakConvert', won);
    }
  }
  return { rates, recorded, aces, unforced: recorded && hasUnforcedErrorTracking(points, match) ? unforced : null };
}

export function summarizePlayer(entries) {
  const rates = blank();
  let wins = 0, losses = 0, aces = 0, unforced = 0, ueMatches = 0, covered = 0, noAssignment = 0;
  for (const { m, p, stats } of entries) {
    if (m.winner === p.side) wins++;
    else if (validSide(m.winner)) losses++;
    if (!stats) continue;
    if (stats.rates.points.total) covered++;
    else if (stats.recorded && p.doubles) noAssignment++;
    aces += stats.aces;
    if (stats.unforced != null) {
      unforced += stats.unforced;
      ueMatches++;
    }
    for (const key of Object.keys(rates)) {
      rates[key].won += stats.rates[key].won;
      rates[key].total += stats.rates[key].total;
    }
  }
  const ueAverage = ueMatches ? unforced / ueMatches : null;
  return { rates, wins, losses, pending: entries.length - wins - losses, aces, unforced, ueMatches, ueAverage, covered, noAssignment };
}

export const ratePercent = rate => rate?.total ? 100 * rate.won / rate.total : null;

