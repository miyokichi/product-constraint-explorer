# Windows で PCE を始める

対象は Windows 10（1803 以降）または Windows 11 の x64 環境です。最初に ZIP を右クリックし、「すべて展開」で書き込み可能な新しいフォルダーへ展開します。例は `%USERPROFILE%\PCE` です。

## まず HTML だけで試す

`PCE.html` を Edge または Chrome で開きます。KLayout と Python のインストールは不要です。M1-02 が選択されている状態で「2レイヤー」→「最悪条件」を選べば V1-03 の包囲量が表示されます。図形を直接クリックして選択を変更できます。

別の PC で続きを確認するには「結果を保存」で JSON を保存し、同じ GDS と一緒に移します。サンプルは HTML に同梱しています。移動先で同じ GDS を開き、「工程設定」→「工程設定・解析結果 JSON を読み込む」で JSON を選択し、「保存した位置と表示条件も復元する」にチェックが入っていることを確認して適用します。入力値から再計算されます。JSON には選択箇所の座標や工程値が含まれるため、実データの場合は公開範囲に注意してください。

## KLayout と組み合わせて使う

1. **Codex から始める場合**は Windows の Codex で `START.cmd` のあるフォルダーをローカルプロジェクトとして開き、下の依頼文を貼り付けます。自分で起動する場合は `START.cmd` をダブルクリックするだけです。
2. 初回に [KLayout 公式の Windows 64bit ZIP](https://www.klayout.org/downloads/Windows/klayout-0.30.14-win64.zip) を取得し、SHA-256 を照合して `.tools` に展開します。通信量は約 356 MiB、空き容量は 2 GiB 以上を推奨します。KLayout 同梱の Python を使用します。管理者権限、別途の Python 導入、PATH や実行ポリシーの変更は必要ありません。2回目以降は展開済みのアプリを使います。
3. 自動テストを通過すると KLayout に `data\array\crossbar.gds`、ブラウザに `outputs\PCE.html` が開きます。図形の選択と計算はブラウザ内で行います。KLayout 本体で図形を編集した後は保存し、再度読み込んでください。
4. 手元の GDS を `START.cmd` にドロップすると、そのファイルを KLayout で読み込んだ `outputs\PCE-local.html` が開きます。「工程設定」でレイヤーの役割を指定してください。公開標準セルは `data\sky130` にあります。

生成 HTML には GDS の座標と階層情報が含まれます。手元の設計データと生成物は公開リポジトリにコミットせず、`local` または `outputs` に保管してください。

## PC 側の Codex に渡す依頼文

> このフォルダーは Product Constraint Explorer（PCE）の独立プロジェクトです。WINDOWS.md と README.md を読み、この Windows PC で .\START.cmd test を実行してください。公式 KLayout のポータブル版をプロジェクト内に取得して構いません。outputs\check.log で8件のテストと SKY130 の3セルの読み込みを確認し、outputs\result.json で最小間隔と Via 包囲量の競合を確認してください。失敗時は原因を切り分けて修正し、成功後は .\START.cmd でデモを開いてください。標準サンプルは仮想データです。

## 結果の確認

- `outputs\check.log` の最終行が `PASS: PCE` で始まれば成功です。画面を開かず検証するには PowerShell から `.\START.cmd test` を実行します。
- `outputs\result.json` の `conflicts` は `[["space", "enclosure"]]`、`feasible_nm` は `null` が期待値です。これは旧デモの計算結果です。クリック解析の結果はブラウザ上部の「結果を保存」から別途保存できます。
- `outputs\sky130.json` にセル名、DBU、外接矩形、レイヤー別図形数を記録します。出典は [公開データの説明](data/sky130/README.md) にあります。
- `outputs` 内の同名ファイルは再実行で更新します。残したい結果は別名で保存してください。

## すでに KLayout がある場合

KLayout 0.30.14 と Python 機能のある環境を想定しています。既存の実行ファイルを使う場合は PowerShell セッション内で次のように実際のパスを指定してください。自動取得を省略できます。

```powershell
$env:PCE_KLAYOUT_EXE = 'C:\実際のフォルダー\klayout_app.exe'
.\START.cmd test
```

## Python で開発する場合（任意）

CPython 3.12 x64 と Python Launcher がある場合は、PowerShell で次のように実行できます。GUI 用とは別の Python パッケージを仮想環境に導入します。

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --only-binary=:all: -r requirements.txt
.\.venv\Scripts\python.exe check_pc.py
.\.venv\Scripts\python.exe -X utf8 run.py demo.gds demo.json --delta 10 --html outputs\plus10.html
```

## うまくいかないとき

- 取得できない場合は [公式配布ページ](https://www.klayout.de/build.html) で `klayout-0.30.14-win64.zip` を取得し、展開せず `START.cmd` と同じ場所に置いて再実行します。公式アーカイブはプロジェクト ZIP に含まれません。
- 照合エラーの場合は該当ファイルを実行せず、公式配布物の版とダウンロードの完了を確認します。確認済み SHA-256 は `04fecd0b7386f3cd4d601f0a3082d3714e69ef2db415781736217433b1811c0d` です。
- 展開中断の場合は `.tools\klayout-0.30.14-win64` の名前を別名に変更し、短いローカルパスと空き容量を確認して再実行してください。
- 端末の運用ポリシーで起動が制限される場合は管理者に確認してください。ログがある場合は PC の Codex に `outputs\check.log` を指定して相談できます。
