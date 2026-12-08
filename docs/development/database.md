# DB の設計

この文書が、DB の設計の SSOT である。

ファイルの置き場所と層の規則は `docs/development/architecture.md` にある。

## テーブル

### work_items

| 列            | 型      | 意味                                                                                                                                 |
| ------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `id`          | text    | 主キー。NOT NULL                                                                                                                     |
| `title`       | text    | タイトル。NOT NULL                                                                                                                   |
| `kind`        | text    | 種別。NOT NULL                                                                                                                       |
| `description` | text    | 説明。NOT NULL。ないときは空文字を入れる                                                                                             |
| `position`    | integer | 並び順。NOT NULL                                                                                                                     |
| `status`      | text    | 状態。NOT NULL                                                                                                                       |
| `created_at`  | integer | 作成した時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）                                                                               |
| `updated_at`  | integer | 項目自身の値を最後に変えた時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）。作ったときは `created_at` と同じ。並び順の変更では変えない |
| `deleted_at`  | integer | 削除の印を付けた時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら生きている項目                                                        |
| `number`      | integer | 作った順の通し番号。NOT NULL。一意。消した項目の番号を再び使わない                                                                   |
| `product_id`  | text    | 属するプロダクト。`products.id` への外部キー。NULL なら未定                                                                          |
| `repository`  | text    | 選んだリポジトリの正式な表記（`owner/name`）。NULL なら選んでいない                                                                  |
| `finished_at` | integer | 完了か中止になった時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら終わっていない                                                      |
| `source`      | text    | 作った入口。NOT NULL。既定値 `ui`。`ui`（画面）、`mcp`（MCP の入口）、`cli`（CLI）                                                   |

- `number` は、作業項目を作った順に 1 から振る
  - 振るのは保存先で、追加と同じトランザクションの中で `counters` の値を進めて使う
  - 一意の索引を置く
  - 消した項目の番号は、完全に消した後も再び使わない
- `product_id` の NULL は、未定という正式な状態である
  - 思いついた時点では、どのプロダクトの話か決まっていないことがあるため
- `product_id` に索引を置く
  - 外部キーの子の列で、プロダクトを完全に消すときの確かめと、属する作業項目の件数の読み出しが、表を総なめにしないため
- `source` は、作業項目を作るときに、入口が決めて書く
  - 決め方は [entries.md](./entries.md) の「入口の作り」にある
  - 作った後は変えない
  - 値は domain が決める（`src/server/domain/work-item.ts` の `WORK_ITEM_SOURCES`）
  - CHECK 制約は付けない（「列と制約の決まり」）
  - 既定値 `ui` を DB に持たせるのは、行のある表に NOT NULL の列を、1つのマイグレーションで足すため
    - 既にある行は、画面から作ったものとして扱う
- `repository` は、リポジトリの ID ではなく、正式な表記で持つ
  - リポジトリは、外すと行を消し、元に戻すと新しい ID で登録し直すため
  - 表記で持てば、外して元に戻したときに、選んだリポジトリも戻る
- プロダクトを変えたら、`repository` を NULL に戻す
  - 前のプロダクトのリポジトリは、新しいプロダクトでは選べないため
  - リポジトリも一緒に送ったときは、送った値にする
- 所属を変えたら、`updated_at` を進める
  - プロダクトは、項目自身の値として扱うため
  - 完全な消去で所属を外すときは、進めない（「削除」を参照）
- 状態を移しても、`updated_at` は変えない
  - 状態は、項目自身の値ではなく、ファクトリーの進み具合であるため
  - 状態を移すときは、今の状態が期待した値のときだけ書く
- `finished_at` は、完了か中止に移すときに書く
  - 完了と中止へ移せる元の状態は、domain の状態の遷移が決める
  - 書く時刻は、完了か中止になった時刻である
  - PR の結果で移したときは、その結果を取り込んだ時刻である
  - 利用者が中止したときは、中止した時刻である
- 終わっていない状態へ移すときは、`finished_at` を NULL に戻す
  - 中止からやり直した項目が、終わった項目として残らないため
  - 中止を元に戻した項目も、同じく NULL に戻る
- `finished_at` に索引を置く
  - 完了の一覧を、終わった新しい順に、件数を区切って読むため
- `status` に索引を置く
  - 確認待ちと一時停止の件数を、次の2つで数えるため
    - `LIVE_POLLING_INTERVAL_MS` ごとの状態の読み出し
    - `START_INTERVAL_MS` ごとの着手の前の確かめ
  - 2つの定数は、それぞれ次のファイルにある
    - `LIVE_POLLING_INTERVAL_MS`: `src/client/features/factory/lib/live-polling.ts`
    - `START_INTERVAL_MS`: `src/server/main.ts`
  - 件数は、行を読まずに `COUNT` で数える

### products

| 列           | 型      | 意味                                                                                                                             |
| ------------ | ------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `id`         | text    | 主キー。NOT NULL                                                                                                                 |
| `name`       | text    | 名前。NOT NULL                                                                                                                   |
| `created_at` | integer | 作った時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）                                                                             |
| `updated_at` | integer | 名前を最後に変えた時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）。作ったときは `created_at` と同じ。リポジトリの増減では変えない |
| `deleted_at` | integer | 削除の印を付けた時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら生きているプロダクト                                              |

- `name` は、生きている行の中で一意にする（`deleted_at IS NULL` の部分 UNIQUE インデックス）
  - 消したプロダクトと同じ名前を、新しく付けられるようにするため
  - 大文字と小文字は区別する
- 並びは、作った順にする
  - 同じ時刻なら、ID の順にする

### repositories

| 列                   | 型      | 意味                                                                                                                   |
| -------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------- |
| `id`                 | text    | 主キー。NOT NULL                                                                                                       |
| `product_id`         | text    | 属するプロダクト。NOT NULL。`products.id` への外部キー                                                                 |
| `full_name`          | text    | GitHub の `owner/name`。NOT NULL。GitHub が返した正式な表記で持つ                                                      |
| `github_id`          | text    | GitHub のリポジトリの ID（GraphQL のノードの ID）。NULL なら、ID を持つ前に登録した行                                  |
| `check_result`       | text    | 最後に GitHub で確かめた結果。`ok` か、使ってはいけない理由。NULL なら、まだ確かめていない                             |
| `checked_at`         | integer | 最後に GitHub で確かめた時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら、まだ確かめていない                            |
| `ci_exposure`        | text    | 最後に CI の状態を調べて見つかったものの一覧の JSON 文字列。NULL なら、まだ調べていない                                |
| `ci_checked_at`      | integer | 最後に CI の状態を調べた時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら、まだ調べていない                              |
| `ci_actions_enabled` | integer | 最後に CI の状態を調べたときに、Actions が有効だったか（boolean）。NULL ならまだ調べていないか、この列を足す前に調べた |
| `created_at`         | integer | 登録した時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）                                                                 |

