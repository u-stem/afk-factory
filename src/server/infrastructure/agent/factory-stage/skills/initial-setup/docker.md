# Docker を使うとき

<!--
理由: 書かないと、サービスを `setup` で起こす設定や、DB の要るテストを外した設定になり、Docker を選んだ意味がなくなるため。
消してよい条件: この文書を外しても、DB を使うリポジトリの初期設定が、DB の要るテストを検証に入れることを確かめたとき。
-->

頼みの文が、Docker を使うと伝えたタスクだけの決まりです。
`.afk-factory/config.json` は、次の形にします。

```json
{
  "requires": ["docker"],
  "services": ["docker compose up -d --wait db"],
  "setup": ["bun install --frozen-lockfile", "bun run db:migrate"],
  "checks": [
    { "name": "lint", "run": "bun run lint" },
    {
      "name": "test",
      "run": "DATABASE_URL=mysql://root:root@127.0.0.1:3306/app bun test"
    }
  ]
}
```

- コマンドは、この Mac ではなく、Docker の入った VM の中で流れます。
  - 流す順は、`services`、`setup`、`checks` です。前のものが落ちると、後のものは流れません。
- 変えてよいファイルに、`.afk-factory/compose.yaml` が加わります。
- `services` には、検証に要るサービス（DB など）を起こすコマンドだけを書きます。
  - 検証のたびに流すので、動いているサービスに流しても、何も起きないコマンドにします。
  - 使えるようになるまで待つコマンドにします（例: `--wait` と `healthcheck`）。
  - 依存の取得とマイグレーションは、`setup` に書きます。
- リポジトリに compose のファイルがあれば、それを使います。
  - 起こすのは、検証に要るサービスだけです。
  - なければ、`.afk-factory/compose.yaml` を足します。
    - `docker compose -f .afk-factory/compose.yaml up -d --wait` で起こします。
    - イメージは、リポジトリの文書か CI が使う版に合わせ、版を固定します。
    - パスワードは、テストだけの値にします。
- 接続先がないと飛ばされるテストは、接続先を付けて `checks` に入れます。
  - サービスのポートには、`127.0.0.1` で届きます。
  - サービスのデータは、検証をやり直しても残ります。
- VM には、mise、Node.js、Bun、Python、uv があります。
  - リポジトリの `mise.toml` に書いた版は、mise が入れます。
