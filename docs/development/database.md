# DB の設計

この文書が、DB の設計の SSOT である。

ファイルの置き場所と層の規則は `docs/development/dependency-rules.md` にある。

- DB に書き込むのは、サーバーのプロセスだけにする
  - 入口（CLI や MCP など）を足すときも、DB を直接開かず、API かユースケースを通す

## テーブル

### work_items

| 列                       | 型      | 意味                                                                                                                                                                                                                                                                                                   |
| ------------------------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`                     | text    | 主キー。NOT NULL                                                                                                                                                                                                                                                                                       |
| `title`                  | text    | タイトル。NOT NULL                                                                                                                                                                                                                                                                                     |
| `kind`                   | text    | 種別。NOT NULL                                                                                                                                                                                                                                                                                         |
| `description`            | text    | 説明。NOT NULL。ないときは空文字を入れる                                                                                                                                                                                                                                                               |
| `position`               | integer | 並び順。NOT NULL                                                                                                                                                                                                                                                                                       |
| `status`                 | text    | 状態。NOT NULL                                                                                                                                                                                                                                                                                         |
| `created_at`             | integer | 作成した時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）                                                                                                                                                                                                                                                 |
| `updated_at`             | integer | タスク自身の値を最後に変えた時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）。作ったときは `created_at` と同じ。並び順の変更では変えない                                                                                                                                                                 |
| `deleted_at`             | integer | 削除の印を付けた時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら生きているタスク                                                                                                                                                                                                                        |
| `number`                 | integer | 作った順の通し番号。NOT NULL。一意。消したタスクの番号を再び使わない                                                                                                                                                                                                                                   |
| `product_id`             | text    | 属するプロダクト。`products.id` への外部キー。NULL なら未定                                                                                                                                                                                                                                            |
| `repository`             | text    | 選んだリポジトリの正式な表記（`owner/name`）。NULL なら選んでいない                                                                                                                                                                                                                                    |
| `finished_at`            | integer | 完了か中止になった時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら終わっていない                                                                                                                                                                                                                        |
| `source`                 | text    | 作った入口。NOT NULL。既定値 `ui`。`ui`（画面）、`phone`（デバイスの画面）、`mcp`（MCP の入口）、`cli`（CLI）、`github_issue`（GitHub の Issue）、`github_pull_request`（GitHub の PR）、`improvement`（再発防止）、`audit`（監査）、`audit_defect`（監査が見つけた不具合）、`scheduled_check`（点検） |
| `caused_by_work_item_id` | text    | 不具合のタスクが、原因として結んだタスク。`work_items.id` への外部キー。NULL なら結んでいない                                                                                                                                                                                                          |
| `pattern`                | text    | タスクが選んだパターン。NULL なら、種別の既定のパターンを使う                                                                                                                                                                                                                                          |
| `pattern_chosen_by`      | text    | パターンを選んだもの。`human`（人）か `factory`（ファクトリー）。NULL なら、誰も選んでいない                                                                                                                                                                                                           |
| `pattern_reason`         | text    | ファクトリーがパターンを選んだ理由の文。NULL なら、理由がない                                                                                                                                                                                                                                          |
| `pattern_hard_to_undo`   | integer | ファクトリーがパターンを選んだときに、間違えると戻しにくい変更と判断したか。0 か 1。NULL なら、判断していない                                                                                                                                                                                          |
| `pattern_judged_at`      | integer | ファクトリーが、パターンの判断を試みた印。UTC のミリ秒（`timestamp_ms`）。試みたときの `updated_at` と同じ値を書く。NULL なら、試みていない                                                                                                                                                            |
| `text_updated_at`        | integer | タイトルか説明を最後に変えた時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら、登録の後に、文を変えたことがない                                                                                                                                                                                          |
| `start_after`            | integer | 開始日時。この時刻が来るまで着手しない。UTC のミリ秒（`timestamp_ms`）。NULL なら待たない                                                                                                                                                                                                              |
| `recording`              | integer | 「録画を残す」の入切。NOT NULL。0 か 1。既定値 0                                                                                                                                                                                                                                                       |
| `docker`                 | integer | 初期設定で、Docker を使う設定を書くか。足すときにだけ書く。NOT NULL。0 か 1。既定値 0                                                                                                                                                                                                                  |

- `number` は、タスクを作った順に 1 から振る
  - 振るのは保存先で、追加と同じトランザクションの中で `counters` の値を進めて使う
  - 一意の索引を置く
  - 消したタスクの番号は、完全に消した後も再び使わない
- `product_id` の NULL は、未定という正式な状態である
  - 思いついた時点では、どのプロダクトの話か決まっていないことがあるため
- `product_id` に索引を置く
  - 外部キーの子の列で、プロダクトを完全に消すときの確かめと、属するタスクの件数の読み出しが、表を総なめにしないため
- `caused_by_work_item_id` は、不具合のタスクが、不具合を起こしたタスクを指す
  - 自分自身を指す外部キーで、ON DELETE の動作は付けない（「列と制約の決まり」）
  - 持てるのは、種別が不具合のタスクだけである
    - 決まりは domain が持つ（`src/server/domain/work-item.ts` の `causeErrors`）
- `pattern` は、タスクが選んだ、実行が通る工程の並びである（[pipeline.md](../factory/pipeline.md) の「パターン」）
  - NULL は、種別の既定を使うという正式な状態である
  - 既定と同じ値を選んだときは、NULL として保存する
    - 同じ意味の値が、2通りにならないため
  - 値は、domain が決める（`src/server/domain/flow-pattern.ts` の `FLOW_PATTERN_NAMES`）
  - CHECK を付けず、読み戻すときに domain で弾く（「列と制約の決まり」）
  - 種別で選べない値は、保存する前に domain が断る
    - 種別は DB では検査しない（「列と制約の決まり」）
    - 保存先は、読み戻したときに種別との組み合わせを確かめない
  - 結ぶ先は、削除していない、実装の流れのタスクである
    - 結んだ後に結ぶ先を削除しても、完全に消えるまでは指したままにする
    - 完全に消えるときの扱いは、「削除」にある
  - 結んだり外したりしたら、`updated_at` を進める
    - 原因のタスクは、タスク自身の値として扱うため
  - 索引を置く
    - 外部キーの子の列で、原因のタスクを完全に消すときの確かめと、原因のタスクから不具合のタスクを引く読み出しが、表を総なめにしないため
- パターンの選びと判断を書く、`pattern_` で始まる4列は、NULL を許す
  - `pattern_judged_at` のほかの3列は、既存の行を埋め戻さない
  - `pattern_judged_at` は、画面、CLI、MCP の入口の既存の行だけ、埋め戻した
    - マイグレーションは `0139_mark_items_added_before_routing` である
    - 理由は、[pipeline.md](../factory/pipeline.md) の「着手の前のパターンの判断」にある
  - NULL は、誰も選んでいないという正式な状態である
  - `pattern_chosen_by` の値は、domain が決める
    - 値の一覧は、`src/server/domain/flow-pattern.ts` の `PATTERN_CHOOSERS` にある
  - CHECK を付けず、読み戻すときに domain で弾く（「列と制約の決まり」）
  - `pattern_judged_at` は、`updated_at` と食い違えば、文が変わったか、試みていないことを表す
    - 判断の対象かは、domain が決める（`needsPatternJudgement`）
  - `pattern_hard_to_undo` は、`pattern_reason` と一緒に書き、一緒に NULL に戻す
    - 使うのは、設計の後で止めるかの判断である（[pipeline.md](../factory/pipeline.md) の「まとめた門」）
  - 人が `pattern` を選ぶと、`pattern_reason` と `pattern_judged_at` を NULL に戻す
  - この4列の書き込みは、`updated_at` を変えない
    - ファクトリーの進み具合であって、タスク自身の値ではないため
    - ただし、人の入口が書くときと、タイトルか説明の変更に伴って消すときは、タスク自身の値の変更なので進める
  - ファクトリーが書く条件は、保存先が持つ
    - `pattern` と `pattern_chosen_by` が NULL で、`updated_at` が読んだときと同じことである
    - 印を書くのは、状態が着手待ちの行だけである
    - 選びを書くのと、印を消すのは、状態が着手待ちか保留の行である
  - やり直しで着手待ちへ戻すときは、状態と同じトランザクションで、`pattern_judged_at` を NULL に戻す
    - ファクトリーが選んだ既定のパターンは、`pattern_` で始まる4列をすべて NULL に戻す
- `text_updated_at` は、タイトルか説明を変えたときだけ、`updated_at` と同じ時刻を書く
  - `updated_at` は、種別、プロダクト、リポジトリ、原因のタスク、開始日時、「録画を残す」を変えても進む
  - 文が変わったかを、正確に決めるために持つ
    - 使うのは、実行の証拠で選ぶ判断である（[pipeline.md](../factory/pipeline.md) の「着手の前のパターンの判断」）
  - NULL を許す
    - 既存の行は NULL のままにして、埋め戻さない
    - この列を足す前に文を変えたタスクも、変えていないものとして読む
- `start_after` は、NULL を許す
  - NULL は、すぐに着手してよいという正式な状態である
    - 既存の行は NULL のままにして、埋め戻さない
  - 時刻が過ぎても、着手しても、NULL に戻さない
    - 待つかは、読むたびに今の時刻と比べて決める（`src/server/domain/start-after.ts`）
  - 変えたら、`updated_at` を進める
    - 開始日時は、タスク自身の値として扱うため
- `recording` は、タスク自身の値である
  - 変えたら、`updated_at` を進める
  - 既定値 0 を DB に持たせるのは、行のある表に NOT NULL の列を、1つのマイグレーションで足すため
    - この列を足す前からあるタスクは、切になる
  - 種別と、リポジトリの設定によらず持てる
  - 決まりは、[pipeline.md](../factory/pipeline.md) の「タスクの状態」にある
- `source` は、タスクを作るときに、入口が決めて書く
  - 決め方は [entries.md](./entries.md) の「入口の作り」にある
  - 作った後は変えない
  - 値 `improvement` は、次の2つのユースケースだけが書く
    - 再発防止を足すもの
    - 新しいモデルに、指示の見直しのタスクを足すもの
  - 値 `audit` は、監査を足すユースケースだけが書く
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
  - プロダクトは、タスク自身の値として扱うため
  - 完全な消去で所属を外すときは、進めない（「削除」を参照）
- 状態を移しても、`updated_at` は変えない
  - 状態は、タスク自身の値ではなく、ファクトリーの進み具合であるため
  - 状態を移すときは、今の状態が期待した値のときだけ書く
- `finished_at` は、完了か中止に移すときに書く
  - マージ後の CI 待ちは、終わっていない状態である
    - 完了に移すときに、CI が決まって、書く
  - 完了と中止へ移せる元の状態は、domain の状態の遷移が決める
  - 書く時刻は、完了か中止になった時刻である
  - PR の結果で移したときは、その結果を取り込んだ時刻である
  - マージ後の CI 待ちから移したときは、CI の結果を書いた時刻か、人が完了にした時刻である
  - 利用者が中止したときは、中止した時刻である
- 終わっていない状態へ移すときは、`finished_at` を NULL に戻す
  - 中止からやり直したタスクが、終わったタスクとして残らないため
  - 中止を元に戻したタスクも、同じく NULL に戻る
- `finished_at` に索引を置く
  - 終了の一覧を、終わった新しい順に、件数を区切って読むため
- `status` に索引を置く
  - 確認待ちと一時停止の件数を、次の2つで数えるため
    - `LIVE_POLLING_INTERVAL_MS` ごとの状態の読み出し
    - `START_INTERVAL_MS` ごとの着手の前の確かめ
  - 2つの定数は、それぞれ次のファイルにある
    - `LIVE_POLLING_INTERVAL_MS`: `src/client/features/factory/lib/live-polling.ts`
    - `START_INTERVAL_MS`: `src/server/main.ts`
  - 件数は、行を読まずに `COUNT` で数える
  - 調査の結果の確認待ち（`reported`）の件数も、同じ索引で数える
    - 調査の着手の上限が、着手の前の確かめごとに数える（[limits.md](../factory/limits.md) の「確認待ちの調査の上限」）
    - 開いた PR の件数（`countOpenPullRequests`）には、数えない
  - マージ後の CI 待ち（`merge_checking`）のタスクを、マージの後の見張りが、1分ごとに読む
    - 数えるのではなく、タスクと、マージを取り込んだ履歴の行を読む
- 開いた PR が人の確認を待つタスクの件数（`countOpenPullRequests`）は、次の2つを数える
  - 数えるのは、PR の確認待ち（`in_review`）のタスクである
  - 数えるのは、修正の実行が進行中か一時停止のタスクである
  - PR の確認待ちの上限と、状態の API の `inReviewCount` が使う（[limits.md](../factory/limits.md) の「PR の確認待ちの上限」）
  - 修正の実行が進行中か一時停止のタスクは、実行の表の `work_item_id` の索引で引く

### work_item_overviews

| 列             | 型      | 意味                                               |
| -------------- | ------- | -------------------------------------------------- |
| `work_item_id` | text    | 主キー。要点のタスク。`work_items.id` への外部キー |
| `text_digest`  | text    | NOT NULL。元にしたタイトルと説明の SHA-256（16進） |
| `overview`     | text    | NOT NULL。要点の JSON 文字列                       |
| `created_at`   | integer | NOT NULL。書いた時刻。UTC のミリ秒                 |

- 長い説明の要点を持つ（[pipeline.md](../factory/pipeline.md) の「タスクの説明の要点」）
- タスクごとに、いちばん新しい1行だけを持つ
  - 文が変わってまとめ直したら、行を置き換える
- 行があるのは、まとめられたときだけである
- 読むのは、`text_digest` が今のタイトルと説明に合うときだけである
  - 文を変える口は多いので、変えたときに消すのではなく、読むときに確かめる
- `overview` は、エージェントが書いた、信頼しない文である
  - 読み戻すときに、形と長さを確かめる
  - 合わない行は、要点がないものとして読み、終わっていないタスクなら、まとめ直す
- `work_items` の列にしない
  - 一覧の読み出しは、詳細だけが使う要点を読まずに済ませるため

### work_item_images

| 列             | 型      | 意味                                                                          |
| -------------- | ------- | ----------------------------------------------------------------------------- |
| `id`           | text    | 主キー。NOT NULL                                                              |
| `work_item_id` | text    | NOT NULL。画像を付けたタスク。`work_items.id` への外部キー                    |
| `position`     | integer | NOT NULL。付けた順。0 から振り、外した画像の番号は詰めない                    |
| `media_type`   | text    | NOT NULL。形式。`image/png`、`image/jpeg`、`image/gif`、`image/webp` のどれか |
| `byte_size`    | integer | NOT NULL。中身の大きさ（バイト）                                              |
| `created_at`   | integer | NOT NULL。付けた時刻。UTC のミリ秒                                            |
| `source_url`   | text    | Issue の画像の住所。問い合わせの部分は除く。画面から付けた画像は NULL         |
| `data`         | blob    | NOT NULL。画像の中身                                                          |

- タスクに付けた画像ごとに1行を持つ
- 中身も、ファイルではなく DB に置く
  - タスクと画像を、1つのトランザクションで書くため
    - 途中で失敗したとき、画像の欠けたタスクを残さない
  - DB のバックアップだけで、画像も戻るようにするため
- 行を書くのは、タスクを足す処理だけである（`insertWorkItem`）
- 行を消すのは、1枚を外す操作と、タスクを完全に消すときだけである
  - 行を書き換える処理はない
- `media_type` は、送られた名前や型ではなく、中身の先頭のバイトから決める
  - 判定は、`src/server/domain/work-item-image.ts` の `imageMediaTypeOf` にある
- `data` は、最後の列に置く
  - SQLite は、後ろの列を読まずに済むと、大きな値のページをたどらないため
  - 詳細の読み出しは、`data` を選ばない
- `work_item_id` に索引を置く
- 枚数と大きさの上限は、[limits.md](../factory/limits.md) の「タスクの画像の上限」にある

### phones

| 列              | 型      | 意味                                                        |
| --------------- | ------- | ----------------------------------------------------------- |
| `id`            | text    | 主キー。NOT NULL                                            |
| `name`          | text    | NOT NULL。デバイスの側が書いた名前                          |
| `key_hash`      | text    | NOT NULL。一意。デバイスの鍵のハッシュ                      |
| `registered_at` | integer | NOT NULL。登録した時刻。UTC のミリ秒                        |
| `last_used_at`  | integer | 最後に使った時刻。UTC のミリ秒。NULL なら、まだ使っていない |

- 登録したデバイスごとに1行を持つ
- 登録を消したら、行を消す
- 鍵そのものは、持たない
  - DB の退避にも、鍵を残さないためである
  - 鍵は32バイトの乱数なので、ハッシュは SHA-256 で足りる
- `last_used_at` は、1分に1回までしか書かない
  - 画面が、数秒ごとに読むためである
- 許可を待つ要求は、この表に入れず、メモリにだけ持つ

### phone_push_subscriptions

| 列         | 型   | 意味                                                             |
| ---------- | ---- | ---------------------------------------------------------------- |
| `phone_id` | text | 主キー。NOT NULL。通知を入れたデバイス。`phones.id` への外部キー |
| `endpoint` | text | NOT NULL。Apple の配信の住所                                     |
| `p256dh`   | text | NOT NULL。本文を暗号にするための、デバイスの公開鍵               |
| `auth`     | text | NOT NULL。本文を暗号にするための、デバイスと Mac だけが知る値    |
| `told`     | text | NOT NULL。知らせ済みにした人の出番の `key` の JSON 配列。古い順  |

- 通知を入れたデバイス1台につき、1行を持つ
- 次のときに、行を消す
  - 通知を切ったとき
  - 登録を外したとき
  - Apple が、送り先を知らないと答えたとき
  - 送り先の住所か鍵が、使えないとき
- 送り先を替えても、`told` は残す
  - 替わったときに、前に知らせたものを、もう一度知らせないためである
- この Mac の側の鍵は、DB に入れず、ファイルに置く（`src/server/infrastructure/push-identity.ts`）
  - DB の退避にも、鍵を残さないためである

### phone_owner

| 列      | 型      | 意味                                        |
| ------- | ------- | ------------------------------------------- |
| `id`    | integer | 主キー。いつも 1 である                     |
| `host`  | text    | NOT NULL。Tailscale がこの Mac に付けた名前 |
| `login` | text    | NOT NULL。持ち主の、Tailscale のログイン名  |

- デバイスの入口が、要求を通す相手を、1行だけ持つ
- 登録を始めたときに、Tailscale の答えから書く
- 行がなければ、入口は開かない

### work_item_image_failures

| 列             | 型      | 意味                                           |
| -------------- | ------- | ---------------------------------------------- |
| `work_item_id` | text    | NOT NULL。タスク。`work_items.id` への外部キー |
| `reason`       | text    | NOT NULL。取り込めなかった理由                 |
| `count`        | integer | NOT NULL。その理由で取り込めなかった枚数       |

- Issue の画像のうち、取り込めなかったものの枚数を、理由ごとに持つ
  - 画面から付ける画像は、1枚でも受けられなければタスクも足さないので、行を持たない
- 主キーは、`work_item_id` と `reason` の組である
- 理由の名前は、`src/server/domain/work-item-image.ts` の `ImageFailureReason` が決める
- 画像の住所と、失敗の文は残さない

### products

| 列                    | 型      | 意味                                                                                                                             |
| --------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `id`                  | text    | 主キー。NOT NULL                                                                                                                 |
| `name`                | text    | 名前。NOT NULL                                                                                                                   |
| `created_at`          | integer | 作った時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）                                                                             |
| `updated_at`          | integer | 名前を最後に変えた時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）。作ったときは `created_at` と同じ。リポジトリの増減では変えない |
| `deleted_at`          | integer | 削除の印を付けた時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら生きているプロダクト                                              |
| `extension_full_name` | text    | 拡張リポジトリの、GitHub が返した正式な `owner/name`。NULL なら結んでいない                                                      |
| `extension_github_id` | text    | 拡張リポジトリの GitHub の ID（GraphQL のノードの ID）。NULL なら結んでいない                                                    |
| `issue_label_prefix`  | text    | Issue のラベルの接頭辞。NULL なら、ファクトリー全体の接頭辞（`factory_settings.issue_label_prefix`）を使う                       |
| `time_limit_minutes`  | integer | 1回の実行の時間の上限（分）の上書き。NULL なら、ファクトリー全体の設定の値を使う                                                 |
| `budget_usd`          | real    | 1回の実行の金額の上限（米ドル）の上書き。NULL なら、ファクトリー全体の設定の値を使う                                             |

- `name` は、生きている行の中で一意にする（`deleted_at IS NULL` の部分 UNIQUE インデックス）
  - 消したプロダクトと同じ名前を、新しく付けられるようにするため
  - 大文字と小文字は区別する
- 並びは、作った順にする
  - 同じ時刻なら、ID の順にする
- 拡張リポジトリは、プロダクトの行の2つの列で持つ
  - `repositories` の行にはしない
    - その行は、設定のファイルの確かめの対象で、タスクが選べるため
  - 2つの列は、どちらも NULL か、どちらも値を持つ
    - 読み戻したときに片方だけなら、例外にする
  - 1つのプロダクトは、拡張リポジトリを1つまで持てる
  - 複数のプロダクトが、同じ拡張リポジトリを持ってよい
  - 名前は、結んだときの正式な表記のままにする
    - 改名には追従しない
- 実行の上限の上書きの決まりは、domain の `product-run-limits.ts` にある
  - 上書きの列は、`time_limit_minutes` と `budget_usd` である
  - CHECK を付けない
  - 読み戻すときは、範囲を見ず、正の数か NULL かだけを確かめる
    - 後で範囲を変えても、古い行を読めるようにするため
- `issue_label_prefix` の決まりは、domain の `issue-label.ts` にある
  - 空文字は持たない
    - 空は、保存の前に NULL にする
  - 変えても `updated_at` は進めない
    - `updated_at` は、名前を最後に変えた時刻であるため
  - 読み戻した値が決まりを外れているときは、例外にする
    - 空文字の行も、NULL として読まずに、例外にする
  - 読むのは、ラベルを見る次の2つの読み出しだけである
    - `listLabeledProducts`: 壊れた行があれば、例外にする
    - `listIntakeProducts`: 壊れた行を除いて、ID と理由を一緒に返す
      - Issue からタスクを足す回が使う
      - 壊れた1つの行が、ほかのプロダクトの Issue を止めないため
  - プロダクトの一般の読み出し（`findById`）には含めない
    - 壊れた行が、タスクの追加や実行を止めないため

### repositories

| 列             | 型      | 意味                                                                                        |
| -------------- | ------- | ------------------------------------------------------------------------------------------- |
| `id`           | text    | 主キー。NOT NULL                                                                            |
| `product_id`   | text    | 属するプロダクト。NOT NULL。`products.id` への外部キー                                      |
| `full_name`    | text    | GitHub の `owner/name`。NOT NULL。GitHub が返した正式な表記で持つ                           |
| `github_id`    | text    | GitHub のリポジトリの ID（GraphQL のノードの ID）。NULL なら、ID を持つ前に登録した行       |
| `check_result` | text    | 最後に GitHub で確かめた結果。`ok` か、使ってはいけない理由。NULL なら、まだ確かめていない  |
| `checked_at`   | integer | 最後に GitHub で確かめた時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら、まだ確かめていない |
| `created_at`   | integer | 登録した時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）                                      |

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
- 既定のブランチや複製の場所は持たない
  - 既定のブランチは変わりうるため

### scheduled_checks

人が決めた点検の設定と、実行の様子である。
登録（コマンドと指示）は、リポジトリの設定ファイルにあり、ここには写さない。

| 列                   | 型      | 意味                                                               |
| -------------------- | ------- | ------------------------------------------------------------------ |
| `id`                 | text    | 主キー。NOT NULL                                                   |
| `product_id`         | text    | 属するプロダクト。NOT NULL。`products.id` への外部キー             |
| `repository_id`      | text    | 登録を持つリポジトリの行。NOT NULL。`repositories.id` への外部キー |
| `name`               | text    | 登録の名前。NOT NULL                                               |
| `enabled`            | integer | 有効か。NOT NULL。0 か 1                                           |
| `approved_command`   | text    | 人が見て承認したコマンドの全文。NOT NULL                           |
| `cadence`            | text    | 間隔。NOT NULL。`daily`、`weekly`、`monthly`                       |
| `weekday`            | integer | 曜日。日曜が 0。毎週でなければ NULL                                |
| `month_day`          | integer | 日。1 から 31。毎月でなければ NULL                                 |
| `minute_of_day`      | integer | 0時からの分。NOT NULL。この Mac の時間帯で読む                     |
| `pass_gh_login`      | integer | gh のログインを渡すか。NOT NULL。0 か 1                            |
| `next_due_at`        | integer | 次に流す時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら、流さない  |
| `requested_at`       | integer | 流す側の列。「今すぐ点検」を押したか、CI の失敗で早めた時刻        |
| `ci_failure_sha`     | text    | 流す側の列。CI が落ちて、点検を早めたコミットの SHA                |
| `retry_at`           | integer | 流す側の列。流し直す時刻                                           |
| `network_attempts`   | integer | 流す側の列。確かめられずに流し直した回数。NOT NULL。既定は 0       |
| `running_attempt_id` | text    | 流す側の列。動いているか、片付けていない回の ID                    |
| `running_since`      | integer | 流す側の列。動いている回を始めた時刻                               |
| `interruptions`      | integer | 流す側の列。続けて途切れた回数。NOT NULL。既定は 0                 |
| `unverified_rounds`  | integer | 流す側の列。確かめられなかった予定の続いた数。NOT NULL。既定は 0   |
| `blocked_by`         | text    | 流す側の列。人に知らせる理由                                       |
| `blocked_since`      | integer | 流す側の列。その理由になった時刻                                   |
| `open_result_id`     | integer | まだ終わっていない予定の、結果の行の ID                            |

- 流した結果は、`scheduled_check_results` に持つ
- 流す側の列は、流した様子の保存先が書く
  - 設定の変更の履歴には、足さない
    - 人が決めたことではないため
- `running_since` が NULL で `running_attempt_id` があれば、フォルダの片付けだけが残っている
  - 片付け終えるまで、次の回を始めない
- 無効にするときは、次の列を消す
  - 時刻の列: `next_due_at`、`requested_at`、`retry_at`
  - 続いた回数: `interruptions`、`network_attempts`、`unverified_rounds`
  - 人に知らせる理由: `blocked_by`、`blocked_since`
  - 早めたコミット: `ci_failure_sha`
  - 有効に戻したときに、前の「今すぐ点検」や流し直しで、すぐに実行しないようにするため
  - 動いている回の列は、片付けに使うので残す
- 有効で保存するときは、続いた回数と、人に知らせる理由と、早めたコミットを消す
- `ci_failure_sha` は、同じコミットで、重ねて早めないために持つ
  - 流し終えても消さない
- `blocked_by` の語の SSOT は、domain の `scheduled-check-round.ts` である
  - 語は、足すだけで消さない
    - 前の版が書いた値を、後の版も読むため
- `open_result_id` は、流し直しが書き換える、結果の行を指す
  - NULL なら、次の結果は新しい行にする
  - 流し直しの回かを、続いた回数では決めない
    - 回数は、流し直しを待つ間に人が保存しても、0 に戻るため
  - 書くのは、回を終える処理（`settle`）と、無効にする処理だけである
    - 流し直すときは、書いた行の ID を残す
      - 結果を書かずにやり直す回は、前の値を変えない
    - 流し直さないときは、NULL にする
    - 無効にするときは、流していない行だけを NULL にする
      - 流している行は、その回を終えるときに NULL になる
    - 有効で保存するときは、変えない
      - 待っている流し直しが残り、同じ予定が続くため
  - 外部キーを付けない
    - 指す行がなければ、新しい行を足す
- `(repository_id, name)` は一意にする
  - 登録1つに、設定を1つだけ持つため
  - 先頭の列の索引が、リポジトリを消すときの確かめにも使われる
- `product_id` に索引を置く
  - 外部キーの子の列で、プロダクトごとの読み出しと、完全に消すときの確かめが、表を総なめにしないため
- `approved_command` は、いつも全文を持つ
  - 設定ファイルのコマンドと1文字でも違えば、人の承認を待つ
  - 指示と `setup` の変更では、承認を求めない
- 同じリポジトリの同じ名前で `enabled` が真の行は、生きているプロダクトの中で1つだけにする
  - 1つのコマンドを、2つのプロダクトが重ねて流さないため
  - リポジトリは、`isSameRepository` で見分ける
  - 保存先が、確かめと書き込みを、同じトランザクションで行う
    - 比べ方が ID と名前の2通りなので、DB の制約にはしない
- `cadence` に CHECK を付けない（「列と制約の決まり」）
  - 範囲と語は domain（`scheduled-check.ts`）が決める
  - 読み戻せない行は、例外にする
- 行を消す場面は、次の3つである
  - 人が設定を消したとき
  - リポジトリの行を消すとき（「プロダクトとリポジトリ」）
  - プロダクトを完全に消すとき（「プロダクトとリポジトリ」）
- `running_attempt_id` のある行を消すときは、片付けを `scheduled_check_cleanups` に引き継ぐ
- 保存先は、次の2つである
  - 設定: `src/server/infrastructure/db/sqlite-scheduled-check-store.ts`
  - 実行の様子: `src/server/infrastructure/db/sqlite-scheduled-check-round-store.ts`

### scheduled_check_cleanups

| 列           | 型   | 意味                                                               |
| ------------ | ---- | ------------------------------------------------------------------ |
| `attempt_id` | text | 主キー。NOT NULL。片付ける、点検の回の ID                          |
| `repository` | text | 設定の行を消したときの、リポジトリの表記（`owner/name`）。NOT NULL |

- 設定の行が消えた回の、作業のフォルダとブランチの片付けを持つ
  - 回の ID は `scheduled_checks` の行だけが持つので、行と一緒に消えると、フォルダを見つけられないため
- 足すのは、設定の行を消すのと同じトランザクションである
- 片付け終えたら、行を消す
  - 片付けるのは、点検の見張りである
    - 流している回と重ならないので、流している最中のフォルダは消さない
- 外部キーを付けない
  - リポジトリの行が消えた後も残すため

### scheduled_check_results

点検の結果の履歴を、1つの予定につき1行で持つ。

| 列              | 型      | 意味                                                               |
| --------------- | ------- | ------------------------------------------------------------------ |
| `id`            | integer | 主キー。AUTOINCREMENT。大きいほど新しい                            |
| `repository_id` | text    | 登録を持つリポジトリの行。NOT NULL。`repositories.id` への外部キー |
| `name`          | text    | 登録の名前。NOT NULL                                               |
| `outcome`       | text    | 結果。NOT NULL                                                     |
| `reason`        | text    | 実行できなかった理由。`outcome` が `cannot_run` でなければ NULL    |
| `finished_at`   | integer | 終えた時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）               |
| `work_item_id`  | text    | 足したタスク。`work_items.id` への外部キー。なければ NULL          |

- 前に流した結果も、この表のいちばん新しい行から読む
- 設定の行（`scheduled_checks`）ではなく、リポジトリと登録の名前に結ぶ
  - 理由は、`scheduled_check_problems` と同じである
  - 設定のない登録の結果は、画面に出さない
    - 設定を決め直すと、また出る
- 行を書くのは、回を終える処理（`settle`）だけである
  - 流し直しの回は、`open_result_id` の指す行を書き換える
- コマンドの出力は残さない
- `outcome` の語の SSOT は、domain の `scheduled-check-round.ts` である
- `reason` の語の SSOT は、domain の `scheduled-check-failure.ts` である
- 2つの列の語は、足すだけで消さない
  - 前の版が書いた値を、後の版も読むため
- `id` を AUTOINCREMENT にするのは、消した番号を使い直さないためである
  - `open_result_id` が、別の行を指さないようにする
- `(repository_id, name)` と `work_item_id` に索引を置く
  - 理由は、`scheduled_check_problems` と同じである
- 残す件数を超えた古い行は、次のときに、全登録の分を消す
  - 回を終えるとき
  - 離席を終えるとき
  - 件数は、[limits.md](../factory/limits.md) の「点検の間隔と上限」にある
- 続いている離席の開始以後の行は、離席が終わるまで消さない
  - 離席の間の結果を、終えるときに欠けずに数えられるようにするため
  - 数えた件数は、`away_periods` の `scheduled_checks` に残す
- ほかに行を消す場面は、次の2つである
  - リポジトリの行を消すとき（「プロダクトとリポジトリ」）
  - プロダクトを完全に消すとき（「プロダクトとリポジトリ」）
- タスクを完全に消すときは、行を残し、`work_item_id` を NULL にする
  - タスクが消えても、結果を読めるようにするため
- 保存先は、次の2つである
  - 書き込みと読み出し: `src/server/infrastructure/db/sqlite-scheduled-check-round-store.ts`
  - 掃除: `src/server/infrastructure/db/sqlite-scheduled-check-results.ts`

### scheduled_check_problems

点検が見つけた問題を、追加したタスク1つにつき1行で持つ。

| 列                  | 型      | 意味                                                                            |
| ------------------- | ------- | ------------------------------------------------------------------------------- |
| `id`                | text    | 主キー。NOT NULL                                                                |
| `repository_id`     | text    | 登録を持つリポジトリの行。`repositories.id` への外部キー。NULL なら、外した後   |
| `former_product_id` | text    | 外したリポジトリのプロダクト。`products.id` への外部キー。外していなければ NULL |
| `former_github_id`  | text    | 外したリポジトリの GitHub の ID。外していないか、ID がなければ NULL             |
| `former_full_name`  | text    | 外したときのリポジトリの正式な表記。外していなければ NULL                       |
| `name`              | text    | 登録の名前。NOT NULL                                                            |
| `work_item_id`      | text    | 足したタスク。`work_items.id` への外部キー。NULL なら、消した後                 |
| `fingerprint`       | text    | 同じ問題かを比べる文の SHA-256。NOT NULL                                        |
| `added_at`          | integer | 足した時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）                            |
| `resolved_at`       | integer | 足した後に、点検が初めて成功した時刻。NULL なら、まだ                           |

- 設定の行（`scheduled_checks`）ではなく、リポジトリと登録の名前に結ぶ
  - 設定を消して「元に戻す」と、設定の行の ID が変わるため
  - ID に結ぶと、前のタスクが終わっていないことも、見送ったことも忘れる
- リポジトリを外しても、行を残す
  - 登録し直したときに、同じ問題のタスクを重ねて足さないため
  - 外すときは、`repository_id` を NULL にし、`former_` で始まる3つの列を書く
  - 同じプロダクトに登録し直すと、`repository_id` を新しい行にし、3つの列を NULL に戻す
  - 同じプロダクトに残る行が、同じリポジトリだと分かったときも、その行に結び直す
    - 分かるのは、GitHub での確かめが、ID と名前を書き戻すときである
    - このときは、`former_github_id` が同じ問題だけを結び直す
    - ID を持たずに外した行の問題は、名前が同じでも結び直さない
      - 別のリポジトリが、改名で同じ名前になりうるため
  - 結び直さなければ、見送った問題の行は、プロダクトを完全に消すまで残る
- タスクを足すのと同じトランザクションで書く
  - 使う決まりは、[pipeline.md](../factory/pipeline.md) の「点検が追加するタスク」にある
- 出力そのものは残さない
- `(repository_id, name)`、`work_item_id`、`former_product_id` に索引を置く
  - 登録ごとの読み出しと、結んだ先の行を消すときの確かめが、表を総なめにしないため
- 行を消す場面は、次の2つである
  - プロダクトを完全に消すとき（「プロダクトとリポジトリ」）
  - 直して完了にしたタスクを、完全に消すとき（「削除」）
- 保存先は、`src/server/infrastructure/db/sqlite-scheduled-check-problem-store.ts` である
- リポジトリとプロダクトの行を書くときの扱いは、次にある
  - `src/server/infrastructure/db/sqlite-scheduled-check-problems.ts`

### repository_candidate_cache

| 列           | 型      | 意味                                                                      |
| ------------ | ------- | ------------------------------------------------------------------------- |
| `id`         | integer | 主キー。常に 1                                                            |
| `fetched_at` | integer | gh で一覧を読んだ時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）           |
| `items`      | text    | 登録の候補の JSON 文字列。1件ごとに ID、`fullName`、`isPrivate`。NOT NULL |

- 登録の候補の一覧を、GitHub への問い合わせを減らすために覚える
  - 使い回す長さは、`src/server/domain/github-cache.ts` の `GITHUB_CACHE_MAX_AGE_MS` にある
- 1行だけを持つ
- 読み直したら、行を丸ごと置き換える
  - 0件の一覧も、読んだ時刻を覚えるために書く
- 読み戻すときは、`items` を zod で確かめる
  - 形が違えば、例外にする
- gh で読めなかったときは、行を変えない

### runs

| 列                     | 型      | 意味                                                                                                                                |
| ---------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `id`                   | text    | 主キー。NOT NULL                                                                                                                    |
| `work_item_id`         | text    | 実行したタスク。NOT NULL。`work_items.id` への外部キー                                                                              |
| `attempt`              | integer | 同じタスクの何回目の実行か。NOT NULL。1 から数える                                                                                  |
| `repository`           | text    | 実行したリポジトリの正式な表記（`owner/name`）。NOT NULL                                                                            |
| `repository_id`        | text    | 実行したリポジトリの GitHub の ID（GraphQL のノードの ID）。NULL なら、登録に ID がないか、この列を足す前の実行                     |
| `branch`               | text    | 実行が使ったブランチ。NOT NULL。複製と origin で空いている名前を選ぶ                                                                |
| `start_sha`            | text    | 作業を始める前のコミット。NULL ならまだ決まっていない                                                                               |
| `phase`                | text    | 今の段階。NOT NULL                                                                                                                  |
| `fix_count`            | integer | 検証の失敗を直した回数。整形だけの直しは数えない。NOT NULL                                                                          |
| `result`               | text    | 結果。NOT NULL。動いている間は `running`                                                                                            |
| `failure_kind`         | text    | 失敗した理由の種類。NULL なら失敗していない                                                                                         |
| `failure_detail`       | text    | 失敗の詳細。成功した実行では、PR を作った後に起きたことの注記。NULL ならない                                                        |
| `limit_stop`           | text    | 要件か設計の段階を止めた上限の JSON。NULL なら、上限で止まっていないか、この列を足す前の実行                                        |
| `failed_check`         | text    | 最後の検証で通らなかった検証の名前。NULL なら通ったか、検証の前                                                                     |
| `started_at`           | integer | 始めた時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）                                                                                |
| `finished_at`          | integer | 終わった時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら終わっていない                                                               |
| `active_ms`            | integer | 実行が動いていた時間（ミリ秒）。services、setup、checks、mutation、recording のコマンドと、すべてのセッションの時間を含む。NOT NULL |
| `cost_usd`             | real    | すべてのセッションの費用の合計（米ドル）。各セッションは、最後に知らされた合計を数える。NOT NULL                                    |
| `fix_stage_spent`      | text    | PR 前のレビューの指摘を直す段が使った合計の JSON。NULL なら、直していないか、この列を足す前の実行                                   |
| `session_id`           | text    | 主のセッションの ID。`system/init` を受けた時点で書く。ほかのセッションは書かない（`run_sessions`）。NULL ならない                  |
| `pr_number`            | integer | 作った PR の番号。NULL ならない                                                                                                     |
| `pr_url`               | text    | 作った PR の URL。NULL ならない                                                                                                     |
| `extensions`           | text    | 本体と拡張の記録の JSON 文字列。NULL ならない。保存先は中身を読まない                                                               |
| `pause_reason`         | text    | 一時停止の理由。NULL なら一時停止していない                                                                                         |
| `paused_at`            | integer | 一時停止した時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら一時停止していない                                                       |
| `resume_at`            | integer | 利用の上限が解ける時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら知らされていない                                                   |
| `resume_requested_at`  | integer | 利用者が「再開」を押した時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら押していない                                                 |
| `paused_ms`            | integer | 一時停止していた時間の合計（ミリ秒）。NOT NULL。既定値 0                                                                            |
| `default_branch`       | text    | 実行の前に知った、PR の向き先（既定のブランチ）。NULL なら、知らない                                                                |
| `held_sha`             | text    | CI のファイルの変更で止めたコミット（検証したコミット）。NULL なら止めたことがない                                                  |
| `held_at`              | integer | 止めた時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら止めたことがない                                                               |
| `push_allowed_sha`     | text    | push を許したコミット。NULL なら承認していない                                                                                      |
| `push_allowed_at`      | integer | 許した時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら承認していない                                                                 |
| `push_allowed_entry`   | text    | 許す操作を送った入口。NULL なら、承認していないか、列を足す前の承認                                                                 |
| `close_reason`         | text    | PR をマージせずに閉じた理由。NULL ならまだ選んでいないか、PR を閉じていない                                                         |
| `close_entry`          | text    | PR を閉じる操作を送った入口。NULL なら、GitHub で閉じたか、列を足す前か、PR を閉じていない                                          |
| `human_commit_count`   | integer | PR に人が足したコミットの数。NULL なら数えていないか、数えられなかった                                                              |
| `merge_commit_sha`     | text    | PR のマージのコミットの SHA。NULL ならマージされていないか、gh が答えなかったか、この列を足す前のマージ                             |
| `post_merge_ci`        | text    | マージのコミットの、マージの後の CI の結果。`passed`、`failed`、`none`。NULL ならまだ決まっていないか、見張っていない               |
| `origin_run_id`        | text    | 修正の実行が指す、PR を作った実行。`runs.id` への外部キー。NULL なら PR を作る実行                                                  |
| `continues_run_id`     | text    | 作業のフォルダを持つ実行。`runs.id` への外部キー。NULL ならふつうの実行                                                             |
| `base_sha`             | text    | 修正の実行が、始めたときの PR の先頭。NULL なら PR を作る実行か、まだ決まっていない                                                 |
| `target_sha`           | text    | 修正の実行が、準備のときに知った、既定のブランチの先頭。NULL なら PR を作る実行か、まだ決まっていないか、この列を足す前の実行       |
| `conflict_head_sha`    | text    | 既定のブランチを取り込んだ実行の、取り込む前の PR の先頭。NULL なら、取り込んでいないか、まだ決まっていない                         |
| `place_kind`           | text    | コマンドを動かした場所。`mac`、`confined`、`sandbox`。NULL なら、決まる前に終わったか、この列を足す前の実行                         |
| `pushed_sha`           | text    | この実行が push したコミット。NULL なら push していない                                                                             |
| `extension_repository` | text    | 着手のときに結んでいた拡張リポジトリの `owner/name`。NULL なら結んでいない                                                          |
| `extension_sha`        | text    | 着手の前の確かめが判定した、拡張リポジトリの既定のブランチの先頭。NULL なら結んでいない                                             |
| `pattern`              | text    | 実行を始めたときに決めた、実行が通る工程のパターン。NULL なら、記録がなく、種別の既定                                               |
| `commit_signature`     | text    | 実行のコミットに付ける署名。複数行になりうる。NULL なら、記録がなく、前の既定の行                                                   |
| `recording`            | integer | 「録画を残す」の入切。着手のときにタスクから写す。NOT NULL。0 か 1。既定値 0                                                        |
| `report`               | text    | 調査報告の JSON 文字列。NULL なら、調査報告を残していない                                                                           |
| `review_report`        | text    | レビュー報告の JSON 文字列。NULL なら、レビュー報告を残していない                                                                   |
| `change_summary`       | text    | push した変更か、レビューした PR の差分の要約の JSON 文字列。NULL なら、要約を残していない                                          |
| `auto_review_reasons`  | text    | PR 後のレビューを自動で頼んだ理由の鍵の JSON 配列。NULL なら、自動で頼んでいない                                                    |
| `pr_body`              | text    | この実行が PR に公開した本文のうち、エージェントが書いた文。NULL なら、書いていない                                                 |

- 実行のたびに、1行を足す
  - タスクを完全に消すときは、そのタスクの `runs` も消す（消す順は「削除」を参照）
- `work_item_id` に索引を置く
  - 外部キーの子の列で、タスクを完全に消すときの確かめと、タスクごとの読み出しが、表を総なめにしないため
- `pr_number` に索引を置く
  - PR を作った実行を、PR の番号で引く読み出し（`listPullRequestCreations`）が、表を総なめにしないため
  - 次の2つの読み出しも、この索引を使う
    - 衝突の解消の記録（`listConflictResolutions`）
    - push した修正の実行の記録（`listRevisionPushes`）
  - リポジトリは行ごとに、`repository_id` か `repository` で絞る
- `repository_id` は、着手のときに、プロダクトに登録したリポジトリの ID から写す
  - 修正の実行と続きの実行は PR を作った実行から写す
  - PR を作った実行の PR が、どのリポジトリの PR かを、GitHub の ID で確かめるために使う
  - 確かめ方は [pipeline.md](../factory/pipeline.md) の「ファクトリーが作った PR のレビュー」にある
- `origin_run_id` に索引を置く
  - 外部キーの子の列で、修正の実行から PR を作った実行を引く読み出しと、完全に消すときの確かめが、表を総なめにしないため
- `continues_run_id` に索引を置く
  - 外部キーの子の列で、続きの実行から作業のフォルダを持つ実行を引く読み出しと、完全に消すときの確かめが、表を総なめにしないため
- `(result, started_at, id)` に索引を置く
  - 進行中と一時停止の実行を、始めた順に、次の2つで探すため
    - `LIVE_POLLING_INTERVAL_MS` ごとの状態の読み出し
    - `START_INTERVAL_MS` ごとの着手の前の確かめ
  - 実行は増え続けるので、表を総なめにしないようにする
- 足した直後は、`phase` が `preparing`、`result` が `running`、数の列が 0 で、ほかは NULL である
- `attempt` は、実行を足すとき、タスクの実行の数に1を足した値にする
  - 実行は、タスクを完全に消すときのほか、消さない
    - タスクの中で、回が戻らない
  - 回が重ならないのは、実行を足す側の決まりに頼る
    - 足す側は、実行の数を数えてから、`await` を挟まずに足す
    - 足すのは、1つのプロセスだけである
    - 一意の索引は、置かない
    - 回が重なると、同じ回の文書の新旧は、決まらない
  - 時計に頼らずに、実行の先後を決められる
    - 流れの中の、要件と設計と、やり直しの新旧が使う（`run_requirements`、`run_designs`）
- 並びは、始めた時刻の新しい順にする
  - 同じ時刻なら、`attempt` の大きい順にする
- `failed_check` は、`failure_kind` が `checks_failed` の実行だけが値を持つ
  - 値は、`.afktory/config.json` の `checks` の `name` である
  - 直している途中で通らなかった検証は、次の検証で通れば NULL に戻る
- `limit_stop` は、`{"stage": …, "limit": …, "owner": …}` の JSON である
  - `stage` は止まった工程、`limit` は金額か時間か、`owner` は工程の上限か実行の上限かである
  - 額は持たない
    - 後で設定を変えても、終わった実行の理由と食い違わないようにするため
  - 知らない値は、NULL と同じに読む
  - 値は、domain の `stage-limits.ts` の `LimitStop` が決める
- `fix_stage_spent` は、`{"costUsd": …, "activeMs": …}` の JSON である
  - 一時停止の後に再開しても、直す段の上限が新しくならないようにするため
  - 直す段の起動と検証のたびに、`cost_usd` と `active_ms` と同じ書き込みで足す
  - 使った分は、`cost_usd` と `active_ms` にも含まれる
- `cost_usd` は、実行が持つセッションごとの費用の合計である
  - 数えるセッションは、主のセッションと、`run_sessions` の行のセッションである
  - 各セッションの費用は、完了した起動が知らせた合計の、最後の値である
  - 時間切れ、停止、利用の上限、拡張の食い違いで止まった起動は、合計を知らせない
  - `result` を知らせずに終わった起動も、合計を知らせない
  - 合計を知らせない起動の費用は、`cost_usd` に入らない
    - 実際の費用より小さいことがある
  - 主のセッションの費用は、`cost_usd` から `run_sessions` の費用の合計を引いた値である
    - `run_sessions` に行がない実行は、`cost_usd` がそのまま主のセッションの費用である
- `active_ms` は、`run_sessions` の行のセッションの起動の時間も含む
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
- 実行は、PR を作る実行と、修正の実行に分かれる
  - PR を作る実行は、`origin_run_id` が NULL である
  - 修正の実行は、確認待ちの PR を、同じ PR のまま直す
    - `origin_run_id` に、PR を作った実行の ID を持つ
    - 作業のフォルダとブランチは、PR を作った実行のものを使う
    - 実行の場所のフォルダ（ログ、拡張、差分）は、修正の実行ごとに持つ
  - 修正の実行を足すとき、PR を作った実行から次の列を写す
    - `repository`、`branch`、`start_sha`、`pr_number`、`pr_url`、`default_branch`
    - `extension_repository`、`extension_sha`
      - 修正の実行は、PR を作った実行と同じ拡張を使うため
      - プロダクトの結びが変わっていても、写した値を使う
    - `pattern`
      - 修正の実行は、PR を作った実行と同じ工程の続きであるため
    - `recording`
      - 録画の入切は、着手したときの値を、終わるまで使うため
    - `commit_signature` は写さず、始めるときの設定の値を書く
  - `attempt` は、PR を作る実行と同じ数え方で続ける
  - `session_id` は写さない
    - 修正の実行は、いつも新しいセッションで始めるため
  - `fix_count`、`cost_usd`、`active_ms` などは、修正の実行ごとに持つ
  - `base_sha` は、準備のときに書く
    - 検証、秘密の値の走査、CI のファイルの検出、残す差分の起点になる
  - `target_sha` は、準備のときに `base_sha` と一緒に書く
    - ファクトリー自身の fetch の結果から読んだ、既定のブランチの先頭である
    - 複製の参照からは読まない
    - 値は、実行ごとに、その準備の時点のものである
    - PR の基点を決めるのに使う（[pipeline.md](../factory/pipeline.md) の「修正の実行の準備」）
    - 同じ PR の修正の実行の値は、どれも、本当に先頭だったコミットの記録として読む
      - 読み出しは `targetShas` である
    - NULL のときは、着手のコミットを PR の基点にする
  - `conflict_head_sha` は、ファクトリーの自動のマージを足場にする実行だけが持ち、準備のときに `base_sha` と一緒に書く
    - 値は、マージする前の、PR のブランチの先頭である
    - 値があるとき、`base_sha` は、ファクトリーが作ったマージのコミットである
    - 公開のときに、この値を第1の親にして、きれいなマージのコミットを作る（[pipeline.md](../factory/pipeline.md) の「修正の実行の公開」）
    - 衝突なしに取り込めて、GitHub が衝突と判断し続けた実行も、値を持つ
    - 頼まれていない解消を載せた実行も、値を持つ
      - 載せたことは、依頼の中身には残らず、この値だけが示す
    - 落ちた CI の修正のために取り込んだ実行も、衝突の有無によらず、値を持つ
    - 取り込まない実行は、NULL のままである
      - 衝突の解消の依頼で取り込まないのは、衝突がもうないか、GitHub の判断を確かめられなかったときである
  - `continues_run_id` は、入力待ちから続けた実行と、その PR への修正の実行が持つ
    - 指すのは、作業のフォルダを持つ実行（連なりの最初の実行）である
    - 直前の実行ではなく、連なりの最初の実行を指す
    - 続きの実行は、自分の作業のフォルダを置かず、この実行のものを使う
    - 続きの実行が作った PR への修正の実行にも、同じ値を写す
    - 修正の実行は、`origin_run_id` に PR を作った実行を持つので、続きの実行とは区別できる
  - 次の4つは、PR を作った実行に残す
    - PR の結果（マージ、閉じる）
    - `human_commit_count`
    - `merge_commit_sha`
    - `close_reason`
    - PR の状態を取り込む読み出し（`listInReview`）は、修正の実行を返さない
- `place_kind` は、実行のコマンドを動かす場所が決まったときに書く
  - `mac` はこの Mac でそのまま、`confined` は囲いの中、`sandbox` は VM の中である
  - 値は、domain が決める（`src/server/domain/run-place.ts` の `RUN_PLACE_KINDS`）
  - 書くのは、`src/server/application/run-work-item-place.ts` の `settlePlace` だけである
    - 囲いか VM を開けずに失敗した実行には、書かない
    - 再開したときは、開き直した場所を書き直す
  - 前の実行からは写さない
    - 続きの実行、文書のやり直しの実行、修正の実行も、自分の場所を書く
  - 読むだけのレビューの実行は、`mac` である
    - VM も囲いも開かず、読む道具だけで動くため
  - CHECK を付けず、読み戻すときに infrastructure で弾く（「列と制約の決まり」）
  - MCP の入口と、タスクの一覧の応答には、出さない（API の実行の記録だけが返す）
- `pushed_sha` は、成功で終えた実行が、push したコミットを書く
  - PR を作る実行と、コミットを足した修正の実行が書く
    - コミットを足さずに、既定のブランチの取り込みだけを push した実行も書く
    - 書く値は、検証したコミットである
    - 実行の成功と同じ書き込みで書く
  - 衝突の解消の実行（`conflict_head_sha` がある実行）は、検証したコミットではなく、push した、きれいなマージのコミットを書く
    - 検証したコミットは、origin に届かない
  - 答えだけで終えた修正の実行は、push しないので NULL である
    - 頼まれていない衝突の解消を push した実行は除く
  - 失敗した実行も、NULL である
  - この列を足す前の実行は、すべて NULL である
  - GitHub のコメントの受け取りが、PR の先頭と照らす
    - PR を作った実行と、その PR への修正の実行のうち、`pushed_sha` が NULL でない最後の実行の値を使う
    - 読むのは保存先の `lastPushedSha` である
  - レビューのコメントを付けたコミットが、ファクトリーが push したものかを、確かめるのにも使う
    - PR を作った実行と、その PR への修正の実行の `pushed_sha` を、重ならないように読む
    - 読むのは保存先の `pushedShas` である
- `report` は、調査のタスクの実行が、成功で終えるときに書く
  - 値の形は、domain の `InvestigationReport` である（`src/server/domain/investigation.ts`）
    - 概要、調べた範囲、結論、確信度とその理由、確かめていないこと、次の一手、調査内容を持つ
    - 概要、確信度、理由は、決まった形でない報告では null である
    - 決まった形の報告でも、書かれなかった概要、確信度、理由は null である
    - 概要、確信度、理由のキーがない保存済みの報告は、null として読む
    - 決まった形でなかったことの印（`unstructured`）を持つ
    - 長さか件数の上限で省いたことの印（`truncated`）を持つ
  - 長さと件数の上限は、書く前に domain が収める（`toInvestigationReport`）
    - 上限は `INVESTIGATION_REPORT_LIMITS` にある
  - 実行の成功と、タスクの進行中から確認待ちへの移り変わりと、同じトランザクションで書く
  - ほかの実行と、報告を残せなかった実行は、NULL である
  - JSON のまま持ち、列を分けない
    - 枠は、ファクトリーが決めるので、枠の変更で表を作り直さないため
  - 読み戻すときに、infrastructure が zod で確かめる
    - 関数は、次のものである
      - `src/server/infrastructure/investigation-report.ts` の `parseStoredReport`
    - 読み戻せない値は、その実行の報告なしとして扱い、読めなかったことの印（実行の記録の `reportUnreadable`）を立てる
    - サーバーのログに、実行の ID だけの固定の1行を、実行ごとに1回書く
      - 報告の中身は書かない
    - ほかの実行と、一覧は、読める
    - 上限は見ない
      - 後で上限を変えても、古い報告を読めるようにするため
  - 一覧と要約の応答には、出さない（API の実行の記録だけが返す）
    - 一覧の行のための読み出し（`listLatest`）は、この列を読まない
      - 型は `RunSummary` で、`report` を持たない
      - 一覧の読み直しのたびに、長い JSON を解かないため
    - 書くのは、報告を残すときだけである（消す書き換えはない）
  - 調査の結果の確認待ち（`reported`）のタスクの、最新の実行を引く読み出し（`listReported`）が、人の出番を作る
- `review_report` は、レビューのタスクの実行が、成功で終えるときに書く
  - 値の形は、domain の `ReviewReport` である（`src/server/domain/pull-request-review.ts`）
    - 概要、指摘、確かめていないこと、方式、レビューした版を持つ
    - コードを動かして確かめ始めたか（`executed`）を持つ
    - コードかテストを実際に動かしたか（`ranPrCode`）も持つ
      - 動かし始めなかったレビューと、途中で止めたレビューは、null である
      - この欄を持たない古い値も、null として読む
    - 確かめたこと（`checked`）と、CI に失敗があったか（`ciFailed`）も持つ
      - この2つの欄を持たない古い値は、空と偽として読む
    - 指摘ごとの観点（`aspect`）と、見させた観点（`aspects`）も持つ
      - この欄を持たない古い値は、null（記録なし）として読む
    - 動かさなかったときは、その理由を持つ
    - 再レビューは、前の指摘ごとの結果（`previous`）も持つ
      - 前のレビューの ID と、前の報告の中での指摘の位置ごとの結果である
      - この欄を持たない古い値は、null として読む
      - null は、結果が残らなかったことを言う
        - 前のレビューの結果を、見せなかったレビューは、null である
        - 平文の報告（`unstructured`）も、見せていても、null である
        - 見せたかどうかは、`pull_request_reviews` の `previous_review_id` が言う
    - 決まった形でなかったことの印（`unstructured`）と、省いたことの印（`truncated`）を持つ
  - 読み戻し方と、扱いは、`report` と同じである
    - 関数は、`src/server/infrastructure/review-report.ts` の `parseStoredReviewReport` である
    - 読み戻せない値は、読めなかったことの印（実行の記録の `reviewReportUnreadable`）を立てる
  - 一覧と要約の応答には、出さない
  - 調査の報告の列（`report`）とは、分けて持つ
- `pr_body` は、PR の本文のうち、エージェントが書いた文を、ファクトリーが書いたときに残す
  - 書くのは、次の2つの実行である
    - 自分で PR を作った、PR を作る実行
      - 成功と同じ書き込みで書く
      - 録画か画像を PR に貼る実行では、貼る前にも書く
    - 文を置き換える修正の実行
      - GitHub に書く前に書く
      - 書いたかどうか分からなくなっても、次の実行が、人の書き換えと取り違えないため
      - 書かなかったと分かったときは、消す（NULL に戻す）
  - 含めるのは、画像への参照を除き、閉じる語を包んだ後の文だけである
    - ファクトリーが足す閉じる行と、記録の折りたたみは含めない
  - 読むのは、修正の実行である
    - PR を作った実行と、その PR への修正の実行の、値のある行を、開始の新しい順にすべて読む（`prBodies`）
    - 先頭が、エージェントに渡す今の本文になる
    - 人が本文を書き換えていないかは、どれか1つと同じかで確かめる
  - NULL のままの PR は、控えがないので、文を置き換えない
    - この列を足す前に作った PR と、既にあった PR を使った実行が作った PR である
  - 振る舞いは、[pipeline.md](../factory/pipeline.md) の「修正の実行の公開」にある
  - 画面と API の応答には、出さない
- `change_summary` は、変更を push した実行と、レビューの実行が書く
  - push した実行は、PR を作る実行（初期設定のタスクを含む）と、修正の実行である
    - 実行の成功と同じ書き込みで書く
  - レビューの実行は、準備の中で、実行の記録を書く前に書く
    - 準備を終えた後に失敗した実行も、持つ
  - 書く場面と差分の範囲は、[pipeline.md](../factory/pipeline.md) の「変更の要約の記録」にある
  - 値の形は、domain の `ChangeSummary` である（`src/server/domain/change-summary.ts`）
    - ファイルの数、足した行と消した行の数、行を数えられなかったファイルの数を持つ
    - 本体のコードの、足した行と消した行の合計を持つ
      - この欄を足す前の要約は持たず、読み戻すと null になる
    - 当たった種類と、種類ごとの数を持つ
    - パスは持たない
  - 種類の鍵は、`src/server/domain/review-flags.ts` の `REVIEW_FLAG_KINDS` である
    - レビューの実行には、`closing_reference` と `unread_commits` は出ない
  - ほかの実行は、NULL である
    - 答えだけで終えた修正の実行
    - 失敗した、push する実行
    - 差分を読めなかった実行
    - 範囲を決められなかったレビューの実行
      - 取り込み先が、既定のブランチでない
        - ほかのブランチの先頭を読むには、複製の参照を書き換え、ネットワークで待つため
      - 取り込み先のブランチの名前が分からない
      - 共通の祖先が、ちょうど1つに決まらない
    - 準備の途中で失敗したレビューの実行
    - この列を足す前の実行
    - 衝突の解消でも要約を書くようになる前の、衝突の解消の実行
  - JSON のまま持ち、列を分けない
    - 枠は、ファクトリーが決めるので、枠の変更で表を作り直さないため
  - 読み戻すときに、infrastructure が zod で確かめる
    - 関数は、次のものである
      - `src/server/infrastructure/change-summary.ts` の `parseStoredChangeSummary`
    - 余分なキーと、足りないキーは、読めない値として断る
    - 今の鍵にない種類は、その種類だけを落とす
      - 鍵を消すか、名前を変えたときも、保存した値を書き換えないため
    - 読み戻せない値は、その実行の要約なしとして扱う
    - サーバーのログに、実行の ID だけの固定の1行を、実行ごとに1回書く
    - ほかの実行と、一覧は、読める
  - 書くだけで、消さない
  - 一覧と要約の応答には、出さない（API の実行の記録だけが返す）
    - 一覧の行のための読み出し（`listLatest`）は、この列を読まない
    - 型は `RunSummary` で、`changeSummary` を持たない
- `auto_review_reasons` は、PR 後のレビューを自動で頼んだ理由を記録する
  - 書くのは、PR を作る実行が、PR にラベルを付けられたときだけである
    - 成功と同じ書き込みで書く
    - 決め方は、[pull-request-reviews.md](../reference/pull-request-reviews.md) の「ファクトリーが作った PR」にある
  - 理由の鍵の JSON 配列で、空の配列は書かない
    - 鍵は、domain が決める（`src/server/domain/auto-review.ts` の `AUTO_REVIEW_REASONS`）
  - CHECK 制約は付けない（「列と制約の決まり」）
  - 読み戻すときに、infrastructure が確かめる
    - 関数は、`parseStoredAutoReview` である
      - 場所は、`src/server/infrastructure/auto-review-record.ts` である
    - 理由の並びでない値は、読めない値として、その実行の記録なしとして扱う
    - 今の鍵にない理由だけを落とし、残りがなければ記録なしとして扱う
  - 理由の鍵に、行の数を入れない
  - 書くだけで、消さない
  - 一覧の行のための読み出し（`listLatest`）は、この列を読まない
    - 型は `RunSummary` で、`autoReviewReasons` を持たない
- 一時停止から再開しても、行は増やさない
  - 同じ実行を続きから進める
- `pause_reason` の値は、domain が決める
- `extension_repository` と `extension_sha` を持つのは、再開と修正の実行が、ネットワークに出ずに拡張を組み立て直すため
  - 2つとも、実行を足すときに、着手の前の確かめの結果から書く
    - `extension_repository` は、確かめたときの今の名前である
    - `extension_sha` は、確かめが取り込んで判定したコミットである
    - 着手の後に結びを変えても、プロダクトを消しても、動かさない
    - 調査のタスクの実行も、同じ確かめを通り、同じ値を書く
  - この列を足す前に始めた実行と、結んでいないプロダクトの実行は NULL で、プロダクトの拡張を渡さない
- `commit_signature` は、実行を足すときに、設定（`factory_settings.commit_signature`）から書く
  - どの実行も、前の実行からは写さない
  - 足した後は、設定が変わっても動かさない
    - コミットに付けた署名と、検証が求める署名を、食い違わせないため
  - NULL は、この列を足す前に始めた実行である
    - domain の `UNRECORDED_COMMIT_TRAILER` を使ったものとして読む（`commitSignatureOf`）
  - 使い方は、[agent.md](../factory/agent.md) の「コミット」にある
- `recording` は、着手のときに、タスクの値（`work_items.recording`）から写す
  - 足した後は、タスクの値が変わっても動かさない
  - 続きの実行と、文書のやり直しの実行と、修正の実行は、元の実行の値を写す
  - 既定値 0 を DB に持たせるのは、行のある表に NOT NULL の列を、1つのマイグレーションで足すため
    - この列を足す前に始めた実行は、切になる
- `pattern` は、実行を足すときに、タスクのパターンから決めて書く（[pipeline.md](../factory/pipeline.md) の「パターン」）
  - タスクのパターンは、実行の間に選び直せるので、実行ごとに持つ
    - 失敗した実行と、これから着手する実行の間で、選び直せるため
  - 実行の工程は、タスクのパターンではなく、この列で決まる
    - 画面の段階の並びも、回ごとに、この列から作る
  - 続きの実行は、止まった実行の値を写す
    - 止まった実行も、連なりの最初の実行の値を写してあるので、同じになる
  - 修正の実行は、PR を作った実行の値を写す
  - NULL は、この列を足す前に始めた実行である
    - 種別の既定のパターンとして読む
  - 値は、domain が決める（`src/server/domain/flow-pattern.ts` の `FLOW_PATTERN_NAMES`）
  - CHECK を付けず、読み戻すときに infrastructure で弾く（「列と制約の決まり」）
- `default_branch` を持つのは、再開のときにネットワークに出ずに PR の向き先を知るため
  - この列を足す前に始めた実行は NULL で、PR を作る直前に向き先を読み直す
- 止めたことと承認したことの5列は、止めた後も、実行が終わった後も残す
  - 再開した流れが、承認したコミットかを確かめるため
- 止めるたびに、前もって書き込まれた承認を効かせないために、次の2つをする
  - `held_sha` と `held_at` を書き直す
  - `push_allowed_sha` と `push_allowed_at` と `push_allowed_entry` を NULL に戻す
- `push_allowed_entry` の値は、domain の `DECISION_ENTRIES` である
  - push してよいかの決まりには、使わない
- 止めずに push してよいかの決まりは、`src/server/domain/ci-files.ts` の `pushApproved` にある
- `close_reason` の値は、domain が決める（`src/server/domain/run.ts` の `CLOSE_REASONS`）
  - CHECK を付けず、読み戻すときに infrastructure で弾く（「列と制約の決まり」）
  - PR を閉じた実行は、`work_item_status_changes` の、その実行の理由 `pr_closed` の行で見分ける
    - 実行の `result` は成功のまま残るので、実行の行だけでは見分けられないため
- `close_entry` は、ファクトリーが PR を閉じたときに書く
  - 値は、domain の `DECISION_ENTRIES` である
  - gh が終わりを返さず、閉じたか分からなかったときは、書かない
    - 後で、利用者が GitHub で閉じたときに、取り違えないため
  - 理由を後から選び直しても、書き換えない
- `close_reason` と `human_commit_count` は、実行ごとに持つ
  - やり直すと新しい実行ができ、前の実行の値は残るため
- `human_commit_count` は、PR がマージされたと見つけたときに書く
  - 書く場面は、[docs/factory/pipeline.md](../factory/pipeline.md) の「確認待ちの終わり」にある
  - NULL は、まだマージされていないか、数えられなかったか、PR を閉じた実行である
  - 後から埋めない
- `merge_commit_sha` は、PR がマージされたと見つけたときに、`human_commit_count` と同じ書き込みで書く
  - PR の状態を読む gh の答え（`mergeCommit`）から取る
  - 値は、40桁か64桁の16進数の形のときだけ書く
  - 答えがないか、形が違うときは、書かない
  - 後から埋めない
  - この列を足す前にマージした PR は NULL のままで、マージの後の見張りの対象にならない
- `post_merge_ci` は、マージの後の見張りが書く（[pipeline.md](../factory/pipeline.md) の「マージの後の見張り」）
  - 値は domain が決める（`src/server/domain/post-merge.ts` の `PostMergeCi`）
  - CHECK 制約は付けない（「列と制約の決まり」）
  - `none` は、チェックが1つも付かなかったことである
  - 書くのは、NULL のときと、`failed` を `passed` に変えるときだけである
    - 判断は `canReplacePostMergeCi` である
  - 書く保存先は `recordCi` である
    - 成功と CI がないときは、タスクを完了にして、履歴に1行足すのと、同じトランザクションで書く
    - 失敗のときは、この列だけを書く
      - タスクは、完了にしない
  - 結果を決めずに完了にしたタスクは、NULL のままである（理由 `post_merge_unwatched`）
  - 失敗の後に、既定のブランチの CI が通って完了にしたタスクは、`failed` のままである（理由 `post_merge_ci_recovered`）
  - 読み戻すときに、値が3つのどれかであることを確かめる（`isPostMergeCi`）
    - 合わなければ、行の ID を付けた例外にする
- マージの後の見張りの対象は、次の3つを満たす実行である
  - タスクの状態が、マージ後の CI 待ち（`merge_checking`）である
  - 状態の履歴の、そのタスクの、いちばん新しい理由 `pr_merged` の行が結ぶ実行である
    - 行の時刻が、マージを取り込んだ時刻である
    - 行は、確認待ちから、マージ後の CI 待ちへ移したときのものである
  - `merge_commit_sha` と `pr_number` を持つ
- 対象の実行は、`post_merge_ci` が NULL でも `failed` でも、GitHub に問い合わせる
- タスクの削除の印は、見張りの対象を変えない
  - 削除の印を付けたタスクも、CI が決まれば完了になる
  - 元に戻したときに、待ち続けたタスクが残らないため

### run_sessions

| 列                 | 型      | 意味                                                                                          |
| ------------------ | ------- | --------------------------------------------------------------------------------------------- |
| `run_id`           | text    | NOT NULL。セッションを持つ実行。`runs.id` への外部キー。主キーの1つ目                         |
| `role`             | text    | NOT NULL。セッションの役割。主キーの2つ目                                                     |
| `session_id`       | text    | いまのセッションの ID。`system/init` を受けた時点で書く。NULL なら、知る前か、始め直した直後  |
| `cost_usd`         | real    | NOT NULL。この役割の費用の合計（米ドル）。`settled_cost_usd` に、いまのセッションの合計を足す |
| `settled_cost_usd` | real    | NOT NULL。終えたセッションの費用の合計（米ドル）。始め直したことがなければ 0                  |
| `active_ms`        | integer | NOT NULL。この役割の起動に使った時間の合計（ミリ秒）。起動のたびに足す                        |

- 実行が、主のセッションのほかに持つセッションを、役割ごとに1行で持つ
  - 主のセッションは、この表に入れず、`runs.session_id` が持つ
  - 続きの実行、修正の実行、再開は、主のセッションを `runs.session_id` から続ける
    - この表の行は、主のセッションの ID を変えない
- 主キーは `(run_id, role)` である
  - 実行ごとに、役割ごとに1行を持つ
  - 一時停止の後に再開した実行は、同じ役割の行のセッションを続ける
  - 先頭の `run_id` が外部キーの子の列を兼ねる
    - 実行ごとの読み出しと、完全に消すときの確かめが、表を総なめにしないため
- 役割は、新しいセッションで始め直せる
  - 行は1つのままである
  - `session_id` を NULL にして、前のセッションを続けないようにする
  - そのときの `cost_usd` を `settled_cost_usd` に写し、費用を残す
  - 時間は、始め直しても、足し続ける
- `cost_usd` は、起動が知らせた合計で、いまのセッションの分を置き換える
  - 値は、`settled_cost_usd` に、いまのセッションが最後に知らせた合計を足したものである
  - 別のセッションの分は、足す
- `role` の値は、domain が決める
  - 値の定数は、`src/server/domain/run-session.ts` の `SECONDARY_SESSION_ROLES` である
  - CHECK を付けず、読み戻すときに infrastructure で弾く（「列と制約の決まり」）
- 費用と時間は、実行の合計（`runs.cost_usd` と `runs.active_ms`）にも含まれる
  - この表の行は、合計の内訳である
  - 合計は、起動のたびに、主のセッションの分と、この表の分から数え直して書く
- 起動のたびに、実行の合計と、この表の行を、同じトランザクションで書く
  - 別々に書くと、間で止まったときに、再開が同じ分を二重に数えるため
  - 書く保存先は `saveWithRunTotals` である
  - ID と始め直しの書き込みは、実行の合計を変えないので、行だけを書く（`save`）
- 行は、セッションの最初の書き込みで足す
  - 起動が `system/init` の前に終わっても、時間は残すため、`session_id` は NULL を許す
- 実行を完全に消すときは、先にこの表の行を消す（「削除」）

### run_launches

| 列                    | 型      | 意味                                                                  |
| --------------------- | ------- | --------------------------------------------------------------------- |
| `id`                  | integer | 主キー。NOT NULL。起動した順の通し番号（AUTOINCREMENT）               |
| `run_id`              | text    | NOT NULL。起動した実行。`runs.id` への外部キー                        |
| `label`               | text    | NOT NULL。起動の名前。起動の印に書く値と同じ                          |
| `claude_code_version` | text    | 起動した claude の版。NULL なら、知らされなかったか、版の形でなかった |
| `initialized_at`      | integer | NOT NULL。`system/init` を受けた時刻。UTC のミリ秒（`timestamp_ms`）  |
| `telemetry_key`       | text    | 起動の鍵。`run_api_calls.launch_key` と同じ値。NULL の意味は下にある  |
| `requested_model`     | text    | ファクトリーが頼んだモデルの別名。NULL なら、頼まなかった             |
| `requested_effort`    | text    | ファクトリーが頼んだ effort。NULL なら、頼まなかった                  |
| `model`               | text    | `system/init` が知らせたモデルの名前。NULL なら、知らされなかった     |
| `used_models`         | text    | 起動が呼んだモデルの完全な名前の JSON 配列。NULL の意味は下にある     |
| `call_totals`         | text    | 起動の呼び出しの集計の JSON 配列。NULL の意味は下にある               |
| `session_id`          | text    | 起動のセッションの ID。NULL なら、列を足す前の行                      |
| `tool_set`            | text    | 起動に渡した道具の組。NULL なら、列を足す前の行                       |

- 実行がエージェントを起動し、`system/init` を受けたときに、1行を足す
  - 起動ごとに1行である
    - 1回の起動が `system/init` を2回知らせても、行は最初の1つだけである
  - 主のセッションの起動と、役割を持つセッションの起動の、どちらも足す
  - 足すのは、`system/init` を受けた時点である
    - 渡したつもりの拡張との突き合わせより前に足す
    - 食い違いで止めた起動も、行を持つ
  - `system/init` の前に終わった起動は、行を持たない
    - 版を知らないため
  - 登録の前の確かめは、実行の外の起動なので、行を持たない
- 行は足した後、`used_models` と `call_totals` だけを、それぞれ1回書く
  - ほかの列は書き換えない
  - `used_models` を書くのは、起動が `result` を受けたときである
  - `call_totals` を書くのは、起動が終わったときである
  - 書けなくても、起動は失敗にしない
    - 読むための記録だからである
    - 書けなかったことは、ログに残す
- 主キーは通し番号の `id` である
  - 実行ごとの順番を振るには、足す前に読む必要があるため
  - 起動した順は、`id` の昇順である
    - 時刻が同じでも、順は崩れない
- `run_id` に索引（`run_launches_run_id_idx`）を置く
  - 実行ごとの読み出しと、完全に消すときの確かめが、表を総なめにしないため
  - 主キーが通し番号なので、外部キーの列は別の索引にする（`work_item_status_changes` と同じ）
- `label` の値は、domain が決める
  - 値の型は、`src/server/domain/work-log.ts` の `LaunchLabel` である
  - CHECK を付けず、読み戻すときに infrastructure で弾く（「列と制約の決まり」）
- `claude_code_version` は、`system/init` の `claude_code_version` の値である
  - 英数字と `.`、`+`、`-` だけの、40文字までの値を、版として受ける
    - 受ける形の SSOT は、`CLAUDE_CODE_VERSION_PATTERN` である
      - 置き場は、`src/server/domain/run-launch.ts` である
    - 記録するときと、繰り返している失敗を版で絞るときが、同じ形を使う
  - タスクがないか、形が違う値は、NULL にする
    - 起動は失敗にしない
  - 版は記録のためで、ファクトリーの判断には使わない
- `telemetry_key` は、起動ごとにファクトリーが作る、推測できない値である
  - エージェントを起動する直前に作り、起動の記録の行にも書く
  - 同じ鍵の `run_api_calls` の行が、この起動のモデルを呼んだ記録である
  - 外部キーにしない
    - 記録は、起動が `system/init` に届く前にも、届きうるため
  - NULL の行は、次のどちらかである
    - 鍵を足す前に足した行
    - モデルを呼んだ記録の送り先を開けなかった起動の行
- `requested_model` と `requested_effort` は、起動を足すときの、ファクトリー自身の値である
  - 選び方は、[agent.md](../factory/agent.md) の「起動のモデルと effort」にある
  - claude が答えた値ではない
  - 値は、別名と effort の一覧（`AGENT_MODEL_ALIASES`、`AGENT_EFFORTS`）の値である
    - 一覧が後で変わっても記録を読めるよう、CHECK は付けず、型は文字列にする
- `model` は、`system/init` の `model` の値である
  - 別名を渡した起動は、完全な名前になる
  - 存在しない名前を渡しても、渡した名前がそのまま映る
    - 動いたモデルの証拠にはならない
  - 名前の形は、`AGENT_NAME_PATTERN` である
    - 置き場は、`src/server/domain/agent-telemetry.ts` である
    - モデルを呼んだ記録を受けるときと、同じ形を使う
  - タスクがないか、形が違う値は、NULL にする
- `used_models` は、`result` の `modelUsage` から読んだ、この起動が呼んだモデルである
  - 読み方の SSOT は、`usedModelsOf` である
    - 置き場は、`src/server/infrastructure/agent/stream-json.ts` である
  - `canonicalModel` を持つ項目の名前だけを、現れた順に書く
    - 続けたセッションでは、前の起動のモデルも載るが、持たないので書かない
    - 確かめた形に頼る読み方で、約束された形ではない
  - NULL は、分からないことである
    - `result` を受ける前に終わった起動
    - `canonicalModel` を持つ項目が1つもなかった起動
    - 読み戻したときに、名前の配列でなかった値
  - 食い違いの判断は、この列と `requested_model` から決める（`modelMismatchOf`）
    - 置き場は、`src/server/domain/run-launch.ts` である
    - 頼んだ別名の系統のモデルが、1つも呼ばれていなければ、食い違いである
    - 頼んでいないとき、分からないときは、食い違いかも分からない
- `call_totals` は、この起動の `run_api_calls` の行を、モデルと effort の組ごとに足した集計である
  - 理由: 一覧を読むたびに、起動ごとに最大2000行の記録を集計しないため
  - 集計の決まりの SSOT は、`src/server/domain/run-cost.ts` の `callTotalsOf` である
  - 要素は、次の値を持つ
    - `model` と `effort`: 知らされなかったものは null
    - `requests` と `failures`: 依頼の数と、失敗の数
    - `costMicros`: 依頼の費用の合計（100万分の1米ドル）
      - 費用を持つ依頼がなければ null で、0 と区別する
  - 組の数の上限は、`CALL_TOTALS_MAX` である
    - 超えた分は、名前が null の1つの要素に足し、合計を保つ
  - NULL は、集計がないことである
    - 終わっていない起動
    - 書けなかった起動
    - 列を足す前からの起動
    - 記録の送り先を開けず、`telemetry_key` を持たない起動
  - 空の配列は、終わったが、記録が1件も届かなかったことである
  - 実行の ID と起動の鍵の両方で絞る
    - 鍵が同じでも、ほかの実行の記録は足さない
  - 読み戻したときに形が違う値は、投げずに NULL として扱う
  - NULL のまま残った行は、後から同じ関数で埋める
    - いつ埋めるかは、[pipeline.md](../factory/pipeline.md) の「呼び出しの集計の穴埋め」にある
    - `telemetry_key` を持たない行は、記録と結べないので、埋めない
    - 書くのは NULL の行だけで、書いた集計は書き換えない
- 新しいモデルが動いたかは、`requested_model` と `model` と `used_models` から決める
  - 決め方は、[pipeline.md](../factory/pipeline.md) の「指示の見直し」にある
- `session_id` と `tool_set` は、次の起動が、直前の起動のキャッシュを読めるかを決めるのに使う
  - 使い方は、[agent.md](../factory/agent.md) の「PR の文を書かせる起動」にある
  - 読むのは、同じ実行の、同じセッションの、最後の行である（`findLastOfSession`）
    - `requested_model` も、この行から読む
  - `tool_set` の値は、domain が決める（`LaunchToolSet`）
    - CHECK は付けず、知らない値は、分からないものとして扱う
- 実行の一覧は、実行ごとに、版を使った順に、重ねずに並べて返す
  - NULL の行は含めない
  - 実行ごとの読み出しは、タスクごとに、1回の問い合わせでまとめて行う
- 実行の一覧は、動いたモデル（`models`）と、食い違いの有無（`modelMismatch`）も返す
  - `models` は、起動ごとに `used_models` を、読めなければ `model` を使い、重ねずに並べる
  - どちらも NULL の起動は、含めない
  - `modelMismatch` は、食い違いが分かっている起動が、1つでもあれば真である
- 実行の一覧は、頼んだ effort と実際の effort の組（`efforts`）も返す
  - 実際の値は、`call_totals` から読む
  - 進行中の実行で `call_totals` が NULL の起動は、終わっていないものとみなす（`pending`）
    - 書けなかった起動も、実行が終わるまでは、そうみなす
    - `telemetry_key` が NULL の起動は、動いている間も、そうみなさない
      - 終わっても集計が埋まらず、待っても値が届かないため
  - 決まりの SSOT は、`src/server/domain/run-launch.ts` の `effortsOfLaunches` である
- 実行の一覧は、工程ごとの費用の内訳（`costBreakdown`）も返す
  - `call_totals` を `label` ごとに足して作り、`run_api_calls` は読まない
  - 進行中の実行では、`call_totals` が NULL の起動を外す
  - `call_totals` を持つ起動が1つもない実行は、内訳を持たない
  - 決まりの SSOT は、`src/server/domain/run-cost.ts` の `costBreakdownOf` である
- 繰り返している失敗の報告は、期間の失敗した実行の版を、1回の問い合わせでまとめて読む
  - 実行ごとには引かない
- 実行を完全に消すときは、先にこの表の行を消す（「削除」）

### run_api_calls

| 列                      | 型      | 意味                                                              |
| ----------------------- | ------- | ----------------------------------------------------------------- |
| `id`                    | integer | 主キー。NOT NULL。足した順の通し番号（AUTOINCREMENT）             |
| `run_id`                | text    | NOT NULL。起動した実行。`runs.id` への外部キー                    |
| `launch_key`            | text    | NOT NULL。起動の鍵。起動ごとにファクトリーが作る、推測できない値  |
| `sequence`              | integer | NOT NULL。起動したプロセスの中での、イベントの通し番号            |
| `kind`                  | text    | NOT NULL。種類（`request` か `error`）                            |
| `occurred_at`           | integer | NOT NULL。呼んだ時刻。UTC のミリ秒（`timestamp_ms`）              |
| `model`                 | text    | モデルの名前。NULL なら、知らされなかったか、形に合わなかった     |
| `query_source`          | text    | 呼んだ理由（`sdk`、`compact`、サブエージェントの名前など）        |
| `effort`                | text    | 実際に使われた effort。NULL なら、`model` の NULL と同じ          |
| `agent_id`              | text    | サブエージェントの印。NULL なら、主のセッションの呼び出し         |
| `cost_usd_micros`       | integer | 費用。100万分の1米ドル                                            |
| `input_tokens`          | integer | 入力のトークン数                                                  |
| `output_tokens`         | integer | 出力のトークン数                                                  |
| `cache_read_tokens`     | integer | キャッシュから読んだトークン数                                    |
| `cache_creation_tokens` | integer | キャッシュに書いたトークン数                                      |
| `context_window_size`   | integer | コンテキストの大きさ                                              |
| `duration_ms`           | integer | 呼び出しにかかった時間（ミリ秒）                                  |
| `status_code`           | integer | HTTP の状態コード。`error` の行だけが持つ。HTTP でない失敗は NULL |
| `error_type`            | text    | 失敗の種類。`error` の行だけが持つ。決めた一覧の名前だけを持つ    |

- エージェントが送る OpenTelemetry のログから、モデルを呼んだ記録を足す
  - 受けるのは、`api_request` と `api_error` のイベントだけである
  - ほかのイベントは捨てる
  - Codex の分だけは、Codex のセッションの記録から足す
  - 利用者を示す値、プロンプト、道具の中身は、読まず、残さない
  - 残す列の SSOT は、`src/server/domain/agent-telemetry.ts` である
  - 失敗の文は、残さない
- 読むための内訳である
  - 費用、予算、ファクトリーの判断の元には使わない
  - 実行の費用は、`result` が知らせる合計（`total_cost_usd`）が決める
  - 統計は、モデルと effort の組ごとの内訳として見せてよい
    - 決まりの SSOT は、[agent.md](../factory/agent.md) の「モデルの呼び出しの記録」である
- 値は、残す前に確かめる
  - 数は、整数で、列ごとの上限の中にあるものだけを残す
    - 合わない欄は、その欄だけ NULL にする
  - 名前は、英数字と `_`、`.`、`:`、`[`、`]`、`-` だけの、100文字までを残す
    - `/` は受けない
      - URL を運ばせないため
    - 合わない名前は、その欄だけ NULL にする
  - `effort` も名前として確かめ、`AGENT_EFFORTS` の一覧では絞らない
    - claude が足した新しい値も残すため
    - 列を足す前の行は NULL で、推測で埋めない
  - `error_type` は、失敗の文を、決めた一覧の名前に分けたものである
    - 一覧の SSOT は、`AGENT_ERROR_TYPES` である
    - 文に、一覧の API の誤りの種類を持つ `"type":"<名前>"` があれば、その名前にする
      - 外側の `{"type":"error"}` は、一覧にないので、見ない
    - なければ、時間切れを `timeout`、接続の失敗を `connection` にする
    - どれにも当たらなければ、`other` にする
    - 失敗の文は、残さず、ログにも出さず、返さない
      - 文には、組織の ID、依頼の ID、手元のパスが入りうるため
  - `occurred_at` は、イベントの時刻を、受けた時刻の前後で挟んで書く
    - 受けた時刻より先なら、受けた時刻を書く
    - 受けた時刻の1日前より古ければ、受けた時刻を書く
    - イベントの時刻が読めなければ、受けた時刻を書く
  - 通し番号が整数でないイベントは、行にしない
- 1回の起動で持つ行の上限は、`AGENT_TELEMETRY_ROWS_PER_LAUNCH` である
  - 数は、[agent.md](../factory/agent.md) の「モデルの呼び出しの記録」にある
  - 超える分は、黙って捨てる
  - 数えるのと足すのは、同じトランザクションで行う
- 行は足すだけで、書き換えない
- 読むのは、次の3つである
  - 作業ログの API（`read-work-log.ts`）
  - 起動ごとの集計（`fill-call-totals.ts`）
  - 統計（`sqlite-metrics-source.ts`）
- 作業ログの API と、起動ごとの集計の読み方は、次のとおりである
  - 作業ログの API は、実行の ID で絞り、起動の鍵ごとにまとめて、1回の問い合わせで読む
    - ほかの実行の行は、返さない
    - 起動の印の鍵は、エージェントが書き換えられるため、実行の ID を必ず掛ける
  - 起動ごとの集計は、実行の ID と起動の鍵の両方で絞る
  - 並びは、通し番号（`sequence`）の順である
  - `kind` と `error_type` が決めた値でない行は、読み飛ばす
  - 読めなくても、作業ログは返す
- `(launch_key, sequence)` に UNIQUE 索引を置く
  - 再送されても、行が増えないため
  - 重なる行は、先に足した方を残す
  - 重なる行は、上限の数に入れない
- `launch_key` は、`run_launches` に結ばない
  - `system/init` の前に終わった起動は、`run_launches` の行を持たないため
- `run_id` に索引（`run_api_calls_run_id_idx`）を置く
  - 実行ごとの読み出しと、完全に消すときの確かめが、表を総なめにしないため
  - 主キーが通し番号なので、外部キーの列は別の索引にする
- `kind` の値は、domain が決める
  - 値の型は、`src/server/domain/agent-telemetry.ts` の `AgentApiCallKind` である
  - CHECK を付けず、読み戻すときに infrastructure で弾く（「列と制約の決まり」）
- 実行を完全に消すときは、先にこの表の行を消す（「削除」）

### run_requirements

| 列                 | 型      | 意味                                                                        |
| ------------------ | ------- | --------------------------------------------------------------------------- |
| `run_id`           | text    | 主キー。要件を書いた実行。`runs.id` への外部キー                            |
| `requirements`     | text    | NOT NULL。要件の JSON 文字列                                                |
| `digest`           | text    | NOT NULL。要件の内容の指紋。SHA-256 の16進                                  |
| `cost_usd`         | real    | NOT NULL。要件が使った金額（米ドル）。要件の役割の合計                      |
| `active_ms`        | integer | NOT NULL。要件が使った時間（ミリ秒）。要件の役割の合計                      |
| `created_at`       | integer | NOT NULL。記録した時刻。UTC のミリ秒（`timestamp_ms`）                      |
| `approved_at`      | integer | 人が「この要件で進める」を押した時刻。UTC のミリ秒。NULL なら承認していない |
| `approved_digest`  | text    | 人が承認したときに見ていた要件の指紋。NULL なら承認していない               |
| `approved_answers` | text    | 要件の点への人の答えの JSON 文字列。NULL なら答えがない                     |
| `approved_entry`   | text    | 承認した入口。NULL なら、承認していないか、列を足す前の承認                 |

- 要件（[pipeline.md](../factory/pipeline.md) の「要件」）の記録を持つ
  - 要件を通る実行（パターンが `requirements_first` か `requirements_design_first`）だけが、行を持つ
  - 設計のやり直しの実行は、要件を書かないので、行を持たない（流れのいちばん新しい要件を使う）
- 作りは、`run_designs` と同じである
  - 主キー、書けたときにだけ足すこと、内容の列を書き換えないこと、承認の列を後から1回だけ書くことが、同じである
  - 要件の記録は、設計の記録とは別の表に置く
    - 要件と設計は、別々に承認し、別々に読むため
    - どちらか一方の表を、もう一方の列で兼ねない
- `requirements` の形は、domain の `Requirements` である
  - 欄は、要約と「やらないこと」、受け入れ条件、守る条件、決まっていない点である
    - 守る条件は、欄を足す前の行にはなく、読み戻すと空になる
    - 守る条件が空なら、指紋の元の文字列に入れない
      - 欄を足す前の行の指紋が、変わらないようにするため
  - 読み戻すときに、厳密な形で確かめる（`parseStoredRequirements`）
  - 読み戻せない行と、指紋が合わない行は、要件がないものとして読む
- `digest` の元の文は、要件の欄を決まった形に直した文である
  - 文を作る関数は、`src/server/domain/requirements.ts` の `canonicalRequirementsText` である
- 承認は、タスクの状態の履歴と「再開」の要求と、同じトランザクションで書く（`StatusChange.approval`）
  - 承認が有効なのは、`approved_digest` が、今の要件の指紋と同じときだけである（`documentApproved`）
  - 要件と設計の門をまとめた流れは、設計の承認と一緒に、要件の承認を書く（`approval.requirements`）
    - 「この設計で進める」か「分けて進める」で書くので、要件の行の `approved_at` は、その時刻になる
    - 設計を書き直した実行の承認では、前の実行の要件の行に書く
  - まとめた門で止まらずに進んだ実行の要件と設計は、承認の列が NULL のままである
- `approved_entry` は、承認と同じ更新で、1回だけ書く
  - 値は、domain の `DECISION_ENTRIES` の `screen`、`phone`、`mcp` である
  - 一緒に承認する要件の行にも、設計の行と同じ値を書く
  - 読み戻した値が一覧になければ、null として読む
    - 承認が有効かは指紋で決まるので、承認は残る
  - HTTP の API は `screen`、デバイスの入口は `phone`、MCP の入口は `mcp` にする
- `cost_usd` と `active_ms` は、要件の役割のセッション（`run_sessions` の `requirements`）の値である
- 流れのいちばん新しい要件は、書いた実行の回（`runs.attempt`）が最も大きい行である
  - 記録した時刻（`created_at`）は、人に見せる値で、新旧には使わない
  - システムの時計が戻っても、新しい実行の要件が選ばれるため
  - 実行の回は、同じタスクに実行を足すたびに増える
    - 保存先は、`runs` と結んで、回を読む
    - 読み出しは、行の値に、回を添えて返す（`InFlow`）
  - 読み戻せない行が先頭なら、古い行には戻らない
- 画面と API が、実行ごとに読む
  - MCP の入口には、文を出さない

### requirements_redos

| 列                | 型      | 意味                                                                       |
| ----------------- | ------- | -------------------------------------------------------------------------- |
| `run_id`          | text    | 主キー。やり直しの要件を書く、新しい実行。`runs.id` への外部キー           |
| `previous_run_id` | text    | NOT NULL。やり直しを頼まれて終えた、前の実行。`runs.id` への外部キー。一意 |
| `note`            | text    | NOT NULL。添えた注文。前後の空白を除いた、見える文字を含む文               |
| `entry`           | text    | 注文を送った入口（`screen`、`phone`、`mcp`）。NULL なら、列を足す前の行    |
| `created_at`      | integer | NOT NULL。頼んだ時刻。UTC のミリ秒（`timestamp_ms`）                       |

- 要件のやり直しの記録を持つ
  - 人が「要件をやり直す」を押したときに、1行足す
- 作りと足し方と並びは、`design_redos` と同じである（次の節）
  - 足すのは、タスクの保存先の `redoGate` だけである
- `entry` が `mcp` の注文は、利用者が判断を任せたエージェントの文である
  - 書き直す実行と実装の頼みで、人の注文と言い分ける
  - 3つの表（このほかに `design_redos` と `run_mockup_revisions`）で同じである

### run_designs

| 列                 | 型      | 意味                                                                          |
| ------------------ | ------- | ----------------------------------------------------------------------------- |
| `run_id`           | text    | 主キー。設計を書いた実行。`runs.id` への外部キー                              |
| `design`           | text    | NOT NULL。設計の JSON 文字列                                                  |
| `digest`           | text    | NOT NULL。設計の内容の指紋。SHA-256 の16進                                    |
| `cost_usd`         | real    | NOT NULL。設計が使った金額（米ドル）。設計の役割の合計                        |
| `active_ms`        | integer | NOT NULL。設計が使った時間（ミリ秒）。設計の役割の合計                        |
| `created_at`       | integer | NOT NULL。記録した時刻。UTC のミリ秒（`timestamp_ms`）                        |
| `approved_at`      | integer | 人が「この設計で進める」を押した時刻。UTC のミリ秒。NULL なら承認していない   |
| `approved_digest`  | text    | 人が承認したときに見ていた設計の指紋。NULL なら承認していない                 |
| `approved_answers` | text    | 人の答えの JSON 文字列。一緒に承認した要件の点の分も含む。NULL なら答えがない |
| `approved_entry`   | text    | 承認した入口。形は `run_requirements` の同じ名前の列と同じ                    |

- 設計（[pipeline.md](../factory/pipeline.md) の「設計」）の記録を持つ
  - 設計を通る実行（パターンが `design_first` か `requirements_design_first`）だけが、行を持つ
- 主キーは `run_id` である
  - 実行ごとに1行を持つ
  - 主キーが、外部キーの子の列の索引を兼ねる
    - 実行ごとの読み出しと、完全に消すときの確かめが、表を総なめにしないため
- 行は、設計を書けたときにだけ足す
  - 書けなかった設計は、記録しない
  - 実行が失敗した理由は、実行の失敗の種類が持つ
- 設計の内容の列は、足すだけで、書き換えない
  - 同じ実行の設計を、もう一度書こうとすると、実行の ID を添えて例外を投げる
  - 人が確かめた設計と、実装が読んだ設計を、ずらさないため
- 承認の列だけは、後から1回、書く
  - 列は、`approved_at`、`approved_digest`、`approved_answers`、`approved_entry` である
  - 人が承認したときに、4列を同じ更新で書く
    - タスクの状態の履歴と「再開」の要求と、同じトランザクションで書く（`StatusChange.approval`）
    - 承認だけが書けて、履歴と要求が書けない状態を残さないため
  - 書いたら、変えない
    - 承認がすでにあれば、何も書かない
  - 承認が有効なのは、`approved_digest` が、今の設計の指紋と同じときだけである（`documentApproved`）
    - 指紋は、読むときに、保存した文から計算し直した値と確かめてある
  - 承認の決まりは、[pipeline.md](../factory/pipeline.md) の「設計の門」にある
- `approved_answers` は、問いごとの、問いの文、元の点の文、答えの並びである
  - 決まりは、[pipeline.md](../factory/pipeline.md) の「決めることと答え」にある
  - 読むときに、決まっていない点の後ろへ答えを添える（`withAnswers`）
    - 指紋は、添える前の文から計算する
  - 読み戻せなければ、行ごと、設計がないものとして読む
    - 答えだけを捨てて進むと、人が決めたことと違うものを作るため
  - 形の確かめは、`src/server/infrastructure/gate-answers-format.ts` にある
- `design` の形は、domain の `Design` である
  - 欄は、要約、方針、変える見込みのファイル、決まっていない点である
  - 分ける案の欄もある
    - 分けない設計は、サブタスクが空で、分けない理由を持つ
    - 分ける案の欄を足す前に保存した行は、案のない設計として読む
  - 影響の範囲と、当てはまる節の欄（`details`）もある
    - この欄を足す前に保存した行は、欄のない設計として読む
    - 当てはまらない節は、保存しない
      - 書いた節から分かるため
  - 承認の判断に使うことの欄（`decision`）もある
    - 持つのは、取り返しがつかないこと、人がすること、やらないこと、採らなかった案である
    - この欄を足す前に保存した行は、欄のない設計として読む
  - 読み戻すときに、厳密な形で確かめる（`parseStoredDesign`）
  - 読み戻せない行は、設計がないものとして読む
    - 実行の一覧を、読めなくしないため
    - 行ごとに、ログに1回だけ書く
  - 保存した `digest` が、読んだ文から計算し直した値と違う行も、同じに読む
    - 人に見せる指紋は、見せる文の指紋でなければならないため
- `digest` は、保存先が、保存するときに付ける
  - 元の文は、設計の欄を決まった形に直した文である
    - 分ける案のない設計は、案の欄を足す前と同じ文になる
    - 影響の範囲のない設計も、その欄を足す前と同じ文になる
    - 保存した行の指紋が、読み戻すときに計算し直した値と、変わらないようにするため
  - 文を作る関数は、`src/server/domain/design.ts` の `canonicalDesignText` である
  - 計算は、`Bun.CryptoHasher` の SHA-256 である
  - 人の承認を、承認した設計の内容に結ぶための値である
- `cost_usd` と `active_ms` は、設計の役割のセッション（`run_sessions` の `design`）の値である
  - 設計は、実行ごとに1回しか書かないので、差を取らない
  - 実行の合計（`runs.cost_usd` と `runs.active_ms`）には、すでに含まれる
- 流れのいちばん新しい設計は、書いた実行の回（`runs.attempt`）が最も大きい行である
  - 決め方と理由は、`run_requirements` と同じである
- 画面と API が、実行ごとに読む
  - MCP の入口には、文を出さない

### run_design_mockups

| 列            | 型      | 意味                                                                          |
| ------------- | ------- | ----------------------------------------------------------------------------- |
| `run_id`      | text    | 主キー。設計を書いた実行。`runs.id` への外部キー                              |
| `outcome`     | text    | NOT NULL。`drawn`、`not_needed`、`failed`、`skipped` のどれか                 |
| `reason`      | text    | 作らなかったか、作れなかった理由。`drawn` の行は NULL                         |
| `html`        | text    | 見本の HTML。`drawn` の行だけが持つ                                           |
| `assumptions` | text    | 仮に決めて描いたことの JSON 文字列。`drawn` だけが持つ。列を足す前の行は NULL |
| `open_points` | text    | 見本を書いて見つかった決まっていない点の JSON 文字列。`drawn` だけが持つ      |
| `digest`      | text    | 見本の内容の指紋。SHA-256 の16進。`drawn` の行だけが持つ                      |
| `cost_usd`    | real    | NOT NULL。見本の起動が使った金額（米ドル）                                    |
| `active_ms`   | integer | NOT NULL。見本の起動に使った時間（ミリ秒）                                    |
| `created_at`  | integer | NOT NULL。記録した時刻。UTC のミリ秒                                          |

- 設計に添える、画面のモックアップの記録を持つ
  - 見せ方は、[detail.md](../ui/detail.md) の「画面のモックアップ」にある
- 主キーは `run_id` で、実行ごとに1行を持つ
- 行は、足すだけで、書き換えない
  - 同じ実行の見本を、もう一度書こうとすると、実行の ID を添えて例外を投げる
  - 人が承認した見本と、後で読む見本を、ずらさないため
- 設計の JSON（`run_designs.design`）には入れない
  - 実行の一覧を読むたびに、数万文字の HTML を運ばないため
  - 画面に HTML を返すのは、実行ごとの入口（`/mockup`）だけである
  - ほかに、エージェントに読ませるファイルを書くときに読む
- `not_needed` の `reason` は、エージェントが書いた文である
  - `failed` と `skipped` の `reason` は、ファクトリーが決めた語である
- 今の見本が `drawn` なら、設計を読むときに、次の2つを合わせる（`RunDesign`）
  - 決まっていない点は、設計の並びに、`open_points` を続ける
  - 設計の指紋は、`run_designs.digest` と、今の見本の `digest` をつないだ文の SHA-256 にする
    - 見本が違えば、前の承認が効かないようにするため
  - 見本のない設計の指紋は、`run_designs.digest` のままである
- 読み戻せない行は、作れなかった記録（`unreadable_record`）として読む
  - 設計まで読めなくしないため
  - `html` を読むときは、`digest` が、内容から計算し直した値と合うことも確かめる
- この表の行を持たない設計は、見本の記録がないものとして読む
- 人が見本だけを直させたときは、この行を書き換えずに、次の表に足す

### run_design_overviews

| 列           | 型      | 意味                                             |
| ------------ | ------- | ------------------------------------------------ |
| `run_id`     | text    | 主キー。設計を書いた実行。`runs.id` への外部キー |
| `overview`   | text    | NOT NULL。要点の JSON 文字列                     |
| `created_at` | integer | NOT NULL。記録した時刻。UTC のミリ秒             |

- 設計の要点を持つ（[pipeline.md](../factory/pipeline.md) の「設計の要点」）
- 主キーは `run_id` で、実行ごとに1行を持つ
- 読み戻せる行は、書き換えない
  - 同じ実行の要点を、もう一度書こうとすると、実行の ID を添えて例外を投げる
  - 読み戻せない行は、画面に出ていないので、置き換える
- 行があるのは、まとめられたときだけである
  - 実行の中でまとめたときの金額と時間は、起動の記録（`run_launches`）が持つ
  - 確認を待つ間にまとめ直したときは、ログの1行にだけ残る
- `overview` は、承認する人が読む欄と、人が答える問いを持つ
  - 問いにした要件の点（`requirementPoints`）も持つ
    - 設計を読むときに、今の設計にない点の問いを除くため（`currentOverview`）
- `overview` は、エージェントが書いた、信頼しない文である
  - 読み戻すときに、形と長さを確かめる
  - 合わない行は、要点がないものとして読む
    - 画面は、設計の全文を見せる
    - 欄を今の形に替える前の行も、同じである
- 設計を読むときに、一緒に読む（`RunDesign` の `overview`）
  - 設計の指紋には混ぜない

### run_mockup_revisions

| 列             | 型      | 意味                                                                              |
| -------------- | ------- | --------------------------------------------------------------------------------- |
| `run_id`       | text    | 設計を書いた実行。`runs.id` への外部キー                                          |
| `number`       | integer | 直しの番号。実行ごとに1から数える                                                 |
| `note`         | text    | NOT NULL。添えた注文                                                              |
| `entry`        | text    | 注文を送った入口（`screen`、`phone`、`mcp`）。NULL なら、列を足す前の行           |
| `places`       | text    | NOT NULL。注文が指す場所の JSON 文字列。見本の要素の並び                          |
| `outcome`      | text    | `drawn`、`declined`、`failed`、`skipped` のどれか                                 |
| `reason`       | text    | 直さなかったか、直せなかった理由。`drawn` の行は NULL                             |
| `html`         | text    | 直した見本の HTML。`drawn` の行だけが持つ                                         |
| `assumptions`  | text    | 仮に決めて描いたことの JSON 文字列。`drawn` の行だけが持つ。列を足す前の行は NULL |
| `open_points`  | text    | 決まっていない点の JSON 文字列。`drawn` の行だけが持つ                            |
| `digest`       | text    | 見本の内容の指紋。SHA-256 の16進。`drawn` の行だけが持つ                          |
| `cost_usd`     | real    | NOT NULL。直しの起動が使った金額（米ドル）。終えていない行は0                     |
| `active_ms`    | integer | NOT NULL。直しの起動に使った時間（ミリ秒）。終えていない行は0                     |
| `requested_at` | integer | NOT NULL。頼んだ時刻。UTC のミリ秒                                                |
| `finished_at`  | integer | 終えた時刻。UTC のミリ秒。終えていない行は NULL                                   |

- 画面のモックアップの直しの記録を持つ
  - 1回の直しが、1行である
- 主キーは `run_id` と `number` の組である
- 行は、頼まれたときに足し、終えたときに1回だけ、結果を書く
  - 終えていない行は、`outcome` が NULL である
    - 使った分は、列でなく、読むときに `run_sessions` の設計の役割から求める
  - 終えていない行は、実行ごとに1件までである
    - 部分 UNIQUE インデックス（`run_mockup_revisions_open_unique`）でも守る
- 承認した設計には、行を足さず、結果も書かない
  - 見本が替わると設計の指紋が変わり、承認が効かなくなるため
- 設計（`run_designs`）と、反証と、最初の見本の行は、書き換えない
- 今の見本は、`outcome` が `drawn` の行のうち、`number` が最も大きい行である
  - その行がなければ、最初の見本（`run_design_mockups`）が、今の見本である
  - 条件の SSOT は、`current-mockup-revision.ts` の `isCurrentRevisionOf` である
    - 見本の読み出しと設計の読み出しが、別の行を指さないようにするため
- 設計を読むときは、今の見本の行から、次の3つを取る
  - 決まっていない点
  - 設計の指紋に混ぜる `digest`
  - 見本の版（`mockupVersion`）
    - 直しの番号で、最初の見本は0である
- 選んだ行を読み戻せないときは、前の見本に戻らない
  - 最初の見本と同じく、作れなかった記録（`unreadable_record`）として読む
- `declined` の `reason` は、エージェントが書いた文である
  - `failed` と `skipped` の `reason` は、ファクトリーが決めた語である
- `places` の要素は、番号、要素の文、直前の見出し、要素の名前と順、HTML の断片を持つ
  - 見本が替わると、番号だけでは、どこを指したかが分からなくなるため
  - 番号のほかの文は、エージェントが書いた見本から来る
- 行を足すのは、タスクの保存先の `redoMockup` だけである
  - 実行の一時停止と、状態の履歴と、同じトランザクションで書く

### run_design_refutations

| 列                | 型      | 意味                                                                     |
| ----------------- | ------- | ------------------------------------------------------------------------ |
| `run_id`          | text    | 主キー。設計を書いた実行。`runs.id` への外部キー                         |
| `state`           | text    | NOT NULL。`drafted`、`objected`、`finished` のどれか                     |
| `draft`           | text    | NOT NULL。反証の前の設計の JSON 文字列。形は `run_designs.design` と同じ |
| `draft_cost_usd`  | real    | NOT NULL。反証の前の設計が使った金額（米ドル）                           |
| `draft_active_ms` | integer | NOT NULL。反証の前の設計が使った時間（ミリ秒）                           |
| `objections`      | text    | 受け取った反論と、その答えの JSON 文字列                                 |
| `dropped`         | text    | 受け取らなかった反論の、印と見出しと理由の JSON 文字列                   |
| `outcome`         | text    | 結果。`refuted`、`failed`、`skipped` のどれか                            |
| `reason`          | text    | 終えられなかった理由か、見送った理由                                     |
| `answer_stop`     | text    | 反論があるのに、答えを得られなかった理由                                 |
| `cost_usd`        | real    | NOT NULL。反証役が使った金額（米ドル）                                   |
| `active_ms`       | integer | NOT NULL。反証役が使った時間（ミリ秒）                                   |
| `created_at`      | integer | NOT NULL。反証の前の設計を書いた時刻。UTC のミリ秒                       |

- 設計の反証（[pipeline.md](../factory/pipeline.md) の「設計の反証」）の記録を持つ
- 主キーは `run_id` で、実行ごとに1行を持つ
- 行は、設計を書けたときに足し、段を終えるたびに書き換える
  - 止まった後に、設計を書き直さずに続けるため
- `finished` にする書き込みは、`run_designs` の行を足す書き込みと、同じトランザクションである
  - 設計だけがあって反証が途中の実行と、その逆を、残さないため
- この表を足す前に設計を書いた実行は、行を持たない
  - 記録がないことと、反論がなかったことは、別に見せる
- `finished` の行を読み戻せなければ、終えられなかった記録（`unreadable_record`）として読む
  - `must` の反論が残ったかを言えないので、門は止まる
- 途中の行を読み戻せなければ、記録がないものとして読む
  - 実行は、設計から書き直す
- `cost_usd` と `active_ms` は、反証役のセッションの値である
  - `run_sessions` の `design_refutation` の行である
- 画面と API が、終えた行だけを、実行ごとに読む
  - MCP の入口には、件数と理由の語だけを出す

### work_item_splits

| 列                | 型      | 意味                                                         |
| ----------------- | ------- | ------------------------------------------------------------ |
| `parent_id`       | text    | 主キー。分けた親のタスク。`work_items.id` への外部キー       |
| `run_id`          | text    | NOT NULL。分ける案を書いた設計の実行。`runs.id` への外部キー |
| `approved_digest` | text    | NOT NULL。人が承認したときに見ていた設計の指紋               |
| `created_at`      | integer | NOT NULL。分けた時刻。UTC のミリ秒（`timestamp_ms`）         |

- 分ける案のある設計を人が承認して、タスクをサブタスクに分けた記録を持つ
  - 承認と同じトランザクションで、タスクの保存先が1行足す（`approveSplit`）
- 親ごとに1行で、主キーが外部キーの子の列の索引を兼ねる
- `run_id` に索引を置く
- タスクを完全に消すときは、先にこの表の行を消す

### work_item_split_children

| 列                 | 型      | 意味                                                    |
| ------------------ | ------- | ------------------------------------------------------- |
| `child_id`         | text    | 主キー。足したサブタスク。`work_items.id` への外部キー  |
| `parent_id`        | text    | NOT NULL。親。`work_item_splits.parent_id` への外部キー |
| `order`            | integer | NOT NULL。サブタスクの順番。親の中で1から n まで        |
| `depends_on`       | text    | NOT NULL。ブロック元の順番の JSON の配列                |
| `criteria`         | text    | NOT NULL。受け持つ受け入れ条件の番号の JSON の配列      |
| `arrived_base_sha` | text    | レビューに着いたときの、変更の起点のコミット            |
| `arrived_head_sha` | text    | レビューに着いたときの、変更の先頭のコミット            |

- 分割のサブタスクごとに1行を持つ
  - サブタスクは1つの親にだけ属するので、主キーは `child_id` である
- `parent_id` に索引を置く
- JSON の列は、読み戻すときに infrastructure で形を確かめる
- `arrived_` で始まる2列は、一緒に書く（`recordArrival`）
  - どちらかが NULL なら、着いた記録がないものとして読む
  - 既存の行は NULL のままにして、埋め戻さない
  - サブタスクを着手待ちに戻すと、同じトランザクションで NULL に戻す
  - 使い方は、[pipeline.md](../factory/pipeline.md) の「PR 前のレビュー」にある
- 消すタスクがサブタスクでも親でも、タスクを完全に消すときは、先にこの表の行を消す

### design_redos

| 列                | 型      | 意味                                                                       |
| ----------------- | ------- | -------------------------------------------------------------------------- |
| `run_id`          | text    | 主キー。やり直しの設計を書く、新しい実行。`runs.id` への外部キー           |
| `previous_run_id` | text    | NOT NULL。やり直しを頼まれて終えた、前の実行。`runs.id` への外部キー。一意 |
| `note`            | text    | NOT NULL。添えた注文。前後の空白を除いた、見える文字を含む文               |
| `entry`           | text    | 注文を送った入口（`screen`、`phone`、`mcp`）。NULL なら、列を足す前の行    |
| `created_at`      | integer | NOT NULL。頼んだ時刻。UTC のミリ秒（`timestamp_ms`）                       |

- 設計のやり直し（[pipeline.md](../factory/pipeline.md) の「設計のやり直し」）の記録を持つ
  - 人が「設計をやり直す」を押したときに、1行足す
  - 設計は実行ごとに1件で書き換えないので、やり直しは新しい実行を足し、その実行を指す
- 主キーは `run_id` である
  - 実行ごとに1行を持つ
  - 主キーが、外部キーの子の列の索引を兼ねる
- `previous_run_id` に一意の制約を置く
  - 1つの実行の設計は、1回だけやり直されるため
  - 一意の索引が、外部キーの子の列の索引を兼ねる
    - 前の実行から読む読み出しと、完全に消すときの確かめが、表を総なめにしないため
- やり直しの新しい実行は、前の実行の作業のフォルダを使う
  - 新しい実行の `runs.continues_run_id` は、連なりの最初の実行を指す
  - 流れのやり直しの数は、この表の行のうち、新しい実行が同じ `continues_run_id` を持つものを数える
- 行は、足すだけで、書き換えない
- 流れの中の並びは、やり直しの新しい実行の回（`runs.attempt`）の昇順である
  - 頼んだ時刻（`created_at`）は、人に見せる値で、並びには使わない
  - システムの時計が戻っても、頼んだ順に並ぶため
  - 読み出しは、行の値に、回を添えて返す（`InFlow`）
  - 流れの数え方は、前の文書を書いた実行の回で決める
    - 前の文書を書き直した後は、その文書を書いた実行以後に足した分だけを数える
    - 同じ回は、数える
- 足すのは、タスクの保存先の `redoGate` だけである
  - 前の実行を終えることと、新しい実行と、状態の履歴と、同じトランザクションで書く
  - 実行の1行だけが書けて、やり直しの行が書けない状態を残さないため
- 実行を完全に消すときは、先にこの表の行を消す（「削除」）

### change_requests

| 列              | 型      | 意味                                                                        |
| --------------- | ------- | --------------------------------------------------------------------------- |
| `id`            | text    | 主キー。NOT NULL                                                            |
| `work_item_id`  | text    | 依頼を出したタスク。NOT NULL。`work_items.id` への外部キー                  |
| `origin_run_id` | text    | PR を作った実行。NOT NULL。`runs.id` への外部キー                           |
| `requested_at`  | integer | 依頼した時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）                      |
| `run_id`        | text    | 依頼で始めた実行。`runs.id` への外部キー。NULL なら、まだ実行を始めていない |
| `withdrawn_at`  | integer | 取り下げた時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら、取り下げていない |

- 確認待ちの PR への修正依頼を、1件1行で持つ
  - 行を書くのは、修正依頼の機能である
  - 数字の集計は、行を読むだけで、書かない（[metrics.md](../reference/metrics.md)）
- `origin_run_id` は、PR を作った実行を指す
  - 同じタスクに実行が複数あっても、依頼を数える先は、PR を作った実行になる
  - 依頼で始めた実行（`run_id`）は、数える先を変えない
- `run_id` は、依頼で実行を始めたときに書く
  - 書くのは保存先の `startRevision` である
    - 修正の実行の行を足すことと、タスクを確認待ちから進行中にすることと、1つのトランザクションで書く
    - 依頼が並んでいて、タスクが確認待ちのときだけ書く
  - 一意の索引を置く
    - 1つの実行は、1つの依頼だけで始まるため
    - NULL は重ならない
  - 集計は、`run_id` が NULL でない依頼だけを数える
    - 待っている依頼と、実行を始める前に取り下げた依頼は、人の手として数えない
    - 実行を始めた後に取り下げた依頼は数える
    - `withdrawn_at` は見ない
- 並んでいる依頼は、`run_id` と `withdrawn_at` が、どちらも NULL の依頼である
  - 1つのタスクに、並んでいる依頼は1件までにする
  - 先に守るのは、依頼を出すユースケースである
  - 一意の部分索引（`change_requests_queued_work_item_unique`）も置く
    - 対象は `work_item_id` で、`run_id` と `withdrawn_at` が、どちらも NULL の行だけである
    - ユースケースの確かめをすり抜けた2件目の書き込みを、DB が断るため
    - 断られた書き込みは、一意の制約の例外になる
    - 実行を始めた依頼と、取り下げた依頼は、索引に入らないので、何件でも残る
  - 取り下げるときは、行を消さずに `withdrawn_at` を書く
  - 取り下げは、`run_id` が NULL の行にだけ効く
  - 取り下げるのは、人の操作のほかに、状態の移り変わりもある
    - タスクが完了、中止、着手待ちへ移るとき、同じトランザクションで、並んでいる依頼を取り下げる
    - 書くのは保存先の `setStatus` と `finish` で、移り変わりの記録が `withdrawRequests` を持つときである
    - 取り下げた時刻は、移り変わりの時刻である
- 依頼の中身は、この表に持たない
  - 中身は、`change_request_entries` が持つ（次の節）
  - 1つの依頼は、1つ以上の中身を持つ
- `work_item_id` と `origin_run_id` に索引を置く
  - 外部キーの子の列で、タスクと実行を完全に消すときの参照の検査が、表を総なめにしないため
  - `origin_run_id` の索引は、PR を作った実行ごとの数え上げにも使う
- タスクを完全に消すときは、そのタスクの `change_requests` も消す（消す順は「削除」を参照）

### ci_repairs

ファクトリーが作った PR の CI の失敗を、先頭のコミットごとに1行で持つ。

| 列                  | 型      | 意味                                                               |
| ------------------- | ------- | ------------------------------------------------------------------ |
| `id`                | text    | 主キー。UUIDv7                                                     |
| `work_item_id`      | text    | PR のタスク。NOT NULL。`work_items.id` への外部キー                |
| `origin_run_id`     | text    | PR を作った実行。NOT NULL。`runs.id` への外部キー                  |
| `head_sha`          | text    | 失敗を見つけた、PR の先頭のコミット。NOT NULL                      |
| `state`             | text    | 扱いの状態。NOT NULL                                               |
| `cause`             | text    | 分けた原因。まだ分けていなければ NULL                              |
| `reason`            | text    | 始めない理由か、自動では直さない理由。なければ NULL                |
| `rerun_job_ids`     | text    | 流し直したジョブの ID の JSON の配列。流し直していなければ NULL    |
| `rerun_at`          | integer | 流し直しを頼む直前の時刻。流し直していなければ NULL。UTC のミリ秒  |
| `rerun_problem`     | text    | 頼んだ流し直しが始まったと言えない理由。なければ NULL              |
| `change_request_id` | text    | 直す依頼。並べていなければ NULL。`change_requests.id` への外部キー |
| `detected_at`       | integer | 失敗を見つけた時刻。NOT NULL。UTC のミリ秒                         |
| `diagnosed_at`      | integer | 原因を分けた時刻。分けていなければ NULL。UTC のミリ秒              |
| `finished_at`       | integer | 扱いが終わった時刻。終わっていなければ NULL。UTC のミリ秒          |

- 次の列の値の SSOT は、`src/server/domain/ci-repair.ts` である
  - `state`、`cause`、`reason`、`rerun_problem`
- 一意の索引を、`origin_run_id` と `head_sha` の組に置く
  - 同じ失敗を読み直しても、行が増えない
- 人に渡した行（`gave_up`）は、`finished_at` より後にチェックが落ちたら、`detected` に戻す
  - `cause` と `reason` と `diagnosed_at` と `finished_at` は、NULL に戻す
  - `detected_at` は変えない
    - 通知の鍵に使うので、変えると、同じ失敗をもう一度知らせるためである
- 流し直した行（`rerun`）は、流し直した CI がまた落ちたら、同じ形で `detected` に戻す
- `rerun_job_ids` と `rerun_at` は、GitHub に流し直しを頼む前に、一緒に書く
  - 一度書いたら、消さない
    - 同じコミットの CI がまた落ちても、2回目を流し直さないためである
  - 片方だけがある行と、形の正しくない行は、読めない行として扱う
- `rerun_problem` は、流し直しを断られたか、始まったことを確かめられなかったときに書く
  - 値は、そのとき `reason` に書く値と同じである
  - 一度書いたら、消さない
    - 原因を分け直すと `reason` が消え、流し直したと誤って伝えるためである
  - `rerun_job_ids` と `rerun_at` のない行にあれば、読めない行として扱う
- `change_request_id` は、修正の依頼を並べるときに、状態と一緒に書く
  - 並べた依頼は、`state` が `fixing` の間、追う
  - 依頼の中身を指摘に差し替えるか、依頼を取り下げると、NULL に戻す
    - 状態は、`detected` に戻す
    - 人が取り下げた依頼は、指したまま、`gave_up` にする
  - 直した回数は、ここではなく、依頼の記録から数える
- CI のログの文と、エージェントの文は、持たない
- タスクを完全に消すときは、そのタスクの行も消す（消す順は「削除」を参照）

### input_requests

| 列                        | 型      | 意味                                                                      |
| ------------------------- | ------- | ------------------------------------------------------------------------- |
| `id`                      | text    | 主キー。NOT NULL。止まりの ID                                             |
| `work_item_id`            | text    | 止まったタスク。NOT NULL。`work_items.id` への外部キー                    |
| `run_id`                  | text    | 止まった実行。NOT NULL。`runs.id` への外部キー。一意                      |
| `failure_kind`            | text    | 止まった実行の失敗の種類。NOT NULL                                        |
| `facts`                   | text    | ファクトリーが確かめた事実の JSON 文字列。NOT NULL                        |
| `agent_message`           | text    | エージェントの最後の文。長ければ前を省く。NULL なら残っていない           |
| `agent_message_truncated` | integer | 最後の文の前を省いたか。NOT NULL。0 か 1                                  |
| `brief`                   | text    | 最後の文の要点の JSON 文字列。NULL なら、まだないか、作れなかった         |
| `asked_at`                | integer | 止まった時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）                    |
| `note`                    | text    | 渡した補足。NULL なら渡していないか、補足なしで続けた                     |
| `answered_at`             | integer | 「続ける」を送った時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら未回答   |
| `answered_entry`          | text    | 「続ける」を送った入口。NULL なら未回答か、列を足す前の行                 |
| `continuation_run_id`     | text    | 続きの実行。`runs.id` への外部キー。一意。NULL なら、まだ始めていない     |
| `closed_at`               | integer | やり直して、続けないと決まった時刻。UTC のミリ秒。NULL なら決まっていない |

- 入力待ちの止まりを、1件1行で持つ
  - 実行が行き詰まって、作業のフォルダを残したまま、人の補足を待つときに足す
  - 足すのは保存先の `parkForInput` である
    - タスクを進行中から入力待ちにすることと、止まった実行の変更と、履歴の1行と、1つのトランザクションで書く
    - タスクが進行中でなければ、何も書かない
- 1つの実行に、止まりは1つである
  - `run_id` に、一意の索引を置く
- 1つの続きの実行は、1つの止まりだけから始まる
  - `continuation_run_id` に、一意の索引を置く
  - NULL は重ならない
- 開いた止まりは、`continuation_run_id` と `closed_at` が、どちらも NULL の止まりである
  - 1つのタスクに、開いた止まりは1件までにする
  - 一意の部分索引（`input_requests_open_work_item_unique`）で、DB が守る
    - 対象は `work_item_id` で、`continuation_run_id` と `closed_at` が、どちらも NULL の行だけである
    - 断られた書き込みは、一意の制約の例外になり、止まりを足す書き込み全体が戻る
    - 続きの実行を始めた止まりと、閉じた止まりは、索引に入らないので、何件でも残る
- `brief` は、止まりを足した後に、1回だけ書く（[pipeline.md](../factory/pipeline.md) の「入力待ちの要点」）
  - 書くのは保存先の `recordBrief` である
  - 読み戻すときに、形と長さを確かめる
    - 合わなければ、要点がないものとして読む
- `answered_at` と `answered_entry` と `note` は、「続ける」を送ったときに書く
  - `answered_entry` の値は、domain の `DECISION_ENTRIES` である
    - HTTP の API は `screen`、デバイスの入口は `phone`、MCP の入口は `mcp` にする
    - 読み戻した値が一覧になければ、null として読む
  - 書くのは保存先の `answer` である
  - タスクが入力待ちで、止まりが開いていて、まだ答えていないときだけ書く
  - 入力待ちのタスクを中止したときは、`answered_at` と `answered_entry` を NULL に戻す
    - 「元に戻す」の後に、押さずに続きが始まらないようにするため
    - `note` は残す
      - 戻した後の欄に、初めの値として出すため
    - ただし、`answered_entry` が `mcp` の `note` は、NULL にする
      - 残すと、人がそのまま「続ける」を押したときに、エージェントの文が人の補足として届くため
    - 書くのは移り変わりの記録の `inputRequests`（`unanswer`）である
- `continuation_run_id` は、続きの実行を始めるときに書く
  - 書くのは保存先の `startContinuation` である
    - 続きの実行の行を足すことと、タスクを入力待ちから進行中にすることと、履歴の1行と、1つのトランザクションで書く
    - 止まりが答え済みで開いていて、タスクが入力待ちのときだけ書く
- `closed_at` は、入力待ちのタスクをやり直すときと、変更不要で完了にするときに書く
  - 書くのは移り変わりの記録の `inputRequests`（`close`）である
  - 閉じた止まりは、行を消さずに残す
  - 次に止まったときの止まりと、区別するため
- `facts` は、読み戻すときに zod で形を確かめる
  - 形が合わなければ、止まり全体は読めるものとして、事実だけを読めなかったものとして扱う
  - 人が補足を渡して続けられなくなるのを防ぐため
  - 後から足した欄（止まったときの金額の上限）は、持たない前の記録を、値なし（null）で読む
    - 列は JSON の文字列なので、マイグレーションは要らない
- `failure_kind` は、読み戻すときに `isFailureKind` で確かめる
  - 値が合わなければ、行の ID を付けた例外にする
- 止まりの行は、タスクを完全に消すときまで残す
  - 消す順は「削除」を参照
- `work_item_id` に索引を置く
  - 外部キーの子の列で、タスクを完全に消すときの参照の検査と、タスクごとの読み出しが、表を総なめにしないため
- `failure_kind` に CHECK を付けない（「列と制約の決まり」）

### change_request_entries

| 列                   | 型      | 意味                                                                                                                                                                                         |
| -------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                 | text    | 主キー。NOT NULL                                                                                                                                                                             |
| `change_request_id`  | text    | 属する依頼。NOT NULL。`change_requests.id` への外部キー                                                                                                                                      |
| `position`           | integer | 依頼の中での並び順。NOT NULL。0 から始める                                                                                                                                                   |
| `kind`               | text    | 種別。NOT NULL。値は `screen`、`conflict`、`auto_conflict`、`auto_ci`、`review_finding`、`review_comment`、`review`、`issue_comment`、`delegated`、`delegated_conflict`                      |
| `body`               | text    | 人が書いた文。NOT NULL。`screen` と `delegated` は、前後の空白を除いた文。`conflict` と `delegated_conflict` と `auto_conflict` と `auto_ci` は、決まった文。`review_finding` は、指摘の本文 |
| `github_node_id`     | text    | GitHub のコメントの ID（GraphQL のノードの ID）。GitHub のコメントでない種別では NULL                                                                                                        |
| `github_database_id` | integer | GitHub のコメントの整数の ID。返信が答える先のリンクを作る。GitHub のコメントでない種別では NULL                                                                                             |
| `thread_node_id`     | text    | コメントが属するレビューのスレッドの ID。NULL を許す                                                                                                                                         |
| `path`               | text    | コメントを付けたファイルのパス。NULL を許す                                                                                                                                                  |
| `line`               | integer | コメントを付けた行。NULL を許す                                                                                                                                                              |
| `original_line`      | integer | コメントを付けた時点の行。NULL を許す                                                                                                                                                        |
| `start_line`         | integer | 複数行のコメントの先頭の行。NULL を許す                                                                                                                                                      |
| `diff_hunk`          | text    | コメントを付けた差分の断片。NULL を許す                                                                                                                                                      |
| `commit_oid`         | text    | コメントを付けたコミット。NULL を許す                                                                                                                                                        |
| `outdated`           | integer | コメントの行が古くなったか。0 か 1。NULL を許す                                                                                                                                              |
| `in_foreign_thread`  | integer | ほかの人が書いたコメントのあるスレッドへの返信か。0 か 1。NULL を許す。NULL は偽として読む                                                                                                   |
| `commented_at`       | integer | コメントを書いた時刻。UTC のミリ秒（`timestamp_ms`）。GitHub のコメントでない種別では NULL                                                                                                   |
| `reply_kind`         | text    | 修正の実行の答えの種類。値は `fix`、`answer`、`decline`。NULL なら、まだ答えていない                                                                                                         |
| `reply_body`         | text    | 答えの文。平文。NULL なら、まだ答えていない                                                                                                                                                  |
| `replied_at`         | integer | 答えた時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら、まだ答えていない                                                                                                                      |

- 人が頼んだことを、1件1行で持つ
  - 画面と CLI で打った依頼は、`screen` の1行になる
  - 人が頼んだ衝突の解消の依頼は、`conflict` の1行になる
    - 文は、いつも同じ決まった文である
    - 失敗した実行の依頼から、次の依頼へは持ち越さない
  - 利用者が判断を任せたエージェントが、MCP の入口から頼んだ依頼は、`delegated` の1行になる
    - 文は、エージェントが打った文である
    - 失敗した実行の依頼から、次の依頼へは持ち越さない
  - 同じエージェントが頼んだ衝突の解消は、`delegated_conflict` の1行になる
    - 文は、`conflict` と同じ決まった文である
    - 人が「衝突の解消を依頼」を押すと、`conflict` に替える
      - 替えない場合は、[pipeline.md](../factory/pipeline.md) の「MCP の入口からの依頼」にある
  - ファクトリーが自分で並べた衝突の解消の依頼は、`auto_conflict` の1行になる
    - 文は、いつも同じ決まった文である
    - 失敗した実行の依頼から、次の依頼へは持ち越さない
    - GitHub には書かない
  - ファクトリーが自分で並べた、落ちた CI の修正の依頼は、`auto_ci` の1行になる
    - 文は、いつも同じ決まった文で、CI のログの文を持たない
    - 落ちたコミットは、依頼を指す `ci_repairs` の行が持つ
    - 失敗した実行の依頼から、次の依頼へは持ち越さない
    - GitHub には書かない
  - ファクトリーのレビューの指摘から渡した依頼は、指摘ごとに1行になる
    - 種別は `review_finding` である
    - 本文は指摘の本文である
    - 出どころは `review_finding_handoffs` が持つ
    - 失敗した実行の依頼から、次の依頼へは、出どころごと持ち越す
    - GitHub には書かない
  - GitHub のコメントから受け取った依頼は、コメントごとに1行になる
  - GitHub の列は、GitHub のコメント（`review_comment`、`review`、`issue_comment`）だけが持つ
    - GitHub のコメントは、`github_node_id` と `github_database_id` と `commented_at` を必ず持つ
    - それ以外の種別は、どの GitHub の列も、いつも NULL である
    - 揃っていない行と、GitHub のコメントでない種別で値のある行は、正しくない行として、読み戻すときに弾く
  - 本文と差分の断片は、GitHub が返した文のまま持つ
    - エージェントに渡すときに、決まった長さで切る
- 並んでいる依頼には、中身を足せる
  - 足す場面は次の3つである
    - 画面と CLI が、依頼を出したとき
    - GitHub のコメントの受け取りが、コメントを見つけたとき
    - 指摘を渡す段が、指摘を見つけたとき
      - ファクトリーが並べた衝突の解消だけの依頼は、中身を指摘に差し替える
      - 落ちた CI の修正だけの依頼も、同じである
  - 並び順は、今の最後の次から振る
  - 確かめと書き込みは、1つのトランザクションで行う
  - 実行を始めた依頼と、取り下げた依頼には、足さない
    - 実行を始めた依頼の中身は、変えない
  - 受け取りが足せる数は、依頼ごとに50件までである（`REQUEST_ENTRIES_MAX`）
- 答えの3つの列は、修正の実行が中身ごとに答えるとき、1つのトランザクションで揃って書く
  - 答えの種類の値は、`ChangeRequestReplyKind` にある
  - CHECK 制約は付けない（「列と制約の決まり」）
  - 3つのうち、一部だけが NULL の行は、正しくない行として、読み戻すときに弾く
  - 衝突の解消の依頼の答えは、準備をやり直してマージに進むときに、3つとも NULL に戻す
  - ファクトリーが見送らせた CI の修正の答えは、作業を頼む前に、先に書く
    - 準備をやり直して見送らせなくなれば、3つとも NULL に戻す
- `kind` の値は、domain が決める
  - 値は、`src/server/domain/change-request.ts` の `ChangeRequestEntryKind` にある
  - CHECK 制約は付けない（「列と制約の決まり」）
- 依頼は、1つ以上の中身を持つ
  - 依頼と中身は、同じトランザクションで書く
  - 中身のない依頼の行は、正しくない行として、読み戻すときに弾く
- 並びは、`position`、ID の順にする
  - `position` に UNIQUE 制約は付けない（「列と制約の決まり」）
- `change_request_id` に索引を置く
  - 外部キーの子の列で、依頼を読み出すときと、完全に消すときの参照の検査が、表を総なめにしないため
- 画面で打った文の長さの上限は、タスクの説明と同じである
- タスクを完全に消すときは、そのタスクの依頼の中身も消す（消す順は「削除」を参照）

### github_comments

| 列               | 型      | 意味                                                             |
| ---------------- | ------- | ---------------------------------------------------------------- |
| `kind`           | text    | 種別。NOT NULL。値は `review_comment`、`review`、`issue_comment` |
| `github_node_id` | text    | GitHub のコメントの ID（GraphQL のノードの ID）。NOT NULL        |
| `origin_run_id`  | text    | コメントがある PR を作った実行。NOT NULL。`runs.id` への外部キー |
| `disposition`    | text    | 扱い。NOT NULL。値は `ingested`、`skipped`、`factory_posted`     |
| `seen_at`        | integer | ファクトリーが見た時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`） |

