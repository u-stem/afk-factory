// テーブル定義。drizzle-kit が読んで、マイグレーションの SQL を作る。
// drizzle-kit が解決できない恐れがあるので、`@/` を import しない。
// NULL を許す列(`deleted_at`、`repositories` の GitHub と CI の列、`repository_ci_acceptances.github_id`、`repository_preparations` の、案、案作り、失敗、承認、確かめ、PR、終わりの列、`work_items.product_id`、`work_items.repository`、`runs` の終わるまで決まらない列、`runs` の止めたことと承認したことの列、`runs` の測るための列、`runs` の初期設定の列、`work_item_status_changes.run_id`)を除き、全列を NOT NULL にする。
// 種別と状態に CHECK を、並び順に UNIQUE を付けない理由と、STRICT テーブルにしない理由は、
// docs/development/database.md の「列と制約の決まり」にある。

import { isNotNull, isNull } from "drizzle-orm";
import {
  index,
  integer,
  real,
  sqliteTable,
  text,
  unique,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const workItems = sqliteTable(
  "work_items",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    kind: text("kind").notNull(),
    // ないときは空文字を入れる。
    description: text("description").notNull(),
    position: integer("position").notNull(),
    status: text("status").notNull(),
    // 作った入口(`ui` か `mcp`)。値は domain が決める。CHECK を付けない。
    // 既定値 'ui' を DB に持たせるのは、行のある表に NOT NULL の列を、1つのマイグレーションで足すため。既存の行は画面から作ったものとみなす。
    source: text("source").notNull().default("ui"),
    // UTC のミリ秒。DB の既定値は付けない。時刻の SSOT は Clock の ports である。
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    // 項目自身の値を最後に変えた時刻。UTC のミリ秒。DB の既定値は付けない。
    // 並び順の変更では変えない。並べ替えは全件の振り直しで、全件の更新日時が並べ替えの時刻になるため。
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
    // 削除の印を付けた時刻。UTC のミリ秒。NULL なら生きている項目。DB の既定値は付けない。
    // 削除から 30 日を過ぎた行は、サーバーが完全に消す(docs/development/database.md の「削除」)。
    deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
    // 属するプロダクト。NULL なら未定で、正式な状態として扱う。
    // 消したプロダクトの ID も残す(生の値)。プロダクトを戻したときに、作業項目も戻るようにするため。
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    productId: text("product_id").references(() => products.id),
    // 作った順の通し番号。1 から振り、消した項目の番号を再び使わない(`counters` を参照)。
    number: integer("number").notNull(),
    // 利用者が選んだリポジトリの正式な表記(owner/name)。NULL なら選んでいない。
    // ID ではなく表記で持つ。リポジトリは外すと行を消し、元に戻すと新しい ID で登録し直すため。
    // 表記で持てば、外して元に戻したときに、選んだリポジトリも戻る。
    repository: text("repository"),
    // 完了か中止になった時刻。UTC のミリ秒。NULL なら終わっていない。
    // 終わった状態に移すときに書き、終わった状態から出すときに NULL に戻す。完了の一覧は、この新しい順に並べる。
    finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
  },
  (table) => [
    uniqueIndex("work_items_number_unique").on(table.number),
    // 完了の一覧を、終わった新しい順に、件数を区切って読む。並べ替えのために、表を総なめにしないため。
    index("work_items_finished_at_idx").on(table.finishedAt),
    // 外部キーの子の列に索引を置く。プロダクトを完全に消すときの外部キーの確かめと、
    // 属する作業項目の件数の読み出しが、表を総なめにしないため。
    index("work_items_product_id_idx").on(table.productId),
    // 状態ごとの件数(確認待ちと一時停止)を、5秒ごとの状態の読み出しと15秒ごとの着手の確かめで数える。表を総なめにしないため。
    index("work_items_status_idx").on(table.status),
  ],
);

export const products = sqliteTable(
  "products",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    // UTC のミリ秒。DB の既定値は付けない。時刻の SSOT は Clock の ports である。
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    // 名前を最後に変えた時刻。UTC のミリ秒。リポジトリの増減では変えない。
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
    // 削除の印を付けた時刻。UTC のミリ秒。NULL なら生きているプロダクト。
    deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
  },
  (table) => [
    // 名前は、生きている行の中でだけ一意にする。消したプロダクトと同じ名前を、新しく付けられるようにするため。
    // where に値を埋め込まない。drizzle-kit は SQL の文だけを取り、埋め込んだ値を捨てるため。
    uniqueIndex("products_alive_name_unique")
      .on(table.name)
      .where(isNull(table.deletedAt)),
  ],
);