- `(product_id, full_name)` は一意にする
  - 正式な表記で持つので、入力の大文字小文字の違いも同じ値になる
- `(product_id, github_id)` は、`github_id` が NULL でない行の中で一意にする（部分 UNIQUE インデックス）
  - 同じプロダクトに、改名の前と後の名前で、同じリポジトリを2つ登録しないため
- `github_id` は、改名や移動をしても変わらない
  - 同じリポジトリと分かるので、名前が変わったことを見つけられる
- `github_id` のない行は、着手の前の確かめで、名前で問い合わせて埋める
- `check_result` と `checked_at` は、着手の前に、GitHub に問い合わせずに済ませるために持つ
  - 再開の前には使わない（[limits.md](../factory/limits.md) の「再開」）
  - 使い回してよい長さと、使い回す結果の決まりは、`src/server/domain/github-cache.ts` にある
  - 確かめたら、同じ `github_id` を持つ、すべての行に書く
  - 名前の書き戻しは、リポジトリの準備の試み（`repository_preparations`）にも、同じトランザクションで書く
  - 使ってよいという結果は、今の名前に書き戻せた行にだけ書く
    - 書き戻せずに古い名前のまま残った行は、結果を NULL にする
    - 書き戻せないときは、[limits.md](../factory/limits.md) の「リポジトリの確かめ方」にある
  - 登録と元に戻すでは、結果を書かない
    - 登録の直後に権限を外されても、使い回す長さを待たずに気づくため
  - 登録した行の結果は、着手の前の最初の確かめで、問い合わせて書く
  - `check_result` の値は、domain が決める
  - CHECK 制約は付けない（「列と制約の決まり」）
- 1つのリポジトリを、複数のプロダクトに登録できる
- 並びは、`full_name` の順にする
  - 大文字と小文字を区別せずに並べる
  - 区別せずに同じなら、区別した順にする
  - 外して元に戻したときに、元の位置に戻るようにするため
- `ci_exposure` と `ci_checked_at` は、次の2つのために持つ
  - 画面に CI の状態を出す
  - 着手の前に GitHub に問い合わせずに済ませる
- `ci_exposure` と `ci_checked_at` の決まりは、次のとおりである
  - 使い回す決まりは、`src/server/domain/ci-exposure.ts` の `reusableCiExposure` にある
  - 調べた行にだけ書く
    - 同じ `github_id` を持つほかの行には書かない
  - 中身の形は、domain の `CiFinding` である
  - 読み戻すときに zod で確かめ、形が違えば例外にする
  - gh で調べられなかったときは、書かない
- `ci_actions_enabled` が NULL の行は、Actions が有効だったとみなす
  - 有効とみなすと、CI のファイルの変更で push が止まり、安全であるため
- 既定のブランチや複製の場所は持たない
  - 既定のブランチは変わりうるため

### repository_ci_acceptances

| 列           | 型      | 意味                                                                                                     |
| ------------ | ------- | -------------------------------------------------------------------------------------------------------- |
| `id`         | text    | 主キー。NOT NULL                                                                                         |
| `product_id` | text    | 受け入れたプロダクト。NOT NULL。`products.id` への外部キー                                               |
| `github_id`  | text    | 受け入れたときの、リポジトリの GitHub の ID。NULL なら、ID を持たない行の受け入れ                        |
| `full_name`  | text    | 受け入れたときの、リポジトリの `owner/name`。NOT NULL                                                    |
| `choice`     | text    | 人が選んだ進め方。NOT NULL。`accept`（止めずに進める）か `hold_ci_files`（ワークフローの変更だけ止める） |
| `accepted`   | text    | 受け入れた、見つかったものの一覧の JSON 文字列。NOT NULL                                                 |
| `decided_at` | integer | 受け入れた時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）                                                 |

- 人が、CI の危険を受け入れた記録である
- 行は足すだけにする
  - 書き換えない
- 消すのは、プロダクトを完全に消すときだけである（「削除」の「プロダクトとリポジトリ」）
  - `product_id` の外部キーが、プロダクトの削除を止めるため
- `repositories` の行を、外部キーで指さない
  - リポジトリを外すと `repositories` の行は消えるが、受け入れの記録は残すため
  - 外して「元に戻す」で登録し直しても、受け入れが効き続けるため
- どのリポジトリの受け入れかは、プロダクトと GitHub の ID で見分ける
  - どちらかが ID を持たなければ、大文字と小文字を区別せずに名前で見分ける
  - 見分け方の SSOT は、`src/server/domain/ci-exposure.ts` の `latestAcceptance` である
- 効くのは、そのリポジトリの最新の受け入れだけである
  - 新しさは、`decided_at` の順、同じなら `id` の順で決める
- `choice` の値は domain が決める
  - CHECK 制約は付けない（「列と制約の決まり」）
- `accepted` は、読み戻すときに zod で確かめ、形が違えば例外にする
- `product_id` に索引を置く
  - 外部キーの子の列で、プロダクトを完全に消すときの確かめと、プロダクトごとの読み出しが、表を総なめにしないため

### repository_preparations