- ファクトリーが見た GitHub のコメントを、1件1行で持つ受け取り記録である
  - 受け取ったコメントも、見送ったコメントも、同じ表に書く
  - 書くのは、GitHub のコメントの受け取りである（[change-requests.md](../reference/change-requests.md) の「GitHub のコメント」）
- 主キーは `(kind, github_node_id)` である
  - 記録にあるコメントは、二度と受け取らない
  - 依頼を取り下げても、行は消さない
    - 取り下げたコメントを、受け取り直さないため
  - 受け取りは、記録に書けたコメントだけを依頼にする
    - 記録に書くことと依頼の中身を足すことは、1つのトランザクションで行う
- `disposition` の値は、domain が決める（`GithubCommentDisposition`）
  - CHECK 制約は付けない（「列と制約の決まり」）
  - `ingested` は、依頼にしたコメントである
  - `skipped` は、見送ったコメントである
    - 解決済みのスレッドのコメント
    - 本文が空のレビュー
    - ファクトリーの印で始まる本文
  - `factory_posted` は、ファクトリーが GitHub に投稿した返信である
    - 受け取りが、ファクトリー自身の返信を、依頼にしないための行である
    - 書くのは、返信の投稿である（[change-requests.md](../reference/change-requests.md) の「GitHub への返信」）
    - 返信の記録（`github_posts`）の更新と、同じトランザクションで書く
    - `origin_run_id` は、返信した PR を作った実行である