export const repositories = sqliteTable(
  "repositories",
  {
    id: text("id").primaryKey(),
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    productId: text("product_id")
      .notNull()
      .references(() => products.id),
    // GitHub が返した正式な owner/name。
    fullName: text("full_name").notNull(),
    // GitHub のリポジトリの ID(GraphQL のノードの ID)。改名や移動をしても変わらない。
    // この列を足す前に登録した行は NULL で、着手の前の確かめで埋める。
    githubId: text("github_id"),
    // 最後に GitHub で確かめた結果。`ok` か、使ってはいけない理由。値は domain が決める。まだ確かめていなければ NULL。
    checkResult: text("check_result"),
    // 最後に GitHub で確かめた時刻。UTC のミリ秒。まだ確かめていなければ NULL。
    checkedAt: integer("checked_at", { mode: "timestamp_ms" }),
    // 最後に CI の状態を調べて見つかったものの一覧。JSON の文字列で、形は domain の `CiFinding`。まだ調べていなければ NULL。
    ciExposure: text("ci_exposure"),
    // 最後に CI の状態を調べた時刻。UTC のミリ秒。まだ調べていなければ NULL。
    ciCheckedAt: integer("ci_checked_at", { mode: "timestamp_ms" }),
    // 最後に CI の状態を調べたときに、Actions が有効だったか。無効なら、CI のファイルの変更でも push を止めない。
    // まだ調べていないか、この列を足す前に調べた行は NULL で、有効とみなす（止める側に倒す）。
    ciActionsEnabled: integer("ci_actions_enabled", { mode: "boolean" }),
    // 登録した時刻。UTC のミリ秒。
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    // 正式な表記で持つので、入力の大文字小文字の違いも同じ値になる。
    unique("repositories_product_full_name_unique").on(
      table.productId,
      table.fullName,
    ),
    // 同じプロダクトに、同じリポジトリを2つ登録しない。ID のない行は除く。
    // where に値を埋め込まない。drizzle-kit は SQL の文だけを取り、埋め込んだ値を捨てるため。
    uniqueIndex("repositories_product_github_id_unique")
      .on(table.productId, table.githubId)
      .where(isNotNull(table.githubId)),
  ],
);

