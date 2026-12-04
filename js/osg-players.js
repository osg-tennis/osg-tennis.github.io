/* 第41回テニス日本リーグのOSG公式プロフィールと、試合記録の氏名表記。 */
const players = [
  { name: '山口 雄矢', portrait: 'yamaguchi' },
  { name: '江坂 啓', portrait: 'esaka' },
  { name: '島 康輔', portrait: 'shima' },
  { name: '安田 有賢', portrait: 'yasuda' },
  { name: '大矢 祥生', portrait: 'ooya' },
  { name: '渡邉 勇人', portrait: 'watanabe', aliases: ['渡辺', '渡辺 勇人'] },
  { name: '冷水 悠人', portrait: 'shimizu' },
  { name: '河村 陸斗', portrait: 'kawamura' },
];

const nameKey = name => name.normalize('NFKC').replace(/\s+/g, '');
const byName = new Map(players.flatMap(player =>
  [player.name, player.name.split(' ')[0], ...(player.aliases || [])].map(name => [nameKey(name), player])
));

export function findOsgPlayer(team, name) {
  if (team.normalize('NFKC').trim().toLowerCase() !== 'osg') return undefined;
  return byName.get(nameKey(name));
}