- 受け取る条件を満たさないコメントは、書かない
  - ほかの人が書いたコメントは、行を作らず、本文も読まない
  - 後から条件を満たすことがあるコメントは、書かずに、次の回にまた確かめる
- `origin_run_id` に索引を置く
  - 外部キーの子の列で、タスクと実行を完全に消すときの、外部キーの確かめと行の削除が、表を総なめにしないため
- タスクを完全に消すときは、そのタスクの受け取り記録も消す（消す順は「削除」を参照）

### github_issues

| 列                     | 型      | 意味                                                                                                    |
| ---------------------- | ------- | ------------------------------------------------------------------------------------------------------- |
| `github_node_id`       | text    | 主キー。Issue の ID（GraphQL のノードの ID）                                                            |
| `repository_full_name` | text    | Issue があるリポジトリの、GitHub が返した正式な `owner/name`。NOT NULL                                  |
| `repository_github_id` | text    | Issue があるリポジトリの ID（GraphQL のノードの ID）。NOT NULL                                          |
| `number`               | integer | Issue の番号。NOT NULL                                                                                  |
| `url`                  | text    | Issue の URL。NOT NULL                                                                                  |
| `disposition`          | text    | 扱い。NOT NULL。値は `added`、`declined`                                                                |
| `decline_reason`       | text    | 断った理由。NULL なら、タスクにした行                                                                   |
| `labeled_at`           | integer | 使うラベルの出来事のうち、一番新しい時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら、読めなかった       |
| `work_item_id`         | text    | タスクにした行のタスク。`work_items.id` への外部キー。一意。NULL なら、断った行か、タスクを消した後の行 |
| `decided_at`           | integer | 扱いを最後に決めた時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）                                        |
| `added_notice_at`      | integer | タスクにしたことの知らせを、終えた時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら、まだ書き終えていない |
| `decline_notice_due`   | integer | 断った理由を、Issue に知らせるか。NOT NULL。既定は 0（`boolean`）                                       |
| `changes_seen_at`      | integer | 元の Issue の変化を、確認済みにした起点。UTC のミリ秒（`timestamp_ms`）。NULL なら、`decided_at` が起点 |
| `body_edited_at`       | integer | 起点の後に見つけた、本文の最後の編集の時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら、見つけていない   |
| `new_comment_count`    | integer | 起点の後に付いた、ファクトリー以外のコメントの数。NOT NULL。既定は 0                                    |
| `latest_comment_at`    | integer | 起点の後に付いたコメントの、いちばん新しい作成時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら、ない     |