| 列                   | 型      | 意味                                                                                       |
| -------------------- | ------- | ------------------------------------------------------------------------------------------ |
| `id`                 | text    | 主キー。NOT NULL                                                                           |
| `github_id`          | text    | リポジトリの準備の対象の、GitHub の ID。NULL なら、ID を持たない行。改名の書き戻しで埋める |
| `full_name`          | text    | リポジトリの準備の対象の、`owner/name`。NOT NULL。改名の書き戻しで書き換える               |
| `trigger`            | text    | 試みを始めたもの。NOT NULL。`auto`（ファクトリー）か `human`（人の「作り直す」）           |
| `state`              | text    | 試みの状態。NOT NULL                                                                       |
| `version`            | integer | 承認待ちに入るたびに上げる版の番号。NOT NULL                                               |
| `draft`              | text    | 仕上げた案の JSON 文字列。NULL なら、まだ案がない                                          |
| `base_sha`           | text    | 案作りが読んだコミット。NULL なら、順番待ち                                                |
| `session_id`         | text    | 案作りのセッションの ID。NULL なら、知らされていない（始める前か、サーバーが止まった）     |
| `cost_usd`           | real    | セッションの費用の合計（米ドル）。NULL なら、知らされていない                              |
| `active_ms`          | integer | エージェントが動いていた時間（ミリ秒）。NOT NULL                                           |
| `failure_kind`       | text    | 失敗の種類。NULL なら、失敗していない                                                      |
| `failure_detail`     | text    | 失敗の詳しい理由。捨てた試みでは、捨てた理由。NULL なら、ない                              |
| `approval`           | text    | 人が承認した設定の JSON 文字列。NULL なら、承認していない                                  |
| `approval_claude_md` | integer | 承認が、案の `CLAUDE.md` を足すとしたか。NOT NULL。既定は 0                                |
| `verified_sha`       | text    | 案の確かめが読んだコミット。NULL なら、まだ確かめていない                                  |
| `commit_sha`         | text    | PR にするために作ったコミット。NULL なら、まだ作っていない                                 |
| `verification`       | text    | 案の確かめで流したコマンドと結果の JSON 文字列。NULL なら、まだ流していない                |
| `notice`             | text    | 人に見せる知らせの JSON 文字列。NULL なら、知らせはない                                    |
| `branch`             | text    | PR のブランチ。NULL なら、まだ作っていない                                                 |
| `pr_number`          | integer | PR の番号。NULL なら、まだ作っていない                                                     |
| `pr_url`             | text    | PR の URL。NULL なら、まだ作っていない                                                     |
| `created_at`         | integer | 試みを作った時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）                                 |
| `updated_at`         | integer | 最後に書き換えた時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）                             |
| `finished_at`        | integer | 終わった時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら、終わっていない                    |

- リポジトリの準備の、1回の試みに1行である
  - 流れは [preparation.md](../factory/preparation.md) にある
- リポジトリごとに、最新の行が効く
  - 新しさは、`created_at` の順、同じなら `id` の順で決める
  - 最新の行は、保存先が SQL で選び、JSON の列を確かめて読み戻すのは、その1行だけである（`PreparationRecords.latest`）
    - 履歴は増え続けるので、次の2つでは、すべての行を読み戻さない
      - `LIVE_POLLING_INTERVAL_MS` ごとの状態の読み出し
      - `START_INTERVAL_MS` ごとの着手の前の確かめ
    - すべての行を読む `list` は、履歴を使う処理（案作りを始めるとき、PR の取り込み、止まった試みの片付け）だけが使う
  - `(github_id, created_at, id)` に索引を置く
    - ID を持つリポジトリの最新の行を、索引だけで1行引くため（一時的な並べ替えもしない）
    - ID を持たない行は、同じ索引の `github_id IS NULL` の範囲を調べ、名前が合う最新の1行を選ぶ
      - ID を持たない行は、ID を書き戻す前の古い行だけなので、少ない
    - リポジトリが ID を持たないときは、名前で表全体を調べる
  - 名前は、大文字と小文字を区別せずに比べる
    - SQLite の `lower()` は ASCII だけを小文字にするので、ASCII の名前を前提にする
    - GitHub のリポジトリ名は ASCII である
- `repositories` の行を、外部キーで指さない
  - リポジトリを外して元に戻しても、同じリポジトリの準備を続けるため
- リポジトリの準備が、どのリポジトリのものかは、GitHub の ID で見分ける
  - どちらかが ID を持たなければ、大文字と小文字を区別せずに名前で見分ける
  - 見分け方の SSOT は、`src/server/domain/repository-identity.ts` の `isSameRepository` である
- 改名は、`repositories` の書き戻しと同じトランザクションで、`full_name` と `github_id` に書く
- `state`、`trigger`、`failure_kind` の値は domain が決める
  - CHECK 制約は付けない（「列と制約の決まり」）
  - 読み戻すときに zod で確かめ、知らない値なら例外にする
- `state` の値は、次のとおりである
  - 案作り（`drafting`）
  - 承認待ち（`awaiting_approval`）
  - 案の確かめの順番待ち（`verify_queued`）
  - 案の確かめ（`verifying`）
  - PR の確認待ち（`in_review`）
  - 済み
  - やめた
  - 失敗
  - 捨てた試み
- `draft`、`approval`、`verification`、`notice` は、読み戻すときに zod で確かめ、形が違えば例外にする
  - 形は、domain の次の4つである
    - `ConfigDraft`
    - `ApprovedConfig`
    - `VerificationRecord`
    - `PreparationNotice`
- `draft` の `claudeMd` は、組み立てた `CLAUDE.md` の文字列か、null である
  - 部品は持たない
    - 人が見た文と、足す文を、同じにするため
  - 持たない古い行は、null として読む
- `verification` の `claudeMd` は、`CLAUDE.md` をどうしたかの結果である
  - 値は、`added`、`exists`（パスを持つ）、`ignored`、`dropped`、`none` である
  - 意味は [preparation.md](../factory/preparation.md) の「案の確かめ」にある
  - 持たない古い行は、`none` として読む
- `approval_claude_md` は、`approval` の JSON に入れず、別の列に持つ
  - 承認した設定は、`.afk-factory/config.json` の中身であり、`CLAUDE.md` は含まないため

### repository_candidate_cache

| 列           | 型      | 意味                                                                      |
| ------------ | ------- | ------------------------------------------------------------------------- |
| `id`         | integer | 主キー。常に 1                                                            |
| `fetched_at` | integer | gh で一覧を読んだ時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）           |
| `items`      | text    | 登録の候補の JSON 文字列。1件ごとに ID、`fullName`、`isPrivate`。NOT NULL |

- 登録の候補の一覧を、GitHub への問い合わせを減らすために覚える
  - 使い回す長さは、`src/server/domain/github-cache.ts` の `GITHUB_CACHE_MAX_AGE_MS` にある
- 1 行だけを持つ
- 読み直したら、行を丸ごと置き換える
  - 0 件の一覧も、読んだ時刻を覚えるために書く
- 読み戻すときは、`items` を zod で確かめる
  - 形が違えば、例外にする
- gh で読めなかったときは、行を変えない

### runs

