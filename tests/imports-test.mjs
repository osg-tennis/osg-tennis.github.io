/* import の書き忘れを見つける。

   このアプリはビルドをしないので、import を書き忘れても保存した時点では
   何も言われず、その行を実際に通ったときだけ画面が止まる。
   （実際に watchPath の import が抜けていて、操作画面で
     「スタッツを出す」を押したときだけ例外になっていた）

   そこで、よそのファイルが export している名前を使っているのに
   import も宣言もしていない場所を探す。 */

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const JS = join(dirname(fileURLToPath(import.meta.url)), '..', 'js');

let fail = 0;
const ok = (c, m) => { if (!c) { console.log('NG:', m); fail++; } else console.log('ok:', m); };

/* 文字列とコメントを消す。中の単語を「使っている」と誤解しないため */
function strip(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/`(?:\\.|[^`\\])*`/g, '``');
}

/* そのファイルが export している名前 */
function exportsOf(s) {
  const names = new Set();
  for (const m of s.matchAll(/\bexport\s+(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
  return names;
}

/* そのファイルの中で使える名前（import したもの＋自分で宣言したもの） */
function knownIn(s) {
  const set = new Set();
  for (const m of s.matchAll(/\bimport\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop().trim();
      if (name) set.add(name);
    }
  }
  for (const m of s.matchAll(/\bimport\s+([A-Za-z_$][\w$]*)\s*(?:,|from)/g)) set.add(m[1]);
  for (const m of s.matchAll(/\b(?:function|const|let|var|class)\s+([A-Za-z_$][\w$]*)/g)) set.add(m[1]);
  /* 関数の引数や分割代入もざっくり拾う（取りこぼしより誤検知を避けるため） */
  for (const m of s.matchAll(/[({,]\s*([A-Za-z_$][\w$]*)\s*(?=[,)}=:])/g)) set.add(m[1]);
  return set;
}

/* src は { ファイル名: 中身 }。import を書き忘れている箇所の一覧を返す */
function findMissing(src) {
  const files = Object.keys(src);
  const exported = {};
  for (const f of files) exported[f] = exportsOf(src[f]);
  const out = [];
  for (const f of files) {
    const have = knownIn(src[f]);
    /* オブジェクトのプロパティ名は import が要る識別子に含めない。 */
    const used = new Set(src[f].match(/(?<![\w$.])[A-Za-z_$][\w$]*/g) || []);
    for (const other of files) {
      if (other === f) continue;
      for (const name of exported[other]) {
        if (used.has(name) && !have.has(name)) out.push(`${f} が ${other} の ${name} を import せずに使っています`);
      }
    }
  }
  return out;
}

const files = readdirSync(JS).filter(f => f.endsWith('.js'));
const src = {};
for (const f of files) src[f] = strip(readFileSync(join(JS, f), 'utf8'));

const missing = findMissing(src);
for (const m of missing) console.log('   →', m);
ok(missing.length === 0, `import の書き忘れが無い（${files.length} ファイル）`);

/* 検査そのものが効いているか。実際に起きた抜け方を再現して、見つかることを確かめる */
{
  const broken = { ...src };
  broken['control.js'] = src['control.js'].replace(/\bwatchPath,\s*/, '');
  const found = findMissing(broken);
  ok(broken['control.js'] !== src['control.js'], '再現用に import を1つ外せた');
  ok(found.some(m => m.includes('control.js') && m.includes('watchPath')),
    '外した import をちゃんと見つけられる');
}

console.log(fail ? `\n${fail} 件 失敗` : '\nすべて成功');
process.exit(fail ? 1 : 0);
