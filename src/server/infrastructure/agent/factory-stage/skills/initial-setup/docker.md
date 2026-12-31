# Docker を使うとき

<!--
理由: 書かないと、サービスを `setup` で起こす設定や、DB の要るテストを外した設定になり、Docker を選んだ意味がなくなるため。
消してよい条件: この文書を外しても、DB を使うリポジトリの初期設定が、DB の要るテストを検証に入れることを確かめたとき。
-->

頼みの文が、Docker を使うと伝えたタスクだけの決まりです。
`.afktory/config.json` は、次の形にします。

```json
{
  "requires": ["docker", "confinement"],
  "services": ["docker compose up -d --wait db"],
  "setup": [
    "bun install --frozen-lockfile",
    "DATABASE_URL=mysql://root:root@127.0.0.1:3306/app bun run db:migrate"
  ],
  "checks": [
    { "name": "lint", "run": "bun run lint" },
    {
      "name": "test",
      "run": "DATABASE_URL=mysql://root:root@127.0.0.1:3306/app bun test"
    }
  ]
}
```

- `requires` には、`docker` と `confinement` の両方を、必ず書きます。
  - タスクは VM だけを使い、囲いは使いません。`SKILL.md` の「囲いの中で動くこと」は、当てはまりません。
  - `confinement` は、VM を使わずに Mac で動く点検（`scheduledChecks`）のコマンドを、囲うために要ります。
- コマンドは、この Mac ではなく、Docker の入った VM の中で流れます。
  - 流す順は、`services`、`setup`、`checks` です。前のものが落ちると、後のものは流れません。
  - ほかの決まりが「この Mac の上で」と言う所は、「VM の中で」と読み替えます。`CLAUDE.md` に書くコマンドも同じです。
- マージの後のタスクは、毎回、新しい VM から始まります。
  - 自分の手で行った準備は、残りません。
    - 例: データベースの作成、マイグレーション、`apt-get install`
  - 要る準備は、すべて `services`、`setup`、compose のファイルに書きます。
  - コミットの前に、作ったコンテナとボリュームを消し、書いたコマンドを最初から順に流して確かめます。
- 変えてよいファイルに、`.afktory/compose.yaml` が加わります。
- `services` には、検証に要るサービス（DB など）を起こすコマンドだけを書きます。
  - 10件までです。
  - 検証のたびに流すので、動いているサービスに流しても、何も起きないコマンドにします。
  - 使えるようになるまで待つコマンドにします（例: `--wait` と `healthcheck`）。
  - 依存の取得とマイグレーションは、`setup` に書きます。
- リポジトリに compose のファイルがあれば、それを使います。
  - 起こすのは、検証に要るサービスだけです。
  - なければ、`.afktory/compose.yaml` を足します。
    - `docker compose -f .afktory/compose.yaml up -d --wait` で起こします。
    - イメージは、リポジトリの文書か CI が使う版に合わせ、版を固定します。
    - パスワードは、テストだけの値にします。
- 接続先がないと飛ばされるテストは、接続先を付けて `checks` に入れます。
  - サービスのポートには、`127.0.0.1` で届きます。
  - サービスのデータは、検証をやり直しても残ります。
- VM には、mise、Node.js、Bun、Python、uv があります。
  - リポジトリの `mise.toml` に書いた版は、mise が入れます。
  - `mise.toml` がなく、リポジトリが別の版を求めるなら、`setup` の最初に、その版を入れるコマンドを書きます。
    - 例: `mise use --global node@22`
  - OS のライブラリが要るなら、`setup` に書きます。
    - 例: `sudo apt-get update`、`sudo apt-get install -y libnss3`
  - この2つは、作業ツリーの外に書き込みますが、VM の中だけなので、入れてかまいません。