| 列                    | 型      | 意味                                                                                       |
| --------------------- | ------- | ------------------------------------------------------------------------------------------ |
| `id`                  | text    | 主キー。NOT NULL                                                                           |
| `work_item_id`        | text    | 実行した作業項目。NOT NULL。`work_items.id` への外部キー                                   |
| `attempt`             | integer | 同じ作業項目の何回目の実行か。NOT NULL。1 から数える                                       |
| `repository`          | text    | 実行したリポジトリの正式な表記（`owner/name`）。NOT NULL                                   |
| `branch`              | text    | 実行が使ったブランチ。NOT NULL。複製と origin で空いている名前を選ぶ                       |
| `start_sha`           | text    | 作業を始める前のコミット。NULL ならまだ決まっていない                                      |
| `phase`               | text    | 今の段階。NOT NULL                                                                         |
| `fix_count`           | integer | 検証の失敗を直した回数。NOT NULL                                                           |
| `result`              | text    | 結果。NOT NULL。動いている間は `running`                                                   |
| `failure_kind`        | text    | 失敗した理由の種類。NULL なら失敗していない                                                |
| `failure_detail`      | text    | 失敗の詳細。成功した実行では、PR を作った後に起きたことの注記。NULL ならない               |
| `failed_check`        | text    | 最後の検証で通らなかった検証の名前。NULL なら通ったか、検証の前                            |
| `started_at`          | integer | 始めた時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）                                       |
| `finished_at`         | integer | 終わった時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら終わっていない                      |
| `active_ms`           | integer | 実行が動いていた時間（ミリ秒）。setup と checks のコマンドの時間を含む。NOT NULL           |
| `cost_usd`            | real    | 最後に知らされた、セッションの費用の合計（米ドル）。NOT NULL                               |
| `session_id`          | text    | エージェントのセッションの ID。`system/init` を受けた時点で書く。NULL ならない             |
| `pr_number`           | integer | 作った PR の番号。NULL ならない                                                            |
| `pr_url`              | text    | 作った PR の URL。NULL ならない                                                            |
| `extensions`          | text    | 拡張の記録の JSON 文字列。NULL ならない。保存先は中身を読まない                            |
| `pause_reason`        | text    | 一時停止の理由。NULL なら一時停止していない                                                |
| `paused_at`           | integer | 一時停止した時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら一時停止していない              |
| `resume_at`           | integer | 利用の上限が解ける時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら知らされていない          |
| `resume_requested_at` | integer | 利用者が「再開」を押した時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら押していない        |
| `paused_ms`           | integer | 一時停止していた時間の合計（ミリ秒）。NOT NULL。既定値 0                                   |
| `default_branch`      | text    | 準備のときに知った、PR の向き先（既定のブランチ）。NULL なら準備を終えていないか、知らない |
| `held_sha`            | text    | CI のファイルの変更で止めたコミット（検証したコミット）。NULL なら止めたことがない         |
| `held_at`             | integer | 止めた時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら止めたことがない                      |
| `push_allowed_sha`    | text    | 人が「承認して進める」を押したコミット。NULL なら承認していない                            |
| `push_allowed_at`     | integer | 人が承認した時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら承認していない                  |
| `close_reason`        | text    | PR をマージせずに閉じた理由。NULL ならまだ選んでいないか、PR を閉じていない                |
| `human_commit_count`  | integer | PR に人が足したコミットの数。NULL なら数えていないか、数えられなかった                     |
| `setup_draft`         | text    | 初期設定の、設定の案の JSON 文字列。NULL なら案を作っていないか、初期設定でない            |
| `setup_version`       | integer | 設定の案の版。NOT NULL。既定値 0。初期設定でなければ 0 のまま                              |
| `setup_approval`      | text    | 人が承認した設定の JSON 文字列。NULL なら承認していない                                    |
| `setup_notice`        | text    | 検証から承認へ戻った理由の JSON 文字列。NULL なら戻っていない                              |
| `setup_verification`  | text    | 検証で流したコマンドと結果の JSON 文字列。NULL なら検証を通っていない                      |

- 実行のたびに、1 行を足す
  - 作業項目を完全に消すときは、その項目の `runs` も消す（消す順は「削除」を参照）
- `work_item_id` に索引を置く
  - 外部キーの子の列で、作業項目を完全に消すときの確かめと、作業項目ごとの読み出しが、表を総なめにしないため
- `(result, started_at, id)` に索引を置く
  - 進行中と一時停止の実行を、始めた順に、次の2つで探すため
    - `LIVE_POLLING_INTERVAL_MS` ごとの状態の読み出し
    - `START_INTERVAL_MS` ごとの着手の前の確かめ
  - 実行は増え続けるので、表を総なめにしないようにする
- 足した直後は、`phase` が `preparing`、`result` が `running`、数の列が 0 で、ほかは NULL である
- 並びは、始めた時刻の新しい順にする
  - 同じ時刻なら、`attempt` の大きい順にする
- `failed_check` は、`failure_kind` が `checks_failed` の実行だけが値を持つ
  - 値は、`.afk-factory/config.json` の `checks` の `name` である
  - 直している途中で通らなかった検証は、次の検証で通れば NULL に戻る
- `cost_usd` は、完了した起動が知らせた合計の、最後の値である
  - 時間切れ、停止、利用の上限、拡張の食い違いで止まった起動は、合計を知らせない
  - `result` を知らせずに終わった起動も、合計を知らせない
  - 合計を知らせない起動の費用は、`cost_usd` に入らない
    - 実際の費用より小さいことがある
- `phase`、`result`、`failure_kind` の値は、domain が決める
- `result` が `paused` の実行だけが、一時停止の列に値を持つ
  - 一時停止の列は、`pause_reason`、`paused_at`、`resume_at`、`resume_requested_at` である
  - 例外: 利用者が中止した実行（`result` が `canceled`）は、`paused_at` に止めた時刻を残す
  - 中止を元に戻したときの、一時停止の時刻にするため
  - 例外: 利用の上限の一時停止から中止した実行は、`resume_at` に解除の時刻を残す
    - 中止を元に戻した後も、解除まで着手を控えるため
- `resume_at` は、利用の上限で一時停止した実行と、それを中止した実行と、その中止を元に戻した実行だけが値を持つ
- `paused_ms` は、再開するたびに、一時停止していた時間を足す
  - 画面の、進行中の経った時間から除くため
- `paused_ms` に既定値 0 を付けるのは、行のある表に NOT NULL の列を、1つのマイグレーションで足すため
- 一時停止から再開しても、行は増やさない
  - 同じ実行を続きから進める
- `pause_reason` の値は、domain が決める
- `default_branch` を持つのは、再開のときにネットワークに出ずに PR の向き先を知るため
  - この列を足す前に準備した実行は NULL で、PR を作る直前に向き先を読み直す
- 止めたことと承認したことの4列は、止めた後も、実行が終わった後も残す
  - 再開した流れが、承認したコミットかを確かめるため