- ファクトリーが扱いを決めた Issue を、1件1行で持つ
  - 書くのは、Issue からタスクを足す回である（[pipeline.md](../factory/pipeline.md) の「Issue からの追加」）
  - タスクにした Issue と、断った Issue を、同じ表に書く
- `disposition` の値は、domain が決める（`IssueDisposition`）
  - CHECK 制約は付けない（「列と制約の決まり」）
  - `added` は、タスクにした Issue である
  - `declined` は、断った Issue である
  - 読み戻した値が正しくないときは、例外にする
- `decline_reason` の値は、domain が決める（`IssueDeclineReason`）
  - CHECK 制約は付けない（「列と制約の決まり」）
  - 断った行は、理由を必ず持つ
  - 値は次のとおりである
    - `label_missing`: 読んだ Issue に、探したラベルが付いていなかった
    - `unverifiable`: 確かめに要る情報が、読めなかったか、足りなかった
    - `labeled_by_other`: ラベルを付けたのが、ログインしているユーザーではない
    - `edited_by_other`: ラベルを付けた後に、ほかの人が本文を編集した
    - `edited_just_before`: ラベルを付ける直前に、ほかの人が本文を編集した
    - `retitled_by_other`: ラベルを付けた後に、ほかの人がタイトルを変えた
    - `retitled_just_before`: ラベルを付ける直前に、ほかの人がタイトルを変えた
    - `title_empty`: 見えない文字を除いたタイトルが空である
    - `title_too_long`: タイトルが長すぎる
    - `body_too_long`: 本文が長すぎる
- タスクにした Issue は、二度と足さない
  - ラベルを外して付け直しても、タスクを消しても、行は残す
  - 断った行は、ラベルを付け直したときだけ、書き換える
    - 今のラベルの出来事が、`labeled_at` より新しいときである（`shouldJudgeIssue`）
    - ラベルは、Issue に付いている、使うどのラベルでもよい
- `added_notice_at` は、Issue に書くコメントを、書き終えたかを表す
  - 書くのは、タスクにした行だけである（[pipeline.md](../factory/pipeline.md) の「Issue へのコメント」）
  - 書けたときと、書けたか分からないまま試し直さないと決めたときに、時刻を書く
  - 知らせを足す前にタスクにした行は、`decided_at` と同じ値にした
    - 移行で埋めた（`0063_backfill_issue_added_notice.sql`）
    - さかのぼって書かないため
  - タスクの削除の印がある行と、タスクを完全に消した後の行は、NULL のままでも読まない
- `decline_notice_due` は、断った理由を、Issue に知らせるかを表す
  - 知らせる条件は、[pipeline.md](../factory/pipeline.md) の「Issue へのコメント」にある
  - 断った記録と一緒に書く
    - 断り直したときも、新しい値に書き換える
  - 決めてから24時間を過ぎて、書かないと決めたときは、0 に戻す
    - 知らせ終えた理由の表（`github_issue_notices`）には、書かない
    - ラベルを付け直して、また知らせると決めれば、1 になる
  - 既定値は 0 である
    - 行のある表に、NOT NULL の列を、1つのマイグレーションで足すため
    - 既存の行は、知らせない
- タスクにした行の `decided_at` は、足す文を GitHub から読んだ時刻である
  - 変化を数える起点になるので、画像を待つ間の変化を見落とさないため
- 足した後の元の Issue の変化は、次の4つの列が表す
  - `changes_seen_at`、`body_edited_at`、`new_comment_count`、`latest_comment_at` である
  - 書くのは、タスクにした行だけである
  - 流れは、[pipeline.md](../factory/pipeline.md) の「足した後の変化」にある
  - 持つのは、時刻と数だけである
    - 本文もコメントの文も、書いた人も持たない
- `changes_seen_at` は、変化を数える起点である
  - NULL の間は、`decided_at` を起点にする
  - 確認済みにするときに、利用者が見た変化の、いちばん新しい時刻へ進める
    - 見つけた変化の、いちばん新しい時刻より先へは進めない
    - 後ろへは戻さない
  - 確認した時刻にはしない
    - 確認までの間に起きた変化を、取りこぼさないため
- `body_edited_at`、`new_comment_count`、`latest_comment_at` は、起点の後の変化である
  - 見張りの回が、GitHub が今返す値で書き直す
  - 確認済みにするときは、NULL、0、NULL に戻す
    - ただし、利用者が見ていない、より新しい変化があるときは、戻さない
    - 次の回が、新しい起点から、書き直す
  - 3つが NULL、0、NULL のときは、変化がないものとして扱う
- 時刻の列に、DB の既定値は付けない
- `new_comment_count` の既定値 0 を、DB に持たせる
  - 行のある表に、NOT NULL の列を、1つのマイグレーションで足すため
  - 既存の行は、変化がない
- 完了と中止のタスクは、見張らず、詳細にも出さない
  - 値は消さない
- 知らせ終えた理由は、`github_issue_notices` に、理由ごとの行で持つ
  - 知らせる理由は、`decline_notice_due` が 1 で、`decline_reason` の行が、この表にないものである
  - 同じ理由は、1つの Issue に、二度は知らせない
    - 理由 A、B、A の順に断っても、A は1回である
- Issue のリポジトリが、今も登録されているかは、行を読むときに確かめる
  - 登録した行の `github_id` と、`repository_github_id` が同じで、プロダクトが消えていないものである
  - 知らせと、閉じられた Issue のタスクの中止は、登録されているものだけを対象にする

- タスクと記録は、1つのトランザクションで書く
  - タスクだけが残ると、同じ Issue から、タスクがもう1つできるため
- `work_item_id` は、タスクと Issue を1対1にする
  - 一意の索引を置く
    - NULL は重ならない
  - 外部キーの子の列だが、行は表の主キーで引くので、ほかの索引は置かない
  - タスクを完全に消すときは、行を消さずに、NULL にする
    - タスクを消した後も、その Issue を二度と足さないため
- リポジトリの名前と ID は、Issue を読んだときに GitHub が返した値を持つ
  - 登録したリポジトリの行は指さない
  - リポジトリを外しても、行は残す

### github_issue_notices

| 列               | 型      | 意味                                                               |
| ---------------- | ------- | ------------------------------------------------------------------ |
| `github_node_id` | text    | Issue の ID。NOT NULL。`github_issues.github_node_id` への外部キー |
| `reason`         | text    | 知らせ終えた、断った理由。NOT NULL。値は `decline_reason` と同じ   |
| `noticed_at`     | integer | 知らせ終えた時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）         |

- 主キーは、`github_node_id` と `reason` の組である
  - 同じ理由を、1つの Issue に、二度は知らせないため
- 行を足すのは、次のときである
  - 断った理由を、Issue に書けたとき
  - 書けたか分からないまま、試し直さないと決めたとき
- `reason` の値に、CHECK 制約は付けない（「列と制約の決まり」）
- Issue の行は消さないので、この表の行も消さない
- 外部キーの子の列だが、主キーの先頭が `github_node_id` なので、ほかの索引は置かない

### github_issue_closures

| 列               | 型      | 意味                                                                |
| ---------------- | ------- | ------------------------------------------------------------------- |
| `github_node_id` | text    | 主キー。Issue の ID。`github_issues.github_node_id` への外部キー    |
| `requested_at`   | integer | 閉じる予定を足した時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）    |
| `commented_at`   | integer | 閉じた後のコメントを書き終えた時刻。NULL なら、書き終えていない     |
| `closed_at`      | integer | 閉じた時刻。NULL なら、閉じていない。最初から閉じていたときも、書く |
| `gave_up_at`     | integer | 期限を過ぎて、あきらめた時刻。NULL なら、あきらめていない           |
| `reason`         | text    | 閉じた理由。NOT NULL。既定値 `no_change_needed`                     |
| `entry`          | text    | 残った Issue を閉じると選んだ入口。NULL なら、ほかの予定か古い行    |

- 元の Issue を閉じる予定を、Issue の記録ごとに1行で持つ
  - 対象は、次の3つである
    - 変更不要で完了にしたタスク
    - サブタスクがすべて完了した親
    - PR のマージで完了した後に残った Issue を、閉じると選んだタスク
      - 選ぶのは、人か、任せたエージェントである
  - 流れは、[pipeline.md](../factory/pipeline.md) の「元の Issue を閉じる」にある
  - 行を足すのは、人が閉じると選んで、元が Issue のタスクを完了にするトランザクションである
    - 完了にするのと同じトランザクションで書く
    - 同じ Issue の行が、すでにあれば、何も変えない
  - サブタスクがすべて完了して、ファクトリーが親を完了にするトランザクションでも、行を足す
    - このときは、人の選びを待たない
  - マージの後に残った Issue を、閉じると選んだときも、行を足す
    - タスクはもう完了しているので、完了のトランザクションとは別に書く
    - 選んだ入口を、`entry` に書く
      - 値は、domain の `DECISION_ENTRIES` である
    - あきらめた行があれば、`requested_at` と `reason` と `entry` を入れ直す
      - `gave_up_at` は NULL に戻す
    - 済んでいない行と、閉じた行は、変えない
  - 閉じないと選んだタスクと、元が Issue でないタスクには、行を書かない
- `reason` は、予定を足すときに書く
  - 完了と一緒に足す予定には、状態の履歴の理由と同じ値を書く
    - `no_change_needed`: 変更不要で完了
    - `children_done`: サブタスクがすべて完了
  - マージの後に残った Issue の予定には、`left_open_after_merge` を書く
    - この値は、状態の履歴の理由ではない
  - 値は domain が決める（`src/server/domain/issue-closure.ts` の `ISSUE_CLOSURE_REASONS`）
  - 閉じた後のコメントは、この値で理由を書き分ける
  - 分割の行の有無からは決めない
    - 分けた親を中止し、やり直して、変更不要で完了にすることがあるため
  - CHECK 制約は付けない（「列と制約の決まり」）
  - 既定値を DB に持たせるのは、行のある表に NOT NULL の列を、1つのマイグレーションで足すため
    - 既にある行は、変更不要で完了にしたものとして扱う
- 状態は、行の有無と時刻から決める（`issueCloseStateOf`）
  - 行がない: 閉じないと選んだ
  - `closed_at` がある: 閉じた
    - 閉じた後のコメントをあきらめた（`gave_up_at` もある）ときも、閉じたである
  - `gave_up_at` だけがある: 閉じられなかった
  - どちらもない: 閉じる予定で、まだ済んでいない
- 最初から閉じていた Issue は、`closed_at` と `commented_at` を、同じ時刻で書く
  - コメントを書かないことを、`commented_at` が持つ
- 済んでいない予定は、閉じていないか、閉じた後のコメントが残っているものである
  - `gave_up_at` が NULL で、`closed_at` か `commented_at` が NULL のもの
  - タスクがごみ箱にある（削除の印がある）予定も、期限の判定のために読む
    - 期限の内は、試さない
    - 期限を過ぎていれば、あきらめる
  - タスクを完全に消した予定も、同じく読む
- 主キーが `github_node_id` なので、ほかの索引は置かない
- Issue の行は消さないので、この表の行も消さない
- タスクの番号は、Issue の記録からタスクを引いて読む
  - タスクを完全に消すと、Issue の記録はタスクを指さなくなる（`work_item_id` が NULL になる）
  - この表の行は、`github_issues` の行と同じく、消さない
  - 完全に消した後の行は、番号が読めないので、試さない
  - 期限を過ぎれば、あきらめる（`gave_up_at` を書く）
    - タスクの行がなくても、済んでいない予定として読むため
    - いつまでも、済んでいない予定として残らない

### github_issue_leftovers

| 列               | 型      | 意味                                                             |
| ---------------- | ------- | ---------------------------------------------------------------- |
| `github_node_id` | text    | 主キー。Issue の ID。`github_issues.github_node_id` への外部キー |
| `open_seen_at`   | integer | 開いていると最後に読めた時刻。NULL なら、読めたことがない        |
| `unreadable_at`  | integer | 最後の読み出しが失敗した時刻。NULL なら、最後に読めている        |
| `closed_seen_at` | integer | 閉じていると読めた時刻。NULL なら、読めていない                  |
| `kept_at`        | integer | 残すと決めた時刻。NULL なら、決めていない                        |
| `kept_entry`     | text    | 残すと決めた入口。NULL なら、決めていないか、列を足す前の行      |

- マージの後に見張りが読んだ、元の Issue の様子を、Issue の記録ごとに1行で持つ
  - 流れは、[pipeline.md](../factory/pipeline.md) の「マージの後に残った元の Issue」にある
  - 行を足すのは、見張りが初めて読んだときである
- 開いているか閉じていると読めたら、`unreadable_at` を NULL に戻す
- `closed_seen_at` を書いた行は、もう書き換えない
  - 開き直された Issue を、知らせないため
- `kept_at` を書いた行の Issue は、もう読まず、知らせない
  - 書いた後に、NULL へ戻す操作はない
- 知らせの状態は、この行と `github_issue_closures` の行から決める（`issueLeftoverStateOf`）
- 対象のタスクは、行を持たず、読むたびにタスクと状態の履歴から決める
  - この仕組みが入る前に完了したタスクも、対象にするため
- 主キーが `github_node_id` なので、ほかの索引は置かない
- Issue の行は消さないので、この表の行も消さない

### github_pull_requests

| 列                     | 型      | 意味                                                                                                                             |
| ---------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `github_node_id`       | text    | 主キー。PR の ID（GraphQL のノードの ID）                                                                                        |
| `repository_full_name` | text    | PR があるリポジトリの、GitHub が返した正式な `owner/name`。NOT NULL                                                              |
| `repository_github_id` | text    | PR があるリポジトリの ID（GraphQL のノードの ID）。NOT NULL                                                                      |
| `number`               | integer | PR の番号。NOT NULL                                                                                                              |
| `url`                  | text    | PR の URL。NOT NULL                                                                                                              |
| `trigger`              | text    | レビューのきっかけ。NOT NULL。今は `label` だけ                                                                                  |
| `triggered_at`         | integer | きっかけを確かめた時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら、読めなかった                                                  |
| `head_sha_at_label`    | text    | ラベルの後の最初の読み出しで見た PR の先頭のコミット。NULL なら、断った行か、ラベルから読み出しまでが長かった                    |
| `rereview_trigger`     | text    | 再レビューのきっかけで、実行の準備がまだ受け取っていないもの。値は `reply`、`relabel`。NULL なら、受け取り待ちはない             |
| `relabel_pending_at`   | integer | 実行が進んでいる間に、ラベルの付け直しを読んだ時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら、残した付け直しはない              |
| `relabel_head_sha`     | text    | `relabel_pending_at` のときに、同意する先頭のコミット。NULL なら、ラベルから読み出しまでが長かった、または、残した付け直しはない |
| `disposition`          | text    | 扱い。NOT NULL。値は `added`、`declined`                                                                                         |
| `decline_reason`       | text    | 断った理由。NULL なら、タスクにした行                                                                                            |
| `work_item_id`         | text    | タスクにした行のタスク。`work_items.id` への外部キー。一意。NULL なら、断った行か、タスクを消した後の行                          |
| `decided_at`           | integer | 扱いを最後に決めた時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）                                                                 |

- ファクトリーが扱いを決めた PR を、1件1行で持つ
  - 書くのは、PR からタスクを足す回である（[pipeline.md](../factory/pipeline.md) の「PR のレビューの追加」）
  - タスクにした PR と、断った PR を、同じ表に書く
- `disposition` と `decline_reason` の値は、domain が決める（`PullRequestDeclineReason`）
  - CHECK 制約は付けない（「列と制約の決まり」）
  - 断った理由は、`label_missing`、`unverifiable`、`labeled_by_other`、`not_open` である
- タスクにした PR は、新しいタスクとしては、足さない
  - 例外は、タスクが完了したか、消された後に、ラベルが付け直されたときである
  - 断った行は、ラベルを付け直したときだけ、書き換える
- タスクと記録は、1つのトランザクションで書く
- `work_item_id` は、タスクと PR を1対1にする
  - 一意の索引を置く
    - NULL は重ならない
  - タスクを完全に消すときは、行を消さずに、NULL にする
- `trigger` と `triggered_at` は、レビューのきっかけを持つ
  - 今のきっかけは、ラベルだけである
  - `triggered_at` は、ラベルが付け直されたときに、新しい時刻に書き換える
  - 付け直しは、この時刻より新しい、信頼できたラベルで見分ける
- `head_sha_at_label` は、利用者が同意した PR の先頭を持つ
  - タスクにするときに書く
  - ラベルの後の最初の読み出しで見た先頭である
  - ラベルから読み出しまでが15分を超えたときは、NULL にする
  - ラベルが付け直されたときは、`triggered_at` と一緒に書き換える
    - 信頼できたラベル（利用者が付けたもの）の時刻だけを使う
    - タスクが、着手待ち、保留、失敗、中止、確認待ちのときに書き換える
    - 進行中と一時停止のタスクは、`triggered_at` だけを書き換える
    - 付け直しは、`relabel_pending_at` と `relabel_head_sha` に残す
  - 着手の準備で読み直した先頭と違えば、方式を「読むだけ」にする
    - 例外は、[pipeline.md](../factory/pipeline.md) の「修正の後の再レビュー」の「方式」にある
    - 例外に当たるときも、この列は書き換えない
  - NULL でも、方式を「読むだけ」にする
  - タスクにした行だけを書き換える
