# SKY130 High Density Digital Standard Cells

SkyWater 提供の公開標準セルから、未改変の GDS を3点収録しています。配布元は [google/skywater-pdk-libs-sky130_fd_sc_hd](https://github.com/google/skywater-pdk-libs-sky130_fd_sc_hd/tree/ac7fb61f06e6470b94e8afdf7c25268f62fbd7b1) です。Apache License 2.0 の全文を LICENSE に収録しています。

| セル | 配布元のファイル | 読み込み時のレイヤー・データタイプ組数 |
|---|---|---:|
| インバーター | [inv_1](https://raw.githubusercontent.com/google/skywater-pdk-libs-sky130_fd_sc_hd/ac7fb61f06e6470b94e8afdf7c25268f62fbd7b1/cells/inv/sky130_fd_sc_hd__inv_1.gds) | 22 |
| 2入力 NAND | [nand2_1](https://raw.githubusercontent.com/google/skywater-pdk-libs-sky130_fd_sc_hd/ac7fb61f06e6470b94e8afdf7c25268f62fbd7b1/cells/nand2/sky130_fd_sc_hd__nand2_1.gds) | 22 |
| リセット付き D フリップフロップ | [dfrtp_1](https://raw.githubusercontent.com/google/skywater-pdk-libs-sky130_fd_sc_hd/ac7fb61f06e6470b94e8afdf7c25268f62fbd7b1/cells/dfrtp/sky130_fd_sc_hd__dfrtp_1.gds) | 22 |

これらはビューア、セル名、レイヤー、図形数、バウンディングボックスの確認用です。各セルの DBU は 0.001 µm です。PCE のデモ用レイヤー定義や仮想物性値は適用しません。製造用のモデルや 3D NAND のデータは含まれません。
