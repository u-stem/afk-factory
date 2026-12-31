# afktory

席を離れている間に開発が進む、ローカル完結の自作ソフトウェアファクトリーです。
Bun + TypeScript 製で、サーバーと管理画面を1つのプロセスで動かします。

## 使い方

- clone した後は、リポジトリのフォルダで `./setup` を実行します
  - 必要なのは、`mise` だけです
  - Bun と依存の導入、`afktory` コマンドの PATH への設置、サービスの導入まで進みます
- 使い始めるときは、[セットアップ](./docs/guide/setup.md) から読んでください
- 自動進行を始める前に、[安全と権限](./docs/guide/safety.md) を読んでください
- GitHub の Issue からタスクを追加するときは、[GitHub の Issue から追加する](./docs/guide/issues.md) を読んでください
- ラベルを付けた GitHub の PR をレビューしてもらうときは、[PR とレビュー](./docs/guide/pull-requests.md) を読んでください
- 端末から操作するときは、[CLI（afktory）](./docs/guide/cli.md) を使えます
  - 全部のコマンドは、[CLI の詳細](./docs/reference/cli.md) にあります
- 新しいバージョンに更新するときは、[新しいバージョンに更新する](./docs/guide/upgrading.md) を読んでください
- DB とデータのフォルダの場所と、バックアップは、[データとバックアップ](./docs/guide/data.md) にあります
- 同じページは、アプリの「ドキュメント」でも読めます
- 細かい条件と例外は、[docs/reference/](./docs/reference/) にあります
- どの文書に何が書いてあるかは、[文書の地図](./docs/README.md) にあります

## 報告と参加

- 不具合の報告、要望、PR の出し方は、[開発に参加するには](./CONTRIBUTING.md) にあります
- 脆弱性は、公開の Issue に書かず、[脆弱性の報告](./SECURITY.md) に従って知らせてください

## 開発

確認コマンドと実装の方針は [CLAUDE.md](./CLAUDE.md) にまとめています。
変更を終える前に、そこに並んだ確認をすべて通してください。
clone した後は、`bunx lefthook install` で Git のフックを入れてください。
フックが何をいつ検査するかは、`lefthook.yml` にあります。

## ライセンス

このリポジトリのコードは、[MIT License](./LICENSE) の条件で使えます。
取り込んだコードの著作権表示は、[第三者の表示](./THIRD_PARTY_NOTICES.txt) にあります。