// 人が CI の危険を受け入れた記録。行は足すだけで、書き換えない。消すのは、プロダクトを完全に消すときだけ。
// `repositories` の行は外部キーで指さない。リポジトリを外しても記録を残し、元に戻したときも受け入れを効かせるため。
// どのリポジトリの受け入れかは、プロダクトと GitHub の ID(なければ名前)で見分ける(domain の `latestAcceptance`)。
export const repositoryCiAcceptances = sqliteTable(
  "repository_ci_acceptances",
  {
    id: text("id").primaryKey(),
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    productId: text("product_id")
      .notNull()
      .references(() => products.id),
    // 受け入れたときの、リポジトリの GitHub の ID。ID を持たない行の受け入れでは NULL。
    githubId: text("github_id"),
    // 受け入れたときの、リポジトリの正式な owner/name。
    fullName: text("full_name").notNull(),
    // 人が選んだ進め方。値は domain が決め(`CI_ACCEPTANCE_CHOICES`)、CHECK を付けない。
    choice: text("choice").notNull(),
    // 受け入れた、見つかったものの一覧。JSON の文字列で、形は domain の `CiFinding`。
    accepted: text("accepted").notNull(),
    // 受け入れた時刻。UTC のミリ秒。DB の既定値は付けない。
    decidedAt: integer("decided_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    // 外部キーの子の列に索引を置く。プロダクトを完全に消すときの確かめと、プロダクトごとの読み出しが、表を総なめにしないため。
    index("repository_ci_acceptances_product_id_idx").on(table.productId),
  ],
);

// リポジトリの準備の、1回の試み。リポジトリごとに、最新の行が効く(docs/factory/preparation.md)。
// `repositories` の行は外部キーで指さない。外して元に戻しても、同じリポジトリの準備を続けるため(CI の受け入れと同じ)。
// 種類、状態、失敗の種類は、CHECK を付けない(docs/development/database.md の「列と制約の決まり」)。
export const repositoryPreparations = sqliteTable(
  "repository_preparations",
  {
    id: text("id").primaryKey(),
    // リポジトリの準備するリポジトリの GitHub の ID。ID を持たない行のリポジトリの準備では NULL。改名の書き戻しで埋める。
    githubId: text("github_id"),
    // リポジトリの準備するリポジトリの正式な owner/name。改名の書き戻しで書き換える。
    fullName: text("full_name").notNull(),
    trigger: text("trigger").notNull(),
    state: text("state").notNull(),
    version: integer("version").notNull(),
    // 仕上げた案の JSON の文字列。形は domain の `ConfigDraft`。まだなければ NULL。
    draft: text("draft"),
    // 案作りが読んだコミット。順番待ちの間は NULL。
    baseSha: text("base_sha"),
    sessionId: text("session_id"),
    // セッションの費用の合計(米ドル)。知らされていなければ NULL。
    costUsd: real("cost_usd"),
    // エージェントが動いていた時間(ミリ秒)。
    activeMs: integer("active_ms").notNull(),
    failureKind: text("failure_kind"),
    // 失敗の詳しい理由。捨てた試みでは、捨てた理由。
    failureDetail: text("failure_detail"),
    // 人が承認した設定の JSON の文字列。形は domain の `ApprovedConfig`。承認するまでは NULL。
    approval: text("approval"),
    // 承認で、案の `CLAUDE.md` を足すとしたか。0 か 1。承認するまでは 0。
    // 既定値を DB に持つのは、行のある表に NOT NULL の列を、1つのマイグレーションで足すため。
    approvalClaudeMd: integer("approval_claude_md", { mode: "boolean" })
      .notNull()
      .default(false),
    // 確かめが読んだコミット。確かめるまでは NULL。
    verifiedSha: text("verified_sha"),
    // PR にするために作ったコミット。作るまでは NULL。
    commitSha: text("commit_sha"),
    // 確かめで流したコマンドと結果の JSON の文字列。形は domain の `VerificationRecord`。まだなければ NULL。
    verification: text("verification"),
    // 人に見せる知らせの JSON の文字列。形は domain の `PreparationNotice`。なければ NULL。
    notice: text("notice"),
    // PR のブランチ。作るまでは NULL。
    branch: text("branch"),
    prNumber: integer("pr_number"),
    prUrl: text("pr_url"),
    // UTC のミリ秒。DB の既定値は付けない。時刻の SSOT は Clock の ports である。
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
    // 終わった時刻。終わるまでは NULL。
    finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
  },
  (table) => [
    // リポジトリの最新の試みを選ぶ(`latest`)。5秒ごとの状態の読み出しと15秒ごとの着手の確かめが、履歴の長さによらず、1行ずつだけ読むため。
    // ID を持たない行は、名前で見分けるので、この索引では引けない。持つ行が、ほとんどである。
    index("repository_preparations_github_id_created_at_idx").on(
      table.githubId,
      table.createdAt,
      table.id,
    ),
  ],
);

// 振った値を覚えておくテーブル。名前ごとに、最後に振った値を1行で持つ。
// 行の最大 + 1 で振ると、一番大きい値の行を完全に消した後に、同じ値を再び振ってしまうため。
export const counters = sqliteTable("counters", {
  name: text("name").primaryKey(),
  lastValue: integer("last_value").notNull(),
});

// 実行1回の記録。作業項目ごとに、実行のたびに1行を足す。
// 作業項目を完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const runs = sqliteTable(
  "runs",
  {
    id: text("id").primaryKey(),
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    workItemId: text("work_item_id")
      .notNull()
      .references(() => workItems.id),
    // 同じ作業項目の何回目の実行か。1 から数える。
    attempt: integer("attempt").notNull(),
    // 実行したリポジトリの正式な表記(owner/name)。
    repository: text("repository").notNull(),
    branch: text("branch").notNull(),
    // 作業を始める前のコミット。決まるまでは NULL。
    startSha: text("start_sha"),
    // 段階、結果、失敗の種類は、CHECK を付けない(docs/development/database.md の「列と制約の決まり」)。
    phase: text("phase").notNull(),
    fixCount: integer("fix_count").notNull(),
    result: text("result").notNull(),
    failureKind: text("failure_kind"),
    failureDetail: text("failure_detail"),
    // 最後の検証で通らなかった検証の名前(`.afk-factory/config.json` の `checks` の `name`)。通ったか、検証の前なら NULL。
    failedCheck: text("failed_check"),
    // UTC のミリ秒。DB の既定値は付けない。時刻の SSOT は Clock の ports である。
    startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
    // 終わった時刻。終わるまでは NULL。
    finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
    // 実行が動いていた時間(ミリ秒)。setup と checks のコマンドの時間を含む。
    activeMs: integer("active_ms").notNull(),
    // 最後に知らされた、セッションの費用の合計(米ドル)。合計を知らせずに終わった起動の分は含まないので、実際より小さいことがある。
    costUsd: real("cost_usd").notNull(),
    sessionId: text("session_id"),
    prNumber: integer("pr_number"),
    prUrl: text("pr_url"),
    // 拡張の記録の JSON 文字列。保存先は中身を読まない。
    extensions: text("extensions"),
    // 一時停止の理由。値は domain が決める。一時停止していなければ NULL。
    pauseReason: text("pause_reason"),
    // 一時停止した時刻。UTC のミリ秒。一時停止していなければ NULL。
    // 中止した実行は、止めた時刻を残す。中止を元に戻したときの、一時停止の時刻にするため。
    pausedAt: integer("paused_at", { mode: "timestamp_ms" }),
    // 利用の上限が解けると知らされた時刻。UTC のミリ秒。利用の上限で一時停止していないか、知らされていなければ NULL。
    resumeAt: integer("resume_at", { mode: "timestamp_ms" }),
    // 利用者が「再開」を押した時刻。UTC のミリ秒。押していなければ NULL。
    resumeRequestedAt: integer("resume_requested_at", { mode: "timestamp_ms" }),
    // 一時停止していた時間の合計(ミリ秒)。再開するたびに足す。画面の、進行中の経った時間から除く。
    // 既定値 0 を付けるのは、行のある表に NOT NULL の列を、1つのマイグレーションで足すため。
    pausedMs: integer("paused_ms").notNull().default(0),
    // 準備のときに知った、PR の向き先(既定のブランチ)。再開のときに、ネットワークに出ずに使う。
    // 準備を終えていない実行と、この列を足す前に準備した実行は NULL。
    defaultBranch: text("default_branch"),
    // CI のファイルの変更で止めたコミット（検証したコミット）。止めたことがなければ NULL。
    heldSha: text("held_sha"),
    // CI のファイルの変更で止めた時刻。UTC のミリ秒。止めたことがなければ NULL。
    heldAt: integer("held_at", { mode: "timestamp_ms" }),
    // 人が「承認して進める」を押したコミット。承認していなければ NULL。止め直すときに NULL に戻す。
    pushAllowedSha: text("push_allowed_sha"),
    // 人が承認した時刻。UTC のミリ秒。承認していなければ NULL。
    pushAllowedAt: integer("push_allowed_at", { mode: "timestamp_ms" }),
    // PR をマージせずに閉じた理由。値は domain が決め(`CLOSE_REASONS`)、CHECK を付けない。まだ選んでいなければ NULL。
    // 実行ごとに持つ。やり直すと新しい実行ができ、前の実行の理由は残るため。
    closeReason: text("close_reason"),
    // PR に人が足したコミットの数。マージを見つけたときに数える。数えていないか、数えられなければ NULL。
    humanCommitCount: integer("human_commit_count"),
    // 初期設定の実行の、設定の案。仕上げた案の JSON の文字列で、形は domain の `ConfigDraft`。案作りを終えるまで、初期設定でない実行は NULL。
    setupDraft: text("setup_draft"),
    // 承認を待つ一時停止に入るたびに上げる版。初期設定でない実行は 0 のまま。
    // 既定値 0 を付けるのは、行のある表に NOT NULL の列を、1つのマイグレーションで足すため。
    setupVersion: integer("setup_version").notNull().default(0),
    // 人が承認した設定の JSON の文字列。形は domain の `SetupApproval`(承認した版と、設定と、`CLAUDE.md` を足すか)。承認するまでは NULL。
    setupApproval: text("setup_approval"),
    // 検証が通らずに承認を待つ一時停止へ戻った理由の JSON の文字列。形は domain の `SetupNotice`。戻っていなければ NULL。
    setupNotice: text("setup_notice"),
    // 検証で流したコマンドと結果の JSON の文字列。形は domain の `VerificationRecord`。検証を通るまでは NULL。
    setupVerification: text("setup_verification"),
  },
  (table) => [
    // 外部キーの子の列に索引を置く。作業項目を完全に消すときの確かめと、作業項目ごとの読み出しが、表を総なめにしないため。
    index("runs_work_item_id_idx").on(table.workItemId),
    // 進行中と一時停止の実行を、5秒ごとの状態の読み出しと15秒ごとの着手の確かめで探す。増え続ける実行を総なめにしないため。
    index("runs_result_started_at_idx").on(
      table.result,
      table.startedAt,
      table.id,
    ),
  ],
);