- `rereview_trigger` は、再レビューを始めたときに書き、実行の準備が消す
  - 返信を受けて始めたときは `reply`、ラベルの付け直しで始めたときは `relabel` を書く
  - 準備が、レビューの記録（`pull_request_reviews`）を書くのと、同じトランザクションで消す
  - 準備が、記録の `trigger` に、この値を書く
  - NULL なら、準備は `label` を書く
- `relabel_pending_at` と `relabel_head_sha` は、実行が終わるまで、付け直しを預かる
  - 持つのは、実行が進んでいる間に受けた付け直しである
  - 付け直しを読んだタスクが、進行中か一時停止のときに書く
  - 実行が終わって確認待ちになったら、次の回の初めに、再レビューを始める
    - タスクを着手待ちに戻し、`relabel_head_sha` を `head_sha_at_label` に書く
    - `rereview_trigger` を `relabel` にして、2つの列を NULL に戻す
  - 同意を書き換える付け直しと、新しいタスクを足す付け直しも、2つの列を NULL に戻す
  - 付け直しより後に始めた実行の準備も、消す
    - 準備の最初に、`relabel_head_sha` を `head_sha_at_label` に書く
    - 失敗か中止で終わった実行の後に、余分な再レビューを始めないためである
  - 付け直しより前に始めた実行の準備は、消さない
    - 走っている実行の準備が、後の再レビューの付け直しを、消さないためである
- `work_item_id` は、新しいタスクに付け替えることがある
  - 完了したタスクか、削除したタスクの PR に、ラベルが付け直されたときである
  - 前のタスクの実行と、レビューの記録は、前のタスクに残る
  - 前のタスクは、自分のレビューの記録から、元の PR の記録をたどる
    - たどった記録は、別のタスクに結ばれているものとして扱う
- リポジトリの名前と ID は、PR を読んだときに GitHub が返した値を持つ
  - 登録したリポジトリの行は指さない

### pull_request_reviews

| 列                     | 型      | 意味                                                                                          |
| ---------------------- | ------- | --------------------------------------------------------------------------------------------- |
| `id`                   | text    | 主キー。NOT NULL                                                                              |
| `github_node_id`       | text    | レビューした PR の ID。NOT NULL。`github_pull_requests.github_node_id` への外部キー           |
| `run_id`               | text    | レビューした実行。NOT NULL。`runs.id` への外部キー。一意                                      |
| `head_sha`             | text    | レビューした PR の先頭のコミット。NOT NULL                                                    |
| `viewer_login`         | text    | 準備のときに読んだ、ログインしているユーザーの GitHub のログイン名。NOT NULL                  |
| `config_sha`           | text    | 指示と拡張と `setup` を読んだ、既定のブランチの先頭のコミット。NOT NULL                       |
| `mode`                 | text    | 方式。NOT NULL。値は `executing`、`read_only`                                                 |
| `allowed_mode`         | text    | PR が許す方式。値は `mode` と同じ。NULL なら、列を足す前の行                                  |
| `trigger`              | text    | この実行のきっかけ。NOT NULL。値は `label`、`relabel`、`reply`                                |
| `executed`             | integer | コードを動かして確かめ始めたか。NOT NULL。0 か 1。既定値 0                                    |
| `stop_reason`          | text    | コードを動かすつもりだったが、動かさなかった理由。NULL なら、そのことがない                   |
| `previous_review_id`   | text    | 頼みが見せた、前のレビューの ID。NULL なら、見せていないか、頼みを作る前                      |
| `previous_shown`       | integer | 前のレビューの指摘のうち、先頭から見せた件数。NULL なら、`previous_review_id` と同じ          |
| `reads_started`        | integer | 読むだけの起動を始めた数。NOT NULL。既定値 0                                                  |
| `reads_audited`        | integer | そのうち、読んだ場所の確かめを受けた数。NOT NULL。既定値 0                                    |
| `reads_total`          | integer | 読む道具（Read、Grep、Glob）を呼んだ数の合計。NOT NULL。既定値 0                              |
| `reads_matched`        | integer | 道具を呼び、結果を受けた数。NOT NULL。既定値 0                                                |
| `reads_outside`        | integer | 読む場所が、実際に作業のフォルダの外だった数。NOT NULL。既定値 0                              |
| `reads_unconfirmed`    | integer | 中とも外とも言えなかった数。NOT NULL。既定値 0                                                |
| `reads_unknown`        | integer | 知らない形の行と道具の数。NOT NULL。既定値 0                                                  |
| `changes`              | text    | 準備で決めた、PR の変更の範囲の JSON 文字列。NULL なら、決められなかったか、書く前            |
| `diff_read_files`      | text    | 差分を終わりまで返したファイルのパスの JSON 配列。NOT NULL。既定値 `[]`                       |
| `draft_policy`         | text    | 準備のときの、レビューの投稿方法の設定。NOT NULL。値は `review_draft` と同じ。既定値 `others` |
| `post_requested_at`    | integer | あとからの投稿を頼んだ時刻。NULL なら、頼んでいない。UTC のミリ秒（`timestamp_ms`）           |
| `post_requested_entry` | text    | 頼んだ入口。NULL なら、頼んでいないか、列を足す前の行                                         |
| `created_at`           | integer | 足した時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）                                          |

- レビューの実行1回につき、1行を持つ
  - 足すのは、準備で PR の先頭を決めたときである
  - 同じ実行の行があれば、新しい値に書き換える
    - 準備の途中で止まった実行が、準備からやり直すとき、PR の先頭が進んでいることがあるため
- `viewer_login` は、コードを動かすレビューで、エージェントが読める会話を絞るために持つ
  - 一時停止から再開しても、同じ決まりで読ませるため
- `mode` と `trigger` の値は、domain が決める（`ReviewMode`、`ReviewTrigger`）
  - CHECK 制約は付けない（「列と制約の決まり」）
- `allowed_mode` が `mode` と違うのは、選んだモデルで、リポジトリのコードを動かせなかったときだけである
  - 決まりは、[pipeline.md](../factory/pipeline.md) の「レビューの実行」にある
  - NULL の行は、`mode` と同じとみなして読む
- `trigger` は、準備が、受け取り待ちの再レビュー（`github_pull_requests.rereview_trigger`）から決める
  - `label`: 最初のレビュー
    - 「やり直す」も、これである
    - 完了したタスクへのラベルの付け直しで足した、新しいタスクも、これである
  - `relabel`: 確認待ちのタスクに、ラベルが付け直された
  - `reply`: ファクトリーの指摘への返信を受けて、ファクトリーが始めた
  - 自動の再レビューの上限は、新しい側から続く `reply` の数で数える（[limits.md](../factory/limits.md) の「自動の再レビューの上限」）
- `post_requested_at` は、人か、任せたエージェントが頼んだ印である
  - 印があるレビューは、「レビューの投稿」が切れていても、見張りが書く（[pipeline.md](../factory/pipeline.md) の「あとから頼む投稿」）
  - 記録がなく、まだ頼んでいないとき、頼んだ時刻を書く
  - 投稿しなかった記録を消して、頼み直したときも、書き換える
  - 記録がなく、もう頼んであるときは、書き換えない
  - 消さない
  - 準備が行を書き換えても、触らない
  - 頼んだ入口を、`post_requested_entry` に一緒に書く
    - 値は、domain の `DECISION_ENTRIES` である
- `draft_policy` は、準備のときの設定の値である
  - 投稿のときの設定と比べて、厳しい方に合わせるため
  - 厳しさの順は、`all`、`others`、`none` である
- `executed` と `stop_reason` は、動かし始めるときと、動かさないと決めたときに書く
  - 一時停止から再開した実行が、報告に書く事実を、読み直すために持つ
  - 既定値 0 を持たせるのは、行の追加を準備に任せ、動かし始めるときだけ書き換えるため
- `previous_review_id` と `previous_shown` は、再レビューの頼みが、エージェントに見せた前のレビューの結果を持つ
  - 頼みを作るたびに、2つを一緒に書く
    - 前のレビューの結果を見せないときは、2つとも NULL にする
  - 報告は、この値を読む（`ReviewReport.previous`）
    - 報告を書くときに前のレビューを探し直すと、その間に増えた報告や答えで、見せたものと違うものを指しうるためである
  - 準備からやり直す実行は、2つを NULL に戻す
  - セッションなしで頼みを作り直した再開は、新しい頼みと一緒に書き換える
  - 2つが揃わない行と、この列を足す前の行は、見せていないものとして読む
  - `previous_review_id` は生の値で、外部キーを付けない
    - 前のレビューの行を消しても、この行を止めないため
- `reads_started` から `reads_unknown` までは、読むだけの起動が、作業のフォルダの外を読んでいないかの確かめを持つ
  - 読む起動を始めるたびに `reads_started` を足し、確かめを受けるたびに `reads_audited` と、数を足す
  - 起動の途中でサーバーが止まると、2つの数が合わなくなる
  - 数は、一時停止と再開をまたいで足していく
  - 足した数は、戻さない
  - 読んだ後の確かめで、読むことを防ぐものではない
  - 作業のフォルダの中だけを読んだと言えるのは、次のすべてを満たすときである
    - 起動を、1回以上始めている
    - 始めた数と、確かめを受けた数が、同じである
    - 道具を呼んで結果を受けた数が、1 以上である
    - 外を読んだ数と、確かめきれなかった数と、知らない形の数が、0 である
  - レビューの結果を GitHub に書く前の関所が読む（[safety.md](../reference/safety.md) の「PR のレビューについて」）
  - 既定値 0 を持たせるのは、行の追加を準備に任せ、起動のたびに数を足すため
- `changes` は、共通の祖先のコミットと、変わったファイルのパスを持つ（`ReviewChanges`）
  - 準備が、手元の複製で決める
  - 取り込み先が既定のブランチでない PR は、決めずに NULL にする
  - エージェントに返す差分を、GitHub に問い合わせずに作るために持つ
  - 後の再レビューが、変わったファイルの一覧を絞るためにも読む
- `diff_read_files` は、道具がエージェントに差分を終わりまで返したファイルを持つ
  - `changes` のファイルだけを、初めて返した順に持つ
  - `changes` のファイルのうち、ここにないものが、読まなかったファイルである
  - 準備からやり直す実行は、2つを NULL と `[]` に戻す
  - 読めない値は、`changes` なら NULL、`diff_read_files` なら空として読む
- `run_id` に一意の索引を、`github_node_id` に索引を置く
  - 外部キーの子の列で、PR ごとの読み出しが、表を総なめにしないため

### pull_request_review_posts

| 列                 | 型      | 意味                                                                                                                                          |
| ------------------ | ------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`               | text    | 主キー。NOT NULL。本文の印にも使う                                                                                                            |
| `review_id`        | text    | 投稿するレビュー。NOT NULL。`pull_request_reviews.id` への外部キー。一意                                                                      |
| `state`            | text    | 投稿の状態。NOT NULL。値は `waiting_pending_review`、`posting`、`posted`、`posted_draft`、`discarded`、`held`、`skipped`、`failed`、`unknown` |
| `reason`           | text    | 状態の理由の区分。NULL なら、理由がない                                                                                                       |
| `attempts`         | integer | GitHub を呼んだ回数。NOT NULL。待った回と、回数の上限に当たった回は、数えない                                                                 |
| `draft`            | integer | 未送信のレビューとして書いたか。NOT NULL。0 か 1                                                                                              |
| `github_review_id` | integer | 書いたレビューの整数の ID。NULL なら、書いていない                                                                                            |
| `github_node_id`   | text    | 書いたレビューの ID（GraphQL のノードの ID）。NULL なら、書いていない                                                                         |
| `review_url`       | text    | 書いたレビューの URL。NULL なら、書いていないか、使える URL ではなかった                                                                      |
| `status_state`     | text    | コミットステータスの結果と予定。「status_state の値」を参照。NULL なら、付けていない                                                          |
| `comments_read`    | integer | 行のコメントの ID を、読み戻して書き終えたか。NOT NULL。0 か 1                                                                                |
| `inline_findings`  | text    | GitHub に渡した行のコメントが、どの指摘のものかの控え。JSON 文字列。NULL なら、控えがない                                                     |
| `head_moved`       | integer | 書く直前に、PR の先頭がレビューしたコミットから動いていたか。0 か 1。NULL なら、分からない                                                    |
| `hide_state`       | text    | 新しいレビューを送った後に、隠した結果。値は `hidden`、`gone`、`failed`。NULL なら、隠していない                                              |
| `hide_attempts`    | integer | 隠せなかった回数。NOT NULL。既定値は 0                                                                                                        |
| `hide_updated_at`  | integer | 隠した結果を最後に書いた時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら、試していない                                                         |
| `updated_at`       | integer | 状態を最後に書いた時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）                                                                              |

- ファクトリーが GitHub に書くレビューの記録を、レビューごとに1行で持つ
  - 何を書くかは、[pull-request-reviews.md](../reference/pull-request-reviews.md) の「GitHub への投稿」にある
  - 状態の動きは、[pipeline.md](../factory/pipeline.md) の「レビューの投稿」にある
- 行を足すのは、GitHub を呼ぶ前である
  - 呼んだ結果は、同じ行に書く
  - 結果を書く前に止まった行は、結果が分からないものにする
- `state` と `reason` の値は、domain が決める（`ReviewPostState`、`ReviewPostReason`）
  - CHECK 制約は付けない（「列と制約の決まり」）
  - 値は、`src/server/domain/review-post.ts` にある
  - 止めた行（`held`）の `reason` が NULL のことがある
    - 画面と CLI は、理由の文を添えずに、「GitHub への投稿を止めました。」だけを出す
    - 知らない理由の値は、読むときに断る
- `review_id` に一意の索引を置く
  - 1つのレビューを、2回書かないため
- `inline_findings` は、GitHub を呼ぶ前に、保存先の `begin` が書く
  - 形は、渡した行のコメントの順に、指摘の位置とパスと行を持つ配列である
  - 行のコメントを渡さない投稿は、NULL にする
  - 試し直すときは、書き換える
  - 書けたときは、保存先の `complete` が、実際に渡した控えに書き直す
    - 本文だけに書き直したレビューは、`[]` にする
  - 結果が分からず、後で印で見つけた投稿は、最初の読み戻しが1件も返さなかったとき、`recordComments` が `[]` に書き直す
    - 読み戻しを書き終える前(`comments_read` が 0)だけである
    - ファクトリーが書いた結果を見た投稿は、書き直さない
  - 読めない値は、控えがないものとして読む
  - 行のコメントを読み戻すときに、コメントと指摘を結ぶために使う
    - 使うのは、位置とパスである
    - 控えがないこと（NULL）と、行のコメントがないこと（`[]`）を、見分けるためにも持つ
- `head_moved` は、GitHub を呼ぶ前に、保存先の `begin` が書く
  - 試し直すときは、書き換える
  - 呼ばずに決めた記録と、列を足す前の記録は、NULL にする
  - 指摘のないレビューを完了にするかの判断が読む（[pipeline.md](../factory/pipeline.md) の「指摘がなかったレビューの完了」）
- `status_state` の値は、次のとおりである
  - `due`: 成功を付ける予定
    - 書いた記録と同じトランザクションで書く
  - `success`: 成功を付けた
  - `pending_due`: 成功を付けたが、保留に書き換える予定
  - `pending`: 保留に書き換えた
  - `pending_failed`: 保留に書き換えられなかった
    - 成功が GitHub に残っている
  - `failed`: 付けられなかった
  - 予定（`due`、`pending_due`）は、付ける前にサーバーが止まっても、次の回に拾うために持つ
  - 画面と API では、`due` を「付けていない」、`pending_due` を「成功」として読む
- `hide_state` の値は、domain が決める（`ReviewHideState`）
  - 隠した結果は、`updated_at` を書き換えない
    - `updated_at` は、レビューを送った時刻として読まれるため
  - 決まりは、[pipeline.md](../factory/pipeline.md) の「前のレビューの本文を隠す」にある

### pull_request_review_comments

| 列               | 型      | 意味                                                                                        |
| ---------------- | ------- | ------------------------------------------------------------------------------------------- |
| `github_node_id` | text    | 主キー。ファクトリーが書いた行のコメントの ID（GraphQL のノードの ID）                      |
| `post_id`        | text    | 書いた投稿。NOT NULL。`pull_request_review_posts.id` への外部キー                           |
| `finding_index`  | integer | このコメントが書いた指摘の、レビュー報告の中での位置。0 から数える。NULL なら、結べていない |

- 書いたレビューの行のコメントを、1件1行で持つ
  - 書くのは、レビューを書いた後に、読み戻したときである
- `finding_index` は、読み戻すときに、結べたコメントだけに書く
  - 結ぶ決まりは、`matchInlineComments`（`src/server/domain/review-post.ts`）にある
  - コメントの本文の印（`findingMarker`）と、パスで決める
    - 印は、投稿の ID と、指摘の位置を持つ
    - 行の番号と、GitHub が返す順は、見ない
  - 次のすべてに当たるコメントだけを、結ぶ
    - 印が、この投稿の ID を持つ
    - 印の位置が、渡した控え（`pull_request_review_posts.inline_findings`）にある
    - コメントのパスが、控えのその位置のパスと同じである
    - 読み戻したコメントのうち、同じ位置を名乗るものが、ほかにない
  - 同じパスと行に指摘が2つあっても、印の位置で見分けて結ぶ
  - 控えを持たない前の投稿のコメントは、結ばない
  - 印に位置がない前の形のコメントは、結ばない
- 修正依頼の受け取りが、この表を読む
  - ファクトリー自身のコメントと、その下の返信を、依頼にしないため
  - 書いたレビューの ID（`pull_request_review_posts.github_node_id`）も、同じ目的で読む
- `post_id` に索引を置く
  - 外部キーの子の列で、完全に消すときの確かめが、表を総なめにしないため

### pull_request_review_replies

| 列                  | 型      | 意味                                                                                                                            |
| ------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `github_node_id`    | text    | 主キー。返信（行のコメント）の ID（GraphQL のノードの ID）                                                                      |
| `pull_request_id`   | text    | 返信がある PR。NOT NULL。`github_pull_requests.github_node_id` への外部キー                                                     |
| `review_comment_id` | text    | 返信があるスレッドの、最初のコメント（ファクトリーが書いた指摘）の ID。NOT NULL                                                 |
| `disposition`       | text    | 扱い。NOT NULL。値は `counted`、`ignored`                                                                                       |
| `reason`            | text    | 数えなかった理由。NULL なら、数えた返信                                                                                         |
| `review_id`         | text    | 数えた返信が始めた実行のレビューの記録。`pull_request_reviews.id` への外部キー。NULL なら、まだ結んでいないか、数えなかった返信 |
| `author_login`      | text    | 書いた人の GitHub のログイン名。数えた返信だけが持つ                                                                            |
| `author_is_viewer`  | integer | 書いたのが、ログインしているユーザーか。NOT NULL。0 か 1                                                                        |
| `body`              | text    | 返信の本文。数えた返信だけが持つ                                                                                                |
| `path`              | text    | 返信があるスレッドのファイルのパス。数えた返信だけが持つ                                                                        |
| `line`              | integer | 返信があるスレッドの行。数えた返信だけが持つ                                                                                    |
| `created_at`        | integer | 返信を書いた時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）                                                                      |
| `seen_at`           | integer | ファクトリーが見た時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）                                                                |

- ファクトリーが書いた指摘への返信を、見たものすべて、1件1行で持つ
  - 書くのは、返信を受けて再レビューを始める回である（[pipeline.md](../factory/pipeline.md) の「再レビュー」）
  - 数えた返信と、数えなかった返信を、同じ表に書く
  - 1つの返信が、2回、再レビューを始めないためである
  - 数えなかった理由を、後から調べるためでもある
- `disposition` と `reason` の値は、domain が決める（`ReplyIgnoreReason`）
  - CHECK 制約は付けない（「列と制約の決まり」）
  - 理由は、次の11個である
    - `minimized`、`email`、`not_user`、`edited_by_other`
    - `no_write_access`、`unverifiable`、`permission_unreadable`
    - `auto_reply`、`empty`、`gone`、`over_limit`
- ラベルの付け直しなど、返信以外のきっかけでレビューが決まったときは、まだ結んでいない、数えた返信の行を消す
  - 消した返信は、見ていない返信に戻り、次に読む回で、もう一度数える
  - 付け直しのレビューは、返信を読まないためである
- 数えた返信だけが、本文と書いた人と場所を持つ
  - 数えなかった返信の本文は、読まないので、持たない
  - 本文は、見えない文字と描画されない HTML を除き、4000文字に切った値である
- `review_id` は、再レビューの準備が、レビューの記録を書くのと同じトランザクションで書く
  - 返信を数えてから準備までは、NULL である
  - 準備は、PR の、まだ結んでいない数えた返信を、すべて結ぶ
  - 失敗した再レビューを試し直す実行の準備は、失敗した実行の記録に結んだ返信も、結び直す
  - きっかけが返信でない準備は、結んでいない返信の行を、結ばずに消す
- `pull_request_id` と `review_id` に索引を置く
  - 外部キーの子の列で、PR ごとの読み出しと、完全に消すときの削除が、表を総なめにしないため

### pull_request_review_thread_resolves

| 列                   | 型      | 意味                                                                                                 |
| -------------------- | ------- | ---------------------------------------------------------------------------------------------------- |
| `review_id`          | text    | 判断した再レビューの記録。NOT NULL。`pull_request_reviews.id` への外部キー。主キーの1つ目            |
| `finding_index`      | integer | 解決する指摘の、前のレビューの報告の中での位置。0 から数える。NOT NULL。主キーの2つ目                |
| `previous_review_id` | text    | 前のレビューの記録の ID。NOT NULL。生の値で、外部キーを付けない                                      |
| `state`              | text    | 解決した結果の状態。NOT NULL。値は `resolved`、`failed`、`skipped`                                   |
| `reason`             | text    | 解決した結果の理由の区分。NULL なら、理由がない                                                      |
| `attempts`           | integer | 解決を試して、断られたか、結果が分からなかった回数。NOT NULL。回数の上限に当たった回は、数えない     |
| `updated_at`         | integer | 解決の結果を最後に書いた時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）。記録だけで、判断には使わない |

- 再レビューが、片づいたと判断した前の指摘のスレッドを、解決した結果を、指摘ごとに1行で持つ
  - 何を、いつ解決するかは、[pull-request-reviews.md](../reference/pull-request-reviews.md) の「前の指摘のスレッドの解決」にある
  - 解決は、`createResolveSettledReviewThreads` が、レビューの投稿の見張りの回の中で行う
- 行を足すのは、解決を試して、結果が出たときである
  - 試す前の行は持たない
  - 解決する対象は、再レビューの報告と、行のコメントの記録（`pull_request_review_comments`）から、毎回の回で決め直す
  - 結果が出た行は、解決した（`resolved`）か、解決しなかった（`skipped`）ときに、終わる
  - 解決できなかった（`failed`）行は、同じ行を書き換えて、試し直す
- `state` と `reason` の値は、`github_posts` の解決と同じ型が決める
  - 型は、`ThreadResolveState` と `ThreadResolveReason` である
  - CHECK 制約は付けない（「列と制約の決まり」）
  - 知らない状態と理由の値は、読むときに、その再レビューの対象だけを外す
  - この表が使う理由は、次のとおりである
    - `already_resolved`、`thread_gone`
    - `rejected`、`rate_limited`、`unknown_outcome`
    - `pull_request_unreadable`
    - `unread_reply`
      - 再レビューが読んでいない返信があって、解決を待つ
      - `failed` に書き、`attempts` には数えない
- 理由が NULL の `resolved` 行だけが、ファクトリーが解決したスレッドである
  - 返信を再レビューのきっかけに数えるかが、この印を読む
    - 読むのは、`ReviewReplyStore.listTargets` の `factoryResolved` である
    - 時刻は、読まない
  - 解決済みだった（`already_resolved`）スレッドは、人が解決したものとして、印を持たない
  - スレッドが開き直されたら、理由を `already_resolved` に書き換えて、印を外す
    - `ReviewReplyStore.forgetFactoryResolved` が書く
    - `state` と `updated_at` は、そのままにする
  - 解決したのが、ファクトリーでも人でも、GitHub では同じアカウントなので、GitHub の `resolvedBy` では見分けない
- `review_id` を主キーの先頭に置くので、外部キーの索引は、別に置かない
- `previous_review_id` は、判断したときの値を持つ
  - 前のレビューの行を消しても、この行を止めないため

### review_handoffs

| 列                        | 型      | 意味                                                                                     |
| ------------------------- | ------- | ---------------------------------------------------------------------------------------- |
| `run_id`                  | text    | 主キー。判断したレビューの実行。`runs.id` への外部キー                                   |
| `outcome`                 | text    | 判断。NOT NULL。渡したときは `handed_off`。渡さなかったときは、その理由                  |
| `finding_count`           | integer | レビュー報告が持っていた指摘の件数。NOT NULL。渡した件数ではない                         |
| `decided_at`              | integer | 判断した時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）。既定値は付けない                 |
| `fix_rereview_outcome`    | text    | 修正の後の再レビューの判断。NULL なら、まだ判断していない。渡していない行は、いつも NULL |
| `fix_rereview_run_id`     | text    | 再レビューの判断の元になった修正の実行。`runs.id` への外部キー。NULL を許す              |
| `fix_rereview_decided_at` | integer | 再レビューを判断した時刻。UTC のミリ秒（`timestamp_ms`）。NULL を許す                    |

- レビューの実行1回の、指摘を依頼に渡す判断を、判断した実行ごとに1行で持つ（[pipeline.md](../factory/pipeline.md) の「指摘を元のタスクに渡す」）
  - 行がない実行はまだ判断していない
  - 「判断を待っている」という印は、持たない
    - 行の有無から、毎回、判断していない実行を数え直すため
    - サーバーを起こし直しても、同じ実行を、二度渡さないため
- `outcome` の値は domain が決める
  - 値は `src/server/domain/review-handoff.ts` の `HandoffOutcome` にある
  - CHECK 制約は付けない（「列と制約の決まり」）
- 渡す書き込みと、この行は、同じトランザクションで書く
  - 同じ実行の判断は主キーが、二度書かせない
- 機能の前のレビューの行はマイグレーションが `before_handoff` で足す
  - マイグレーションは `0072_backfill_review_handoffs` である
  - 報告を持つ実行と、終わっていないレビューの実行が、対象である
    - 終わっていないのは `running` か `paused` の実行である
  - 機能の前のレビューを、あとから渡さないためである
  - 足す文は `INSERT OR IGNORE` で、すでにある行は、書き換えない
- 修正の後の再レビューの判断は渡した行（`handed_off`）の3つの列に書く
  - 列は `fix_rereview_*` である
  - 流れは [pipeline.md](../factory/pipeline.md) の「修正の後の再レビュー」にある
  - 渡した指摘を運んだ修正の実行が push してから、判断を書く
  - 判断の値は `src/server/domain/finding-fix-rereview.ts` の `FixRereviewOutcome` にある
    - 始めたときは `started`、始めなかったときは、その理由である
    - 直しが軽くて再レビューを省き、レビューのタスクを完了にしたときは `nits_fixed` である
    - 省いた再レビューを人が頼むと、`nits_fixed` を `started` に書き換える
      - 書き換えるのは、このときだけである
    - CHECK 制約は付けない（「列と制約の決まり」）
  - 3つの列は判断するまで NULL である
    - 「判断を待っている」という印は持たない
    - 渡した行のうち、判断がなく、修正の実行が push した行から、毎回、数え直すため
  - 始める書き込みとこの判断は同じトランザクションで書く
    - 同じ指摘の再レビューは二度始まらない
  - 修正の実行を完全に消すときはその実行を指す `fix_rereview_run_id` だけを NULL にする
    - 判断は残す
  - 機能の前に渡した行はマイグレーションが `before_fix_rereview` を書く
    - マイグレーションは `0076_backfill_fix_rereview` である
    - 前に直した PR をあとからレビューし直さないためである
- タスクを完全に消すときはその実行の判断の行も消す（消す順は「削除」を参照）

### review_finding_handoffs

| 列                  | 型      | 意味                                                                                      |
| ------------------- | ------- | ----------------------------------------------------------------------------------------- |
| `entry_id`          | text    | 主キー。依頼の中身。`change_request_entries.id` への外部キー                              |
| `review_run_id`     | text    | 指摘が書かれたレビューの実行。`runs.id` への外部キー。NULL なら、その実行を完全に消した後 |
| `finding_index`     | integer | レビュー報告の中での指摘の位置。NOT NULL。0 から数える                                    |
| `reviewed_head_sha` | text    | レビューした PR の先頭のコミット。NOT NULL                                                |
| `label`             | text    | 指摘の印。NOT NULL。値は domain が決める（`FindingLabel`）                                |
| `depth`             | text    | `must` を確かめた深さ（`FindingDepth`）。NULL なら、記録がない                            |
| `path`              | text    | 指摘するファイルのパス。NULL なら、PR 全体への指摘                                        |
| `line`              | integer | 指摘する行。NULL を許す                                                                   |
| `title`             | text    | 指摘の見出し。NOT NULL                                                                    |

- 種別が `review_finding` の中身ごとに、出どころを1行で持つ
  - 中身の本文は `change_request_entries.body` が持つ
  - 見出しなどの写しを持つのはレビューのタスクを完全に消した後も、依頼が読めるようにするため
- 種別が `review_finding` の中身は、必ずこの行を持つ
  - ほかの種別の中身はこの行を持たない
  - 食い違う行は正しくない行として、読み戻すときに弾く
- `(review_run_id, finding_index)` に、一意でない索引を置く
  - 外部キーの子の列の索引である
  - 一意にしないのは失敗した実行の指摘を、次の依頼へ持ち越すため
    - 持ち越した中身は同じ指摘の出どころを、もう1行持つ
  - 同じ指摘を、2つの依頼に並べないのは、渡す書き込みが保つ
    - 判断の行が、主キーで、渡す回を1回にする
    - 同じ先頭の古い指摘は並んでいる間は、新しい指摘に置き換える
  - マイグレーションは `0073_carry_review_findings` である
- `label` に CHECK を付けない（「列と制約の決まり」）
- タスクを完全に消すときはそのタスクの中身の行を、中身より先に消す（消す順は「削除」を参照）
  - 別のタスクの中身が持つ行は消えるレビューの実行を指す列だけを NULL にする
    - 指摘の写しは、依頼に残る

### review_posting

| 列           | 型      | 意味                                                       |
| ------------ | ------- | ---------------------------------------------------------- |
| `id`         | integer | 主キー。常に 1                                             |
| `enabled_at` | integer | 投稿が入った時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`） |

- レビューの投稿が入っている間の、入れた時刻を、1行だけ持つ
  - この時刻より前に終わったレビューは、投稿しない
  - 投稿が切れたことを回が見つけたら、行を消す
  - 次に入れたときの時刻が、新しい境になる

### github_posts

| 列                   | 型      | 意味                                                                                                |
| -------------------- | ------- | --------------------------------------------------------------------------------------------------- |
| `id`                 | text    | 主キー。NOT NULL                                                                                    |
| `change_request_id`  | text    | 返信した依頼。NOT NULL。`change_requests.id` への外部キー                                           |
| `entry_id`           | text    | 返信した依頼の中身。`change_request_entries.id` への外部キー。NULL なら、依頼ごとの知らせ           |
| `state`              | text    | 投稿の状態。NOT NULL。値は `posting`、`posted`、`held`、`failed`、`skipped`                         |
| `reason`             | text    | 状態の理由の区分。NULL なら、理由がない                                                             |
| `attempts`           | integer | GitHub を呼んだ回数。NOT NULL                                                                       |
| `comment_node_id`    | text    | 投稿したコメントの ID（GraphQL のノードの ID）。NULL なら、投稿していない                           |
| `comment_url`        | text    | 投稿したコメントの URL。NULL なら、投稿していないか、使える URL ではなかった                        |
| `updated_at`         | integer | 状態を最後に書いた時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）                                    |
| `resolve_state`      | text    | 返信したスレッドを解決した結果の状態。値は `resolved`、`failed`、`skipped`。NULL なら、試していない |
| `resolve_reason`     | text    | 解決した結果の理由の区分。NULL なら、理由がない                                                     |
| `resolve_attempts`   | integer | 解決を試して、断られたか、結果が分からなかった回数。NOT NULL。既定値 0                              |
| `resolve_updated_at` | integer | 解決の結果を最後に書いた時刻。UTC のミリ秒（`timestamp_ms`）。NULL なら、試していない               |

- ファクトリーが GitHub に投稿する返信を、1件1行で持つ
  - 依頼の中身への返信は、中身ごとに1行になる
  - レビューの本文に書いた指摘への返信も、指摘ごとに1行になる
    - 返信は、PR の会話の1つのコメントにまとめて書く
    - 同じコメントに含めた行は、同じ `comment_node_id` と `comment_url` を持つ
  - 実行が失敗か中止で終わったときの、PR への1つの知らせは、依頼ごとに1行になる
    - この行は `entry_id` が NULL である
  - 何を投稿するかは、[change-requests.md](../reference/change-requests.md) の「GitHub への返信」にある
- `entry_id` に一意の索引を置く
  - 1つの中身は、1回だけ返信するため
  - NULL は重ならない
- 依頼ごとの知らせは、一意の部分索引（`github_posts_notice_unique`）で1行までにする
  - 対象は `change_request_id` で、`entry_id` が NULL の行だけである
- `change_request_id` に索引を置く
  - 外部キーの子の列で、タスクを完全に消すときの確かめと、依頼ごとの読み出しが、表を総なめにしないため
- 投稿は、1回までにする
  - GitHub を呼ぶ前に、`posting` の行を書く（保存先の `beginAll`）
    - 記録がないか、確かに断られた記録を試し直すときだけ、書ける
    - 確かめと書き込みは、1つのトランザクションで行う
  - 呼んだ結果は、同じ行に書く
    - 投稿できたら、`posted` にする
      - 同じトランザクションで、受け取り記録（`github_comments`）に `factory_posted` の行を書く
    - 確かに断られたら、`failed` と理由 `rejected` にする
      - 数回まで、間を空けて試し直す（定数は `src/server/domain/github-reply.ts` にある）
    - GitHub の回数の上限に当たったら、`failed` と理由 `rate_limited` にする
      - 何も書かれていないので、`attempts` を、書く前に増やした分、1つ戻す
      - 回数の上限なしで、間を空けて試し直す
    - 結果が分からなければ、`failed` と理由 `unknown_outcome` にする
      - 試し直さない
  - 結果を書く前に、サーバーが止まった行は、`posting` のまま残る
    - 一定の時間が経つと、`unknown_outcome` に書き換える（保存先の `abandonStale`）
    - `posting` の行は、書き換わる前も、試し直さない
- GitHub を呼ばずに決めた結果は、`posting` を通さずに書く（保存先の `settle`）
  - `held` は、本文を止めたこと
  - `skipped` は、投稿しなかったこと
  - 回数は 0 である
- `state` と `reason` の値は、domain が決める
  - 値は、`src/server/domain/github-reply.ts` にある
    - `ReplyPostState` と `ReplyPostReason` である
  - CHECK 制約は付けない（「列と制約の決まり」）
  - 止めた行（`held`）の `reason` が NULL のことがある
    - 画面と CLI は、理由の文を添えずに、「GitHub への返信を止めました」だけを出す
    - 知らない状態と理由の値は、読むときに断る
- `comment_url` は、GitHub が返した URL のうち、使えるものだけを書く
  - 使えるのは、同じリポジトリの `https://github.com/` の PR を指す URL である
  - 形は `trustedCommentUrl` が決める
  - 画面は、この列があるときだけリンクを出す
- `resolve_state` は、行のコメントになったレビューの指摘（種別 `review_finding`）への返信だけが持つ
  - レビューの本文に書いた指摘は、スレッドがないので、持たない
  - 返信したスレッドを、解決した結果を書く
  - 返信を投稿した（`posted`）行にだけ書く（保存先の `skipResolve`、`completeResolve`、`failResolve`）
  - 値と理由は、domain が決める（`ThreadResolveState`、`ThreadResolveReason`）
    - CHECK 制約は付けない（「列と制約の決まり」）
    - 知らない状態と理由の値は、読むときに断る
  - 解決は、重ねても何も変わらないので、`posting` の行を書かない
    - 結果が分からなくても、確かに断られたときと同じ決まりで、試し直す
  - `resolve_attempts` の既定値 0 を DB に持たせるのは、行のある表に NOT NULL の列を、1つのマイグレーションで足すため
- タスクを完全に消すときは、そのタスクの投稿の記録も消す（消す順は「削除」を参照）

### comment_intake

| 列           | 型      | 意味                                                                   |
| ------------ | ------- | ---------------------------------------------------------------------- |
| `id`         | integer | 主キー。常に 1                                                         |
| `enabled_at` | integer | 受け取りを初めて動かした時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`） |

- 1行だけを持つ
- 受け取りを初めて動かした回に、1度だけ書く
  - 書いた後は変えない
  - この時刻より前に書かれたコメントは、受け取らない
- `factory_settings` には持たない
  - `factory_settings` は、利用者が画面から変える設定を持つ
  - この時刻は、利用者が変える値ではない

### reply_posting

| 列           | 型      | 意味                                                                     |
| ------------ | ------- | ------------------------------------------------------------------------ |
| `id`         | integer | 主キー。常に 1                                                           |
| `enabled_at` | integer | 返信の投稿を初めて動かした時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`） |

- 1行だけを持つ
  - `comment_intake` と同じ作りである
- 返信の投稿を初めて動かした回に、1度だけ書く
  - 書いた後は変えない
  - この時刻より前に終わった実行の返信と、失敗の知らせは、投稿しない
  - さかのぼって投稿しないためである
- `comment_intake` の列にはしない
  - 受け取りと投稿は、別の見張りで、初めて動く時刻が違うため
- `factory_settings` には持たない
  - この時刻は、利用者が変える値ではない

### work_item_status_changes

| 列             | 型      | 意味                                                                      |
| -------------- | ------- | ------------------------------------------------------------------------- |
| `id`           | integer | 主キー。NOT NULL。足した順の通し番号（AUTOINCREMENT）                     |
| `work_item_id` | text    | 状態を移したタスク。NOT NULL。`work_items.id` への外部キー                |
| `from_status`  | text    | 移す前の状態。NOT NULL                                                    |
| `to_status`    | text    | 移した後の状態。NOT NULL                                                  |
| `changed_at`   | integer | 移した時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）                      |
| `run_id`       | text    | 移り変わりに関わる実行。`runs.id` への外部キー。NULL なら実行に関わらない |
| `reason`       | text    | 移した理由。NOT NULL                                                      |
| `actor`        | text    | 移したのが、ファクトリー（`factory`）か人（`human`）か。NOT NULL          |
| `entry`        | text    | 人の判断を送った入口。NULL なら、入口を残さない行か、列を足す前の行       |