- 止めるたびに、前もって書き込まれた承認を効かせないために、次の2つをする
  - `held_sha` と `held_at` を書き直す
  - `push_allowed_sha` と `push_allowed_at` を NULL に戻す
- 止めずに push してよいかの決まりは、`src/server/domain/ci-files.ts` の `pushApproved` にある
- `close_reason` の値は、domain が決める（`src/server/domain/run.ts` の `CLOSE_REASONS`）
  - CHECK を付けず、読み戻すときに infrastructure で弾く（「列と制約の決まり」）
  - PR を閉じた実行は、`work_item_status_changes` の、その実行の理由 `pr_closed` の行で見分ける
    - 実行の `result` は成功のまま残るので、実行の行だけでは見分けられないため
- `close_reason` と `human_commit_count` は、実行ごとに持つ
  - やり直すと新しい実行ができ、前の実行の値は残るため
- `human_commit_count` は、PR がマージされたと見つけたときに書く
  - 書く場面は、[docs/factory/pipeline.md](../factory/pipeline.md) の「確認待ちの終わり」にある
  - NULL は、まだマージされていないか、数えられなかったか、PR を閉じた実行である
  - 後から埋めない
- 初期設定の列は、種別が `setup` の実行だけが値を持つ
  - 列は、表の `setup_` で始まる5つである
  - 初期設定の実行かどうかは、`setup_draft` が NULL でないことで見分ける
    - 作業項目を消した後も、実行だけで見分けられるため
  - 値の形は domain が決める（`src/server/domain/setup-run.ts`）
  - 読み戻すときに、zod で形を確かめる
- `setup_version` は、承認を待つ一時停止に入るたびに、1つ上げる
  - 承認は、承認した版を持つ
  - 版が今と違う承認は効かない
  - 承認を待つ一時停止へ、何もせず戻すときは、上げない
- `setup_notice` は、承認を待つ一時停止に入るたびに書き直す
  - 検証から戻ったときは、その理由を書く
  - 最初の案作りでは、NULL にする
- `setup_verification` は、PR の途中で止まった実行が、コミットと PR の本文を作り直さないために持つ

### work_item_status_changes

| 列             | 型      | 意味                                                                      |
| -------------- | ------- | ------------------------------------------------------------------------- |
| `id`           | integer | 主キー。NOT NULL。足した順の通し番号（AUTOINCREMENT）                     |
| `work_item_id` | text    | 状態を移した作業項目。NOT NULL。`work_items.id` への外部キー              |
| `from_status`  | text    | 移す前の状態。NOT NULL                                                    |
| `to_status`    | text    | 移した後の状態。NOT NULL                                                  |
| `changed_at`   | integer | 移した時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）                      |
| `run_id`       | text    | 移り変わりに関わる実行。`runs.id` への外部キー。NULL なら実行に関わらない |
| `reason`       | text    | 移した理由。NOT NULL                                                      |
| `actor`        | text    | 移したのが、ファクトリー（`factory`）か人（`human`）か。NOT NULL          |

- 作業項目の状態を移すたびに、状態と同じトランザクションで1行足す
  - 足すのは保存先の `setStatus` と `finish` である
  - 状態が移らなかったときは、足さない
  - 例外: 人が「承認して進める」を押したときは、一時停止から一時停止への行を、理由 `push_approved` で足す
    - 状態は移らないが、承認したことを履歴に残すため
  - 例外: 人が初期設定の設定の案を承認したときも、一時停止から一時停止への行を、理由 `draft_approved` で足す
- マイグレーション `0019_pause_interrupted_runs` も、行を足した
  - サーバーが止まって失敗にした実行を一時停止に変えた、失敗から一時停止への移り変わりである
  - 動いているコードで行を足すのは、`setStatus` と `finish` だけである
- 作業項目と実行を一緒に移すときは、実行の変更も同じトランザクションで書く
  - 一時停止、再開、中止、失敗、確認待ちへの移り変わりで、片方だけが移った状態を残さないため
- このマイグレーションより前の移り変わりは、履歴に足さない
  - 既にある作業項目の履歴は、このマイグレーションの後の移り変わりから始まる
  - 前の移り変わりの時刻と理由は、どこにも残っていないため
- `work_items.status` は、今の状態の写しとして残す
- `id` を AUTOINCREMENT の整数にするのは、手で書いた SQL のマイグレーションからも行を足せるようにするため
  - 消した番号を使い直さないので、同じ時刻の行の順も崩れない
- `reason` は、失敗へ移すときは失敗の種類、ほかは domain の `StatusChangeReason` の値である
- 誰が変えたかを別の列にするのは、人の中止とファクトリーの失敗を数え分けやすくするため
- MCP の入口から行った操作も、`actor` は `human` で記録する
  - 呼んだ Claude は、利用者の代わりに操作するため
  - MCP 用の値は足さない
- `work_item_id` と `run_id` に索引を置く
  - 外部キーの子の列で、作業項目と実行を完全に消すときの参照の検査が、表を総なめにしないため
- `reason`、`actor`、状態の値は、domain が決める

### run_cleanups

| 列                  | 型      | 意味                                                                      |
| ------------------- | ------- | ------------------------------------------------------------------------- |
| `run_id`            | text    | 主キー。NOT NULL。片付ける実行の ID                                       |
| `repository`        | text    | worktree を作った複製の、リポジトリの正式な表記（`owner/name`）。NOT NULL |
| `branch`            | text    | 消す、複製のローカルのブランチ。NOT NULL                                  |
| `remove_run_folder` | integer | 実行のフォルダごと消すか。NOT NULL。0 か 1                                |
| `due_at`            | integer | 片付けてよくなる時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）            |

- 実行の作業のフォルダと複製のローカルのブランチを、後で片付ける予定を持つ
  - いつ予定に残すかは、[docs/factory/pipeline.md](../factory/pipeline.md) の「片付け」にある
- 片付けるときは、行を取り出して（消して）から片付ける
  - 取り出しと削除は、1つの文で行う
  - 中止を元に戻す操作は、同じトランザクションで行があるかを確かめて消す
    - 片付けと同じ行を両方とも使わないため
  - 片付けに失敗したら、行を戻す
- 作業項目の状態と一緒に足すか消すときは、状態と同じトランザクションで書く
- 外部キーを付けない
  - 作業項目を完全に消して、実行の行が消えた後も残すため
- 同じ実行の予定は1行にまとめる
  - フォルダごと消すかは、どちらかが消すなら消す
  - 時刻は、早いほうにする

### factory_settings