// 作業項目の状態の移り変わりの履歴。状態を移すたびに、状態と同じトランザクションで1行足す。
// 作業項目の状態の列は、今の値の写しとして残す。
// 作業項目を完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const workItemStatusChanges = sqliteTable(
  "work_item_status_changes",
  {
    // 足した順の通し番号。同じ時刻の移り変わりでも、順を崩さないため。
    // AUTOINCREMENT にし、消した番号を使い直さない。手で書いた SQL のマイグレーションからも足せるよう、ID を作らずに済む整数にする。
    id: integer("id").primaryKey({ autoIncrement: true }),
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    workItemId: text("work_item_id")
      .notNull()
      .references(() => workItems.id),
    // 状態、理由、変えた者は、CHECK を付けない(同上)。値は domain が決める。
    fromStatus: text("from_status").notNull(),
    toStatus: text("to_status").notNull(),
    // 移した時刻。UTC のミリ秒。DB の既定値は付けない。
    changedAt: integer("changed_at", { mode: "timestamp_ms" }).notNull(),
    // 移り変わりに関わる実行。やり直すのように、実行に関わらない移り変わりでは NULL。
    runId: text("run_id").references(() => runs.id),
    reason: text("reason").notNull(),
    actor: text("actor").notNull(),
  },
  (table) => [
    // 外部キーの子の列に索引を置く。作業項目と実行を完全に消すときの外部キーの確かめが、表を総なめにしないため。
    index("work_item_status_changes_work_item_id_idx").on(table.workItemId),
    index("work_item_status_changes_run_id_idx").on(table.runId),
  ],
);