- `entry` は、完了にする移り変わりの行だけが持つ
  - 理由が `confirmed` と `no_change_needed` の行である
  - 値は、`input_requests` の `answered_entry` と同じである
- タスクの状態を移すたびに、状態と同じトランザクションで1行足す
  - 足す保存先の操作は、次の7つである
    - `setStatus`
    - `finish`
    - `startRevision`
    - `parkForInput`
    - `startContinuation`
    - `redoGate`
    - `redoMockup`
  - 状態が移らなかったときは、足さない
  - 例外: push を許したときは、一時停止から一時停止への行を、理由 `push_approved` で足す
    - 画面の「承認して進める」と、MCP の `approve_workflow_changes` が当たる
    - 状態は移らないが、承認したことを履歴に残すため
  - 例外: 人が「この要件で進める」を押したときも、一時停止から一時停止への行を、理由 `requirements_approved` で足す
  - 例外: 人が「この設計で進める」を押したときも、一時停止から一時停止への行を、理由 `design_approved` で足す
  - 例外: 人が「要件をやり直す」を押したときも、一時停止から一時停止への行を、理由 `requirements_redone` で足す
  - 例外: 人が「設計をやり直す」を押したときも、一時停止から一時停止への行を、理由 `design_redone` で足す
    - 行の `run_id` は、やり直しで足した、新しい実行である
  - 例外: 人が画面のモックアップの直しを頼んだときも、一時停止から一時停止への行を足す
    - 理由は `mockup_redone` である
    - 行の `run_id` は、止めた同じ実行である
- マイグレーション `0019_pause_interrupted_runs` も、行を足した
  - サーバーが止まって失敗にした実行を一時停止に変えた、失敗から一時停止への移り変わりである
  - 動いているコードで行を足すのは、上の7つの操作だけである
- タスクと実行を一緒に移すときは、実行の変更も同じトランザクションで書く
  - 一時停止、再開、中止、失敗、確認待ちへの移り変わりで、片方だけが移った状態を残さないため
- 修正の実行が動いている間に PR が終わったときは、2つの実行を同じトランザクションで書く
  - `run_id` の実行は、PR を作った実行で、人のコミットの数を書く
  - 修正の実行は、中止にする（移り変わりの記録の `otherRun` で渡す）
  - 履歴の移る前の状態は、進行中か一時停止である
- このマイグレーションより前の移り変わりは、履歴に足さない
  - 既にあるタスクの履歴は、このマイグレーションの後の移り変わりから始まる
  - 前の移り変わりの時刻と理由は、どこにも残っていないため
- `work_items.status` は、今の状態の写しとして残す
- `id` を AUTOINCREMENT の整数にするのは、手で書いた SQL のマイグレーションからも行を足せるようにするため
  - 消した番号を使い直さないので、同じ時刻の行の順も崩れない
- `reason` は、失敗へ移すときは失敗の種類、ほかは domain の `StatusChangeReason` の値である
  - 実装の流れのタスクの PR がマージされたときは、確認待ちからマージ後の CI 待ちへ移す
    - 理由は `pr_merged` である
    - `run_id` は、PR を作った実行である
  - マージ後の CI 待ちから完了へ移すときの理由は、次の5つである
    - `post_merge_ci_passed`（ファクトリー）
    - `post_merge_ci_none`（ファクトリー）
    - `post_merge_unwatched`（ファクトリー）
    - `post_merge_ci_recovered`（ファクトリー）
    - `confirmed`（人）
  - 入力待ちから完了へ移すときは、理由が `no_change_needed` で、`actor` が `human` で、`run_id` は止まった実行である
  - 詳細の画面と `afktory show` は、完了のタスクの最後の行の理由で、変更不要で完了にしたかを決める
  - 同じ最後の行が、「同じ失敗の繰り返し」を、その止まった実行で断ち切る
- 誰が変えたかを別の列にするのは、人の中止とファクトリーの失敗を数え分けやすくするため
- MCP の入口から行った操作も、`actor` は `human` で記録する
  - 呼んだ Claude は、利用者の代わりに操作するため
  - MCP 用の値は足さない
- `work_item_id` と `run_id` に索引を置く
  - 外部キーの子の列で、タスクと実行を完全に消すときの参照の検査が、表を総なめにしないため
- `reason`、`actor`、状態の値は、domain が決める

### run_cleanups

| 列                  | 型      | 意味                                                                      |
| ------------------- | ------- | ------------------------------------------------------------------------- |
| `run_id`            | text    | 主キー。NOT NULL。片付ける実行の ID                                       |
| `repository`        | text    | worktree を作った複製の、リポジトリの正式な表記（`owner/name`）。NOT NULL |
| `branch`            | text    | 実行が使った、作業のブランチ。NOT NULL                                    |
| `remove_run_folder` | integer | 実行のフォルダごと消すか。NOT NULL。0 か 1                                |
| `due_at`            | integer | 片付けてよくなる時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）            |
| `after_cancel`      | integer | 中止のために残しているか。NOT NULL。0 か 1。既定値 0                      |

- 実行の作業のフォルダと、作業ごとの複製を、後で片付ける予定を持つ
  - いつ予定に残すかは、[docs/factory/pipeline.md](../factory/pipeline.md) の「片付け」にある
- 片付けるときは、行を取り出して（消して）から片付ける
  - 取り出しと削除は、1つの文で行う
  - 中止を元に戻す操作は、同じトランザクションで行があるかを確かめて消す
    - 片付けと同じ行を両方とも使わないため
  - 片付けに失敗したら、行を戻す
- タスクの状態と一緒に足すか消すときは、状態と同じトランザクションで書く
- 外部キーを付けない
  - タスクを完全に消して、実行の行が消えた後も残すため
- `after_cancel` が 1 の行の `due_at` は、中止の時刻である
  - 中止から設定の日数（`factory_settings.canceled_work_days`）を過ぎたら片付ける
  - 日数を足した時刻を残さないのは、設定を変えたときに、前に中止した行にも効かせるため
- 同じ実行の予定は1行にまとめる
  - フォルダごと消すかは、どちらかが消すなら消す
  - 時刻は、早いほうにする
  - 中止のために残すのは、どちらも中止の予定のときだけにする

### run_sandboxes

| 列            | 型      | 意味                                                                      |
| ------------- | ------- | ------------------------------------------------------------------------- |
| `run_id`      | text    | 主キー。NOT NULL。作業のフォルダを持つ実行の ID                           |
| `created_at`  | integer | VM を作り始めた時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）             |
| `prepared_at` | integer | 準備のコマンドまで終えた時刻。UTC のミリ秒。NULL は、まだ終えていないこと |
| `shared_by`   | integer | VM の大きさ。Mac の半分を、何台で分けたものか。NOT NULL。既定は1          |

- 実行を閉じ込めるために作った VM を、1台に1行で控える
  - VM の名前は、`run_id` から決まる（`sandboxNameOf`）
- 行は、VM を作る前に足し、VM を消した後に消す
  - サーバーが途中で終わっても、残った VM を次の起動が見つけるため
- `prepared_at` が NULL の VM は、続きの実行が使わず、作り直す
  - 作る途中か、準備の途中で止まった VM を、使える VM と取り違えないため
  - セッションを続ける再開だけは、NULL でも使う
    - セッションは、作り終えた VM の中でしか始まらないためである
- `shared_by` には、作ったときの `parallel_docker_runs` を写す
  - 設定を変えても、もうある VM の大きさは変わらないため
  - 動かしてよい VM の合計を決めるのに使う（[limits.md](../factory/limits.md) の「同時に進める実行」）
- 行がなければ、`sbx` を呼ばない
  - `sbx` を呼ぶと、常駐のプロセスが起きるためである
- 外部キーを付けない
  - タスクを完全に消して実行の行が消えた後も、VM を消し終えるまで残すため
- 見回りの SSOT は、`src/server/application/tend-sandboxes.ts` である

### improvement_proposals

| 列             | 型      | 意味                                                                                                       |
| -------------- | ------- | ---------------------------------------------------------------------------------------------------------- |
| `work_item_id` | text    | 主キー。NOT NULL。再発防止のタスク。`work_items.id` への外部キー                                           |
| `repository`   | text    | 失敗したリポジトリの正式な表記（`owner/name`）。NOT NULL。再発防止のタスクを足した時点の、登録の表記で持つ |
| `failure_kind` | text    | 失敗の種類。NOT NULL                                                                                       |
| `failed_check` | text    | 通らなかった検証の名前。NULL なら、検証で分けない失敗か、名前がなかった失敗                                |
| `created_at`   | integer | 再発防止のタスクを足した時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）                                     |

- ファクトリーが足した再発防止の、元の失敗を、1件1行で持つ
  - 指示の見直しのタスクは、追加元が同じ `improvement` でも、行を持たない
  - 終わっていない再発防止のタスクは、この表に行があるタスクだけを数える（`countUnfinished`）
  - 同じ失敗で、もう一度足してよいかを決めるために使う（[limits.md](../factory/limits.md) の「再発防止の数と間隔」）
  - 書くのは、再発防止を足すユースケースである（[pipeline.md](../factory/pipeline.md) の「再発防止」）
  - タスクと同じトランザクションで足す
- `work_item_id` は、主キーである
  - 主キーの索引が、外部キーの子の列の索引を兼ねる
    - タスクを完全に消すときの確かめが、表を総なめにしない
  - タスクは、1つの失敗だけを持つ
- `failure_kind` の値は、domain が決める
  - 型は、`src/server/domain/improvement-proposal.ts` の `ImprovableFailureKind` である
  - CHECK 制約は付けない（「列と制約の決まり」）
  - 読み戻すときに、`isFailureKind` で確かめる
    - 値が合わなければ、行の ID を付けた例外にする
- `repository` と `failed_check` は、繰り返している失敗の分け方と同じ組を持つ
  - 検証の名前は、失敗の種類が `checks_failed` のときだけ値を持つ
  - 設定のファイルの決まりに合わない名前も、そのまま持つ
    - 同じ失敗で、もう一度足さないために、組を同じ値で比べるため
    - 再発防止のタスクの説明には、合わない名前を書かない
- タスクの削除の印と、状態は、この表に写さない
  - 読むときに、タスクの行と結んで読む
- タスクを完全に消すときは、そのタスクの行も消す（消す順は「削除」を参照）

### reviewed_models

| 列            | 型      | 意味                                                         |
| ------------- | ------- | ------------------------------------------------------------ |
| `model`       | text    | 主キー。NOT NULL。モデルの完全な名前                         |
| `recorded_at` | integer | 名前を記録した時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`） |

- 指示の見直しを、もう知らせたモデルの名前を、1つ1行で持つ
  - 同じ名前で、もう一度知らせないために使う（[pipeline.md](../factory/pipeline.md) の「指示の見直し」）
  - 見直しのタスクと、同じトランザクションで足す
  - 名前が既にあれば、何も書かず、タスクも足さない
- 知らせ済みかの判断に、`run_launches` は使わない
  - タスクを完全に消すと、その行も消えるため
- タスクへの外部キーは持たない
  - 見直しのタスクを完全に消しても、名前を残すため
  - タスクを完全に消すときも、この表の行は消さない
- 表を足した時点で `run_launches` にあった名前は、マイグレーションが入れた
  - マイグレーションは `0137_fill_reviewed_models` である
  - `model` と `used_models` の、すべての名前を入れた
  - 導入の時点であるモデルでは、知らせないためである

### audits

| 列                          | 型      | 意味                                                                          |
| --------------------------- | ------- | ----------------------------------------------------------------------------- |
| `work_item_id`              | text    | 主キー。NOT NULL。監査のタスク。`work_items.id` への外部キー                  |
| `run_id`                    | text    | 見直す PR を作った実行。NOT NULL。外部キーにしない                            |
| `merge_commit_sha`          | text    | 見直すマージのコミット。NOT NULL。足した時点の `runs.merge_commit_sha` を写す |
| `created_at`                | integer | 監査を足した時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）                    |
| `unreadable_proposal_count` | integer | 報告の指摘のうち、提案を読めなかった数。NOT NULL。既定値 0                    |
| `basis`                     | text    | 監査を足した理由。NOT NULL。値は domain が決める。既定値 `sample`             |

- 監査（追加元が `audit` のタスク）が見直す、マージされた PR を、1件1行で持つ
  - 同じ PR をもう一度監査しないことと、1日に抜き取った数を数えるために使う（[limits.md](../factory/limits.md) の「監査の数と間隔」）
  - 書くのは、監査を足す2つのユースケースである（[pipeline.md](../factory/pipeline.md) の「マージした PR の監査」）
  - タスクと同じトランザクションで足す
- `work_item_id` は、主キーである
  - 主キーの索引が、外部キーの子の列の索引を兼ねる
    - タスクを完全に消すときの確かめが、表を総なめにしない
  - タスクは、1つの監査だけを持つ
- `run_id` は、UNIQUE にする
  - 1つの PR の監査は、1つまでにするため
  - 見直す PR を探す問い合わせの索引も兼ねる
- `run_id` は、外部キーにしない
  - 見直す PR を作ったタスクを、先に完全に消しても、監査は残るため
  - 完全に消えた実行を指していても、困らない
    - この列から実行の行を引かず、実行の ID と照らすだけであるため
- `unreadable_proposal_count` は、報告が確定するたびに、書き直す
  - 書き直す流れは、[pipeline.md](../factory/pipeline.md) の「監査の提案」にある
  - 既定値 0 を DB に持たせるのは、行のある表に NOT NULL の列を、1つのマイグレーションで足すため
  - まだ報告がない監査と、読めない指摘がない監査は、0 である
- `basis` の値は、domain が決める
  - 定数は、`src/server/domain/merged-audit.ts` の `AUDIT_BASES` である
  - CHECK を付けず、読み戻すときに infrastructure で弾く
    - 値を知らない行は、行の ID を付けた例外にする
  - 1日に抜き取った数は、`sample` の行の `created_at` だけで数える
    - ほかの理由の行は、数えない
  - 既定値 `sample` を DB に持たせるのは、行のある表に NOT NULL の列を、1つのマイグレーションで足すため
    - 前からある行は、抜き取りの監査である
- タスクの削除の印と、状態は、この表に写さない
  - 読むときに、タスクの行と結んで読む
- タスクを完全に消すときは、そのタスクの行も消す（消す順は「削除」を参照）
- 行が消えた PR は、もう一度、監査の対象になりうる
  - 完全に消えるのは、削除から30日の後で、そのときには、PR が14日の外にある
  - そのため、消した監査の PR を、選び直すことは、実際にはない

### audit_proposals

| 列           | 型      | 意味                                                     |
| ------------ | ------- | -------------------------------------------------------- |
| `number`     | integer | 主キー。AUTOINCREMENT。表示用の通し番号。1 から振る      |
| `title`      | text    | NOT NULL。整えた、1行の題。40字まで                      |
| `stage`      | text    | NOT NULL。案を作った指摘が答えた、防げた段の語           |
| `treatment`  | text    | NOT NULL。扱い。`open` か `dismissed`                    |
| `created_at` | integer | NOT NULL。案を作った時刻。UTC のミリ秒（`timestamp_ms`） |

- 監査の指摘が挙げた、ファクトリーの提案を、1件1行で持つ
  - 同じ直し方を、何回の監査が挙げたかを数えるための台帳である（[pipeline.md](../factory/pipeline.md) の「監査の提案」）
  - 案と数えた記録を書くのは、監査の実行の報告が確定する状態の変更である
  - 扱いを書き換えるのは、案から足したタスクを、完全に消すときだけである
- `number` は、再び使わない
  - AUTOINCREMENT にするため、番号は、行を消しても戻らない
  - 人も、監査のエージェントも、番号で案を指す
- `stage` の値は、domain が決める
  - 型は、`src/server/domain/audit-attribution.ts` の `AuditPreventableStage` である
  - CHECK 制約は付けない（「列と制約の決まり」）
  - 読み戻すときに、`isAuditPreventableStage` で確かめる
- `treatment` の値は、domain が決める
  - 型は、`src/server/domain/audit-proposal-standing.ts` の `AuditProposalTreatment` である
  - CHECK 制約は付けない（「列と制約の決まり」）
  - 読み戻すときに、`isAuditProposalTreatment` で確かめる
  - 案を作るときは `open` を書く
    - 案からタスクを足しても、`open` のままである
    - タスクを足したかは、`audit_proposal_work_items` で見分ける
  - `dismissed` は、次のどちらかの案が持つ
    - 前の版で、人が見送った
    - 人がやめたタスクを、完全に消した（「削除」を参照）
- 外部キーを持たない
  - 案は、タスクから独立して残す
  - 監査のタスクを完全に消しても、案は消さない
- 題の鍵が同じ案は、1つだけにする
  - 鍵は、題を NFKC に畳み、小文字にしたものである
    - 鍵は、比べるときに計算し、列には持たない
    - 保存する題は、整えた原文のままである
  - 新しい題の鍵が、すでにある案の鍵と同じなら、案を作らず、その案に目撃を寄せる
    - 扱いは問わない
    - 寄せても、扱いは変えない
    - 鍵の同じ案が複数あれば、番号の小さい案に寄せる
  - 題に UNIQUE 制約は付けない
    - 鍵は SQL で計算できないので、制約にできないため

### audit_proposal_sightings

| 列                | 型      | 意味                                                                |
| ----------------- | ------- | ------------------------------------------------------------------- |
| `work_item_id`    | text    | NOT NULL。監査のタスク。`work_items.id` への外部キー。主キーの1つ目 |
| `finding_index`   | integer | NOT NULL。報告の指摘の、並びの中の位置。0 から。主キーの2つ目       |
| `proposal_number` | integer | NOT NULL。指摘が当たった案。`audit_proposals.number` への外部キー   |
| `severity`        | text    | NOT NULL。指摘の重さ。`critical`、`moderate`、`minor`               |
| `fix_target`      | text    | NOT NULL。指摘が答えた、直す所の語                                  |
| `aspect`          | text    | 気づけた観点の ID。NULL なら、記録がない                            |
| `created_at`      | integer | NOT NULL。報告が確定した時刻。UTC のミリ秒（`timestamp_ms`）        |

- 監査の報告の指摘1件が、提案に当たった記録を、1件1行で持つ
  - 同じ監査の、同じ指摘は、1行である（主キーが保つ）
  - 案が `なし` の指摘と、読めなかった指摘は、行を持たない
- 回数は、案ごとの `work_item_id` の数である
  - 同じ監査の中の2件は、1回と数える
- 書き直す流れは、[pipeline.md](../factory/pipeline.md) の「監査の提案」にある
  - 状態の変更と、同じトランザクションで書く
- `work_item_id` の索引は、主キーの先頭が兼ねる
  - タスクを完全に消すときの確かめが、表を総なめにしない
- `proposal_number` に、索引を置く
  - 案ごとの数え方と、外部キーの確かめが、表を総なめにしないため
- `severity` と `fix_target` の値は、domain が決める
  - 型は、`AuditSeverity` と `AuditFixTarget` である
    - `src/server/domain/audit-attribution.ts` にある
  - CHECK 制約は付けない（「列と制約の決まり」）
  - 読み戻すときに、`isAuditSeverity` と `isAuditFixTarget` で確かめる
- `aspect` の値も、domain が決める（`ReviewAspect`）
  - 読み戻すときに、`isReviewAspect` で確かめる
  - 観点を頼む前の監査と、どれにも当たらない指摘は、NULL である
- タスクの削除の印と、状態は、この表に写さない
  - 読むときに、タスクの行と結んで読む
  - 削除の印のある監査の行も、読む
- タスクを完全に消すときは、そのタスクの行を消す（消す順は「削除」を参照）
  - 案（`audit_proposals`）は、消さない
  - 提案から足して完了したタスクを消すときも、直す前に始めた作業の行を消す

### audit_proposal_work_items

| 列                | 型      | 意味                                                                         |
| ----------------- | ------- | ---------------------------------------------------------------------------- |
| `work_item_id`    | text    | 主キー。NOT NULL。案から足したタスク。`work_items.id` への外部キー           |
| `proposal_number` | integer | NOT NULL。元にした案。`audit_proposals.number` への外部キー                  |
| `created_at`      | integer | NOT NULL。足した時刻。UTC のミリ秒（`timestamp_ms`）。タスクの登録日時と同じ |

- 案から足したタスクと、元にした案の結びを、1件1行で持つ
  - 結びを書くのは、ファクトリーが案からタスクを足す処理だけである
    - 書く所は、`sqlite-audit-proposal-link-store.ts` の `addWorkItem` である
  - タスクと結びは、1つのトランザクションで書く
    - ない番号は、外部キーが断り、タスクも残らない
- `work_item_id` は、主キーである
  - 主キーの索引が、外部キーの子の列の索引を兼ねる
    - タスクを完全に消すときの確かめが、表を総なめにしない
  - タスクは、1つの案だけに結ぶ
- タスクを完全に消すときは、結果を案の側へ写してから、そのタスクの行を消す（「削除」を参照）
  - 案（`audit_proposals`）は、消さない
- `proposal_number` に、索引を置く
  - 案ごとに、結んだタスクを探す問い合わせと、外部キーの確かめが、表を総なめにしないため
- 1つの案に、結んだタスクは何件でもある
  - 案の状態は、いちばん新しく結んだタスクから決める
    - 新しさは、`created_at` で決め、同じなら、番号の大きいタスクを選ぶ
    - 中止か削除のタスクも読む
      - 人がやめた案を、見分けるため
  - 削除の印と状態は、この表に写さない
    - 読むときに、タスクの行と結んで読む
  - 読むときは、タスクの完了の時刻（`work_items.finished_at`）も、あわせて読む
    - 完了の後に、案が何回挙がったかを数えるためである（[pipeline.md](../factory/pipeline.md) の「監査の提案」）
    - この表には、写さない
- 外部キーは、案から、この表へ向けない
  - 案（`audit_proposals`）は、タスクから独立して残す
  - この表の行が消えても、案は消さない
- タスクを完全に消すときは、そのタスクの行を消す（消す順は「削除」を参照）
  - 案は、消さない

### factory_settings

| 列                               | 型      | 意味                                                                                       |
| -------------------------------- | ------- | ------------------------------------------------------------------------------------------ |
| `id`                             | integer | 主キー。常に 1                                                                             |
| `auto_run`                       | integer | 自動で次のタスクを始めるか。NOT NULL。0 か 1                                               |
| `time_limit_minutes`             | integer | 1回の実行に使える時間の上限（分）。NOT NULL                                                |
| `budget_usd`                     | real    | 1回の実行に使える金額の上限（米ドル）。NOT NULL                                            |
| `usage_threshold_percent`        | integer | 5時間の枠の使用率がこの値に達したら、新しい実行を始めない。NOT NULL                        |
| `weekly_usage_threshold_percent` | integer | 週の枠の使用率がこの値に達したら、新しい実行を始めない。NOT NULL。既定値 90                |
| `review_backlog_limit`           | integer | PR の確認待ちのタスクがこの数に達したら、新しい実行を始めない。NOT NULL                    |
| `parallel_runs`                  | integer | 同時に進める実行の数。NOT NULL。1、2、3。既定値 1                                          |
| `parallel_writes`                | integer | 同じリポジトリで同時に PR を書く実行の数。NOT NULL。1、2。既定値 1                         |
| `parallel_docker_runs`           | integer | 同時に VM を使う実行の数。NOT NULL。1、2。既定値 1                                         |
| `canceled_work_days`             | integer | 中止した作業のフォルダを残す日数。NOT NULL。1、3、7、14、30。既定値 30                     |
| `keep_awake`                     | integer | 実行と点検の間と、待つ間に、Mac のスリープを防ぐか。NOT NULL。0 か 1。既定値 1             |
| `issue_label_prefix`             | text    | Issue のラベルの接頭辞。NOT NULL。既定値 `afk`                                             |
| `issue_intake`                   | integer | Issue からタスクを足すか。NOT NULL。0 か 1。既定値 0                                       |
| `pull_request_review`            | integer | PR をレビューのタスクとして足すか。NOT NULL。0 か 1。既定値 0                              |
| `pull_request_review_posting`    | integer | レビューの結果を GitHub に書くか。NOT NULL。0 か 1。既定値 0                               |
| `review_draft`                   | text    | レビューの投稿方法。NOT NULL。`all`、`others`、`none`。既定値 `others`                     |
| `review_finding_fix`             | integer | ファクトリーが作った PR のレビューの指摘を、元のタスクに渡すか。NOT NULL。0 か 1。既定値 1 |
| `pre_pr_review`                  | integer | PR を作る前に、自分の変更をレビューして記録するか。NOT NULL。0 か 1。既定値 0              |
| `merged_audit`                   | integer | マージした PR を、監査の調査のタスクとして足すか。NOT NULL。0 か 1。既定値 0               |
| `mcp_document_approval`          | integer | 要件と設計の承認を、MCP の入口に任せるか。NOT NULL。0 か 1。既定値 1                       |
| `mcp_result_answers`             | integer | 結果の確認と回答を、MCP の入口に任せるか。NOT NULL。0 か 1。既定値 1                       |
| `mcp_work_requests`              | integer | 作業の依頼を、MCP の入口に任せるか。NOT NULL。0 か 1。既定値 1                             |
| `mcp_github_writes`              | integer | GitHub への書き込みを、MCP の入口に任せるか。NOT NULL。0 か 1。既定値 1                    |
| `mcp_workflow_approval`          | integer | ワークフローの変更の承認を、MCP の入口に任せるか。NOT NULL。0 か 1。既定値 0               |
| `auto_update`                    | integer | 新しいリリースを、自動で更新するか。NOT NULL。0 か 1。既定値 0                             |
| `auto_update_interval_hours`     | integer | 自動の更新の間に空ける時間。NOT NULL。0、1、3、6、12、24。0は空けない。既定値 3            |
| `audit_item_product_id`          | text    | タスクの行き先のプロダクトの ID。NULL なら、作らない                                       |
| `audit_item_repository`          | text    | 行き先のリポジトリの `owner/name`。NULL かは、上の列と同じ                                 |
| `agent_model`                    | text    | 基本のモデルの別名。NULL なら渡さない。値は下にある                                        |
| `agent_effort`                   | text    | 基本の effort。NULL なら渡さない。値は下にある                                             |
| `review_effort`                  | text    | レビューの起動の effort。NULL なら `agent_effort` と同じ                                   |
| `plan_model`                     | text    | 要件と設計の起動のモデル。NULL なら `agent_model` と同じ                                   |
| `review_model`                   | text    | レビューの起動のモデル。NULL なら `agent_model` と同じ                                     |
| `text_model`                     | text    | PR の本文と回答の起動のモデル。NULL なら `agent_model` と同じ                              |
| `readiness_model`                | text    | 進め方の判断の起動のモデル。NULL なら `agent_model` と同じ                                 |
| `limit_overrides`                | text    | 工程ごとと、回数と件数の上限のうち、既定と違う値の JSON。NULL なら、すべて既定             |
| `commit_signature`               | text    | コミットの署名。複数行になりうる。NOT NULL。既定値は下にある                               |

- ファクトリー全体で1行だけを持つ
- 行がないときは、既定値として扱う
  - 既定値と値の範囲は、domain の `factory-settings.ts` にある
  - 行は、最初に設定を変えたときに足す
- 次の列には、既定値を付ける
  - `keep_awake`
  - `weekly_usage_threshold_percent`
  - `parallel_runs`
  - `parallel_writes`
  - `parallel_docker_runs`
  - `canceled_work_days`
  - `issue_label_prefix`
  - `issue_intake`
  - `pull_request_review`
  - `pull_request_review_posting`
  - `review_draft`
  - `review_finding_fix`
  - `pre_pr_review`
  - `merged_audit`
  - `mcp_document_approval`
  - `mcp_result_answers`
  - `mcp_work_requests`
  - `mcp_github_writes`
  - `mcp_workflow_approval`
  - `auto_update`
  - `auto_update_interval_hours`
  - `commit_signature`
  - 理由は、行のある表に NOT NULL の列を、1つのマイグレーションで足すため
- 読み戻した値が範囲を外れているときは、例外にする
  - `limit_overrides` は、例外にしない（下の決まり）
- 設定を変えた記録は、`setting_changes` に残す
- 行き先の2列は、NULL を許す文字列である
  - 2つで1つの設定（`auditItemDestination`）を表す
    - 2つとも NULL なら、行き先がない
    - 片方だけが NULL の行は、読み戻すときに、行き先がないものとして読む
      - 手で書き換えた1つの値のために、設定を読む操作のすべてを、止めないため
  - 既定値は NULL なので、DB の既定値は付けない
  - 外部キーにしない
    - プロダクトを完全に消した後と、リポジトリを外した後も、値は残る
    - 値が残っても、使う場面で、行き先がないものとして扱う
    - 設定を、勝手に書き換えない
    - プロダクトを元に戻せば、また使える
  - 書く前に、生きているプロダクトの、作業するリポジトリかを確かめる
    - 拡張リポジトリは、作業するリポジトリではないので、断る
  - 履歴には、`{"productId": …, "productName": …, "repository": …}` の JSON を、1つの項目として書く
    - `key` は `auditItemDestination` である
    - 値が変わらなかったときは、足さない
    - 値には、書く時点のプロダクトの名前（`productName`）を添える
      - 同じリポジトリを複数のプロダクトが登録できるので、読み分けるため
      - 設定の値には、名前を入れない
      - プロダクトが見つからなければ、名前は添えない
      - 名前を添える前に書いた行は、名前がなくても、そのまま読む
  - 行き先の決まりと理由は、[pipeline.md](../factory/pipeline.md) の「監査の提案」にある
  - 指示の見直しのタスクも、この行き先に足す
    - 決まりは、[pipeline.md](../factory/pipeline.md) の「指示の見直し」にある
- `limit_overrides` は、設定の項目名と数の組の JSON である
  - 既定と違う項目だけを持つ
    - 既定を変えた版に上げたとき、変えていない項目が、新しい既定に従うようにするため
  - 知らない項目は、無視する
    - 前の版に戻して設定を保存すると、その版が知らない項目は消える
      - 保存のたびに、列の全体を書き直すため
      - 消えたことは、履歴に残らない
  - 正の数でない値は、その項目だけ既定として読む
  - 範囲は確かめない
    - 後で範囲を変えても、保存した値がそのまま効くようにするため
  - 履歴には、JSON の全体でなく、変えた項目ごとに1行を書く
  - 項目と既定は、domain の `stage-limits.ts` と `count-limits.ts` にある
  - 書き方と読み方は、domain の `limit-overrides.ts` にある
- `commit_signature` は、整えた後の値を持つ
  - 新しい行には、domain の `COMMIT_TRAILER` を書く
  - DB の既定値は、製品の前の名前の行（domain の `UNRECORDED_COMMIT_TRAILER`）である
    - この列を足す前からあった行だけが、この値を持つ
  - 整え方と、保存を断る決まりは、`src/server/domain/commit-signature.ts` にある
    - 保存の前に確かめ、読み戻すときも確かめる
  - 履歴にも、整えた後の値を書く
  - 実行を足すときに、`runs.commit_signature` に写す
    - 変えた値は、その後に足した実行から使う
- モデルの5列と effort の2列は、NULL を許す文字列である
  - NULL は、渡さないことを表す
    - 上書きの列では、基本の列と同じにすることを表す
  - 既定値は NULL なので、DB の既定値は付けない
  - 値は、domain が決める
    - モデルは、`AGENT_MODEL_ALIASES` の別名である
    - どの列も、`CODEX_MODELS` の名前も持てる（`src/server/domain/codex-model.ts`）
    - effort は、`AGENT_EFFORTS` の値である
    - 置き場は、`src/server/domain/agent-model.ts` である
    - CHECK は付けず、読み戻すときに domain で確かめる
  - 上書きのモデルの列は、`agent_model` が NULL のときは、NULL でなければならない
    - 理由は、[agent.md](../factory/agent.md) の「起動のモデルと effort」にある
    - 保存の前に domain で確かめ、読み戻すときも確かめる
    - `review_effort` には、この決まりがない
  - `text_model` は、NULL でなければ、`agent_model` と同じ CLI のモデルに限る
    - 基本のセッションを続けるためで、確かめ方は、上の決まりと同じである
  - 起動の目的ごとの使い分けは、domain の `launchChoiceOf` が決める
  - 履歴には、NULL を、値がないこととして書く
- 別名を一覧（`AGENT_MODEL_ALIASES`）から外すときは、先にマイグレーションで、その別名の列の値を NULL にする
  - 対象は、`factory_settings` のモデルの5列である
  - 一覧の外の値を持つ行は、設定を読むときに例外になる
    - 例外のままでは、サーバーが設定を読めない
  - `agent_model` を NULL にするときは、上書きのモデルの列も NULL にする
    - 上書きの列だけが残ると、これも読めない
  - `run_launches` の列は、NULL にしなくてよい
    - 型を文字列にして、一覧の変更に影響されないようにしている
    - 一覧にない頼んだ別名は、食い違いを判断しない（`modelMismatchOf`）

### setting_changes

| 列             | 型      | 意味                                                                                                                     |
| -------------- | ------- | ------------------------------------------------------------------------------------------------------------------------ |
| `id`           | integer | 主キー。NOT NULL。足した順の通し番号（AUTOINCREMENT）                                                                    |
| `scope`        | text    | 変えたものの範囲。NOT NULL。`factory`（ファクトリー全体の設定）、`product`（プロダクト）、`repository`（リポジトリの行） |
| `target_id`    | text    | 変えたものの ID。NULL なら、ファクトリー全体の設定                                                                       |
| `target_label` | text    | 変えた時点の、プロダクトの名前か `owner/name`。NULL なら、ファクトリー全体の設定                                         |
| `key`          | text    | 変えた設定の項目名か、操作の名前。NOT NULL                                                                               |
| `before`       | text    | 変える前の値の JSON 文字列。NULL なら、値がなかった                                                                      |
| `after`        | text    | 変えた後の値の JSON 文字列。NULL なら、値がなくなった                                                                    |
| `changed_at`   | integer | 変えた時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`）                                                                     |
| `actor`        | text    | 変えたのが、ファクトリー（`factory`）か人（`human`）か。NOT NULL                                                         |
| `entry`        | text    | 変えた入口。NOT NULL。`api`（画面と CLI）、`mcp`（MCP の入口）、`factory`（ファクトリー自身）                            |

- 設定を書くたびに、書いたのと同じトランザクションで、変わった項目ごとに1行足す
  - 値が変わらなかった項目は、足さない
  - 足すだけで、書き換えも消しもしない
  - 足すのは、設定とプロダクトの保存先である
    - 足す関数は、`recordSettingChange` である
  - 読む関数は、`createSqliteSettingChangeRepository` である
  - 2つの関数は、`sqlite-setting-change-repository.ts` にある
- 外部キーを付けない
  - プロダクトとリポジトリの行を完全に消した後も、履歴を残すため
  - タスクを完全に消すときも、この表には触れない
- `target_label` は、変えた時点の名前を持つ
  - 行が後で消えても、何を変えたかを読めるようにするため
- `scope` が `factory` の行は、`key` が設定の項目名である
  - 項目は、`factory_settings` のすべての列に当たる
    - `limit_overrides` だけは、列でなく、中の項目ごとに1行である
  - `before` と `after` は、真偽、数、文字の JSON である
    - 提案のタスクの行き先（`auditItemDestination`）だけは、文字2つの組の JSON である
- `scope` が `product` と `repository` の行は、範囲や振る舞いを変える操作だけを書く
  - `key` は、下の表の値である
  - 値は domain が決める（`src/server/domain/setting-change.ts`）
  - 読み戻すときは、`key` を確かめない

| `scope`      | `key`              | `before`             | `after`          | 足す場面                                                 |
| ------------ | ------------------ | -------------------- | ---------------- | -------------------------------------------------------- |
| `product`    | `added`            | NULL                 | 名前             | プロダクトを追加した                                     |
| `product`    | `name`             | 前の名前             | 新しい名前       | 名前を変えた                                             |
| `product`    | `deleted`          | NULL                 | NULL             | 削除の印を付けた                                         |
| `product`    | `restored`         | NULL                 | NULL             | 削除の印を外した                                         |
| `product`    | `purged`           | NULL                 | NULL             | 保持期間を過ぎて、完全に消した。ファクトリー自身が書く   |
| `product`    | `extension`        | 結んでいたもの       | 結んだもの       | 拡張リポジトリを、結ぶか、結び直すか、外すか、改名に追う |
| `product`    | `issueLabelPrefix` | 前の接頭辞           | 新しい接頭辞     | プロダクトのラベルの接頭辞を変えた                       |
| `product`    | `timeLimitMinutes` | 前の上書き           | 新しい上書き     | プロダクトの、1回の実行の時間の上限を変えた              |
| `product`    | `budgetUsd`        | 前の上書き           | 新しい上書き     | プロダクトの、1回の実行の金額の上限を変えた              |
| `repository` | `registered`       | NULL                 | 属するプロダクト | リポジトリを登録した。元に戻すも含む                     |
| `repository` | `removed`          | 属していたプロダクト | NULL             | リポジトリを外した                                       |
| `repository` | `scheduledCheck`   | 前の設定             | 新しい設定       | 点検の設定を、決めたか、変えたか、消した                 |

- 値の形は、次のとおりである
  - 拡張リポジトリは、`{"fullName": …, "githubId": …}` である
  - 属するプロダクトは、`{"productId": …, "productName": …}` である
  - 提案のタスクの行き先は、`{"productId": …, "productName": …, "repository": …}` である
  - 点検の設定は、点検の名前と決めた値を、文字で持つ組である
    - 承認したコマンドと、gh のログインを渡すかも持つ
    - 形は、`src/server/domain/scheduled-check.ts` の `scheduledCheckHistoryValue` が作る
    - プロダクトの削除で無効にした行と、リポジトリやプロダクトと一緒に消した行も書く
  - `issueLabelPrefix` の NULL は、ファクトリー全体の接頭辞に合わせることである
  - `timeLimitMinutes` と `budgetUsd` の NULL は、全体の設定に従うことである
- この表が、何を書くかの SSOT である
  - 書くのは、上の表の操作と、`factory_settings` の変更である
  - 書かないものは、次のとおりである
    - 値が変わらなかった書き込み
    - 確かめが、GitHub の ID と名前を書き戻し、重なった行を消す書き込み
      - 同じリポジトリのままで、範囲は変わらないため
      - タスクの `repository` の書き換えも、同じである
      - 重なった行の、点検の設定が消えたことは書く
    - 確かめた結果（`check_result` と `checked_at`）
    - 登録と外す操作が、タスクの `repository` に名前を残す書き込み
    - マイグレーションによる書き換え
- `entry` は、入口を渡す側が決める
  - `api` と `mcp` は、組み立てが、保存先かユースケースを作るときに渡す
  - `factory` は、ファクトリー自身の書き込み（完全な消去、拡張リポジトリの改名への追従、重なった行の片付け）の呼び出し側が渡す
  - `api` は、画面と CLI を分けない
    - 2つは同じ API を通り、サーバーからは見分けられないため
    - エージェントが API を直接呼んだ場合も含む
