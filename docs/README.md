# 文書の地図

この文書が、事実の種類ごとの正本の一覧である。

- 人もエージェントも、事実をどこに書くかは、この一覧で決める
- 人が afk-factory の文書を読むときは、ここから始める
- エージェントが作業を始めるときの入り口は [CLAUDE.md](../CLAUDE.md) である

事実は、種類ごとに正本を1つだけ決めて、そこに書く。
文書の書き方の決まりは、[CLAUDE.md](../CLAUDE.md) の「文書」にある。

## 正本の一覧

- コードの振る舞いと値: コードとテスト。文書に写さない
- 1か所のコードにだけ関わる理由: そのコードの横のコメント
- 使い方（必要なもの、セットアップ、起動、データの置き場所、ログインとリポジトリの設定の手順）: [README.md](../README.md)
- ファクトリーの振る舞い（状態、段階、上限、エージェントの起こし方）: [docs/factory/](./factory/)
  - 作業項目の状態と、実行の段階、失敗、やり直し: [docs/factory/pipeline.md](./factory/pipeline.md)
  - いつ着手し、どの上限で止まるか: [docs/factory/limits.md](./factory/limits.md)
  - エージェントの起こし方、渡すものと渡さないもの、拡張、安全の境界: [docs/factory/agent.md](./factory/agent.md)
- 構成と依存の規則: [docs/development/architecture.md](./development/architecture.md)
- DB の設計（テーブル、制約、マイグレーションの運用）: [docs/development/database.md](./development/database.md)
- テストの決まり: [docs/development/testing.md](./development/testing.md)
- 画面の決まり: [docs/ui/](./ui/)
  - どの画面にも共通する決まり: [docs/ui/principles.md](./ui/principles.md)
  - サイドバーとコマンドパレット: [docs/ui/sidebar.md](./ui/sidebar.md)
  - 作業項目の一覧: [docs/ui/list.md](./ui/list.md)
  - 作業項目の詳細: [docs/ui/detail.md](./ui/detail.md)
  - プロダクトのページ: [docs/ui/products.md](./ui/products.md)
  - 設定の画面: [docs/ui/settings.md](./ui/settings.md)
- 見た目: `bun ui-check` の画像
- エージェントへの作業の指示: [CLAUDE.md](../CLAUDE.md)