// 実行の worktree と、複製のローカルのブランチを、後で片付ける予定。片付けたら行を消す。
// 作業項目を完全に消して実行の行が消えた後も残すので、外部キーを付けない。
export const runCleanups = sqliteTable("run_cleanups", {
  runId: text("run_id").primaryKey(),
  // worktree を作った複製の、リポジトリの正式な表記(owner/name)。
  repository: text("repository").notNull(),
  branch: text("branch").notNull(),
  // 実行のフォルダ(ログ、差分、拡張を含む)ごと消すか。完全に消した作業項目の実行だけが真。
  removeRunFolder: integer("remove_run_folder", { mode: "boolean" }).notNull(),
  // この時刻を過ぎたら片付ける。UTC のミリ秒。DB の既定値は付けない。
  dueAt: integer("due_at", { mode: "timestamp_ms" }).notNull(),
});

// gh で読んだ、登録の候補の一覧。`id` が常に 1 の 1 行だけを持つ。読み直すたびに、行を丸ごと置き換える。
// 中身は、候補の並び(ID、正式な名前、非公開か)の JSON 文字列。読み戻すときに zod で形を確かめる。
// 候補が 0 件でも、読んだ時刻を覚えるために行を書く。
export const repositoryCandidateCache = sqliteTable(
  "repository_candidate_cache",
  {
    id: integer("id").primaryKey(),
    // 読んだ時刻。UTC のミリ秒。DB の既定値は付けない。
    fetchedAt: integer("fetched_at", { mode: "timestamp_ms" }).notNull(),
    items: text("items").notNull(),
  },
);

// ファクトリー全体の設定。`id` が常に 1 の 1 行だけを持つ。行がなければ既定値として扱う(domain の `DEFAULT_FACTORY_SETTINGS`)。
export const factorySettings = sqliteTable("factory_settings", {
  id: integer("id").primaryKey(),
  autoRun: integer("auto_run", { mode: "boolean" }).notNull(),
  // 既定値 true を DB に持たせるのは、行のある表に NOT NULL の列を、1つのマイグレーションで足すため。
  keepAwake: integer("keep_awake", { mode: "boolean" }).notNull().default(true),
  timeLimitMinutes: integer("time_limit_minutes").notNull(),
  budgetUsd: real("budget_usd").notNull(),
  usageThresholdPercent: integer("usage_threshold_percent").notNull(),
  reviewBacklogLimit: integer("review_backlog_limit").notNull(),
  // 読むだけの実行の上限。後から足した列なので、既存の行には既定値が入る(domain の `DEFAULT_FACTORY_SETTINGS` と同じ値)。
  readOnlyTimeLimitMinutes: integer("read_only_time_limit_minutes")
    .notNull()
    .default(10),
  readOnlyBudgetUsd: real("read_only_budget_usd").notNull().default(2),
});