| 列                             | 型      | 意味                                                                   |
| ------------------------------ | ------- | ---------------------------------------------------------------------- |
| `id`                           | integer | 主キー。常に 1                                                         |
| `auto_run`                     | integer | 自動で次の項目を始めるか。NOT NULL。0 か 1                             |
| `time_limit_minutes`           | integer | 1 回の実行に使える時間の上限（分）。NOT NULL                           |
| `budget_usd`                   | real    | 1 回の実行に使える金額の上限（米ドル）。NOT NULL                       |
| `read_only_time_limit_minutes` | integer | 1 回の読むだけの実行に使える時間の上限（分）。NOT NULL。既定値 10      |
| `read_only_budget_usd`         | real    | 1 回の読むだけの実行に使える金額の上限（米ドル）。NOT NULL。既定値 2   |
| `usage_threshold_percent`      | integer | 5時間の枠の使用率がこの値に達したら、新しい実行を始めない。NOT NULL    |
| `review_backlog_limit`         | integer | 確認待ちの作業項目がこの数に達したら、新しい実行を始めない。NOT NULL   |
| `keep_awake`                   | integer | 実行の間と待つ間に、Mac のスリープを防ぐか。NOT NULL。0 か 1。既定値 1 |

- ファクトリー全体で 1 行だけを持つ
- 行がないときは、既定値として扱う
  - 既定値と値の範囲は、domain の `factory-settings.ts` にある
  - 読むだけの実行の上限の2列は、後から足した列なので、DB にも既定値を持つ
    - 既存の行には、マイグレーションで既定値が入る
  - 行は、最初に設定を変えたときに足す
- `keep_awake` に既定値 1 を付けるのは、行のある表に NOT NULL の列を、1つのマイグレーションで足すため
- 読み戻した値が範囲を外れているときは、例外にする

### counters

| 列           | 型      | 意味                                 |
| ------------ | ------- | ------------------------------------ |
| `name`       | text    | 主キー。NOT NULL。何の値かを表す名前 |
| `last_value` | integer | 最後に振った値。NOT NULL             |

- 名前ごとに、最後に振った値を1行で持つ
- 今ある名前は `work_item_number` だけで、作業項目の `number` に使う
- 行の最大 + 1 では振らない
  - 一番大きい値の行を完全に消した後に、同じ値を再び振ってしまうため

## 列と制約の決まり

- 種別と状態の列に CHECK 制約を付けない
  - 値を足すたびに、SQLite のテーブルの作り直しが起きるのを避けるため
  - 不正な値は、読み戻すときに infrastructure で弾く
  - これは、DB に書き込むのがサーバーのプロセスだけであることに頼っている（[architecture.md](./architecture.md) の「DB」）
- 並び順の列に UNIQUE 制約を付けない
  - 後の振り直しで、途中の行がぶつかるのを避けるため
  - 同じ値なら、ID の順に並べる
- STRICT テーブルにしない
  - drizzle-kit が生成できないため
  - 手で足しても、テーブルの作り直しで消えるため
- 日時は、ミリ秒の整数（`timestamp_ms`）で持つ
  - 秒単位だと、同じ秒の中の順番が崩れるため
  - DB の既定値は付けない
  - 時刻の SSOT は Clock の ports である
- 外部キーには、`ON DELETE` の動作を付けない（既定の NO ACTION）
  - `CASCADE` と `SET NULL` を付けない
  - 親を消すときは、子を明示的に片付けてから消す
  - 即時の制約では、NO ACTION も RESTRICT も、親の削除を失敗にする
  - drizzle-kit 0.31 は、既存の表に列を足すときに `ON DELETE` を出力しない
  - そのため、`restrict` を指定すると、スナップショットと DB が食い違う
  - その食い違いは、差分にも出ない
- 部分 UNIQUE インデックスの条件（`where`）には、値を埋め込まない
  - drizzle-kit は SQL の文だけを取り、埋め込んだ値を捨てるため

## 削除

- 作業項目は論理削除にする
  - 消すときは、`deleted_at` に時刻を入れる
  - 戻すときは、`deleted_at` を NULL に戻す
  - 画面の「元に戻す」で戻せるようにするため
- 一覧、1件の取得、項目の値の更新は、`deleted_at` が NULL の行だけを対象にする
- 消しても、`updated_at` と `position` は変えない
  - `updated_at` は、項目自身の値の変更だけで変えるため
  - `position` は、戻したときに、付いていた行の直後に出すため（「並び順」を参照）
- 次の並び順は、消した行も含めた最大値から作る
  - 消した行の並び順を新しい行が使うと、戻したときに同じ並び順が2つできるため
- 削除から保持期間（`src/server/domain/retention.ts` の `RETENTION_MS`）を過ぎた行は、サーバーが完全に消す
  - サーバーの起動時に1回、その後 `PURGE_INTERVAL_MS`（`src/server/main.ts`）ごとに消す
  - ちょうど保持期間の行も消す
  - 消すときは、先にその項目の状態の履歴（`work_item_status_changes`）を消し、次に `runs` を消す
    - 履歴が実行と作業項目を、実行が作業項目を外部キーで指し、親の削除を止めるため
    - 実行や履歴だけが消えた状態を残さないよう、同じトランザクションで消す
  - 完全に消す作業項目の実行は、実行のフォルダごと片付ける予定（`run_cleanups`）を、同じトランザクションで足す
    - 実行の行は消えるので、片付けに要る値（リポジトリとブランチ）を予定に写す

### プロダクトとリポジトリ

- プロダクトも、作業項目と同じく論理削除にする
- 消したプロダクトのリポジトリの行は、掃除まで残す
- プロダクトを元に戻すと、そのリポジトリも戻る
- プロダクトを消しても、作業項目の `product_id` は変えない
  - プロダクトを戻したときに、作業項目も元のプロダクトに戻るようにするため
- 作業項目を読むときは、消したプロダクトを未定として返す
  - 生きているプロダクトだけを結び、結べなければ未定にする
- 一覧、1件の取得、名前の変更、リポジトリの登録と外す操作は、生きているプロダクトだけを対象にする
- 名前の重複は、生きているプロダクトの中で禁じる
  - 追加、名前の変更、元に戻すのどれでも、部分 UNIQUE インデックスが確かめる
  - 制約の違反を、名前の欄の `name_taken` に変えて返す
- 同じプロダクトへの同じリポジトリの登録は、UNIQUE の制約の違反を `already_registered` に変えて防ぐ
- リポジトリは論理削除にしない
  - 作業項目は ID ではなく表記で指すため
