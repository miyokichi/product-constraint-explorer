# Product Constraint Explorer — 矩形配線対の試作

**Windows の方へ**　[導入・Codex 引き継ぎ手順](WINDOWS.md) を参照してください。展開後の START.cmd でテストと GUI 起動ができます。

まず demo.html をブラウザで開きます。外部通信はありません。幅を +10 nm にすると間隔が下限に達し、Via包囲量は 2.5 nm で要求を下回ります。Overlay を「比較」にすると仮に変動上限を半減した場合を確認できます。緑の範囲は連続値で求め、スライダーは −30〜+30 nm を 1 nm 単位で表示します。画面は初期値 0 nm で開きます。

## 再計算

Python 3.12、KLayout 0.30.14 で検証。展開後に pce ディレクトリで実行します。

```sh
python -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python run.py demo.gds demo.json --delta 10 --html comparison.html > comparison.json
python -m unittest -v
```

sample.py は同梱の demo.gds を再生成します。run.py は入力GDSを変更しません。出力には入力と別のファイル名を指定してください。result.json は変更量 0 の例です。別条件では demo.json を複製し、根拠 evidence も更新してください。

## 適用範囲

- 単一トップセル。1/0 に同じX範囲・同幅の離れた水平矩形2本、2/0 に下側の配線内の矩形Via1個、3/0 にViaを含む矩形M2が1本。座標はトップセル基準の nm。他レイヤーは無視します。M2は設計上の包含確認のみ。周辺構造、電気接続、M2加工後の成立性は評価しません。
- GDR は元の設計幅と間隔に適用。変更量 Δ は中心固定の両配線の加工目標幅に加えます。目標幅 w = 設計幅 + bias_nm + Δ、最小・最大幅 w± = w ± cd_pm_nm。長さ L、膜厚 h、Via寸法は固定。Overlay はX・Y各軸の絶対偏差上限。各制約は独立に最悪値をとります。
- 1本の R [Ω] = rho_nOhm_m × L / (h × w)、最大抵抗は最小幅で計算。対の側壁 C [fF] = 8.8541878128×10⁻⁶ × epsilon_r × h × L / (Pitch − w)。一様断面・誘電体を仮定し、端部電界を無視します。配線の消失・接触が変動範囲にあるとき RC は null（UNKNOWN）。
- 最小間隔 = Pitch − 最大幅。最小M1包囲量 = min(長手端の最小余白, (最小幅 − ViaのY寸法)/2 − Y中心ずれ絶対値) − Overlay。負値ははみ出し。余裕は正が合格側、0も合格です。
- intervals_nm は各不等式を Δ について解いた閉区間。端点の null は無界、区間全体の null は解なし。fixed_failures は固定GDR違反、conflicts は交わらない制約対、feasible_nm は全制約の共通範囲。感度は ±0.01 nm の中心差分で、判定項目では実値の変化率です。角点では左右の傾きの平均になります。
- 数値は架空です。試験対象は抽出・数式・判定ロジックです。実測、既存PEX、実製品、巨大GDSでの精度・性能検証は未実施です。回路遅延や製品KPIへの換算には別途モデルが必要です。
