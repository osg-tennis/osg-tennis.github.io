import assert from 'node:assert/strict';
import { findOsgPlayer } from '../js/osg-players.js';
import { playerMatchStats, ratePercent, summarizePlayer } from '../js/player-stats.js';

const player = { side:'a', index:0, doubles:false };
const m = { rules:{ noAd:true }, winner:'a' };
const point = { s:'a', w:'a', sv:1, set:0, ga:0, gb:0, pa:3, pb:3 };

const one = playerMatchStats([point], m, player);
const many = playerMatchStats(Array(9).fill({ ...point,w:'b',sv:2,df:true }), m, player);
const { rates,wins,losses } = summarizePlayer([
  { m,p:player,stats:one },
  { m:{ ...m,winner:'b' },p:player,stats:many },
  { m:{},p:player,stats:many },
  { m:{ endedAt:Date.now() },p:player,stats:many },
]);
assert.equal(ratePercent(rates.serve),10);
assert.deepEqual(rates.breakSave,{ won:1,total:10 });
assert.deepEqual(rates.deuce,{ won:1,total:10 });
assert.deepEqual(rates.doubleFault,{ won:9,total:10 });
assert.deepEqual([wins,losses],[1,1]);

const dbl = playerMatchStats([
  { ...point,sp:1 },
  { ...point,s:'b',w:'a',rp:0,tb:true },
  { ...point,s:'b',w:'b' },
], m, { ...player,doubles:true });
assert.deepEqual(dbl.rates.points,{ won:1,total:1 });
assert.deepEqual(dbl.rates.tiebreak,{ won:1,total:1 });
assert.deepEqual(dbl.rates.deuce,{ won:0,total:0 });
assert.deepEqual(dbl.rates.breakConvert,{ won:0,total:0 });
assert.equal(ratePercent(dbl.rates.serve),null);
const tracked = playerMatchStats([{ ...point,ueRecorded:true }], m, player);
const pairError = { ...point,w:'b',ue:true,sp:1 };
const pairPlayer = { ...player,doubles:true };
const pairStats = playerMatchStats([pairError], m, pairPlayer);
assert.equal(tracked.unforced,0);
assert.equal(one.unforced,null);
assert.equal(pairStats.unforced,1);
const singlesErrors = summarizePlayer([
  { m,p:player,stats:tracked },
  { m,p:player,stats:one },
]);
assert.equal(singlesErrors.ueAverage,0);
assert.equal(singlesErrors.ueMatches,1);
const pairZero = playerMatchStats([{ ...point,ueRecorded:true }], m, pairPlayer);
const doublesErrors = summarizePlayer([
  { m,p:pairPlayer,stats:pairZero },
  { m,p:pairPlayer,stats:pairStats },
  { m,p:pairPlayer,stats:dbl },
]);
assert.equal(doublesErrors.unforced,1);
assert.equal(doublesErrors.ueMatches,2);
assert.equal(doublesErrors.ueAverage,0.5);
assert.equal(summarizePlayer([{ m,p:player,stats:one }]).ueAverage,null);
assert.equal(findOsgPlayer('ＯＳＧ', '渡辺').name,'渡邉 勇人');
assert.equal(findOsgPlayer('osg', '渡辺勇人').portrait,'watanabe');
assert.equal(findOsgPlayer('OSG', '安田　有賢'),findOsgPlayer('OSG', '安田'));
assert.equal(findOsgPlayer('OSG', '安田 花子'),undefined);
assert.equal(findOsgPlayer('別チーム', '安田'),undefined);
console.log('選手別集計のポイント数、勝敗、勝負所、ダブルス担当、エラーの試合平均を確認');
