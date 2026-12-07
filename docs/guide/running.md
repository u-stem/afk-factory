# 起動とデータの置き場所

## 起動

```bash
bun dev    # 開発サーバー（ホットリロードあり）
bun start  # 本番モード
```

サーバーは `127.0.0.1` だけで待ち受けます。

- `bun start` は `http://127.0.0.1:23500` で待ち受けます
- `bun dev` は、メインの checkout では `http://127.0.0.1:23501` で待ち受けます
- `bun dev` は、git の worktree では 23502 から 23509 の最初の空きポートで待ち受けます
- `PORT` 環境変数を指定すると、どの場合でもそのポートで待ち受けます

ポートが使用中のときの動きは、次のとおりです。

- `bun start` は、23500 が使用中なら止まります
- メインの checkout の `bun dev` は、23501 が使用中なら止まります
- worktree の `bun dev` は、23502 から 23509 のすべてが使用中のときだけ止まります
- `PORT` を指定したときは、そのポートが使用中なら止まります

## データの置き場所

作業項目などのデータは、SQLite の DB に保存します。
DB の場所の決まりは、[docs/development/database.md](../development/database.md) の「DB の場所」にあります。

エージェントの作業に使うフォルダは、DB とは別に置きます。

- `bun start` は、`${XDG_DATA_HOME:-~/.local/share}/afk-factory/` の下の `repos/`、`runs/`、`read-only/` を使います
- `bun dev` は、`${XDG_DATA_HOME:-~/.local/share}/afk-factory-dev/` の下の `repos/`、`runs/`、`read-only/` を使います
- `bun dev` の `repos/`、`runs/`、`read-only/` は、リポジトリの外に置きます
  - 実行の中のコマンドが、afk-factory のフォルダを親としてたどらないようにするためです
- `repos/` には、作業するリポジトリの複製を置きます
- `runs/` には、実行ごとの場所を置きます
  - 中身は、[docs/factory/pipeline.md](../factory/pipeline.md) の「実行ごとに残るもの」にあります
- `read-only/` には、読むだけの実行ごとの場所を置きます
  - 終わると消します
  - サーバーの起動のときに、途中で残って 2 時間を過ぎた場所も消します（[docs/factory/agent.md](../factory/agent.md) の「読むだけの実行」）
- `AFK_FACTORY_DATA_DIR` 環境変数で、この3つを置くフォルダを変えられます
- Claude のログインの置き場は、[setup.md](./setup.md) の「ログイン」のコマンドにあります
- `XDG_DATA_HOME` 環境変数が絶対パスなら、`~/.local/share` の代わりにそれを使います
- 相対パスの `XDG_DATA_HOME` は無視し、`~/.local/share` を使います
  - XDG Base Directory の決まりに従うためです

## スリープの防止

ファクトリーは、仕事を進めているあいだ、Mac がスリープしないようにします。初めから入っています。

- 設定の画面の「エージェント」のページ（`/settings/agent`）の「スリープの防止」のスイッチで、防ぐのをやめられます
  - 切ると、防ぐのをやめます。もう一度入れると、また防ぎます
- ⌘K（Ctrl+K）の「スリープを有効にする」「スリープを無効にする」でも切り替えられます
  - 「スリープを有効にする」は、防ぐのをやめます
  - 「スリープを無効にする」は、防ぎます
- 切り替えは、すぐ効きます
- macOS の `caffeinate` を使います。ない環境では、防ぎません

ふたを閉じると、Mac はスリープします。ファクトリーには、これを防げません。

- 席を離れるときは、ふたを開けたままにしてください
- ふたを閉じたまま動かすときは、電源と外部のディスプレイをつないでください

どんなときに防ぐかは、[docs/factory/limits.md](../factory/limits.md) の「スリープの防止」にあります。