- リポジトリを外すときは、行を消す
  - 使う作業項目を数えるのと、行を消すのは、1つのトランザクションで行う
    - 判断は `src/server/domain/repository-removal.ts` にある
  - 同じトランザクションで、外すリポジトリの名前を作業項目の `repository` に書く
    - 書く項目は、[limits.md](../factory/limits.md) の「作業項目ごとの理由」にある
    - `updated_at` は変えない
      - 項目自身の値の変更ではないため
- リポジトリを登録するときは、同じトランザクションで、前のリポジトリの名前を作業項目の `repository` に書く
  - 判断は `src/server/domain/repository-addition.ts` にある
  - 書く項目は、[limits.md](../factory/limits.md) の「作業項目ごとの理由」にある
  - `updated_at` は変えない
    - 項目自身の値の変更ではないため
- リポジトリの名前が変わっていたら、確かめた結果と同じトランザクションで書き戻す
  - 手順の SSOT は、次の関数である
    - `src/server/domain/repository-identity.ts` の `planRepositoryIdentity`
  - 同じ `github_id` を持つ、すべてのプロダクトの行の `full_name` を、新しい名前にする
  - それらのプロダクトの作業項目のうち、古い名前を選んだものの `repository` を、新しい名前にする
    - 消した作業項目も書き換える
      - 元に戻したときに、使えるリポジトリを指すため
    - `updated_at` は変えない
      - 項目自身の値の変更ではないため
  - 同じプロダクトに、同じリポジトリの行が2つあれば、1つにまとめる
    - `github_id` のない古い行と、新しい名前で登録し直した行が、重なることがあるため
  - 新しい名前を、別の `github_id` の行が持つプロダクトは、書き換えない
  - `runs.repository` と `run_cleanups.repository` は、動いたときの名前のまま残す
  - 古い名前の複製（bare）は消さない
    - 一時停止した実行の作業のフォルダが、指しているため
- 削除から保持期間を過ぎたプロダクトは、サーバーが完全に消す
  - 消す間隔は、作業項目と同じである
  - 1つのトランザクションで消す
  - 次の順に消す
    1. 消すプロダクトに属する作業項目の `product_id` を NULL にする
    2. 消すプロダクトのリポジトリを消す
    3. 消すプロダクトの CI の受け入れ（`repository_ci_acceptances`）を消す
    4. プロダクトを消す
  - 作業項目を NULL にするときは、論理削除した作業項目も含める
    - 残すと、外部キーがプロダクトの削除を止めるため
  - 作業項目を NULL にしても、`updated_at` は変えない
    - 掃除は、項目自身の値の変更ではないため
  - リポジトリの準備の試み（`repository_preparations`）は消さない
    - リポジトリの準備はリポジトリに付き、ほかのプロダクトや、後で登録し直したリポジトリが、同じ準備を使うため
    - 外部キーで指さないので、残してもプロダクトの削除を止めない
- 作業項目とプロダクトの掃除は、別々に試す
  - 片方の失敗で、もう片方を止めないため

## 並び順

- 並べ替えは、動かす項目と、直前に置く項目（先頭へ動かすときはなし）を受け取る
- 1つのトランザクションで、消した行も含む全件の並び順を 0 から振り直す
  - 並び順が変わった行だけを書き換える
  - `updated_at` は変えない
- 消した行は、すぐ上にある生きている行に付いて、一緒に動く
  - 先頭の生きている行より上にある消した行は、先頭に残す
  - 先頭へ動かした項目は、その消した行の後ろに入る
  - 動かしても、どの消した行も、付いている先が変わらない
- 戻した行は、付いていた行の直後に入る
  - 消してから戻すまでに並べ替えがなければ、元の位置に戻る
  - 並べ替えがあれば、元の前後の間とは限らない
- 動かす項目がない、または消してあれば、何も変えない
- 直前に置く項目がない、または消してあれば、何も変えない
  - 画面が古くなっていることを表すので、API は 409 を返す

## SQL の書き方

- SQL は、Drizzle のクエリか、`sql` のタグ付きテンプレートで書く
  - 値は、テンプレートの埋め込みで渡す
    - Drizzle がパラメーターとして渡す
- `sql.raw` と、文字列をつないだ SQL は使わない
  - 入力の中身が、SQL の文として解釈されるのを防ぐため
- Drizzle のログは有効にしない
  - ログの SQL に、入力の中身が含まれるため

## DB の場所

DB の場所は、`resolveDatabasePath` が次の順で決める。
利用者に向けた場所の説明は、`docs/guide/data.md` の「置き場所」にある。

- `DATABASE_PATH` があれば、それを使う
  - 値は、ファイルのパスか `:memory:` にする
  - SQLite の `file:` の URI には対応しない
  - `file:` で始まる値は、ファイルの相対パスとして扱う
  - `:memory:` のときは、ファイルを作らない
- `NODE_ENV` が `production` のときは、リポジトリの外に置く
  - リポジトリの外に置くのは、`git clean` や worktree の削除で消えないようにするため
- それ以外では、リポジトリの `data/` の中に置く（ファイル名は、`docs/guide/data.md` の「置き場所」にある）
  - 作業ブランチのマイグレーションが、普段使う DB に当たらないようにするため
  - 開発用の DB は、いつ消しても構わない
  - `bun run db:reset` が作り直せる DB は、マイグレーションの前に退避しない
  - `DATABASE_PATH` で `data/` の外を指したときは、本番モードでなくても退避する

## マイグレーション

- `bun run db:generate` で作り、生成物をそのままコミットする
- 生成物は `bun fmt` の対象から外している（`bunfig.toml`）
- マイグレーションは前進だけにする
- 戻すときは、退避した DB から復元する
- `data/` の中の開発用の DB は退避しないので、戻さずに作り直す
- 既存の行がある表に、既定値のない NOT NULL の列を足すときは、3つのマイグレーションに分ける
  - 生成する `ALTER TABLE ... ADD ... NOT NULL` は、行のある表では SQLite が失敗するため
  - 1つ目: NULL を許す列を `schema.ts` に足し、`bun run db:generate` で作る
  - 2つ目: `bun run db:generate --custom` で空のマイグレーションを作り、既存の行を埋める `UPDATE` を書く
  - 3つ目: 列を NOT NULL にし、`bun run db:generate` で作る
    - drizzle-kit がテーブルを作り直す SQL を出す
  - `--custom` だけで列を足さない
    - `--custom` のスナップショットは前回の写しなので、列が入らず、次の `db:generate` が差分を出すため
  - 3つの後に `bun run db:generate` を流し、新しいファイルができないことを確かめる