- `actor` は、`entry` から決まる
  - `factory` だけが `factory` で、`api` と `mcp` は `human` である
  - `human` は、人の操作として数える印で、人が操作した証明ではない
  - MCP の入口の操作も、人として記録し、MCP 用の値は足さない
    - 状態の履歴と同じである
  - 読み戻したときに、決まる値と違う行は、読めない行にする
- `scope`、`actor`、`entry` に CHECK を付けない（「列と制約の決まり」）
  - 読み戻すときに、infrastructure で弾く
- `before` と `after` は、読み戻すときに zod で形を確かめる
- 読み戻せない列を持つ行は、読めない行として返す
  - 持つのは、行の ID と、読めなかった列の名前だけである
  - 1行のために、一覧の全体を読めなくしないため
  - 黙って飛ばさない
- `changed_at` に索引を置く
  - 期間で絞って、新しい順に、件数を区切って読むため
- 並びは、変えた時刻の新しい順にする
  - 同じ時刻なら、足した順の新しい方を先にする

### last_update_start

| 列    | 型      | 意味                                               |
| ----- | ------- | -------------------------------------------------- |
| `id`  | integer | 主キー。常に 1                                     |
| `tag` | text    | 最後に更新を始めた版のタグ。NOT NULL。例 `v0.22.0` |

- 1行だけを持つ
- 更新を始める前に書く
  - 次に書くときは、上書きする
- 自動の更新が、同じ版を繰り返さないために読む
  - 更新の記録（`update.json`）は、読めないことがあるため、頼らない
- `factory_settings` には持たない
  - 利用者が画面から変える設定ではないため

### away_periods

| 列                   | 型      | 意味                                                                                  |
| -------------------- | ------- | ------------------------------------------------------------------------------------- |
| `id`                 | text    | 主キー。離席の ID（UUID v7）                                                          |
| `started_at`         | integer | NOT NULL。離席を始めた時刻。UTC のミリ秒（`timestamp_ms`）                            |
| `start_tag`          | text    | 始めたときのサーバーの版のタグ。版が分からなければ NULL                               |
| `start_commit`       | text    | 始めたときのサーバーの版のコミット。版が分からなければ NULL                           |
| `first_change_id`    | integer | NOT NULL。始めたときの、`work_item_status_changes` の最大の ID。履歴がなければ 0      |
| `auto_run_change_id` | integer | 離席が自動進行を入れたときの、`setting_changes` の行の ID。入れていなければ NULL      |
| `turns_at_start`     | text    | NOT NULL。始めたときに人の番だったタスクの ID の JSON 配列                            |
| `costs_at_start`     | text    | NOT NULL。始めたときに終わっていなかった実行の、ID と `cost_usd` の JSON オブジェクト |
| `ended_at`           | integer | 終えた時刻。UTC のミリ秒。NULL なら、離席が続いている                                 |
| `last_change_id`     | integer | 終えたときの、`work_item_status_changes` の最大の ID。終えるまでは NULL               |
| `end_tag`            | text    | 終えたときのサーバーの版のタグ。終えるまでと、版が分からなければ NULL                 |
| `end_commit`         | text    | 終えたときのサーバーの版のコミット。終えるまでと、版が分からなければ NULL             |
| `turns`              | text    | 終えたときに人の番だったタスクと時刻の JSON 配列。要約の並び。終えるまでは NULL       |
| `work_ms`            | integer | 離席の期間の、ファクトリーの作業の時間（ミリ秒）。終えるまでは NULL                   |
| `cost_usd`           | real    | 離席の期間の費用（米ドル）。終えるまでは NULL                                         |
| `limited_ms`         | integer | 離席の期間に、利用の上限で実行が止まっていた時間（ミリ秒）。終えるまでは NULL         |
| `scheduled_checks`   | text    | 離席の間に終わった点検の、結果ごとの件数の JSON 配列。なければ NULL                   |

- 離席1回につき1行である
  - 始めるときに足し、終えるときに終わりの列（`ended_at` から `scheduled_checks` まで）を書く
  - 離席の決まりと、要約の中身は、[away.md](../factory/away.md) にある
- 開いた行（`ended_at` が NULL）は、たかだか1つである
  - 部分一意索引 `away_periods_open_unique` が守る
  - 索引は、式 `(1)` に、`ended_at` が NULL の行だけを掛ける
  - 列に掛けないのは、NULL どうしが一意の検査で別の値になるためである
- 開始と終了は、自動進行の入切と同じ IMMEDIATE のトランザクションで書く
  - 書くのは、`sqlite-away-period-repository.ts` である
  - 設定の書き換えは、`updateFactorySettingsIn` を、同じトランザクションで呼ぶ
  - `auto_run_change_id` は、その関数が返した、自動進行の履歴の行の ID である
- `scheduled_checks` の例は、`[{"outcome":"passed","count":2}]` である
  - `outcome` の語は、`scheduled_check_results` と同じである
  - 離席を終えるときに数える
    - 結果の行は、残す件数を超えると消えるので、後から数え直せないため
  - 次の離席では、NULL である
    - 続いている離席
    - 1件も流れなかった離席
    - 前のタスクを待った回（`previous_open`）だけだった離席
    - 終えるときに、結果を読めなかった離席
    - この列を足す前に終えた離席
  - NULL でない離席は、要約を開き直せる
- タスクと実行の ID は、JSON で持つ
  - 外部キーにしない
  - タスクを完全に消すときも、この表には触れない
- 履歴は、`work_item_status_changes` の ID の範囲で読む
  - 範囲は、`first_change_id` より後で、`last_change_id` まで
  - `changed_at` に索引がないためである
- JSON の列は、読み戻すときに zod で形を確かめる
  - 始めの列（`turns_at_start` と `costs_at_start`）が読めない行は、空の値で読み、行の ID と列の名前をログに残す
    - 続いている離席を、始めの列のために、終えられなくしないため
  - 終わりの列（`turns` など）が読めない終えた行は、見つけなかったことにして、ログに残す
  - `scheduled_checks` だけが読めない行は、0件として読み、行の ID と列の名前をログに残す
    - お知らせの1行のために、要約の全体を失わないため
- `ended_at` に索引を置く
  - 最後に終えた離席を、終えた時刻の新しい順で引くため

### counters

| 列           | 型      | 意味                                 |
| ------------ | ------- | ------------------------------------ |
| `name`       | text    | 主キー。NOT NULL。何の値かを表す名前 |
| `last_value` | integer | 最後に振った値。NOT NULL             |

- 名前ごとに、最後に振った値を1行で持つ
- 今ある名前は `work_item_number` だけで、タスクの `number` に使う
- 行の最大 + 1 では振らない
  - 一番大きい値の行を完全に消した後に、同じ値を再び振ってしまうため

### internal_error_counts

| 列             | 型      | 意味                                                                     |
| -------------- | ------- | ------------------------------------------------------------------------ |
| `bucket_start` | integer | NOT NULL。1時間の区切りの始まり。UTC のミリ秒（`timestamp_ms`）。主キー1 |
| `source`       | text    | NOT NULL。エラーが起きた場所の固定名。主キー2                            |
| `kind`         | text    | NOT NULL。エラーの種類。主キー3                                          |
| `count`        | integer | NOT NULL。その区切りで起きた回数                                         |

- 内部エラーの件数を、1時間ごと、場所ごと、種類ごとに1行で持つ
  - 同じ組が起きるたびに、`count` に足す
  - 1件ずつの行にしないのは、大量に起きたときに、行を増やさないためである
- 区切りは、UTC の正時から始まる
  - 日本時間の日の始まりも正時なので、1つの行が、2つの日にまたがらない
- 場所の名前は、`src/server/domain/internal-error.ts` の一覧が決める
  - 実行の ID、パス、リポジトリの名前は、入れない
  - どのログの口がどの場所かは、`src/server/main.ts` の結線が決める
- 種類は、次のどれかである
  - 例外の名前と code（原因の例外も、3つまで並べる）
  - 値で返る失敗の固定名（`gh_network`、`git_network`、`npm_timeout` など）
  - `unknown`: 投げられた値が、例外でないか、名前を読めない
  - `other`: まとめた残り
- 例外の文は、SQLite の制約の例外でも、残さない
- 1時間の1つの場所につき、別々に数える種類は、5つまでにする
  - 値は `INTERNAL_ERROR_KIND_LIMIT` である
  - 超えた種類と、形の合わない種類は、`other` に足す
    - 行の数に上限を持たせながら、回数を失わないため
- 場所と種類に、CHECK 制約は付けない（「列と制約の決まり」）
  - 一覧にない場所と、形の合わない種類は、`other` として読む
- 期間は、主キーの先頭の列（`bucket_start`）の範囲で引く
- 何を数えるかは、「内部エラーの記録」にある
- 古い行を消す時期は、「削除」にある

### failure_recording

| 列        | 型      | 意味                                                           |
| --------- | ------- | -------------------------------------------------------------- |
| `subject` | text    | 主キー。NOT NULL。記録の種類                                   |
| `since`   | integer | NOT NULL。記録が揃い始めた時刻。UTC のミリ秒（`timestamp_ms`） |

- 失敗の記録が、いつから揃っているかを、記録の種類ごとに1行で持つ
  - 記録のない期間を、0件と取り違えないため
- 種類は、次の2つである
  - `internal_errors`: `internal_error_counts` の記録
  - `server_starts`: `server_starts` の記録
- 行は、サーバーの起動のときに、なければ足す
  - `server_starts` の行は、最初の起動の行と同じトランザクションで足す
  - 残せなくても、起動は続け、次の起動でまた試す
- 古い記録を消したときは、`since` を、消した境まで進める

### server_starts

| 列           | 型      | 意味                                                                       |
| ------------ | ------- | -------------------------------------------------------------------------- |
| `id`         | integer | 主キー。足した順の番号                                                     |
| `started_at` | integer | NOT NULL。待ち受けを始めた時刻。UTC のミリ秒（`timestamp_ms`）             |
| `pid`        | integer | NOT NULL。サーバーの pid                                                   |
| `reason`     | text    | NOT NULL。起動の理由。`update`、`manual`、`unexpected`、`unknown` のどれか |
| `ended_at`   | integer | 終わりの合図を受けた時刻。UTC のミリ秒。終わりの記録がなければ NULL        |
| `ended_by`   | text    | 受けた合図の名前（`SIGTERM` など）。終わりの記録がなければ NULL            |

- サーバーの起動1回につき、1行である
- `reason` の決め方と、行を足す時は、「サーバーの起動の記録」にある
- いちばん新しい行は、`id` で決める
  - `started_at` で決めると、時計が戻ったときに、直前の起動を取り違えるため
- `reason` と `ended_by` に、CHECK 制約は付けない（「列と制約の決まり」）
  - 知らない `ended_by` は、終わり方が分からないものとして読む
- 古い行を消す時期は、「削除」にある

### internal_error_surges

| 列           | 型      | 意味                                                       |
| ------------ | ------- | ---------------------------------------------------------- |
| `id`         | integer | 主キー。足した順の番号                                     |
| `started_at` | integer | NOT NULL。急増と決めた時刻。UTC のミリ秒（`timestamp_ms`） |
| `threshold`  | integer | NOT NULL。始まりの境の件数                                 |
| `ended_at`   | integer | 収まったと決めた時刻。UTC のミリ秒。続いていれば NULL      |

- 内部エラーの急増1つにつき、1行である
- 続いている行（`ended_at` が NULL）は、たかだか1つである
  - 部分一意索引 `internal_error_surges_open_unique` が守る
- `threshold` を持つのは、終わりを、始まったときの境で決めるためである
  - 境の元になるふだんの平均は、後で変わる
- 終わった行も残す
  - ふだんの平均から、急増の間の件数を除くためである
- 場所も、種類も、例外の文も持たない
- 始まりと終わりの決め方は、[limits.md](../factory/limits.md) の「人の出番になるもの」にある
- 古い行を消す時期は、「削除」にある

### saved_filters

| 列           | 型      | 意味                                 |
| ------------ | ------- | ------------------------------------ |
| `id`         | text    | 主キー。NOT NULL                     |
| `name`       | text    | NOT NULL。一意。利用者が付けた名前   |
| `filter`     | text    | NOT NULL。絞る条件の並びの JSON      |
| `created_at` | integer | NOT NULL。保存した時刻。UTC のミリ秒 |

- 名前を付けて保存した、タスクを絞る条件ごとに1行を持つ
  - 画面のブラウザではなく DB に持つ
    - Mac とデバイスで、同じものを使うためである
- 消したら、行を消す
- `filter` の形は、API が受ける形と同じである
  - 決まりは、次の `workFilter` にある
    - `src/server/presentation/schemas/work-filter.ts`
  - 読み戻したときに形が合わない行は、一覧から外して、ログに書く

## 列と制約の決まり

- 種別と状態の列に CHECK 制約を付けない
  - 値を足すたびに、SQLite のテーブルの作り直しが起きるのを避けるため
  - 不正な値は、読み戻すときに infrastructure で弾く
  - これは、DB に書き込むのがサーバーのプロセスだけであることに頼っている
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

### pre_pr_reviews

| 列                   | 型      | 意味                                                                                            |
| -------------------- | ------- | ----------------------------------------------------------------------------------------------- |
| `run_id`             | text    | NOT NULL。レビューした実行。`runs.id` への外部キー。主キーの1つ目                               |
| `head_sha`           | text    | NOT NULL。レビューした、検証済みのコミット。主キーの2つ目                                       |
| `outcome`            | text    | NOT NULL。結果。`reviewed`（レビューした）、`failed`（終えられなかった）、`skipped`（見送った） |
| `reason`             | text    | 失敗か見送りの理由。`reviewed` の行は NULL                                                      |
| `report`             | text    | レビュー報告の JSON 文字列。`reviewed` の行だけが持つ。ほかは NULL                              |
| `cost_usd`           | real    | NOT NULL。このレビューが使った金額（米ドル）。見送った行は 0                                    |
| `active_ms`          | integer | NOT NULL。このレビューが使った時間（ミリ秒）。見送った行は 0                                    |
| `outside_read_count` | integer | NOT NULL。作業のフォルダの外を読んだ数。数えなかった行は 0                                      |
| `forced_reason`      | text    | 設定が切れていたのに、対象にした理由。値は domain が決める。設定が理由なら NULL                 |
| `last_child`         | integer | 分けたサブタスクのうち、最後にレビューに着いたサブタスクなら 1。ほかの実行は NULL               |
| `created_at`         | integer | NOT NULL。記録した時刻。UTC のミリ秒                                                            |

- PR 前のレビュー（[pipeline.md](../factory/pipeline.md) の「PR 前のレビュー」）の記録を持つ
  - 記録するだけで、ファクトリーの動きは変えない
- 主キーは `(run_id, head_sha)` である
  - 実行ごとに、検証済みのコミットごとに1行を持つ
  - 同じコミットの記録は、足さない
    - 一時停止の後に再開した実行が、同じコミットを、もう一度レビューしないため
  - 実行がコミットを直した後は、新しいコミットの行を足す
    - 前のコミットの行は、残す
  - 先頭の `run_id` が外部キーの子の列を兼ねる
    - 実行ごとの読み出しと、完全に消すときの確かめが、表を総なめにしないため
- `forced_reason` は、設定が切れていたのに行った理由を残す
  - `caution` は、注意が必要な変更を含んだことである（[pipeline.md](../factory/pipeline.md) の「注意が必要な変更」）
  - `size` は、大きい変更だったことである（[pipeline.md](../factory/pipeline.md) の「大きい変更」）
  - `requirements` は、人が承認した要件の、受け入れ条件があったことである
  - いくつかに当たるときは、この並びの先のものにする
  - 設定は、あとから変えられるので、実行や設定の今の値からは、決められない
  - 設定が入っていたときは、ほかの理由に当たっても NULL である
  - 見送りと失敗の行も、対象にしたなら理由を持つ
  - 値の定数は、`src/server/domain/pre-pr-review.ts` の `PRE_PR_REVIEW_FORCED_REASONS` である
    - CHECK を付けず、読み戻すときに infrastructure で弾く
    - 値を知らない行は、`failed` で、`reason` が `unreadable_record` の記録として読む
  - 前の列（`forced_by_risk`）は、3つのマイグレーションで、この列に替えた
    - `0104_add_pre_pr_review_forced_reason`
    - `0105_backfill_pre_pr_review_forced_reason`
    - `0106_drop_pre_pr_review_forced_by_risk`
- `outcome` と `reason` の値は、domain が決める
  - 値の定数は、`src/server/domain/pre-pr-review.ts` である
  - CHECK を付けず、読み戻すときに infrastructure で弾く（「列と制約の決まり」）
- `report` の形は、domain の `ReviewReport` である
  - 読み戻すときに、厳密な形で確かめる（`parseStoredReviewReport`）
  - 読み戻せない行は、`failed` で、`reason` が `unreadable_record` の記録として読む
    - ほかの記録と一覧を、読めなくしないため
  - 知らない `outcome` と、結果に合わない `reason` の行も、同じに読む
    - 読み戻しは、例外を投げない
    - 行ごとに、ログに1回だけ書く
- `cost_usd` と `active_ms` は、このレビューだけの分である
  - 役割のセッション（`run_sessions` の `pre_review`）の値から、前の記録の合計を引いた分である
  - 同じ役割の値は、始め直しても足し続けるので、差を取る
  - 記録のない、中断した入口が使った分は、次の記録に入る
  - 実行の合計（`runs.cost_usd` と `runs.active_ms`）には、すでに含まれる
- `outside_read_count` は、読む道具の呼び出しの確かめが数えた、作業のフォルダの外を読んだ数である
  - 渡したパッチのファイルは、数えない（[agent.md](../factory/agent.md) の「PR 前のレビュー」）
  - 画面と API には、出さない
- 画面と CLI が、実行ごとに、記録した順（`created_at`、同じ時刻なら足した順）に読む

### pre_pr_review_readers

| 列             | 型      | 意味                                                                 |
| -------------- | ------- | -------------------------------------------------------------------- |
| `run_id`       | text    | NOT NULL。レビューした実行。`runs.id` への外部キー。主キーの1つ目    |
| `head_sha`     | text    | NOT NULL。レビューする、検証済みのコミット。主キーの2つ目            |
| `reader_index` | integer | NOT NULL。起こす順。0 は、いつもの読み手。主キーの3つ目              |
| `aspects`      | text    | NOT NULL。見させる観点の ID。空白で区切る                            |
| `outcome`      | text    | 結果。`finished`、`failed`、`not_started`。まだ終えていなければ NULL |
| `reason`       | text    | 終えられなかった理由。`failed` の行だけが持つ                        |
| `report`       | text    | まとめる前の報告の JSON 文字列。`finished` の行だけが持つ            |
| `cost_usd`     | real    | NOT NULL。この読み手が使った金額（米ドル）。終えていない行は 0       |
| `active_ms`    | integer | NOT NULL。この読み手が使った時間（ミリ秒）。終えていない行は 0       |
| `created_at`   | integer | NOT NULL。割り振りを決めた時刻。UTC のミリ秒                         |

- PR 前のレビューの読み手（[pipeline.md](../factory/pipeline.md) の「読み手とまとめ役」）を持つ
  - 読み手が1人のレビューも、1行を持つ
  - 見送ったレビューは、行を持たない
    - 例外は、1人目の途中で止まり、再開で見送ったレビューである
- 1人目を起こす前に、割り振りの行をすべて足し、終えるたびに結果を書く
  - 一時停止の後に再開した実行が、同じ割り振りで、残りから続けるため
- 主キーは `(run_id, head_sha, reader_index)` である
  - 先頭の `run_id` が外部キーの子の列を兼ねる
- `outcome`、`reason`、`report` の読み戻し方は、`pre_pr_reviews` と同じである

### pre_pr_review_coordinations

| 列          | 型      | 意味                                                              |
| ----------- | ------- | ----------------------------------------------------------------- |
| `run_id`    | text    | NOT NULL。レビューした実行。`runs.id` への外部キー。主キーの1つ目 |
| `head_sha`  | text    | NOT NULL。レビューした、検証済みのコミット。主キーの2つ目         |
| `outcome`   | text    | NOT NULL。結果。`finished`、`failed`、`not_started`               |
| `reason`    | text    | 終えられなかった理由。`failed` の行だけが持つ                     |
| `dropped`   | text    | 落とした指摘の JSON 文字列。`finished` の行だけが持つ             |
| `merged`    | text    | 1つにまとめた指摘の組の JSON 文字列。`finished` の行だけが持つ    |
| `cost_usd`  | real    | NOT NULL。まとめ役が使った金額（米ドル）                          |
| `active_ms` | integer | NOT NULL。まとめ役が使った時間（ミリ秒）                          |

- PR 前のレビューのまとめ役（[pipeline.md](../factory/pipeline.md) の「読み手とまとめ役」）の結果を持つ
  - 起こす必要がなかったレビューは、行を持たない
- 主キーは `(run_id, head_sha)` である
  - 先頭の `run_id` が外部キーの子の列を兼ねる
- `dropped` は、指摘と、落とした理由と、起きないことを示すコードの場所を持つ
  - 形は、domain の `DroppedFinding` である
- `merged` は、残した指摘と、同じことを言うとして除いた指摘を持つ
  - 形は、domain の `MergedFindings` である
- 読み戻せない行は、`failed` で、`reason` が `unreadable_record` の記録として読む

### pre_pr_review_fixes

| 列               | 型      | 意味                                                                            |
| ---------------- | ------- | ------------------------------------------------------------------------------- |
| `run_id`         | text    | NOT NULL。直した実行。`runs.id` への外部キー。主キーの1つ目                     |
| `head_sha`       | text    | NOT NULL。レビューした、検証済みのコミット。主キーの2つ目                       |
| `state`          | text    | NOT NULL。状態。`started`（直しの途中）、`finished`（終えた）                   |
| `outcome`        | text    | 結果。`fixed`（コミットを残した）、`not_fixed`（残さなかった）。途中の行は NULL |
| `reason`         | text    | コミットを残さなかった理由。`fixed` の行と、直さないと決めただけの行は NULL     |
| `fixed_head_sha` | text    | コミットを残した行だけが持つ、検証を通った新しい先頭のコミット                  |
| `findings`       | text    | 指摘ごとの扱いの JSON 文字列。報告の指摘と同じ並び。途中の行は NULL             |
| `cost_usd`       | real    | NOT NULL。直しが使った金額（米ドル）。途中の行と、直しを始めなかった行は 0      |
| `active_ms`      | integer | NOT NULL。直しが使った時間（ミリ秒）。途中の行と、直しを始めなかった行は 0      |
| `created_at`     | integer | NOT NULL。直しを始めた時刻。UTC のミリ秒                                        |

- PR 前のレビューの指摘の直し（[pipeline.md](../factory/pipeline.md) の「PR 前のレビューの指摘の直し」）の記録を持つ
- 主キーは `(run_id, head_sha)` である
  - 実行ごとに、レビューしたコミットごとに1行を持つ
  - 同じコミットの記録は、足さない
    - 一時停止の後に再開した実行が、同じ指摘を、もう一度直さないため
  - 先頭の `run_id` が外部キーの子の列を兼ねる
    - 実行ごとの読み出しと、完全に消すときの確かめが、表を総なめにしないため
  - `pre_pr_reviews` の同じコミットの行が、指摘の報告を持つ
    - 2つの表の間に、外部キーは付けない
    - 直しの行は、レビューの行があるときだけ足す
- 行は、2回書く
  - エージェントを起こす前に、`state` が `started` の行を足す
    - 直しを始めなかったとき（実行の残りが足りない）は、足さず、終えた行を書く
  - 終えたら、同じ行を、`finished` に書き換える
    - 始めた時刻（`created_at`）は、書き換えても変えない
  - 何も直さずに止まった途中の行は、次の入口が消す（`dropStartedFix`）
    - 終えた行は、消さない
- `state`、`outcome`、`reason` の値は、domain が決める
  - 値の定数は、`src/server/domain/pre-pr-review-fix.ts` である
  - CHECK を付けず、読み戻すときに infrastructure で弾く（「列と制約の決まり」）
- `findings` の形は、domain の `PrePrFindingDecision` の並びである
  - 1件は、`status` と、あれば `reply` を持つ
  - `status` は、`fixed`、`declined`、`answered`、`unconfirmed`、`unfixed` である
  - `reply` は、エージェントが書いた理由で、`unfixed` は持たない
  - 読み戻せない行は、`not_fixed` で、`reason` が `unreadable_record`、`findings` が空の記録として読む
    - ほかの記録と一覧を、読めなくしないため
    - 読み戻しは、例外を投げない
    - 行ごとに、ログに1回だけ書く
- `cost_usd` と `active_ms` は、直す段だけの分である
  - 実行の合計（`runs.cost_usd` と `runs.active_ms`）の、直す前後の差である
  - 実行の合計には、すでに含まれる
- 画面と CLI が、実行ごとに読む
  - 終えた行だけを、レビューの記録に添える
  - 途中の行は、出さない

### pre_pr_later_resolutions

| 列           | 型      | 意味                                                             |
| ------------ | ------- | ---------------------------------------------------------------- |
| `run_id`     | text    | NOT NULL。PR を作った実行。`runs.id` への外部キー。主キーの1つ目 |
| `head_sha`   | text    | NOT NULL。レビューした、検証済みのコミット。主キーの2つ目        |
| `finding`    | integer | NOT NULL。報告の指摘の番号。1 から数える。主キーの3つ目          |
| `commit_sha` | text    | NOT NULL。解いたコミットの完全な SHA                             |
| `created_at` | integer | NOT NULL。確かめた時刻。UTC のミリ秒                             |

- PR を作った後の修正で解けたと確かめた、PR 前のレビューの指摘を持つ
  - 使い方は、[pipeline.md](../factory/pipeline.md) の「後の修正で解けた指摘」にある
- `run_id` は、確かめた修正の実行ではなく、PR を作った実行である
  - 同じ PR のどの修正の実行からも、同じ行を引くため
- 主キーは `(run_id, head_sha, finding)` である
  - 同じ指摘をもう一度確かめたら、行を置き換える
  - 先頭の `run_id` が外部キーの子の列を兼ねる
    - 実行ごとの読み出しと、完全に消すときの確かめが、表を総なめにしないため
  - `pre_pr_review_fixes` の同じ組の行が、指摘ごとの扱いを持つ
    - 2つの表の間に、外部キーは付けない
- 指摘の印と、確かめた深さは持たない
  - 番号で、`pre_pr_reviews` の報告の指摘を引く
- 解いたコミットが PR から消えても、行は消さない
  - 今の PR にあるかは、読むたびに確かめる

### run_mutation_tests

| 列             | 型      | 意味                                                                                      |
| -------------- | ------- | ----------------------------------------------------------------------------------------- |
| `run_id`       | text    | NOT NULL。コマンドを流したか、流さないと決めた実行。`runs.id` への外部キー。主キーの1つ目 |
| `head_sha`     | text    | NOT NULL。検証済みの先頭のコミット。主キーの2つ目                                         |
| `state`        | text    | NOT NULL。状態。`started`（途中）、`finished`（終えた）                                   |
| `outcome`      | text    | 結果。`reported`（報告を読めた）、`no_result`（結果がない）。途中の行は NULL              |
| `reason`       | text    | 結果がない理由。`no_result` の行だけが持つ                                                |
| `mutant_count` | integer | 変えた行に重なる変異の数。状態によらず数える。`reported` の行だけが持つ                   |
| `handed_count` | integer | PR 前のレビューに渡した、生き残った変異の数。`reported` の行だけが持つ                    |
| `created_at`   | integer | NOT NULL。始めた時刻。UTC のミリ秒                                                        |

- ミューテーションテスト（[pipeline.md](../factory/pipeline.md) の「ミューテーションテスト」）の記録を持つ
- 主キーは `(run_id, head_sha)` である
  - 先頭の `run_id` が外部キーの子の列を兼ねる
    - 実行ごとの読み出しと、完全に消すときの確かめが、表を総なめにしないため
  - 同じ実行が同じコミットで流し直したときは、行を置き換える
- コマンドを流す前に、`state` が `started` の行を書く
  - 流さないと決めたときは、途中の行を書かず、終えた行を書く
    - PR 前のレビューの対象でないか、見送った実行も、理由が `review_not_run` の行を書く
  - 途中で止まった行は、次の入口が、作業のフォルダを戻してから消す
- 設定に `mutation` がない実行は、行を持たない
- `state`、`outcome`、`reason` の値は、domain が決める
  - 値の定数は、`src/server/domain/mutation-test.ts` である
  - CHECK を付けず、読み戻すときに infrastructure で弾く（「列と制約の決まり」）
  - 読み戻せない行は、`no_result` で、`reason` が `unreadable_record` の記録として読む
    - ほかの記録と、PR を作る流れを、止めないため
- コマンドの出力と、変異の中身は、残さない
- PR の本文の、ファクトリーの記録の1行は、この表から書く
  - 修正の実行は、PR を作った実行の、いちばん新しい行を読む

### run_recordings

| 列              | 型      | 意味                                                                                   |
| --------------- | ------- | -------------------------------------------------------------------------------------- |
| `run_id`        | text    | 主キー。録画のコマンドを流したか、流せなかった実行。`runs.id` への外部キー             |
| `head_sha`      | text    | NOT NULL。録ったか、録ろうとした、検証済みの先頭のコミット                             |
| `state`         | text    | NOT NULL。状態。`started`（途中）、`finished`（終えた）                                |
| `outcome`       | text    | 結果。`recorded`（録れた）、`not_recorded`（録れなかった）。途中の行は NULL            |
| `reason`        | text    | 録れなかった理由。`not_recorded` の行だけが持つ                                        |
| `needs_restore` | integer | NOT NULL。コマンドの後に作業のフォルダを戻せず、まだ片づけていないか。0 か 1。既定値 0 |
| `created_at`    | integer | NOT NULL。始めた時刻。UTC のミリ秒                                                     |

- 操作の録画（[pipeline.md](../factory/pipeline.md) の「操作の録画」）の記録を持つ
- 実行ごとに1行である
  - 別のコミットで録り直したときは、行を置き換える
- コマンドを流す前に、`state` が `started` の行を書く
  - 流せないと決めたときは、途中の行を書かず、終えた行を書く
  - 途中で止まった行は、次の入口が、作業のフォルダを戻してから消す
- `needs_restore` が 1 の行は、再開した実行が、検証の前にフォルダを戻してから 0 にする
  - 録った結果は決まっているので、行は消さない
- 録画の対象でない実行は、行を持たない
  - 前の流れが録った後に対象でなくなったときは、行を消す
- `state`、`outcome`、`reason` の値は、domain が決める
  - 値の定数は、`src/server/domain/recording.ts` である
  - CHECK を付けず、読み戻すときに infrastructure で弾く（「列と制約の決まり」）
  - 読み戻せない行は、`not_recorded` で、`reason` が `unreadable_record` の記録として読む
    - PR を作る流れを、止めないため
- 録画と台本の中身と、コマンドの出力は、残さない

### run_screenshots

| 列                | 型      | 意味                                                                                                 |
| ----------------- | ------- | ---------------------------------------------------------------------------------------------------- |
| `run_id`          | text    | 主キー。撮影のコマンドを流したか、流せなかった実行。`runs.id` への外部キー                           |
| `head_sha`        | text    | NOT NULL。撮ったか、撮ろうとした、検証済みの先頭のコミット                                           |
| `state`           | text    | NOT NULL。状態。`started`（途中）、`finished`（終えた）                                              |
| `outcome`         | text    | 結果。`captured`（すべて撮れた）、`partial`（一部）、`not_captured`（撮れなかった）。途中の行は NULL |
| `reason`          | text    | すべては撮れなかった理由。`partial` と `not_captured` の行だけが持つ                                 |
| `mockup_run_id`   | text    | NOT NULL。並べて見る見本を持つ、設計を書いた実行。外部キーは付けない                                 |
| `mockup_approved` | integer | NOT NULL。撮ったときに、人がその設計を承認していたか。0 か 1                                         |
| `screens`         | text    | 画面の名前と、幅ごとの画像の有無の JSON 配列。`captured` と `partial` の行だけが持つ                 |
| `needs_restore`   | integer | NOT NULL。コマンドの後に作業のフォルダを戻せず、まだ片づけていないか。0 か 1。既定値 0               |
| `created_at`      | integer | NOT NULL。始めた時刻。UTC のミリ秒                                                                   |

- 画面の撮影（[pipeline.md](../factory/pipeline.md) の「画面の撮影」）の記録を持つ
- 録画の記録（`run_recordings`）とは、表を分ける
  - 「録画を残す」が切でも撮るので、行の有無も、途中の状態も、別々に動くため
- 行を書く時期と、`needs_restore` の扱いは、`run_recordings` と同じである
- 先頭のコミットが替わったときは、検証の直後に、前のコミットの行を消す
- 撮影の対象でない実行は、行を持たない
  - 前の流れが撮った後に対象でなくなったときは、行を消す
- `mockup_run_id` は、設計で分けたサブタスクでは、親のタスクの実行を指す
  - 外部キーを付けると、残ったサブタスクの行のために、親のタスクを完全に消せなくなる
  - 指す実行が消えていれば、見本はもう残っていない
- `screens` の要素は、`{ "name": "設定", "wide": true, "narrow": false }` の形である
  - 並びは、画像の番号の順である
  - 名前は、エージェントが書いた、信頼しない文である
- `state`、`outcome`、`reason` の値は、domain が決める
  - 値の定数は、`src/server/domain/screenshots.ts` である
  - CHECK を付けず、読み戻すときに infrastructure で弾く（「列と制約の決まり」）
  - 読み戻せない行は、`not_captured` で、`reason` が `unreadable_record` の記録として読む
- 画像と台本の中身と、コマンドの出力は、残さない

### pr_claim_checks

| 列              | 型      | 意味                                                                |
| --------------- | ------- | ------------------------------------------------------------------- |
| `run_id`        | text    | 主キー。本文を書いた実行。`runs.id` への外部キー                    |
| `outcome`       | text    | NOT NULL。結果。`complete`、`commands_only`、`judge_only`、`failed` |
| `reason`        | text    | 確かめを一部か全部しなかった理由。`complete` の行は NULL            |
| `command_count` | integer | NOT NULL。本文で見つけて、確かめの対象にしたコマンドの数            |
| `claims`        | text    | NOT NULL。記録と合わない主張の JSON 文字列。`failed` の行は `[]`    |
| `created_at`    | integer | NOT NULL。保存した時刻。UTC のミリ秒                                |

- PR の本文に書いたコマンドと主張を、記録と照らした結果を持つ（[pipeline.md](../factory/pipeline.md) の「本文の主張の確認」）
  - 記録するだけで、ファクトリーの動きは変えない
- 実行ごとに1行である
  - 再開した実行は、同じ行を置き換える
  - 本文を PR に書かなかった実行は、行を消す
  - 修正の実行は、本文を PR に書いた後に、行を保存する
    - 書く前に失敗した実行の結果を、次の修正の実行が引き継がないため
- コマンドを1つも書いていない本文も、`command_count` が 0 の行を持つ
  - 修正の実行が、前の実行の結果を引き継ぐとき、さらに前の結果を取り違えないため
- 本文が空の実行は、`outcome` が `commands_only` で、`reason` が `empty_body` の行を持つ
  - 記録には、何も書かない
- `outcome` は、2つの確かめのどれを行ったかを表す
  - `complete` は、どちらも行った
  - `commands_only` は、コマンドの確かめだけを行った
    - `reason` は、判定をしなかった理由である
  - `judge_only` は、主張の判定だけを行った
    - `reason` は、コマンドの確かめをしなかった理由である
  - `failed` は、どちらも行わなかった
    - `reason` は、その理由である
- `outcome` と `reason` の値は、domain が決める
  - `outcome` の値は、`src/server/domain/pr-claim-check.ts` の `ClaimCheck` の型である
  - `reason` の値の定数は、同じファイルの `CLAIM_CHECK_FAILURE_REASONS` である
  - CHECK を付けず、読み戻すときに infrastructure で弾く（「列と制約の決まり」）
  - `reused_pull_request` は、行に残さない
    - 記録の文にだけ使う
- `claims` の形は、domain の `Claim` の並びである
  - 読み戻すときに、厳密な形で確かめる
  - 読み戻せない行は、`failed` で、`reason` が `unreadable_record` の結果として読む
    - 知らない `outcome` の行も、同じに読む
    - 結果を読めなくして、PR を作る流れを止めないため
    - 行ごとに、ログに1回だけ書く
- 主張の数は、`claims` の長さで数える
  - 手（`source`）と判定（`verdict`）の別も、`claims` の中にある
  - 手ごとの数は、JSON を読んで数える
  - 判定が挙げた主張（`source` が `judge`）だけが、理由（`reason`）を持つ
    - エージェントが書いた文を、見えない文字を除き、1行にした値である

## 削除

- タスクは論理削除にする
  - 消すときは、`deleted_at` に時刻を入れる
  - 戻すときは、`deleted_at` を NULL に戻す
  - 画面の「元に戻す」で戻せるようにするため
- 一覧、1件の取得、タスクの値の更新は、`deleted_at` が NULL の行だけを対象にする
- 消しても、`updated_at` と `position` は変えない
  - `updated_at` は、タスク自身の値の変更だけで変えるため
  - `position` は、戻したときに、付いていた行の直後に出すため（「並び順」を参照）
- 次の並び順は、消した行も含めた最大値から作る
  - 消した行の並び順を新しい行が使うと、戻したときに同じ並び順が2つできるため
