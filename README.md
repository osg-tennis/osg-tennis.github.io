# OSG LIVE スコアボード

テニス日本リーグの YouTube 配信用スコアボード。
操作画面でスコアを動かすと、配信用ページ（Prism Live Studio のウェブウィジェットに貼る）へ即時に反映される。

公開先（2つ並行して動いています）

| 公開先 | URL | 位置づけ |
| --- | --- | --- |
| Firebase Hosting | https://osg-scoreboard-c9dd5.web.app/ | 本命。Firebase と同じドメインなので、ログイン状態が安定する |
| GitHub Pages | https://osg-tennis.github.io/ | これまでの公開先。配信ソフトに貼ったURLを入れ替えるまで残してある |

どちらも中身は同じです。配信ソフトのURLを入れ替え終わったら、GitHub Pages は止められます。

## 公開のしかた

GitHub Pages は `git push` で自動更新されます。Firebase Hosting は次のコマンドです
（ビルドは不要。素のHTMLとESモジュールなので、そのまま配信されます）。

```
npx firebase-tools deploy --only hosting
```

セキュリティルールも一緒に出すときは `--only hosting,database` にします。

配信チーム向けの手順は **[使い方.md](使い方.md)** を参照。ここは仕組みの説明。
**開発を引き継ぐ場合は [引き継ぎ.md](引き継ぎ.md) を先に読んでください。**
事故の記録・守ること・未着手の依頼がまとまっています。

## ページ

| ファイル | 役割 |
| --- | --- |
| `index.html` | 入口。コートを選んで操作画面を開く／配信用URLをコピーする |
| `control.html?court=A` | 操作画面。ログインが必要。スマホ可 |
| `overlay.html?court=A` | 配信用。背景透明・操作UIなし。`pub`・`sc`・`rules` だけを読む |
| `stats.html` | スコア分析。ログインが必要 |
| `teams.html` | チーム・選手の名簿。CSV で一括登録できる。ログインが必要 |
| `plans.html` | 試合予定。対戦カードの下に種目をぶら下げ、コート一覧から選んで操作画面の下書きに入れる |
| `live.html` | 視聴者向け。配信中のコートの一覧。配信画面に出すQRの行き先（ログイン不要） |

コートは URL の `?court=` で切り替える（`A`、`B`、…）。大文字に統一され、コートごとにデータは別々。

## データの置き場所（Firebase Realtime Database）

```
courts/{コートID}/
  draft   下書き。操作画面で編集中の内容。視聴者には見えない
  pub     配信中の内容。overlay.html が読む
  sc      スコア
  rules   得点ルール（セット数・ノーアド・タイブレーク）
  hist    取り消し用の履歴（最大 50 件）

roster/{チームID}/
  name, kana, order
  players/{選手ID}/ name, kana, no, order
```

名簿（`roster`）は**読み書きともログインが必要**。操作画面が入力候補として読む（配信用ページは読まない）。

反映のしかたは試作版と同じ。

- **即時反映** … スコア操作（得点・取り消し・サーブ交代・リセット）と得点ルール
- **「配信に反映」で反映** … チーム名・選手名・団体戦の結果・自由テキスト・レイアウト
  （`draft` を `pub` にコピーしたときだけ視聴者に出る）

## ファイル構成

```
css/parts.css     配信に映るパーツの見た目（操作画面と配信用で共用）
css/ui.css        操作画面・入口・分析ページの共通デザイン
css/control.css   操作画面だけの見た目
css/stats.css     分析ページの見た目
js/parts.js       データの形・得点計算・描画（両ページで共用）
js/db.js          Firebase への接続と読み書き
js/firebase-config.js  Firebase の接続情報
js/control.js     操作画面の動き
js/overlay.js     配信用ページの動き
js/stats.js       分析の計算（Firebase に触らない）
js/stats-sheet.js 分析の見せ方（画面表示とPNG出力。Firebase に触らない）
js/stats-page.js  分析ページのログインと一覧
js/roster.js      名簿の整形と CSV の読み書き（Firebase に触らない）
js/teams-page.js  名簿ページの動き
css/teams.css     名簿ページの見た目
tests/            得点計算と分析のテスト
database.rules.json    セキュリティルール
```

得点計算と描画を `js/parts.js` に集約してあるので、操作画面のプレビューと配信用ページの
見え方は必ず一致する。キャンバスは 1920×1080 固定で、表示枠の大きさに合わせて拡縮する。

## セキュリティ

- 読み取りは誰でも可（配信用ページがログインなしで表示できる必要があるため）。ただし名簿（`roster`）だけはログイン必須
- 書き込みはログイン済みのユーザーのみ（`database.rules.json`）
- `js/firebase-config.js` の値は公開されても問題ないもの。誰が書き込めるかはルールで決まる
- Firebase コンソールで **ユーザーの自己登録（sign-up）を無効** にしておくこと

## 開発

```bash
python devserver.py
```

`http://localhost:8080/control.html?court=A` を開く。
`file://` で直接開くと ES モジュールとログインが動かないので、必ずローカルサーバー経由で開く。

`devserver.py` は確認用の簡易サーバー。CSS や JS を書き換えてもブラウザが古いものを
使い続けないよう、キャッシュ無効のヘッダーを付け、参照に更新時刻を自動で足す。

テスト（ブラウザもサーバーも要らない）:

```bash
node tests/score-test.mjs && node tests/stats-test.mjs && node tests/dbl-test.mjs
```

ルールの反映:

```bash
firebase deploy --only database
```
