# afk-factory

席を離れている間に開発が進む、ローカル完結の自作ソフトウェアファクトリーです。
Bun + TypeScript 製で、サーバーと管理画面を1つのプロセスで動かします。

## 使い方

- clone した後は、リポジトリのフォルダで `./setup` を実行します
  - 必要なのは、`mise` だけです
  - Bun と依存の導入、`afkctl` の PATH への設置、サービスの導入まで進みます
- 使い始めるときは、[セットアップ](./docs/reference/setup.md) から読んでください
- 自動進行を始める前に、[安全について](./docs/reference/safety.md) を読んでください
- GitHub の Issue から作業項目を足すときは、[GitHub の Issue から足す](./docs/reference/issues.md) を読んでください
- ラベルを付けた GitHub の PR をレビューしてもらうときは、[PR のレビュー](./docs/reference/pull-request-reviews.md) を読んでください
- 端末から操作するときは、[CLI（afkctl）](./docs/guide/cli.md) を使えます
  - 全部のコマンドは、[CLI の詳細](./docs/reference/cli.md) にあります
- 新しい版に上げるときは、[新しい版に上げる](./docs/reference/upgrading.md) を読んでください
- DB とデータのフォルダの場所と、バックアップは、[データの置き場所とバックアップ](./docs/reference/data.md) にあります
- どの文書に何が書いてあるかは、[文書の地図](./docs/README.md) にあります

## 開発

確認コマンドと実装の方針は [CLAUDE.md](./CLAUDE.md) にまとめています。
変更を終える前に、そこに並んだ確認をすべて通してください。
clone した後は、`bunx lefthook install` で Git のフックを入れてください。
フックが何をいつ検査するかは、`lefthook.yml` にあります。
