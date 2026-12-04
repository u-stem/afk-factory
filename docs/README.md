# 文書の地図

この文書は、人が afk-factory の文書を読むときの入り口である。
エージェントの入り口は [CLAUDE.md](../CLAUDE.md) である。

事実は、種類ごとに正本を1つだけ決めて、そこに書く。
同じ事実を2か所には書かない。

## 正本の一覧

- [README.md](../README.md): 使い方。必要なもの、セットアップ、起動、データの置き場所、ログインとリポジトリの設定の手順
- [docs/factory/pipeline.md](./factory/pipeline.md): 作業項目の状態と、実行の段階（準備、実装、検証、直し、PR）、失敗、やり直し
- [docs/factory/limits.md](./factory/limits.md): ファクトリーがいつ着手し、どの上限で止まるか
- [docs/factory/agent.md](./factory/agent.md): エージェントの起こし方、渡すものと渡さないもの、拡張、安全の境界
- [docs/architecture.md](./architecture.md): 構成と依存の規則
- [docs/database.md](./database.md): DB の設計（テーブル、制約、マイグレーションの運用）
- [docs/testing.md](./testing.md): テストの決まり
- [docs/ui.md](./ui.md): 画面の横断的な決まり
- `bun ui-check` の画像: 見た目
- [CLAUDE.md](../CLAUDE.md): エージェントへの作業の指示
- コードとテスト: コードの振る舞いと値
- コードの横のコメント: 1か所のコードにだけ関わる理由

## 文書に書かないもの

- 経緯は書かない。経緯は、コミットと PR の本文に残る
- 仕様書や実装計画などの作業用の文書は、`docs/superpowers/` に置き、コミットしない
