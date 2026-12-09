# 拡張リポジトリ

afk-factory のプロダクトに結ぶ、拡張リポジトリです。
ここに置いたファイルは、そのプロダクトのすべての作業項目の実行に、追加の設定として渡ります。
置き方の全体は、afk-factory の `docs/guide/repositories.md` の「拡張リポジトリ」にあります。

## 置くもの

リポジトリの直下に、次のファイルを置きます。
どれも、なくてかまいません。

| ファイル                 | 中身                                             |
| ------------------------ | ------------------------------------------------ |
| `instructions.md`        | エージェントへの指示                             |
| `skills/<名前>/SKILL.md` | skill。フォルダごと渡します                      |
| `agents/<名前>.md`       | サブエージェント                                 |
| `mcp.json`               | MCP サーバー                                     |
| `settings.json`          | `permissions.allow` と `permissions.deny` の規則 |
| `pr-template.md`         | PR の本文のテンプレート                          |
| `hooks/hooks.json`       | フックの定義。`hooks/` をフォルダごと渡します    |

このリポジトリには、まだ `settings.json` しかありません。
必要になったものを、1つずつ足してください。
次の節に、種類ごとの例があります。

### 指示

`instructions.md` の例です。

```markdown
# プロダクトの指示

- 公開する文章は、です・ます調で書く
- 新しい依存を足す前に、理由を PR の本文に書く
```

- 作業するリポジトリの指示が優先されます
- 指示は、エージェントへの依頼です
  - 守られる保証はありません

### skill

`skills/release-notes/SKILL.md` の例です。

```markdown
---
name: release-notes
description: リリースノートを書くときに使う
---

# リリースノート

1. 前のタグからマージされた PR を並べる
2. 機能、修正、その他に分ける
```

- `skills/<名前>/` の中のファイルは、フォルダごと渡します
- skill の本文に `` !`コマンド` `` と書いても、動きません

### サブエージェント

`agents/reviewer.md` の例です。

```markdown
---
name: reviewer
description: 差分を読み、指摘を重要な順に並べる
tools: Read, Grep, Glob
---

差分を読み、バグと読みにくさを、重要な順に指摘します。
```

### MCP サーバー

`mcp.json` の例です。

```json
{
  "mcpServers": {
    "docs": {
      "command": "docs-server",
      "args": ["--stdio"]
    }
  }
}
```

- コマンドで起動するサーバーは、あなたの Mac の上で動きます
- 同じ名前のサーバーは、作業するリポジトリのものが優先されます

### 権限の規則

`settings.json` の例です。

```json
{
  "permissions": {
    "allow": ["Bash(bun test:*)"],
    "deny": ["WebFetch"]
  }
}
```

- 必ず効くのは、`deny` だけです
- このリポジトリの `settings.json` は、規則が空です

### PR のテンプレート

`pr-template.md` の例です。

```markdown
## 概要

## 確認したこと
```

- 作業するリポジトリにテンプレートがないときに使います
- 置くと、ファクトリーの本体のテンプレートの代わりになります

### フック

`hooks/hooks.json` の例です。

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          {
            "type": "command",
            "command": "sh \"${CLAUDE_PLUGIN_ROOT}/hooks/guard.sh\"",
            "timeout": 10
          }
        ]
      }
    ]
  }
}
```

`hooks/guard.sh` の例です。

```sh
#!/bin/sh
# 強制 push を含む Bash の呼び出しを、終了コード 2 で止める
if grep -q 'git push --force'; then
  echo "force push is blocked" >&2
  exit 2
fi
```

- フックは、`hooks/hooks.json` だけに書きます
- 呼ぶスクリプトは、`${CLAUDE_PLUGIN_ROOT}/hooks/<パス>` の形で書きます
  - `hooks/` の下を指します
- `type` は、`command` だけです

## 読まないもの

- 上の表にないファイル
  - この `README.md` も、読みません
- `CLAUDE.md` と `.claude/`
  - このリポジトリ自身で作業するときのものなので、渡しません
- `settings.json` の `hooks`、`env`、`model`
  - フックは、`hooks/hooks.json` に書きます

## 信頼について

- フックのコマンドと、コマンドで起動する MCP サーバーは、あなたの Mac で動きます
  - あなたのユーザーとして、そのプロダクトのすべての実行で動きます
- このリポジトリに push できる人は、そのプロダクトのすべての実行に影響できます
  - push できる人を、信頼できる人に絞ってください
- 部品の名前は、作業するリポジトリの PR の本文に載ります
  - 公開のリポジトリでは、誰にでも見えます
  - 指示の中身は、載りません

## 間違えたとき

読めないファイルや、形の合わないファイルがあると、そのプロダクトの作業項目は着手しません。
どのファイルが悪いかは、afk-factory の設定の画面の「拡張リポジトリ」の行に出ます。
直して既定のブランチに入れると、しばらくして自動で確かめ直します。
