# 自動進行と設定

ファクトリーは、待機中の作業項目を、エージェント（`claude -p`）に進めさせます。

- 作業項目がどう進むかは、[docs/factory/pipeline.md](../factory/pipeline.md) にあります
- いつ着手し、どの上限で止まるかは、[docs/factory/limits.md](../factory/limits.md) にあります
- 始める前に、[safety.md](./safety.md) を読んでください

## 自動進行

- サイドバーの下にある「自動進行を始める」「自動進行を止める」のボタンで、入れたり切ったりします
- ⌘K（Ctrl+K）の「自動進行を始める」「自動進行を止める」でも切り替えられます

## 設定

ほかの設定は、設定の画面（`/settings`）の「エージェント」の節で変えます。

同じ設定は、`PATCH /api/factory/settings` でも変えられます。

| キー                    | 中身                                                            |
| ----------------------- | --------------------------------------------------------------- |
| `autoRun`               | 自動進行を行うか                                                |
| `timeLimitMinutes`      | 1つの作業項目に使える時間の上限（分）                           |
| `budgetUsd`             | 1つの作業項目に使える金額の上限（米ドル）                       |
| `usageThresholdPercent` | Claude の5時間の利用枠の使用率（%）が、これに達したら着手しない |
| `reviewBacklogLimit`    | 確認待ちの作業項目が、この数に達したら着手しない                |

- 送ったキーだけが変わります
- 今の設定と状態は、`GET /api/factory` で読めます

## やり直す

失敗か中止の作業項目を待機中に戻す方法は、[docs/factory/pipeline.md](../factory/pipeline.md) の「やり直す」にあります。