## 開発用の DB の作り直し

- 開発用の DB が、コードのマイグレーションと合わなくなることがある
  - ブランチを切り替えて、別のブランチで当てたマイグレーションが DB に残ったとき
  - 適用済みのマイグレーションの SQL を書き換えたとき
  - DB がコードより進んでいるとき
- そのときは、`bun dev` の起動が失敗し、`bun run db:reset` で作り直すように表示する
  - 黙って DB を消しはしない
  - `bun run db:reset` が断る場所では、この表示を出さない（断る場所は下を参照）
- `bun run db:reset` で、開発用の DB を作り直す
- DB のファイルと、`-wal` と `-shm` を消してから、マイグレーションを当てた空の DB を作る
- 中のデータは消える
- 場所は、サーバーと同じく `resolveDatabasePath` で決める
- 作り直せるのは、リポジトリの `data/` の中のファイルだけである
  - 普段使う DB には触らない
  - `DATABASE_PATH` が `data/` の外を指すときは、何も消さずに失敗する
  - シンボリックリンクをたどった先が `data/` の外のときも、失敗する
    - フォルダのリンクも、DB のファイル自身のリンクもたどる
  - 途中に切れたシンボリックリンクがあるときも、失敗する
  - パスをたどれないとき（ファイルをフォルダとして使うパス、リンクの輪など）も、失敗する
- `NODE_ENV` が `production` のときは、何も消さずに失敗する
- `DATABASE_PATH` が `:memory:` のときは、何も消さずに失敗する
- 動いている `bun dev` は、止めてから実行する
  - 動いているサーバーは、消したファイルを開いたままになるため

## DB を開く手順

`openDatabase` は、次の順に行う。

- マイグレーションのフォルダを読む
  - フォルダやファイルを作る前に読む
    - フォルダが壊れていても、空の DB を残さないため
  - 各エントリの日付（`when`）と、SQL の SHA-256 を得る
- journal の日付が、厳密な昇順でないときは失敗する
  - drizzle の migrator は、適用済みの最新より後の日付のエントリだけを当てるため
  - 古い日付のエントリは、黙って飛ばされてしまう
  - 昇順で、適用済みが journal の先頭と一致すれば、未適用のエントリは、必ず適用済みの最新より新しい
- ファイルの DB で、置き場所のフォルダがないときは、権限 0700 で作る
  - 前からあるフォルダの権限は変えない
    - `DATABASE_PATH` が `/tmp` のような共有のフォルダを指すことがあるため
- DB に接続する
  - ファイルがなければ、空のファイルができる
  - 新しいファイルでは、次の「適用済みを読む」手順までに作るのは、フォルダとこの空のファイルだけである
  - 前からある WAL の DB では、適用済みを読むときに `-wal` と `-shm` もできる
- `busy_timeout` を 5000 ミリ秒にする
  - 接続だけの設定で、ファイルには書かない
  - ほかのプロセスが書いている間も、次の読み込みが失敗せずに待つ
- 適用済みのマイグレーションを、`__drizzle_migrations` から日付の順に読む
  - 表がないときは、1件も適用していないものとして扱う
- 適用済みのマイグレーションが journal と合うかを確かめる
  - 食い違いがあれば、権限の変更・WAL と `synchronous` の設定・退避・マイグレーションのどれもせずに失敗する
  - 適用済みの件数が journal より多いとき、コードより DB が進んでいるので失敗する
  - 適用済みの日付と SQL の SHA-256 が、journal の先頭から同じ順で一致しないときは失敗する
    - 別のブランチで当てたマイグレーションが DB にあるときも、ここで見つかる
    - 適用済みのマイグレーションの SQL を書き換えたときも、ここで見つかる
  - この食い違いのときは、`MigrationMismatchError` を投げる
    - journal が昇順でないときは、コードの誤りなので、別のエラーを投げる
- ファイルの DB なら、ファイルの権限を 0600 にする
  - `-wal` と `-shm` のファイルがあれば、同時に 0600 にする
  - WAL の DB を読むと、SQLite は `-wal` と `-shm` を本体と同じ権限で作るため
  - 前からある DB の権限が 0644 なら、適用済みを読んだ時点で、これらも 0644 で作られている
- WAL を有効にする
  - 効くのはファイルの DB だけである
    - `:memory:` では何も変わらない
- `synchronous` を `NORMAL` にする
- 未適用のマイグレーションがあり、ファイルが前からあるときは、当てる前に退避する
  - 未適用かどうかは、journal の件数が適用済みの件数より多いかで決める
  - 退避先は、DB のファイルと同じフォルダの `backups/` である
  - `backups/` がなければ、権限 0700 で作る
  - 前からある `backups/` の権限は変えない
    - `DATABASE_PATH` が共有のフォルダを指すことがあるため
  - `VACUUM INTO` で書き出す
    - WAL では、`.db` のファイルを写すだけでは中身が欠けるため
  - 退避したファイルの権限は 0600 にする
  - 新しく作るファイルと `:memory:` は退避しない
  - 未適用のマイグレーションがないときは退避しない
  - 呼び出し側が `backup: false` を渡したときは退避しない
  - サーバーは、`bun run db:reset` が作り直せる DB にだけ `backup: false` を渡す
  - 本番モードの DB と、`data/` の外の DB には、`backup: false` を渡さない
- マイグレーションを当てる間は、`foreign_keys` を切る
  - テーブルの作り直しで、子の行が消えないようにするため
  - `PRAGMA foreign_keys` は、migrator のトランザクションの中では効かない
    - そのため、`migrate` の前に切る
- マイグレーションを当てた後に `PRAGMA foreign_key_check` を実行する
  - 行が返ったら、失敗にする
  - 今回のマイグレーションの適用で起きたときは、マイグレーションはすでにコミットされている
    - エラーには、退避したファイルのパスを載せる
      - 退避がなかったときは、そう書く
    - 戻すときは、`backups/<時刻>.db` から DB を復元する
  - 前の起動から壊れたままのときは、今回は何も当てていない
    - エラーには、外部キーの違反があることと、`backups/` の場所を載せる
    - `backup: false` のときは、`backups/` の場所を載せない
    - 壊れた最初の起動のときの退避が、`backups/` にある場合がある
    - 最初の起動で新しく作ったファイルなら、退避はない
- `foreign_keys` を入れる
- どこかで失敗したら、接続を閉じて例外を投げる
  - サーバーは、待ち受けを始めずに終わる
