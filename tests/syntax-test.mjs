/* すべての JS が「読み込める形」になっているかを見る。

   このアプリはビルドをしないので、構文が壊れていても保存した時点では
   何も言われない。実際、confirm に渡す文字列に改行がそのまま入ってしまい、
   操作画面が「読み込み中…」から進まなくなったことがある。

   やり方
     node に、その1ファイルだけを module として読み込ませる。
     ・構文が壊れていれば SyntaxError が返る → 失敗
     ・無事なら、中の https:// の import を解決できずに別のエラーになる
       （ERR_UNSUPPORTED_ESM_URL_SCHEME）。こちらは構文としては正しいので合格
   画面の見た目までは分からないが、「ページ全体が動かない」事故は防げる。 */

import { readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const JS = join(ROOT, 'js');

let fail = 0;
const ok = (c, m) => { if (!c) { console.log('NG:', m); fail++; } else console.log('ok:', m); };

/* そのファイルを module として読ませ、返ってきたエラーの種類を文字列で返す */
function check(path) {
  const url = pathToFileURL(path).href;
  const code = `import(${JSON.stringify(url)})`
    + `.then(() => console.log('OK'))`
    + `.catch(e => console.log((e && e.constructor && e.constructor.name) + '|' + String(e && e.message).split('\\n')[0]));`;
  try {
    return execFileSync(process.execPath, ['-e', code], { encoding: 'utf8', timeout: 30000 }).trim();
  } catch (err) {
    return 'RUN_FAILED|' + String((err && err.message) || err).split('\n')[0];
  }
}

const files = readdirSync(JS).filter(f => f.endsWith('.js')).sort();
for (const f of files) {
  const got = check(join(JS, f));
  const broken = got.startsWith('SyntaxError');
  ok(!broken, broken ? `${f} … ${got}` : `${f} は読み込める形`);
}

/* 検査そのものが効いているか。壊れた形を作って、見つけられることを確かめる */
{
  const { writeFileSync, rmSync, mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(join(tmpdir(), 'osg-syntax-'));
  const bad = join(dir, 'bad.js');
  /* 文字列の途中で改行してしまった形（実際に起きた壊れ方） */
  writeFileSync(bad, "const a = 'いち\nに';\nexport default a;\n");
  const got = check(bad);
  ok(got.startsWith('SyntaxError'), `壊れた形を見つけられる（${got.split('|')[0]}）`);
  rmSync(dir, { recursive: true, force: true });
}

console.log(fail ? `\n${fail} 件 失敗` : '\nすべて成功');
process.exit(fail ? 1 : 0);
