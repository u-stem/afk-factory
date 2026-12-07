# リポジトリの準備

この文書が、リポジトリの準備（`.afk-factory/config.json` の案作りから承認まで）の流れの SSOT である。

## 準備の流れ

- 準備は、作業項目ではなく、GitHub のリポジトリに付く
  - 作業項目の流れに、例外を入れないため
- 見分け方は、CI の受け入れと同じく、GitHub の ID（なければ大文字と小文字を区別しない名前）である
  - SSOT は `src/server/domain/repository-identity.ts` の `isSameRepository` である
- 同じリポジトリを複数のプロダクトに登録していれば、準備は1つを共有する
- 状態と1回の試みの値の SSOT は `src/server/domain/repository-preparation.ts` である
  - 1回の試みの `failure_detail` は、失敗の説明に加えて、案作りを捨てた試みの理由も持つ
- 承認から PR までは、まだない

## 案の形

- エージェントは、決まった形で、`setup`、`checks`（名前とコマンド）、`prTemplate`、`protectedPaths`、入れなかったコマンドを返す
- 形は、今の `config.json` の読み方（`src/server/infrastructure/repo-config.ts` の `repoConfigSchema`）で確かめ、その上に次の上限を掛ける
  - 余計な欄は断る
  - コマンドは、印字できる ASCII（0x20〜0x7E）だけにする
  - 空白だけのコマンドは断る
  - 検証の名前は `[A-Za-z0-9._-]{1,40}` にする
  - 理由とパスには、制御文字を入れない（日本語のパスは通す）
  - 件数と長さの上限の値の SSOT は `src/server/infrastructure/agent/config-draft-format.ts` である
- コマンドごとに、選んだ理由と出どころ（読んだファイルのパスと、その中の場所）を返す
  - 理由と出どころは、エージェントの確かめていない説明である
- シェルの記号を含むコマンドは、案に入れず、入れなかったコマンドに回す
  - 記号は、`;`、`&`、`|`、`$`、`<`、`>`、`(`、`)`、`\`、`'`、`"`、バッククォート
  - 一覧の SSOT は `src/server/domain/config-draft.ts` の `SHELL_SYMBOLS` である
  - 人が、必要なら手で足す
  - エージェントの案にだけ掛ける
- 挙げた出どころのパスが、読んだコミットになければ、出どころを出さない
- 前の試みの案にあった検証が消えていたら、消えた検証として並べる
- 仕上げの SSOT は `src/server/domain/config-draft.ts` の `finishDraft` である
