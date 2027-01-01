# afktory

[![CI](https://img.shields.io/github/actions/workflow/status/u-stem/afktory/ci.yml?branch=main&label=CI&logo=github)](https://github.com/u-stem/afktory/actions/workflows/ci.yml)
[![最新のリリース](https://img.shields.io/github/v/release/u-stem/afktory)](https://github.com/u-stem/afktory/releases/latest)
[![ライセンス](https://img.shields.io/github/license/u-stem/afktory)](./LICENSE)
[![動く環境: macOS](https://img.shields.io/badge/platform-macOS-lightgrey?logo=apple)](./docs/guide/setup.md#必要なもの)
[![Claude Code](https://img.shields.io/badge/Claude_Code-d97757?logo=claude&logoColor=white)](https://claude.com/product/claude-code)
[![Bun](https://img.shields.io/badge/Bun-f472b6?logo=bun&logoColor=white)](https://bun.com/)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)

席を離れている間に開発が進む、Mac で動く自作ソフトウェアファクトリーです。
積んだタスクを Claude Code のエージェントが実装し、GitHub に PR を作ります。

1. やってほしいことをタスクとして追加し、自動進行を始めます
2. エージェントがコードを書き、検証を通ると、ファクトリーが PR を作ります
3. 戻ったら PR を読み、マージするかを自分で決めます

- 動く環境: macOS
- 使うのに必要なもの: mise、git 2.38 以上、Claude Code、GitHub のアカウント
  - 用意のしかたは、[セットアップ](./docs/guide/setup.md#必要なもの) にあります
  - 画面を見るだけなら、[見本で試す](#見本で試す) のとおり、mise と git だけで足ります
- エージェントの権限: あなたの Mac で、あなたのアカウントの権限で動きます
  - 何に届くかは、[安全と権限](./docs/guide/safety.md) にあります

## 見本で試す

作り物のデータが入った画面を、手元の Mac で開けます。
サービスは入れず、GitHub と Claude へのログインも、Claude Code も要りません。

必要なのは、macOS と、次の2つだけです。

- [mise](https://mise.jdx.dev/)
  - `mise` コマンドが PATH にあれば足り、`mise activate` の設定は要りません
- git

1. clone して、見本を開きます
   - 初回は、Bun と依存をダウンロードします

   ```bash
   git clone https://github.com/u-stem/afktory.git
   cd afktory
   mise install bun
   mise exec bun -- bun install --frozen-lockfile
   mise exec bun -- bun preview
   ```

2. `Serving the seeded factory at` の後ろに出た URL を、ブラウザで開きます
   - URL は `http://127.0.0.1:` で始まり、番号は起動のたびに変わります
   - その下に、開ける画面のパスの長い一覧が出るので、上へスクロールして探します
3. 見終えたら、端末で Ctrl-C を押して止めます
   - 見本のデータは、止めると消えます

`command not found: mise` と出たときは、`mise` を PATH に足します。
公式のインストーラーで入れたときは、次を実行してから、止まったコマンドからやり直します。

```bash
export PATH="$HOME/.local/bin:$PATH"
```

- 効くのは、実行した端末の中だけです

`mise` が `not trusted` と出して止まったときは、`mise.toml` の中身を確認してください。
問題がなければ、次を実行してから、止まったコマンドからやり直します。

```bash
mise trust mise.toml
```

- 上端の「内部エラーが急に増えています」の知らせも、作り物です
- 見本のタスクは、実際には進みません
  - 自動進行を有効にしても、動くのは偽の `claude` と `gh` です
- 見本の PR や Issue は、実在しません
  - リンクを押すと、本物の GitHub のサイトが開きます
- 普段使う afktory のデータ、ログイン、動いているサーバーには触れません

気に入ったら、同じフォルダで `./setup` を実行すると、実際に使い始められます。
手順は、[セットアップ](./docs/guide/setup.md) にあります。

## 使い方

- clone した後は、リポジトリのフォルダで `./setup` を実行します
  - `./setup` を動かすのに必要なのは、`mise` だけです
  - Bun と依存の導入、`afktory` コマンドの PATH への設置、サービスの導入まで進みます
- 使い始めるときは、[セットアップ](./docs/guide/setup.md) から読んでください
- 自動進行を始める前に、[安全と権限](./docs/guide/safety.md) を読んでください
  - エージェントは、作業のフォルダの外のファイル、`gh` のログイン、SSH の鍵にも届きます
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

Bun + TypeScript 製で、サーバーと管理画面を1つのプロセスで動かします。
確認コマンドと実装の方針は [CLAUDE.md](./CLAUDE.md) にまとめています。
変更を終える前に、そこに並んだ確認をすべて通してください。
clone した後は、`bunx lefthook install` で Git のフックを入れてください。
フックが何をいつ検査するかは、`lefthook.yml` にあります。

## ライセンス

このリポジトリのコードは、[MIT License](./LICENSE) の条件で使えます。
取り込んだコードの著作権表示は、[第三者の表示](./THIRD_PARTY_NOTICES.txt) にあります。