- 削除から保持期間（`src/server/domain/retention.ts` の `RETENTION_MS`）を過ぎた行は、サーバーが完全に消す
  - サーバーの起動時に1回、その後 `PURGE_INTERVAL_MS`（`src/server/main.ts`）ごとに消す
  - ちょうど保持期間の行も消す
  - サブタスクに分けた親は、終わっていないサブタスクがある間は消さない
    - サブタスクの実行が、親の要件と設計を読むため
    - 同じ回で消えるサブタスクは、数えない
    - 失敗のサブタスクは、やり直せるので数える
    - 中止のサブタスクは、数えない
      - 数えると、中止のサブタスクを消すまで、親を消せないため
  - 消すときは、先にそのタスクの次の行を、この順に消す
    - 提案から足したタスクの結び（`audit_proposal_work_items`）
      - 提案にいちばん新しく結んだタスクなら、先に、結果を提案の側へ写す
        - 人がやめたタスクなら、提案の扱いを `dismissed` にする
        - 完了したタスクなら、直す前に始めた作業の記録（`audit_proposal_sightings`）を消す
      - 写さないと、済んだ提案が、次の監査の後に、もう一度タスクになるため
      - 見直した作業の始まりを、実行から読むので、実行より先に扱う
    - 説明の要点（`work_item_overviews`）
    - 付けた画像（`work_item_images`）
    - 取り込めなかった画像の枚数（`work_item_image_failures`）
    - 入力待ちの止まり（`input_requests`）
    - 分割のサブタスク（`work_item_split_children`）のうち、消すタスクがサブタスクか親のもの
    - 分割の記録（`work_item_splits`）
    - 点検が見つけた問題（`scheduled_check_problems`）
      - 人が見送ったタスクの行は、消さずに `work_item_id` を NULL にする
        - タスクを消した後も、同じ問題を足さないため
      - 見送ったかは、状態の履歴から決めるので、履歴より先に扱う
    - 点検の結果（`scheduled_check_results`）の、タスクへの結び
      - 行は消さずに、`work_item_id` を NULL にする
    - 状態の履歴（`work_item_status_changes`）
    - 返信の投稿の記録（`github_posts`）
    - レビューの指摘の出どころ（`review_finding_handoffs`）のうち、消す中身に結んだもの
    - 修正依頼の中身（`change_request_entries`）
    - CI の失敗（`ci_repairs`）
    - 修正依頼（`change_requests`）
    - 受け取り記録（`github_comments`）
    - レビューの行のコメントの記録（`pull_request_review_comments`）
    - レビューの投稿の記録（`pull_request_review_posts`）
    - 返信の記録（`pull_request_review_replies`）のうち、消すレビューの実行ごとの記録に結んだもの
    - スレッドの解決の記録（`pull_request_review_thread_resolves`）のうち、消すレビューの実行ごとの記録に結んだもの
    - 指摘を渡す判断（`review_handoffs`）
    - レビューの実行ごとの記録（`pull_request_reviews`）
    - 主のセッションのほかに持つセッション（`run_sessions`）
    - エージェントの起動の記録（`run_launches`）
    - モデルを呼んだ記録（`run_api_calls`）
    - 後の修正で解けた PR 前の指摘の記録（`pre_pr_later_resolutions`）
    - PR 前のレビューの指摘を直した記録（`pre_pr_review_fixes`）
    - PR 前のレビューの読み手の記録（`pre_pr_review_readers`）
    - PR 前のレビューのまとめ役の記録（`pre_pr_review_coordinations`）
    - PR 前のレビューの記録（`pre_pr_reviews`）
    - ミューテーションテストの記録（`run_mutation_tests`）
    - 操作の録画の記録（`run_recordings`）
    - 画面の撮影の記録（`run_screenshots`）
    - PR の本文の確認の結果（`pr_claim_checks`）
    - 設計のやり直しの記録（`design_redos`）
    - 画面のモックアップの直しの記録（`run_mockup_revisions`）
    - 設計の要点の記録（`run_design_overviews`）
    - 画面のモックアップの記録（`run_design_mockups`）
    - 設計の反証の記録（`run_design_refutations`）
    - 設計の記録（`run_designs`）
    - 要件のやり直しの記録（`requirements_redos`）
    - 要件の記録（`run_requirements`）
    - 実行（`runs`）
    - 再発防止の元の失敗（`improvement_proposals`）
    - 監査の指摘が提案に当たった記録（`audit_proposal_sightings`）
    - 監査が見直す PR（`audits`）
  - 同じトランザクションで、ほかのタスクが結んだ原因のタスク（`caused_by_work_item_id`）を、NULL にする
    - 消すタスクを原因にしていた不具合のタスクは、行を残す
    - 消すタスクどうしで結んでいても、同じように NULL にする
    - タスクを消す前に行う
      - 外部キーが、タスクの削除を止めるため
    - `updated_at` は変えない
      - 掃除は、タスク自身の値の変更ではないため
  - 同じトランザクションで、Issue と PR の記録の `work_item_id` を、NULL にする
    - 表は、`github_issues` と `github_pull_requests` である
    - 行は消さない
      - その Issue と PR を二度と足さないため
    - タスクを消す前に行う
      - 外部キーが、タスクの削除を止めるため
  - この順に消すのは、次の外部キーが親の削除を止めるため
    - 説明の要点が、タスクを指す
    - 付けた画像と、取り込めなかった画像の枚数が、タスクを指す
    - 入力待ちの止まりが、実行とタスクを指す
    - 分割のサブタスクが、タスクと分割の記録を指す
    - 分割の記録が、実行とタスクを指す
    - 履歴と修正依頼が、実行とタスクを指す
    - 返信の投稿の記録が、修正依頼と修正依頼の中身を指す
    - 修正依頼の中身が、修正依頼を指す
    - レビューの指摘の出どころが、修正依頼の中身を指す
    - 受け取り記録が、実行を指す
    - レビューの行のコメントの記録が、レビューの投稿の記録を指す
    - レビューの投稿の記録が、レビューの実行ごとの記録を指す
    - 返信の記録が、レビューの実行ごとの記録を指す
    - スレッドの解決の記録が、レビューの実行ごとの記録を指す
    - 指摘を渡す判断が、実行を指す
    - レビューの実行ごとの記録が、実行を指す
    - 主のセッションのほかに持つセッションが、実行を指す
    - エージェントの起動の記録が、実行を指す
    - モデルを呼んだ記録が、実行を指す
    - 後の修正で解けた PR 前の指摘の記録が、実行を指す
    - PR 前のレビューの指摘を直した記録が、実行を指す
    - PR 前のレビューの読み手とまとめ役の記録が、実行を指す
    - PR 前のレビューの記録が、実行を指す
    - ミューテーションテストの記録が、実行を指す
    - 操作の録画の記録が、実行を指す
    - 画面の撮影の記録が、実行を指す
    - PR の本文の確認の結果が、実行を指す
    - 設計のやり直しの記録が、実行を指す
    - 画面のモックアップの直しの記録が、実行を指す
    - 設計の要点の記録が、実行を指す
    - 画面のモックアップの記録が、実行を指す
    - 設計の反証の記録が、実行を指す
    - 設計の記録が、実行を指す
    - 要件のやり直しの記録が、実行を指す
    - 要件の記録が、実行を指す
    - 実行が、タスクを指す
    - 再発防止の元の失敗が、タスクを指す
    - 提案から足したタスクの結びが、タスクを指す
    - 監査の指摘が提案に当たった記録が、タスクを指す
    - 監査が見直す PR が、タスクを指す
  - レビューの指摘の出どころのうち、別のタスクの中身に結んだ行は、消さない
    - 消える実行を指す `review_run_id` だけを、NULL にする
    - 実行を消す前に行う
      - 外部キーが、実行の削除を止めるため
  - 修正の後の再レビューの判断(`review_handoffs`)のうち、別のタスクのレビューの実行の行は、消さない
    - 消える修正の実行を指す `fix_rereview_run_id` だけを、NULL にする
    - 実行を消す前に行う
      - 外部キーが実行の削除を止めるため
  - 修正の実行は、同じ表の PR を作った実行を指す
    - 実行は1つの文で消すので、消す順は要らない
  - 実行、履歴、修正依頼の一部だけが消えた状態を残さないよう、同じトランザクションで消す
  - 完全に消すタスクの実行は、実行のフォルダごと片付ける予定（`run_cleanups`）を、同じトランザクションで足す
    - 実行の行は消えるので、片付けに要る値（リポジトリとブランチ）を予定に写す
    - 修正の実行と続きの実行の予定は、1ミリ秒遅らせる
      - PR を作った実行か、連なりの最初の実行が、worktree を先に片付けるため

### プロダクトとリポジトリ

- プロダクトも、タスクと同じく論理削除にする
- 消したプロダクトのリポジトリの行は、掃除まで残す
- プロダクトを元に戻すと、そのリポジトリも戻る
- プロダクトを消しても、タスクの `product_id` は変えない
  - プロダクトを戻したときに、タスクも元のプロダクトに戻るようにするため
- タスクを読むときは、消したプロダクトを未定として返す
  - 生きているプロダクトだけを結び、結べなければ未定にする
- 一覧、1件の取得、名前の変更、リポジトリの登録と外す操作は、生きているプロダクトだけを対象にする
- 名前の重複は、生きているプロダクトの中で禁じる
  - 追加、名前の変更、元に戻すのどれでも、部分 UNIQUE インデックスが確かめる
  - 制約の違反を、名前の欄の `name_taken` に変えて返す
- 同じプロダクトへの同じリポジトリの登録は、UNIQUE の制約の違反を `already_registered` に変えて防ぐ
- 1つのリポジトリは、作業するリポジトリと拡張リポジトリを兼ねない
  - 見分け方は、`src/server/domain/repository-identity.ts` の `isSameRepository` である
    - 両方が ID を持てば ID で、持たなければ名前で見分ける
  - 保存先が、確かめと書き込みを、同じトランザクションで行う
    - 比べ方が ID と名前の2通りなので、DB の制約にはしない
  - 作業するリポジトリを登録するときは、拡張リポジトリを調べる
    - 消したプロダクトの拡張リポジトリも数える
    - 同じなら、書かずに `registered_as_extension` を返す
    - 登録と「元に戻す」の、どちらにも効く
  - 拡張リポジトリを結ぶときは、作業するリポジトリを調べる
    - 消したプロダクトの行も数える
    - 同じなら、書かずに `registered_as_work_repository` を返す
    - ID を持たない行は、保存先が名前でしか見分けられない
      - 改名の後は、古い名前の行と、選んだリポジトリの今の名前が、同じに見えない
      - そこでユースケースが、書く前に、ID を持たない行の名前を GitHub で引く
      - 引いた ID が選んだ ID と同じなら、同じ `registered_as_work_repository` を返す
      - ID を持たない行がなければ、GitHub には問い合わせない
      - 引けなければ、結ばずに gh の失敗を返す
  - 消したプロダクトも数えるのは、元に戻したときに、兼ねる状態を作らないため
- 拡張リポジトリの結び直しと外す操作は、生きているプロダクトだけを対象にする
  - 結び直すと、前の拡張リポジトリを置き換える
    - 「結んでいるものがないときだけ」と頼まれたときは、置き換えない
      - 別のリポジトリを結んでいれば、書かずに断る
      - 同じリポジトリを結んでいれば、そのまま通す
    - 読むのと書くのは、同じトランザクションで行う
  - 外すときは、外すつもりのリポジトリの GitHub の ID を受け取る
    - 今結んでいるものがその ID と同じときだけ、2つの列を NULL に戻す
    - 違うか、何も結んでいなければ、書かずに断る
    - 読むのと書くのは、同じトランザクションで行う
    - 古い画面や「元に戻す」が、別の画面で結んだものを消さないため
  - どちらも、`updated_at` は変えない
    - 名前の変更だけが、`updated_at` を進めるため
- プロダクトの削除と元に戻す操作は、拡張リポジトリの列に触れない
  - 完全に消すときは、行と一緒に消える
- リポジトリは論理削除にしない
  - タスクは ID ではなく表記で指すため
- プロダクトに削除の印を付けるときは、同じトランザクションで、点検をすべて無効にする
  - 元に戻しても、無効のままにする
    - 消している間にほかのプロダクトで有効にした点検と、重ねて実行しないため
- リポジトリを外すときは、行を消す
  - 先に、同じトランザクションで、点検の次の行を消す
    - 設定（`scheduled_checks`）
    - 結果（`scheduled_check_results`）
  - 点検が見つけた問題は、消さずに、リポジトリの行への結びだけを外す
    - 理由と書く列は、「scheduled_check_problems」にある
  - 使うタスクを数えるのと、行を消すのは、1つのトランザクションで行う
    - 判断は `src/server/domain/repository-removal.ts` にある
  - 同じトランザクションで、外すリポジトリの名前をタスクの `repository` に書く
    - 書くタスクは、[limits.md](../factory/limits.md) の「タスクごとの理由」にある
    - `updated_at` は変えない
      - タスク自身の値の変更ではないため
- リポジトリを登録するときは、同じトランザクションで、前に外したときの点検の問題を結び直す
- リポジトリを登録するときは、同じトランザクションで、前のリポジトリの名前をタスクの `repository` に書く
  - 判断は `src/server/domain/repository-addition.ts` にある
  - 書くタスクは、[limits.md](../factory/limits.md) の「タスクごとの理由」にある
  - `updated_at` は変えない
    - タスク自身の値の変更ではないため
- リポジトリの名前が変わっていたら、確かめた結果と同じトランザクションで書き戻す
  - 手順の SSOT は、次の関数である
    - `src/server/domain/repository-identity.ts` の `planRepositoryIdentity`
  - 例外: GitHub が答えた ID が、どれかのプロダクトの拡張リポジトリと同じときは、何も書き戻さない
    - ID のない行に ID を書くと、1つのリポジトリが、作業するリポジトリと拡張リポジトリを兼ねるため
    - 行とタスクの名前は、今のまま残す
    - 確かめた結果の書き込みは、続ける
    - 起きるのは、結ぶ前の確かめをすり抜けたときだけである
      - 例: 結ぶ操作と、上流の改名が重なった
  - 同じ `github_id` を持つ、すべてのプロダクトの行の `full_name` を、新しい名前にする
  - それらのプロダクトのタスクのうち、古い名前を選んだものの `repository` を、新しい名前にする
    - 消したタスクも書き換える
      - 元に戻したときに、使えるリポジトリを指すため
    - `updated_at` は変えない
      - タスク自身の値の変更ではないため
  - 同じプロダクトに、同じリポジトリの行が2つあれば、1つにまとめる
    - `github_id` のない古い行と、新しい名前で登録し直した行が、重なることがあるため
    - 消す行の、点検の設定と結果も、先に消す
    - 消す行の、点検が見つけた問題は、残す行に移す
  - 同じ `github_id` の行を前に外していれば、その点検の問題を、残る行に結び直す
    - 片方の行を先に外すと、行をまとめるときには、問題を移せないため
  - 新しい名前を、別の `github_id` の行が持つプロダクトは、書き換えない
  - 次の列は、書いたときの名前のまま残す
    - `runs.repository`
    - `run_cleanups.repository`
    - `scheduled_check_cleanups.repository`
  - 古い名前の複製（bare）は消さない
    - 一時停止した実行の作業のフォルダが、指しているため
- 削除から保持期間を過ぎたプロダクトは、サーバーが完全に消す
  - 消す間隔は、タスクと同じである
  - 1つのトランザクションで消す
  - 次の順に消す
    1. 消すプロダクトに属するタスクの `product_id` を NULL にする
    2. 消すプロダクトのリポジトリの、点検の設定と見つけた問題と結果を消す
       - 前に外したリポジトリの、見つけた問題も消す
    3. 消すプロダクトのリポジトリを消す
    4. プロダクトを消す
  - タスクを NULL にするときは、論理削除したタスクも含める
    - 残すと、外部キーがプロダクトの削除を止めるため
  - タスクを NULL にしても、`updated_at` は変えない
    - 掃除は、タスク自身の値の変更ではないため
- 内部エラーの件数（`internal_error_counts`）は、400日を過ぎた行を、サーバーが消す
  - 消す間隔は、タスクと同じである
  - 境は、今日から400日前の、日本時間の0時である
    - 値は `src/server/domain/retention.ts` の `FAILURE_RETENTION_DAYS` である
    - 日の途中で切ると、残った日の件数が欠けるため
  - 同じトランザクションで、`failure_recording` の `since` も進める
- サーバーの起動の記録（`server_starts`）も、同じ境で、サーバーが消す
  - いちばん新しい行は、古くても消さない
    - 次の起動の理由を決める材料であるため
- 内部エラーの急増（`internal_error_surges`）も、同じ境で、サーバーが消す
  - 境より前に終わった行を消す
  - 続いている行は、古くても消さない
- タスク、プロダクト、内部エラーの件数、サーバーの起動、内部エラーの急増の掃除は、別々に試す
  - 1つの失敗で、ほかを止めないため

## 並び順

- 並べ替えは、動かすタスクと、直前に置くタスク（先頭へ動かすときはなし）を受け取る
- 1つのトランザクションで、消した行も含む全件の並び順を 0 から振り直す
  - 並び順が変わった行だけを書き換える
  - `updated_at` は変えない
- 消した行は、すぐ上にある生きている行に付いて、一緒に動く
  - 先頭の生きている行より上にある消した行は、先頭に残す
  - 先頭へ動かしたタスクは、その消した行の後ろに入る
  - 動かしても、どの消した行も、付いている先が変わらない
- 戻した行は、付いていた行の直後に入る
  - 消してから戻すまでに並べ替えがなければ、元の位置に戻る
  - 並べ替えがあれば、元の前後の間とは限らない
- 動かすタスクがない、または消してあれば、何も変えない
- 直前に置くタスクがない、または消してあれば、何も変えない
  - 画面が古くなっていることを表すので、API は 409 を返す

## SQL の書き方

- SQL は、Drizzle のクエリか、`sql` のタグ付きテンプレートで書く
  - 値は、テンプレートの埋め込みで渡す
    - Drizzle がパラメーターとして渡す
- `sql.raw` と、文字列をつないだ SQL は使わない
  - 入力の中身が、SQL の文として解釈されるのを防ぐため
- Drizzle のログは有効にしない
  - ログの SQL に、入力の中身が含まれるため

## 保存先の例外のログ

- 保存先の例外の文は、サーバーのログに書かない
  - 文に、問い合わせの値（タイトル、本文、行の値）が入るため
- 代わりに、例外の名前と code と、呼び出しの場所（スタック）を書く
  - 原因の例外の名前と code も並べる
- SQLite の制約の例外だけは、文も書く
  - 文は、表と列の名前だけで、値を含まないため
- 保存先の例外は、drizzle と SQLite の例外と、それを原因か中身に持つ例外である
- ほかの例外は、調べられるように、そのまま書く
- 実装は `src/server/application/loggable-error.ts` の `loggableError` である
- この決まりを掛けるのは、次のログである
  - 見張り、入口、ユースケースに渡すログの口（`src/server/infrastructure/error-log.ts`）
  - 口を渡されなかった入口の、想定外の例外のログ（`src/server/presentation/entry-error.ts`）
  - どこも受け止めていない例外と reject のログ（`src/server/infrastructure/uncaught-errors.ts`）
    - 受けないと、Bun が、例外の文をそのまま書くため
  - `Bun.serve()` のルートが投げた例外のログ（`src/server/main.ts` の `error`）
    - 受けないと、Bun が、例外の文をそのまま書くため
- 文に行の値が入りうる例外は、保存先の例外でなくても、名前と code だけを書く
  - ユースケースは、`NameOnly` で包んで、ログの口に渡す
- DB を開けなかったときの起動のログは、例外を、文ごとそのまま書く
  - 開くこととマイグレーションの例外の文は、行の値を含まないため
  - 文（`no such column` など）が、原因の唯一の手がかりになるため
- どの行にも日時を付けるのは、`src/server/infrastructure/log-time.ts` である
  - 日時を付けるだけで、書いてよい値かは見ない
- ほかの `console.error` と、文に例外を埋め込むログには、掛からない

## 内部エラーの記録

- サーバーの中で受け止めた例外と、外とのつなぎ目の失敗を、DB に数える
  - 入れる表は、`internal_error_counts` である
- 数える口は、`src/server/infrastructure/error-log.ts` の `createErrorLog` が作る
  - 場所を渡すと、ログに書いて数える口を返す
  - 例外を書く所には、`console.error` でなく、この口を渡す
- 同じ失敗のログを抑えるときも、件数には毎回入れる
  - ログに書かない回は、`countError` を呼ぶ
- GitHub、git、npm の失敗は、例外でなく値で返るので、つなぎ目で数える
  - つなぎ目は、`src/server/infrastructure/counted-port.ts` で包む
  - 呼ぶ側で数えると、新しい呼び出しで漏れるため
  - 答えから種類を見分けられない失敗は、`gh` を動かす実装が知らせる
    - 例: GitHub に書く操作、ログインの確かめ
    - 知らせた失敗を、包む側では数えない
  - 新しい版の確かめは、`cli-updater.ts` が、失敗の種類を毎回渡す
- 値で返った失敗から例外を作るときは、`CountedFailure` を使う
  - つなぎ目で数えたものを、2回数えないため
- 保存は、呼び出し元の処理が終わった後（microtask）に行う
  - 呼び出し元のトランザクションが巻き戻っても、件数が残るようにするため
- どこも受け止めていない例外と reject は、その場で保存する（`countErrorNow`）
  - すぐ後にサーバーが終わり、microtask を待てないためである
  - 場所の名前は、`uncaught` である
  - 保存に失敗しても、終わり方は変わらない
- 保存に失敗しても、元の処理は続ける
  - 保存の失敗は、ログに書くだけで、数えない
    - 数えると、保存の失敗が、新しい記録を呼び続けるため
  - 続けて失敗する間は、最初の1回だけを書く
  - その間の件数は、残らない
- 次のものは、数えない
  - 例外を伴わない知らせ（読み飛ばした行、止まった理由の文など）
  - 頼まれていない衝突の解消を、設計どおりに見送ったこと
    - 例外が起きて見送ったときは、数える
  - GitHub が、相手の側の理由で断ったこと
    - 例: 権限がない、名前がもうある、スレッドが消えている
    - git で断られたことは、`git_failed` に数える
      - git の失敗の文は、断られたことを確かに見分けられないため
      - PR のブランチの push も、同じである
    - PR を書く操作が GraphQL の誤りで断られたことは、`gh_unexpected` に数える
      - 対象は、失敗の文に HTTP の状態（`HTTP 403` など）がないものである
      - GitHub の側の不調でも、同じ形の文が返り、確かに見分けられないため
    - GitHub を読む操作のうち、次の断られ方は、`gh_unexpected` に数える
      - エージェントの道具が使う `gh pr` と `gh issue` が、HTTP の 4xx で断られたこと
        - 401 と回数の上限は、それぞれの種類に数える
      - `gh pr` と `gh issue` で読む操作が、HTTP の状態のない誤りで断られたこと
      - GraphQL の問い合わせが、答えとして扱わない種類の誤りで断られたこと
        - 例: トークンの範囲が足りない、PR の先頭の CI を読む権限がない
      - GraphQL の問い合わせが、本文に誤りの種類がない HTTP の 4xx で断られたこと
        - 401 と、文で分かる回数の上限は、それぞれの種類に数える
      - どれも、断られたことを、ほかの読めない失敗と分けずに返すため
  - コミットが1つもないリポジトリの同期
  - npm のレジストリが「ない」と答えたことと、呼ぶ側が打ち切った問い合わせ
  - DB を開く前に起きた失敗
    - どこも受け止めていない例外でも、同じである
  - 点検が失敗した後に、外につながるかを確かめた答え
    - 点検のコマンドの失敗を見分けるための、問い合わせであるため

## サーバーの起動の記録

- サーバーは、待ち受けを始めた直後に、起動の理由を決めて、1行を足す
  - 入れる表は、`server_starts` である
  - 待ち受けの前に失敗した起動は、行を持たない
  - 記録できなくても、起動は続ける
- `bun --hot` の評価し直しは、起動に数えない
- 終わりの合図（SIGINT、SIGTERM、SIGHUP）を受けたら、最初に、終わりの記録を自分の行に書く
  - 後始末の途中で強制終了されても、記録が残るようにするため
  - 例外で終わったときと、強制終了されたときは、書かれない
- 理由は、前の行と、止める側が残した印から決める（`src/server/domain/server-start.ts`）

| 前の行の終わり方                                 | 理由                       |
| ------------------------------------------------ | -------------------------- |
| SIGTERM で、使える印がある                       | 印のとおり                 |
| SIGTERM で、使える印がない                       | `unknown`                  |
| SIGINT か SIGHUP                                 | `manual`（人の操作）       |
| 知らない終わり方                                 | `unknown`                  |
| 終わりの記録がなく、止めたことを確かめた印がある | 印のとおり                 |
| 終わりの記録がなく、その印もない                 | `unexpected`（予期しない） |
| 前の行がない                                     | `unknown`                  |

- 使う印は、前の行と pid が同じで、前の行の起動より後に置かれたものだけである
  - pid は、別のプロセスが使い直すためである
- SIGTERM で使う印は、合図を受けた時刻の、2分前から後に置かれたものだけである
  - 止めずに終わった操作の印を、後のログアウトに当てないため

止める印は、DB の隣の `<DB>.stop.json` に置く。

- 書くのは CLI で、サーバーを止める直前に置く（`src/cli/service/stop-mark.ts`）
  - 更新は `update`、`stop`、`restart`、`install`、`uninstall` は `manual` と書く
  - 欄は、止める相手の pid、`by`、置いた時刻（`at`）、`confirmed` である
  - pid は、DB の鍵の持ち主から読む
    - 読めないときと、サービスの pid と違うときは、印を置かない
- 止める操作の後に、プロセスが消えたのを確かめて、`confirmed` を立てる
  - サーバーが合図に答えず、終わりの記録を書かずに強制終了されたときのためである
  - 止める操作が失敗したか、プロセスが消えなければ、印を消す
    - 残すと、後の異常終了が、その操作のものに見えるため
- 書くときは、別の pid の、確かめた印を残す
  - 更新を元に戻すときは、2回止まるためである
  - 新しい版が待ち受けの前に失敗すると、前の行は、1回目に止めたサーバーのままである
- 印を書けなくても、止める操作は続ける
- サーバーは、起動の行を足した後に、印のファイルを消す
  - 行を足せなければ残し、次の起動が使う
- `:memory:` の DB は、印を使わない
- CLI は、サーバーの内側を import できないので、場所と形を、両方に書いている
  - 食い違いは、`src/cli/service/stop-mark-parity.medium.test.ts` が見つける

## DB の場所

DB の場所は、`resolveDatabasePath` が次の順で決める。
利用者に向けた場所の説明は、`docs/reference/data.md` の「置き場所」にある。

- `DATABASE_PATH` があれば、それを使う
  - 値は、ファイルのパスか `:memory:` にする
  - SQLite の `file:` の URI には対応しない
  - `file:` で始まる値は、ファイルの相対パスとして扱う
  - `:memory:` のときは、ファイルを作らない
- `NODE_ENV` が `production` のときは、リポジトリの外に置く
  - リポジトリの外に置くのは、`git clean` や worktree の削除で消えないようにするため
- それ以外では、リポジトリの `data/` の中に置く（ファイル名は、`docs/reference/data.md` の「置き場所」にある）
  - 作業ブランチのマイグレーションが、普段使う DB に当たらないようにするため
  - 開発用の DB は、いつ消しても構わない
  - `bun run db:reset` が作り直せる DB は、マイグレーションの前に退避しない
  - `DATABASE_PATH` で `data/` の外を指したときは、本番モードでなくても退避する

本番モードでは、`DATABASE_PATH` と `AFKTORY_DATA_DIR` の片方だけを指定した起動を断る。

- 決めるのは `checkStartIsolation` で、`src/server/main.ts` が呼ぶ
  - DB を開く前と、フォルダを作る前に、プロセスを終える
- 片方だけだと、試験用に隔離したつもりのサーバーが、もう片方で本物に触れるため
  - `AFKTORY_DATA_DIR` だけだと、DB は本物になる
  - `DATABASE_PATH` だけだと、複製と実行のフォルダが本物になる
- 空の値は、指定なしとして数える
  - `resolveDatabasePath` と `resolveFactoryDirs` の読み方と同じである
- 開発モードは断らない
  - DB が `data/` にあり、フォルダも開発用の置き場に分かれるため
- 断るのはサーバーの起動だけである
  - `bun run db:reset` などの DB の道具は、`DATABASE_PATH` だけを使える

前の名前の置き場（`afk-factory`）にデータが残っているときも、起動を断る。

- 決めるのは `checkFormerDataHome` で、同じく `src/server/main.ts` が呼ぶ
- 断るのは、次のどちらかが前の場所にだけあるときである
  - `afk-factory.db`
  - `claude/`（ログイン）
- 残ったまま始めると、空の DB で動き、データが消えたように見えるため
- 開発モードでも断る
  - 開発のサーバーも、ログインとアクセスキーを、同じ置き場から読むため
  - 先に新しい置き場を作ると、フォルダの名前を変えるだけでは移せなくなるため
- アクセスキーだけが残っていても、断らない
  - 前の版の開発のサーバーが、前の場所に作り直すことがあるため
- 利用者の手順は、`docs/reference/upgrading.md` の「名前が変わった版に上げる」にある

## 1つの DB を使うサーバー

1つの DB を使うサーバーは、1つだけにする。
守るのは DB の鍵で、ポートではない。

- 鍵は、DB の隣の専用の SQLite のファイル（`<DB>.lock`）に掛ける排他ロックである
  - DB が `afktory.db` なら、鍵は `afktory.db.lock` である
  - SQLite のロックは OS のファイルロックなので、プロセスがどう終わっても、OS が外す
    - SIGKILL で終わっても外れる
    - 一時停止（SIGSTOP、Ctrl-Z）したプロセスは、持ち続ける
  - 古い鍵を片づける処理は、持たない
  - pid のファイルを、鍵にはしない
- DB 自身に掛けない
  - DB は WAL で開き、`bun preview` の見本づくりなどの道具が、別の接続で開くことがある
  - 専用のファイルなら、DB の読み書きと干渉しない
- 鍵と持ち主の読み書きは、`src/server/infrastructure/db/database-lock.ts` が持つ
  - 権限は 0600 である
  - ジャーナルと WAL は作らない
    - ロックの前に、1ページ分の中身（`user_version` を 1）を書く
    - 空のファイルでは、排他ロックが残らないため
    - 書くのは、`user_version` が 0 のときだけである
    - 1 より大きい値は、後の版が意味を持たせることがあるので、そのままにする
  - 1回ごとは待たない（`busy_timeout` は 0）
    - 同時に取りにきた2つが、互いの一瞬の共有ロックで、どちらも断られることがあるため、取り直す
    - 「使用中」のときだけ、6回まで、30ミリ秒から100ミリ秒の乱数の間を空けて、取り直す
    - 本当に持たれているときの待ちは、1秒に満たない
    - 取り直しても取れなければ、持ち主を返す
  - 鍵のファイルを使えないとき（開けない、データベースでない、権限がない）は、投げる
    - 文は、パスと、消してよい条件を、1行で伝える
    - サーバーと `bun run db:reset` は、その1行だけを出す
    - スタックは出さない
  - 不変条件として、このプロセスの中で、鍵のファイルを開くのは、SQLite の接続だけである
    - `openSync` など、記述子を開く関数に、鍵のファイルの場所を渡さない
    - 渡してよいのは、記述子を開かない `chmodSync` だけである
    - ファイルは SQLite が作り、作った直後に権限を 0600 にする
    - ファイルは1ページ分の中身だけで、秘密を含まない
  - プラットフォームで、動きが違う
    - 次は、観察した動きである
      - 原因は確かめていない
      - コードは、どちらの動きにも頼らない
    - Linux（CI）: 生の記述子を開いて閉じると、同じプロセスの鍵が外れた
      - POSIX の助言ロックは、同じプロセスの記述子を1つ閉じると、そのファイルのロックを失う決まりである
      - SQLite の接続を開いて閉じても、外れなかった
    - macOS（Bun 1.5.0 の SQLite 3.54.0、APFS）: 生の記述子を開いて閉じても、鍵は残った
      - 理由は、確かめていない
    - 手元の macOS で起きないことを、守らなくてよい理由にしない
  - この不変条件は、テストが確かめる（`database-lock.medium.test.ts`）
    - 生の記述子を閉じたときの動きを、Linux と macOS で、それぞれ確かめる
    - 鍵のモジュールと `bun run db:reset` の道具に、記述子を開く道具がないことを、ソースで確かめる
  - 鍵を持つ接続は、`globalThis` に置く
    - 接続がガベージコレクションで閉じると、鍵が外れるため
- 鍵の名前に使う DB の場所は、親のフォルダと DB 自身のシンボリックリンクをたどった先である
  - 別の綴りで指した同じ DB が、別の鍵にならないため
  - `/tmp` と `/private/tmp` も、同じ鍵になる
- `:memory:` の DB は、鍵を取らない

持ち主の名前は、鍵とは別のファイル（`<DB>.lock.json`）に書く。

- 鍵ではなく、断る文に載せるための情報だけである
  - 書くのは、鍵を取った持ち主である
  - 欄は、pid、開始の時刻（ISO）、ポート、動かしているチェックアウト、版のタグとコミットである
  - 待ち受けが決まったら、ポートを書き直す
  - 書くときは、一時ファイルに書いてから置き換える（0600）
- 読めないもの（ファイルがない、JSON でない、形が違う）は、持ち主が分からないものとして扱う
  - 読むときに zod で確かめる
- pid が生きていないものも、持ち主として示さない
  - `process.kill(pid, 0)` で確かめ、権限がない（EPERM）ときは、生きているものとする
  - 鍵は、ほかの誰かが持っている（新しい持ち主が書く前や、`bun run db:reset` の間）
  - 断る文と `afktory service` は、持ち主が分からないと伝える
- 書けなくても、サーバーは止めない
  - 警告を1行出して、続ける
  - 置き換えに失敗しても、一時ファイルを残さない
- 死んだ持ち主の残りがあっても、起動は止まらない
  - 次の持ち主が、上書きする
- 鍵を取った後の終わり方は、どれも、自分のものなら消す
  - 合図（SIGINT、SIGTERM、SIGHUP）、ポートが使用中、DB を開けない、などである
  - pid と開始の時刻が同じときだけ消す
  - ほかの持ち主のものは消さない
  - 失敗しても、終わりを妨げない

サーバーの起動は、次の順に進む（`src/server/main.ts`）。

1. ログの行に日時を付け、受け止めていない例外を受ける
   - 起動を断る文にも、日時を付けるためである
2. 隔離の確かめ（`checkStartIsolation`）
3. サーバーの版、ポート、npm のレジストリの URL の確かめ
   - 設定の誤りは、ここで断る
   - DB の隣に何も作らずに終える
4. DB の鍵を取り、持ち主を書く
   - 取れなければ、持ち主を含む1行を標準エラーに書き、終了コード 75 で終わる
5. DB を開く（マイグレーションと退避）
6. フォルダの作成と掃除、子のプロセスの後片づけ、実行の一時停止
7. 待ち受けの開始と、持ち主のポートの書き直し
8. 終わりの合図を受ける用意と、起動の記録（「サーバーの起動の記録」）

- 終了コード 75 は、`sysexits.h` の `EX_TEMPFAIL` で、一般の失敗（1）と見分けるために使う
  - 1つ目のサーバーが終われば、取り直せる失敗である
  - `afktory service status` が、サービスの最後の終了コードから、ほかのサーバーが DB を使っていたと伝える
- `bun --hot` は、`main.ts` を評価し直しても、`globalThis` を残す
  - 鍵は、プロセスで1度だけ取り、評価し直しでは、同じ鍵を使い回す
  - 外して取り直さない
    - 間に、ほかのプロセスが入るため
  - 評価し直しの間に DB の場所が変わったときは、大きな音で失敗する
- ポートは、守りにしない
  - ポートを共有するかは、Bun の版と設定で変わるためである
  - サーバーは `reusePort: false` を明示し、使用中のポートで失敗する
  - 鍵を取る方が先なので、ポートの失敗は、鍵を持つ側の起動の中でしか起きない

`afktory service` は、鍵を調べるだけで、取らない。

- CLI は、サーバーの内側を import できないので、調べ方を `src/cli/service/data-lock.ts` に写している
  - 写すのは、鍵と持ち主のファイルの場所の決め方、持ち主の読み方、終了コードである
  - `src/shared/` に置けないのは、`bun:sqlite` と Node の組み込みを使うためである
  - 食い違いは、`src/cli/service/data-lock.medium.test.ts` が、サーバーの鍵と突き合わせて見つける
- 調べ方は、鍵のファイルを読み取り専用で開き、共有ロックを待たずに求める
  - ファイルがなければ、持ち主はいない
  - 排他ロックを持つサーバーがいれば、「使用中」で断られる
  - 書かず、作らない
  - 調べる間は、取ろうとする別のサーバーが「使用中」で断られることがある
- 調べた結果を、サービスの操作が使う
  - 規則と、断る文は、`docs/reference/running.md` の「入れる」にある

`bun run db:reset` も、同じ鍵を、消す前に取る。

- 取れなければ、何も消さずに失敗する
- 作り直したら、鍵を外す
- 既存の断り（`data/` の外、本番モード、`:memory:`）は、鍵の前に判断する
- 作り直している間は、自分の pid を持ち主として書く
  - 作り直している間に断られた開発サーバーに、本当の持ち主を伝えるためである
  - 終わったら、消す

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
- ブランチに `main` を取り込んで、マイグレーションの番号が衝突したときは、後から取り込む側が作り直す
  - 自分のブランチのマイグレーションの SQL、スナップショット、ジャーナルの行を、すべて捨てる
  - `main` のジャーナルとスナップショットを、そのまま取る
  - `schema.ts` は、両方の変更を残して合わせる
  - `bun run db:generate --name <名前>` を流す
    - 自分のブランチの変更が、`main` の次の番号の1つのマイグレーションになる
  - 生成されたファイルは、手で書き換えない
  - 流した後に、もう一度 `bun run db:generate` を流し、新しいファイルができないことを確かめる
  - 番号を名前に持つテスト（`migrations.medium.test.ts`）を、新しいファイル名に直す
- マイグレーションのつながりは、`migration-chain.medium.test.ts` が確かめる
  - 置き場所は `src/server/infrastructure/db/` である
  - ジャーナルの `idx` が0から1つずつ増え、`tag` がその番号で始まることを確かめる
  - ジャーナルの行と、SQL とスナップショットのファイルが、1対1でそろうことを確かめる
  - スナップショットの `prevId` が、1つ前の `id` を指すことを確かめる
  - `schema.ts` から `drizzle-kit generate` を流しても、新しいファイルができないことを確かめる
    - 一時のフォルダに写したマイグレーションへ流し、リポジトリのフォルダは書き換えない
  - つながりの崩れで落ちたときは、上の作り直しの手順に従う
    - ジャーナルやスナップショットを、手でつなぎ合わせて直さない
  - スキーマのずれで落ちたときは、`bun run db:generate --name <名前>` を流す
    - 番号が `main` と衝突していなければ、ブランチのマイグレーションは捨てない
- 列や表の名前を変えたように見える差分では、drizzle-kit が、名前の変更か新しい列かを、対話で尋ねる
  - 対話には端末（TTY）が要り、端末のない実行では答えられない
  - `script -q /dev/null bun run db:generate --name <名前>` で端末を与え、標準入力にキーを送る
  - 名前の変更を選ぶには、下矢印（`\033[B`）と Enter（`\r`）を送る
  - 新しい列を選ぶには、Enter だけを送る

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
- サーバーが DB を使っている間は、何も消さずに失敗する
  - 「1つの DB を使うサーバー」の鍵を、消す前に取るため
  - 動いている `bun dev` は、止めてから実行する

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
- `busy_timeout` を5000ミリ秒にする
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
  - 書き終えるまでは `.partial` の付いた名前にし、失敗したら消す
    - 途中で止まった退避を、戻せる退避として数えないため
  - 退避したファイルの権限は 0600 にする
  - 退避を残すのは、新しいものから20個である（`KEPT_DATABASE_BACKUPS`）
    - 消すのは、マイグレーションを当て終わった後である
      - 失敗したときに、戻すための退避を減らさないため
    - 数えるのは、サーバーが付ける時刻の名前のファイルだけである
      - 人が置いたファイルは、消さない
    - 今回の退避は、時計が戻っていて名前が古くても残す
    - 直前の退避が同じ中身なら、直前のほうを消す
      - 失敗するサーバーは起こし直されるたびに退避を足し、前の版の退避を押し出すため
    - 消せなければログに書き、起動は続ける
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
