// テーブル定義。drizzle-kit が読んで、マイグレーションの SQL を作る。
// drizzle-kit が解決できない恐れがあるので、`@/` を import しない。
// 「ない」に意味がある列のほかは、NOT NULL にする。NULL が何を表すかは、列のコメントか、docs/development/database.md のそれぞれの表にある。
// 種別と状態に CHECK を、並び順に UNIQUE を付けない理由と、STRICT テーブルにしない理由は、
// docs/development/database.md の「列と制約の決まり」にある。

import { isNotNull, isNull, sql } from "drizzle-orm";
import {
  type AnySQLiteColumn,
  blob,
  index,
  integer,
  primaryKey,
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
    // タスク自身の値を最後に変えた時刻。UTC のミリ秒。DB の既定値は付けない。
    // 並び順の変更では変えない。並べ替えは全件の振り直しで、全件の更新日時が並べ替えの時刻になるため。
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
    // 削除の印を付けた時刻。UTC のミリ秒。NULL なら生きているタスク。DB の既定値は付けない。
    // 削除から30日を過ぎた行は、サーバーが完全に消す(docs/development/database.md の「削除」)。
    deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
    // 属するプロダクト。NULL なら未定で、正式な状態として扱う。
    // 消したプロダクトの ID も残す(生の値)。プロダクトを戻したときに、タスクも戻るようにするため。
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    productId: text("product_id").references(() => products.id),
    // 作った順の通し番号。1 から振り、消したタスクの番号を再び使わない(`counters` を参照)。
    number: integer("number").notNull(),
    // 利用者が選んだリポジトリの正式な表記(owner/name)。NULL なら選んでいない。
    // ID ではなく表記で持つ。リポジトリは外すと行を消し、元に戻すと新しい ID で登録し直すため。
    // 表記で持てば、外して元に戻したときに、選んだリポジトリも戻る。
    repository: text("repository"),
    // 完了か中止になった時刻。UTC のミリ秒。NULL なら終わっていない。
    // 終わった状態に移すときに書き、終わった状態から出すときに NULL に戻す。終了の一覧は、この新しい順に並べる。
    finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
    // 不具合のタスクが、その原因として結んだタスク。NULL なら結んでいない。種別が不具合のタスクだけが持つ(domain が決める)。
    // 自分自身を指す外部キー。ON DELETE の動作は付けない。原因のタスクを完全に消すときは、先にこの列を NULL に戻す。
    causedByWorkItemId: text("caused_by_work_item_id").references(
      (): AnySQLiteColumn => workItems.id,
    ),
    // 人が選んだパターン。値は domain が決め(`flow-pattern.ts`)、CHECK を付けない(docs/development/database.md の「列と制約の決まり」)。
    // NULL なら、種別の既定のパターンを使う。人が既定と別のパターンを選んだときだけ、値を書く。
    pattern: text("pattern"),
    // パターンを選んだもの(`human` か `factory`)。値は domain が決め(`flow-pattern.ts`)、CHECK を付けない。
    // NULL なら、誰も選んでいない。既存の行は NULL のまま残し、埋め戻さない。
    patternChosenBy: text("pattern_chosen_by"),
    // ファクトリーがパターンを選んだ理由の文。選んだものが `factory` のときだけ持つ。NULL なら理由がない。
    patternReason: text("pattern_reason"),
    // ファクトリーがパターンを選んだときに、間違えると戻しにくい変更と判断したか。理由と一緒に書き、一緒に消す。NULL なら判断していない。
    patternHardToUndo: integer("pattern_hard_to_undo", { mode: "boolean" }),
    // ファクトリーが、今の文について、パターンの判断を試みた印。試みたときの `updated_at` と同じ値を書く。UTC のミリ秒。DB の既定値は付けない。
    // `updated_at` と食い違えば、文が変わったか、試みていないので、判断の対象になる。NULL なら試みていない。
    patternJudgedAt: integer("pattern_judged_at", { mode: "timestamp_ms" }),
    // タイトルか説明を最後に変えた時刻。UTC のミリ秒。DB の既定値は付けない。
    // `updated_at` は、種別、プロダクト、リポジトリ、原因のタスク、開始日時、「録画を残す」を変えても進むので、文が変わったかは、この列で決める。
    // NULL なら、登録の後に、文を変えたことがない(この列を足す前の変更も含む)。既存の行は NULL のまま残し、埋め戻さない。
    textUpdatedAt: integer("text_updated_at", { mode: "timestamp_ms" }),
    // 開始日時。UTC のミリ秒。この時刻が来るまで着手しない。DB の既定値は付けない。
    // NULL なら待たない。過ぎた後も消さない。
    startAfter: integer("start_after", { mode: "timestamp_ms" }),
    // 「録画を残す」の入切。着手のときに、実行(`runs.recording`)に写す。種別やリポジトリの設定によらず持てる。
    // 既定値 0 を付けるのは、行のある表に NOT NULL の列を、1つのマイグレーションで足すため。この列を足す前のタスクは切になる。
    recording: integer("recording", { mode: "boolean" })
      .notNull()
      .default(false),
    // 初期設定で、Docker を使う設定を書くか。登録のときにだけ書く。真を持つのは、初期設定のタスクだけで、決まりは domain が持つ。
    // 既定値 0 を付ける訳は、`recording` と同じ。
    docker: integer("docker", { mode: "boolean" }).notNull().default(false),
  },
  (table) => [
    uniqueIndex("work_items_number_unique").on(table.number),
    // 終了の一覧を、終わった新しい順に、件数を区切って読む。並べ替えのために、表を総なめにしないため。
    index("work_items_finished_at_idx").on(table.finishedAt),
    // 外部キーの子の列に索引を置く。プロダクトを完全に消すときの外部キーの確かめと、
    // 属するタスクの件数の読み出しが、表を総なめにしないため。
    index("work_items_product_id_idx").on(table.productId),
    // 状態ごとの件数(確認待ちと一時停止)を、5秒ごとの状態の読み出しと15秒ごとの着手の確かめで数える。表を総なめにしないため。
    index("work_items_status_idx").on(table.status),
    // 外部キーの子の列に索引を置く。原因のタスクを完全に消すときの確かめと、原因のタスクから不具合のタスクを引く読み出しと、
    // 後から不具合が見つかった割合の数え上げが、表を総なめにしないため。
    index("work_items_caused_by_idx").on(table.causedByWorkItemId),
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
    // 拡張リポジトリの正式な owner/name と GitHub の ID。2つとも NULL か、2つとも値を持つ。
    // repositories の行にはしない。そこの行は、設定のファイルの確かめの対象で、タスクが選べるため。
    // 複数のプロダクトが、同じ拡張リポジトリを持ってよい。作業するリポジトリとの排他は、保存先のトランザクションが守る。
    extensionFullName: text("extension_full_name"),
    extensionGithubId: text("extension_github_id"),
    // Issue のラベルの接頭辞。NULL ならファクトリー全体の接頭辞(`factory_settings.issue_label_prefix`)を使う。
    // 値の決まりは domain が持つ。CHECK を付けない。
    issueLabelPrefix: text("issue_label_prefix"),
    // 1回の実行の時間(分)と金額(米ドル)の上限の上書き。NULL なら、ファクトリー全体の設定の値を使う。
    // 値の決まりは domain が持つ。CHECK を付けない。
    timeLimitMinutes: integer("time_limit_minutes"),
    budgetUsd: real("budget_usd"),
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

// 振った値を覚えておくテーブル。名前ごとに、最後に振った値を1行で持つ。
// 行の最大 + 1 で振ると、一番大きい値の行を完全に消した後に、同じ値を再び振ってしまうため。
export const counters = sqliteTable("counters", {
  name: text("name").primaryKey(),
  lastValue: integer("last_value").notNull(),
});

// 実行1回の記録。タスクごとに、実行のたびに1行を足す。
// タスクを完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const runs = sqliteTable(
  "runs",
  {
    id: text("id").primaryKey(),
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    workItemId: text("work_item_id")
      .notNull()
      .references(() => workItems.id),
    // 同じタスクの何回目の実行か。1 から数える。
    attempt: integer("attempt").notNull(),
    // 実行したリポジトリの正式な表記(owner/name)。
    repository: text("repository").notNull(),
    // 実行したリポジトリの GitHub の ID(GraphQL のノードの ID)。着手のときに、プロダクトに登録した行から写す。
    // 登録に ID がないときと、この列を足す前の実行は NULL。PR を作った実行の PR を、どのリポジトリの PR かで確かめるのに使う。
    repositoryId: text("repository_id"),
    branch: text("branch").notNull(),
    // 作業を始める前のコミット。決まるまでは NULL。
    startSha: text("start_sha"),
    // 段階、結果、失敗の種類は、CHECK を付けない(docs/development/database.md の「列と制約の決まり」)。
    phase: text("phase").notNull(),
    fixCount: integer("fix_count").notNull(),
    result: text("result").notNull(),
    failureKind: text("failure_kind"),
    failureDetail: text("failure_detail"),
    // 要件か設計の工程が上限で失敗したときの、届いた上限(工程、金額か時間か、工程の上限か実行の上限か)の JSON 文字列。
    // ほかの失敗と、この列を足す前の失敗では NULL。上限の額は入れない。
    limitStop: text("limit_stop"),
    // 最後の検証で通らなかった検証の名前(`.afktory/config.json` の `checks` の `name`)。通ったか、検証の前なら NULL。
    failedCheck: text("failed_check"),
    // UTC のミリ秒。DB の既定値は付けない。時刻の SSOT は Clock の ports である。
    startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
    // 終わった時刻。終わるまでは NULL。
    finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
    // 実行が動いていた時間(ミリ秒)。エージェントと、設定のファイルに書いたコマンドの時間である。
    activeMs: integer("active_ms").notNull(),
    // 最後に知らされた、セッションの費用の合計(米ドル)。合計を知らせずに終わった起動の分は含まないので、実際より小さいことがある。
    costUsd: real("cost_usd").notNull(),
    // PR 前のレビューの指摘の直しが、この実行で使った金額と時間の合計の JSON 文字列。まだ使っていなければ NULL。
    fixStageSpent: text("fix_stage_spent"),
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
    // push を承認したコミット。承認していなければ NULL。止め直すときに NULL に戻す。
    pushAllowedSha: text("push_allowed_sha"),
    // push を承認した時刻。UTC のミリ秒。承認していなければ NULL。
    pushAllowedAt: integer("push_allowed_at", { mode: "timestamp_ms" }),
    // push の承認を送った入口(`DecisionEntry`)。承認がないか、記録を始める前の承認は null。CHECK は付けない。
    pushAllowedEntry: text("push_allowed_entry"),
    // PR をマージせずに閉じた理由。値は domain が決め(`CLOSE_REASONS`)、CHECK を付けない。まだ選んでいなければ NULL。
    // 実行ごとに持つ。やり直すと新しい実行ができ、前の実行の理由は残るため。
    closeReason: text("close_reason"),
    // PR を閉じて中止かやり直しにした入口。値は domain が決め(`DECISION_ENTRIES`)、CHECK を付けない。閉じていないか、この列より前の行は null。
    closeEntry: text("close_entry"),
    // PR に人が足したコミットの数。マージを見つけたときに数える。数えていないか、数えられなければ NULL。
    humanCommitCount: integer("human_commit_count"),
    // PR のマージのコミットの SHA。マージを見つけたときに、gh が答えれば書く。読めなかったマージと、この列を足す前のマージは NULL で、マージの後の監視の対象にならない。
    mergeCommitSha: text("merge_commit_sha"),
    // マージのコミットの、マージの後の CI の結果。値は domain が決め(`PostMergeCi`)、CHECK を付けない。
    // まだ決まっていないか、マージの後の監視の対象でなければ NULL。決まった後に変わるのは、失敗から成功だけである。
    postMergeCi: text("post_merge_ci"),
    // 修正の実行が指す、PR を作った実行。NULL なら、PR を作る実行である。
    // 修正の実行は、この実行の作業のフォルダと PR を使う。ON DELETE の動作は付けない。
    originRunId: text("origin_run_id").references(
      (): AnySQLiteColumn => runs.id,
    ),
    // 作業のフォルダ(worktree)を持つ実行。入力待ちから続けた実行と、その PR への修正の実行が持つ。
    // 指すのは、連なりの最初の実行(直前の実行ではない)で、修正の実行にも写す。ふつうの実行は NULL。
    // 続きの実行は、自分の作業のフォルダを置かず、この実行のものを使う。ON DELETE の動作は付けない。
    continuesRunId: text("continues_run_id").references(
      (): AnySQLiteColumn => runs.id,
    ),
    // 修正の実行が、始めたときの PR の先頭。この実行が足したコミットの範囲の起点になる。PR を作る実行は NULL。
    baseSha: text("base_sha"),
    // 修正の実行が準備のときに、ファクトリー自身の fetch で知った、既定のブランチの先頭。PR のブランチに既定のブランチを取り込んだ後の、PR の基点を決めるのに使う。
    // PR を作る実行と、この列を足す前の実行と、準備を終えていない修正の実行は NULL。
    targetSha: text("target_sha"),
    // 衝突の解消の実行が、ファクトリーが自動でマージしたコミットを足場にするとき、その前の PR のブランチの先頭。
    // NULL でなければ、この実行の範囲の起点(base_sha)は、ファクトリーが作ったマージのコミットである。公開のときに、この先頭を第1の親にして、きれいなマージのコミットを作る。
    // 衝突の解消でない実行と、PR を作る実行と、準備を終えていない実行は NULL。
    conflictHeadSha: text("conflict_head_sha"),
    // 実行のコマンドを動かした場所(`mac`、`confined`、`sandbox`)。場所が決まったときに書き、前の実行からは写さない。
    // 決まる前に終わった実行と、この列を足す前の実行は NULL。CHECK を付けず、読み戻すときに infrastructure で弾く(docs/development/database.md の「列と制約の決まり」)。
    placeKind: text("place_kind"),
    // この実行が push したコミット。成功で終えた、push をした実行だけが持つ。
    // 答えだけで終えた実行は、頼まれていない衝突の解消を push した実行を除いて、push しないので NULL。GitHub のコメントの受け取りが、PR の先頭と照らす。
    pushedSha: text("pushed_sha"),
    // 着手のときに、タスクのプロダクトに結んであった拡張リポジトリの正式な表記(owner/name)。
    // 結んでいないプロダクトと、プロダクトのないタスクは NULL。着手の後にプロダクトの結びが変わっても、動かさない。
    extensionRepository: text("extension_repository"),
    // 準備のときに読んだ、拡張リポジトリの既定のブランチの先頭のコミット。再開のときに、ネットワークに出ずに拡張を組み直すために持つ。
    // 拡張リポジトリを持たない実行と、準備を終えていない実行は NULL。
    extensionSha: text("extension_sha"),
    // 実行を始めたときに決めた、実行が通る工程のパターン。タスクのパターンは、実行の間に選び直せるので、実行ごとに写す。
    // 続きの実行は連なりの最初の実行から、修正の実行は PR を作った実行から写す。この列を足す前の実行は NULL(種別の既定)。
    // 値は domain が決め、CHECK を付けず、読み戻すときに infrastructure で弾く(docs/development/database.md の「列と制約の決まり」)。
    pattern: text("pattern"),
    // 実行のコミットに付ける署名。実行を足すときの設定(`factory_settings.commit_signature`)の値で、複数行になりうる。
    // 前の実行からは写さず、実行の間に設定が変わっても動かさない。この列を足す前の実行は NULL で、domain が前の名前の行(`UNRECORDED_COMMIT_TRAILER`)を使ったものとして読む(`commitSignatureOf`)。
    commitSignature: text("commit_signature"),
    // 「録画を残す」の入切。着手のときに、タスクの値(`work_items.recording`)から写し、タスクの値が変わっても動かさない。
    // 続きの実行と、文書のやり直しの実行と、修正の実行は、元の実行から写す。
    // 既定値 0 を付けるのは、行のある表に NOT NULL の列を、1つのマイグレーションで足すため。この列を足す前の実行は切になる。
    recording: integer("recording", { mode: "boolean" })
      .notNull()
      .default(false),
    // 調査報告の JSON 文字列。調査の流れの実行だけが、成功で終えるときに書く。ほかの実行と、報告を残せなかった実行は NULL。
    // 形は domain の `InvestigationReport` で、読み戻すときに infrastructure で確かめる(`parseStoredReport`)。
    report: text("report"),
    // レビュー報告の JSON 文字列。レビューの流れの実行だけが、成功で終えるときに書く。ほかの実行と、報告を残せなかった実行は NULL。
    // 形は domain の `ReviewReport` で、読み戻すときに infrastructure で確かめる(`parseStoredReviewReport`)。
    // 調査報告の列(`report`)とは分ける。2つの形を、1つの列に混ぜないため。
    reviewReport: text("review_report"),
    // 実行が push した変更の、大きさと、注意が必要な変更の種類の JSON 文字列。PR を作る実行と修正の実行が、成功で終えるときに書く。
    // 形は domain の `ChangeSummary` で、読み戻すときに infrastructure で確かめる(`parseStoredChangeSummary`)。
    // 書かなかった実行(push しなかった実行、失敗した実行、差分を読めなかった実行)と、この列を足す前の実行と、衝突の解消でも書くようになる前の衝突の解消の実行は NULL。
    changeSummary: text("change_summary"),
    // PR を作った実行が、PR 後のレビューを自動で頼んだ理由の鍵の JSON 配列(`caution`、`many_lines`)。PR にラベルを付けられたときだけ、成功と同じ書き込みで書く。
    // 鍵は domain の `AUTO_REVIEW_REASONS` で、読み戻すときに infrastructure で確かめる(`parseStoredAutoReview`)。
    // 頼まなかった実行(条件に合わない、設定が切れている、人が作った PR の流れ、ラベルを付けられなかった)と、この列を足す前の実行は NULL。
    autoReviewReasons: text("auto_review_reasons"),
    // この実行が PR に公開した、本文のうち、エージェントが書いた文。ファクトリーが足す閉じる行と記録の折りたたみは含まない。
    // PR を作った実行が、自分で PR を作ったときと、修正の実行が、文を置き換えたときに、成功と同じ書き込みで書く。録画か画像を PR に貼る実行は、貼る前にも書く。
    // 修正の実行が、人が書き換えていないかを確かめる控えである。PR ごとに、PR を作った実行と修正の実行のうち、書いた最新の実行のものを使う。
    // 書かなかった実行(文を置き換えなかった実行、失敗した実行、前の流れが作った PR を使った実行)と、この列を足す前の実行は NULL。
    prBody: text("pr_body"),
  },
  (table) => [
    // 外部キーの子の列に索引を置く。タスクを完全に消すときの確かめと、タスクごとの読み出しが、表を総なめにしないため。
    index("runs_work_item_id_idx").on(table.workItemId),
    // 同じく外部キーの子の列。修正の実行から PR を作った実行を引く読み出しと、完全に消すときの確かめが、表を総なめにしないため。
    index("runs_origin_run_id_idx").on(table.originRunId),
    // 同じく外部キーの子の列。続きの実行から作業のフォルダを持つ実行を引く読み出しと、完全に消すときの確かめが、表を総なめにしないため。
    index("runs_continues_run_id_idx").on(table.continuesRunId),
    // PR を作った実行を、PR の番号で引く読み出し(`listPullRequestCreations`)と、修正の実行の push の読み出し(`listConflictResolutions`、`listRevisionPushes`)。リポジトリは、行ごとに ID か表記で絞る。
    index("runs_pr_number_idx").on(table.prNumber),
    // 進行中と一時停止の実行を、5秒ごとの状態の読み出しと15秒ごとの着手の確かめで探す。増え続ける実行を総なめにしないため。
    index("runs_result_started_at_idx").on(
      table.result,
      table.startedAt,
      table.id,
    ),
  ],
);

// 実行が、主のセッションのほかに持つセッション。実行ごとに、役割ごとに1行を持つ。
// 役割は、新しいセッションで始め直せる。行は1つのまま、session_id を替え、終えたセッションの費用を settled_cost_usd に残す。
// 主のセッションは、この表に入れず、実行の行(`runs.session_id`)が持つ。実行の費用(`runs.cost_usd`)と動いた時間(`runs.active_ms`)は、この表の分も含む合計である。
// タスクを完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const runSessions = sqliteTable(
  "run_sessions",
  {
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    runId: text("run_id")
      .notNull()
      .references(() => runs.id),
    // セッションの役割。値は domain が決め(`SECONDARY_SESSION_ROLES`)、CHECK を付けない(同上)。
    role: text("role").notNull(),
    // 起動時に知らされたセッションの ID。知らされる前に終わった起動だけなら NULL。
    sessionId: text("session_id"),
    // この役割の費用の合計(米ドル)。終えたセッションの分(settled_cost_usd)に、いまのセッションが最後に知らせた合計を足した値である。
    // いまのセッションの分は、足さずに置き換える。
    costUsd: real("cost_usd").notNull(),
    // 終えたセッションの費用の合計(米ドル)。新しいセッションで始め直すときに、それまでの cost_usd を写す。始め直したことがなければ 0。
    settledCostUsd: real("settled_cost_usd").notNull(),
    // このセッションの起動に使った時間の合計(ミリ秒)。
    activeMs: integer("active_ms").notNull(),
  },
  (table) => [
    // 実行ごとに、役割ごとに1つ。外部キーの子の列(run_id)が先頭なので、実行ごとの読み出しと完全に消すときの確かめが、表を総なめにしない。
    primaryKey({ columns: [table.runId, table.role] }),
  ],
);

// 実行が、エージェントを起動した記録。起動が `system/init` まで届くたびに、1行を足す。
// `system/init` の前に終わった起動は、claude の版を知らないので、行を持たない。実行の外の起動(登録の前の確かめ)も、持たない。
// 行は足した後、`used_models` と `call_totals` だけを、それぞれ1回書く。ほかの列は書き換えない。タスクを完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const runLaunches = sqliteTable(
  "run_launches",
  {
    // 起動した順の通し番号。同じ時刻の起動でも、順を崩さないため。実行ごとに1,2,…と振るには、足す前に読む必要があるので、表ぜんたいの通し番号にする。
    // AUTOINCREMENT にし、消した番号を使い直さない(`work_item_status_changes.id` と同じ)。
    id: integer("id").primaryKey({ autoIncrement: true }),
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    runId: text("run_id")
      .notNull()
      .references(() => runs.id),
    // 起動の名前。起動の印(`launchMarkerLine`)に書いたものと同じ。値は domain が決め(`LaunchLabel`)、CHECK を付けない(同上)。
    label: text("label").notNull(),
    // 起動した claude の版(`system/init` の `claude_code_version`)。知らされなかったか、版の形でなかったときは NULL。
    claudeCodeVersion: text("claude_code_version"),
    // `system/init` を受けた時刻。UTC のミリ秒。DB の既定値は付けない。
    initializedAt: integer("initialized_at", {
      mode: "timestamp_ms",
    }).notNull(),
    // 起動の鍵。この起動のモデルの呼び出しの記録(`run_api_calls.launch_key`)と結ぶ。NULL の意味は、docs/development/database.md の `run_launches` にある。
    // 外部キーにはしない。`run_launches` の行は、`system/init` の後に足すので、記録の方が先に届くことがある。
    telemetryKey: text("telemetry_key"),
    // ファクトリーが頼んだモデルの別名と effort(`--model`、`--effort`)。頼まなかった起動は NULL。
    // 値は domain が決め(`AGENT_MODEL_ALIASES`、`AGENT_EFFORTS`)、CHECK を付けない。一覧が後で変わっても、記録を読めるようにするため。
    requestedModel: text("requested_model"),
    requestedEffort: text("requested_effort"),
    // `system/init` の `model`。知らされなかったか、名前の形(`AGENT_NAME_PATTERN`)でなかったときは NULL。
    model: text("model"),
    // 起動が実際に呼んだモデルの完全な名前の JSON 配列。`result` を受けたときに、行を足した後で1回だけ書く。
    // NULL は、分からないこと。`result` を受ける前に終わった起動と、`modelUsage` から読めなかった起動である。
    usedModels: text("used_models"),
    // 起動の呼び出しの記録(`run_api_calls`)を、モデルと effort の組ごとに足した集計の JSON 配列(`CallTotal`)。起動が終わったときか、後からの穴埋めで、1回だけ書く。
    // NULL は、起動が終わっていないか、まだ書けていないか、起動の鍵(`telemetry_key`)がなく記録と結べない(後からも埋まらない)こと。空の配列は、終わったが、記録が届かなかったこと。
    callTotals: text("call_totals"),
    // 起動のセッションの ID と、渡した道具の組。次の起動が、直前の起動のキャッシュを読めるかを決めるのに使う。
    // 列を足す前の行は NULL。組の値は domain が決め(`LaunchToolSet`)、CHECK を付けない(同上)。
    sessionId: text("session_id"),
    toolSet: text("tool_set"),
  },
  (table) => [
    // 外部キーの子の列に索引を置く。実行ごとの読み出しと、完全に消すときの外部キーの確かめが、表を総なめにしないため。
    // 主キーは通し番号なので、`work_item_status_changes` と同じく、実行の列は別の索引にする。
    index("run_launches_run_id_idx").on(table.runId),
  ],
);

// エージェントがモデルを1回呼んだ記録。エージェントが送る OpenTelemetry のログのうち、`api_request` と `api_error` だけを、許した列だけ残す。
// 読むための内訳で、費用と予算と判断の元ではない。数と名前は、送り手が書いたもので、欠けることも、偽ることもある。扱いの SSOT は docs/factory/agent.md の「モデルの呼び出しの記録」。
// 行は足すだけで、書き換えない。タスクを完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const runApiCalls = sqliteTable(
  "run_api_calls",
  {
    // 足した順の通し番号。AUTOINCREMENT にし、消した番号を使い直さない(`run_launches.id` と同じ)。
    id: integer("id").primaryKey({ autoIncrement: true }),
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    runId: text("run_id")
      .notNull()
      .references(() => runs.id),
    // 起動の鍵。起動ごとに、ファクトリーが作る推測できない値。`run_launches.telemetry_key` と同じ値だが、結ばない(`system/init` の前に終わった起動は、`run_launches` の行を持たないため)。
    launchKey: text("launch_key").notNull(),
    // 起動したプロセスの中での、イベントの通し番号。同じ起動の同じ番号は、1行だけ持つ。
    sequence: integer("sequence").notNull(),
    // 種類。値は domain が決め(`AgentApiCallKind`)、CHECK を付けない(同上)。
    kind: text("kind").notNull(),
    // 呼んだ時刻。UTC のミリ秒。DB の既定値は付けない。
    occurredAt: integer("occurred_at", { mode: "timestamp_ms" }).notNull(),
    // 以降の列は、送り手が知らせなかったか、形か範囲に合わなかったときは NULL。
    model: text("model"),
    querySource: text("query_source"),
    // 呼び出しに実際に使われた effort。名前の形(`AGENT_NAME_PATTERN`)だけを確かめ、頼める値の一覧では絞らない。
    effort: text("effort"),
    // サブエージェントの印。主のセッションの呼び出しは NULL。
    agentId: text("agent_id"),
    costUsdMicros: integer("cost_usd_micros"),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    cacheReadTokens: integer("cache_read_tokens"),
    cacheCreationTokens: integer("cache_creation_tokens"),
    contextWindowSize: integer("context_window_size"),
    durationMs: integer("duration_ms"),
    // 失敗の記録だけが持つ。HTTP でない失敗の状態コードは NULL。
    statusCode: integer("status_code"),
    // 失敗の種類。値は domain が決め(`AGENT_ERROR_TYPES`)、CHECK を付けない(同上)。失敗の文は残さない。
    errorType: text("error_type"),
  },
  (table) => [
    // 外部キーの子の列に索引を置く。実行ごとの読み出しと、完全に消すときの外部キーの確かめが、表を総なめにしないため。
    index("run_api_calls_run_id_idx").on(table.runId),
    // 同じ起動の同じ通し番号を、重ねない。再送されても、行が増えない。
    uniqueIndex("run_api_calls_launch_sequence_unique").on(
      table.launchKey,
      table.sequence,
    ),
  ],
);

// PR 前のレビューの記録。PR を作る実装の実行が、PR を作る前に、検証済みのコミットを新しいセッションでレビューしたときに足す。
// 記録するだけで、ファクトリーの動きは変えない。実行ごと、検証済みのコミットごとに1行である。
// タスクを完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const prePrReviews = sqliteTable(
  "pre_pr_reviews",
  {
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    runId: text("run_id")
      .notNull()
      .references(() => runs.id),
    // レビューした、検証済みのコミット。
    headSha: text("head_sha").notNull(),
    // 結果。値は domain が決め(`PRE_PR_REVIEW_OUTCOMES`)、CHECK を付けない(同上)。
    outcome: text("outcome").notNull(),
    // 失敗か見送りの理由。値は domain が決める(`pre-pr-review.ts`)。レビューした行は NULL。
    reason: text("reason"),
    // レビュー報告の JSON 文字列。レビューした行だけが持つ。ほかは NULL。
    // 形は domain の `ReviewReport` で、読み戻すときに infrastructure で確かめる(`parseStoredReviewReport`)。
    report: text("report"),
    // このレビューが使った金額(米ドル)。役割のセッションの費用の合計から、前の記録の合計を引いた値。前の入口が途中で止まって記録を書かなかった分も含む。見送った行は 0。
    costUsd: real("cost_usd").notNull(),
    // このレビューが使った時間(ミリ秒)。同じく前後の差。見送った行は 0。
    activeMs: integer("active_ms").notNull(),
    // このレビューの読む起動が、作業のフォルダの外を読んだ数(自分の patch のファイルを除く)。確かめるだけで、画面には出さない。見送った行と、読む起動がなかった行は 0。
    outsideReadCount: integer("outside_read_count").notNull(),
    // 設定の「PR 前のレビュー」が切れていたのに、対象にした理由。`caution`(注意が必要な変更)、`size`(大きい変更)、`requirements`(人が承認した要件の受け入れ条件がある)のどれか。設定が入っていたときは NULL。値は DB では検査せず、読み戻すときに確かめる。
    forcedReason: text("forced_reason"),
    // 設計で分けたサブタスクのうち、最後にレビューに着いたサブタスクか。ほかの実行と、この列を足す前の行は NULL。
    lastChild: integer("last_child", { mode: "boolean" }),
    // 記録した時刻。UTC のミリ秒。
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    // 実行ごとに、検証済みのコミットごとに1つ。外部キーの子の列(run_id)が先頭なので、実行ごとの読み出しと完全に消すときの確かめが、表を総なめにしない。
    primaryKey({ columns: [table.runId, table.headSha] }),
  ],
);

// PR 前のレビューの読み手。当てはまる観点が増えたときは、いくつもの読み手が、別々のセッションで読む。
// 1人目を起こす前に、割り振りの行をすべて足し、終えるたびに結果を書く。一時停止の後に、終えた読み手の結果を使って、残りから続けるためである。
// タスクを完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const prePrReviewReaders = sqliteTable(
  "pre_pr_review_readers",
  {
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    runId: text("run_id")
      .notNull()
      .references(() => runs.id),
    // レビューする、検証済みのコミット。
    headSha: text("head_sha").notNull(),
    // 起こす順。0 は、いつもの観点を見る読み手である。
    index: integer("reader_index").notNull(),
    // 見させる観点の ID。空白で区切る。値は domain が決める(`REVIEW_ASPECTS`)。
    aspects: text("aspects").notNull(),
    // 結果。`finished`、`failed`、`not_started`。まだ終えていなければ NULL。値は domain が決め、CHECK を付けない(同上)。
    outcome: text("outcome"),
    // 終えられなかった理由。値は domain が決める(`PRE_PR_REVIEW_FAILURE_REASONS`)。ほかの行は NULL。
    reason: text("reason"),
    // まとめる前の報告の JSON 文字列。終えた行だけが持つ。形は `pre_pr_reviews.report` と同じである。
    report: text("report"),
    // この読み手が使った金額(米ドル)と時間(ミリ秒)。途中で止まった分も含む。まだ終えていない行は 0。
    costUsd: real("cost_usd").notNull(),
    activeMs: integer("active_ms").notNull(),
    // 割り振りを決めた時刻。UTC のミリ秒。
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    // 外部キーの子の列(run_id)が先頭なので、実行ごとの読み出しと完全に消すときの確かめが、表を総なめにしない。
    primaryKey({ columns: [table.runId, table.headSha, table.index] }),
  ],
);

// PR 前のレビューの、いくつもの読み手の指摘をまとめた結果。まとめ役を起こすか、残りが足りずに起こさなかったときに、1行書く。
// タスクを完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const prePrReviewCoordinations = sqliteTable(
  "pre_pr_review_coordinations",
  {
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    runId: text("run_id")
      .notNull()
      .references(() => runs.id),
    // レビューした、検証済みのコミット。
    headSha: text("head_sha").notNull(),
    // 結果。`finished`、`failed`、`not_started`。値は domain が決め、CHECK を付けない(同上)。
    outcome: text("outcome").notNull(),
    // 終えられなかった理由。値は domain が決める。ほかの行は NULL。
    reason: text("reason"),
    // 落とした指摘と、その理由と、起きないことを示すコードの場所の JSON 文字列。終えた行だけが持つ。形は domain の `DroppedFinding` である。
    dropped: text("dropped"),
    // 1つにまとめた指摘の組の JSON 文字列。終えた行だけが持つ。形は domain の `MergedFindings` である。
    merged: text("merged"),
    // まとめ役が使った金額(米ドル)と時間(ミリ秒)。途中で止まった分も含む。
    costUsd: real("cost_usd").notNull(),
    activeMs: integer("active_ms").notNull(),
  },
  (table) => [
    // 外部キーの子の列(run_id)が先頭なので、完全に消すときの確かめが、表を総なめにしない。
    primaryKey({ columns: [table.runId, table.headSha] }),
  ],
);

// PR 前のレビューの指摘を直した記録。PR 前のレビューが指摘を見つけた実行が、PR を作る前に、実装のセッションで直すか、直さない理由を答えさせたときに足す。
// 実行ごと、レビューした検証済みのコミットごとに1行である。エージェントを起こす前に、途中(`started`)の行を足し、終えたら結果(`finished`)に書き換える。
// タスクを完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const prePrReviewFixes = sqliteTable(
  "pre_pr_review_fixes",
  {
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    runId: text("run_id")
      .notNull()
      .references(() => runs.id),
    // レビューした、検証済みのコミット。`pre_pr_reviews` の同じコミットの行が、指摘の報告を持つ。
    headSha: text("head_sha").notNull(),
    // 状態。`started`(直しの途中)か `finished`(終えた)。値は domain が決め、CHECK を付けない(同上)。
    state: text("state").notNull(),
    // 結果。`fixed`(コミットを残した)か `not_fixed`(残さなかった)。途中の行は NULL。値は domain が決める(`pre-pr-review-fix.ts`)。
    outcome: text("outcome"),
    // コミットを残さなかった理由。`fixed` の行と、エージェントが直さないと決めただけの行は NULL。値は domain が決める。
    reason: text("reason"),
    // コミットを残した行だけが持つ、検証を通った新しい先頭のコミット。
    fixedHeadSha: text("fixed_head_sha"),
    // 指摘ごとの扱いの JSON 文字列。報告の指摘と同じ並びである。途中の行は NULL。形は domain の `PrePrFindingDecision` で、読み戻すときに infrastructure で確かめる。
    findings: text("findings"),
    // 直しが使った金額(米ドル)。実行の合計の、直す前後の差。途中の行と、直しを始めなかった行は 0。
    costUsd: real("cost_usd").notNull(),
    // 直しが使った時間(ミリ秒)。同じく前後の差。
    activeMs: integer("active_ms").notNull(),
    // 直しを始めた時刻。UTC のミリ秒。
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    // 実行ごとに、レビューしたコミットごとに1つ。外部キーの子の列(run_id)が先頭なので、実行ごとの読み出しと完全に消すときの確かめが、表を総なめにしない。
    primaryKey({ columns: [table.runId, table.headSha] }),
  ],
);

// PR を作った後の修正で解けたと確かめた、PR 前のレビューの指摘。修正の実行のエージェントが答えたコミットを、ファクトリーが確かめたときに足す。
// PR を作った実行と、レビューしたコミットと、指摘の番号ごとに1行である。同じ PR のどの修正の実行も、同じ行を読む。
// タスクを完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const prePrLaterResolutions = sqliteTable(
  "pre_pr_later_resolutions",
  {
    // 確かめた修正の実行ではなく、PR を作った実行。ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    runId: text("run_id")
      .notNull()
      .references(() => runs.id),
    // レビューした、検証済みのコミット。`pre_pr_review_fixes` の同じ組の行が、指摘ごとの扱いを持つ。
    headSha: text("head_sha").notNull(),
    // 報告の指摘の番号。1 から数える。
    finding: integer("finding").notNull(),
    // 解いたコミットの、完全な SHA。今の PR の並びにあるかは、読むたびに確かめる。
    commitSha: text("commit_sha").notNull(),
    // 確かめた時刻。UTC のミリ秒。
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    // 外部キーの子の列(run_id)が先頭なので、実行ごとの読み出しと完全に消すときの確かめが、表を総なめにしない。
    primaryKey({ columns: [table.runId, table.headSha, table.finding] }),
  ],
);

// ミューテーションテストの記録。リポジトリの設定に `mutation` がある実行が、PR 前のレビューの直前にコマンドを流したか、流さなかったときに書く。レビューをしない実行も、流さなかった理由を書く。
// 実行ごと、検証済みのコミットごとに1行である。流す前に、途中(`started`)の行を書き、終えたら結果(`finished`)に書き換える。
// タスクを完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const runMutationTests = sqliteTable(
  "run_mutation_tests",
  {
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    runId: text("run_id")
      .notNull()
      .references(() => runs.id),
    // コマンドを流したか、流さないと決めた、検証済みのコミット。
    headSha: text("head_sha").notNull(),
    // 状態。`started`(途中)か `finished`(終えた)。値は domain が決め(`MutationTest`)、CHECK を付けない(同上)。
    state: text("state").notNull(),
    // 結果。`reported`(報告を読めた)か `no_result`(結果がない)。途中の行は NULL。値は domain が決める。
    outcome: text("outcome"),
    // 結果がない理由。値は domain が決める(`MUTATION_TEST_REASONS`)。`no_result` の行だけが持つ。
    reason: text("reason"),
    // 変えた行に重なる変異の数。状態によらず数える。`reported` の行だけが持つ。
    mutantCount: integer("mutant_count"),
    // PR 前のレビューに渡した、生き残った変異の数。`reported` の行だけが持つ。
    handedCount: integer("handed_count"),
    // 始めた時刻。UTC のミリ秒。
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    // 外部キーの子の列(run_id)が先頭なので、実行ごとの読み出しと完全に消すときの確かめが、表を総なめにしない。
    primaryKey({ columns: [table.runId, table.headSha] }),
  ],
);

// 録画の記録。リポジトリの設定に `recording` があり、「録画を残す」が入の実行が、画面のコードを変えた PR を作るか更新する直前に、コマンドを流したか、流せなかったときに書く。
// 実行ごとに1行である。流す前に、途中(`started`)の行を書き、終えたら結果(`finished`)に書き換える。別のコミットで録り直したときは、置き換える。
// タスクを完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const runRecordings = sqliteTable("run_recordings", {
  // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
  runId: text("run_id")
    .primaryKey()
    .references(() => runs.id),
  // 録ったか、録ろうとした、検証済みのコミット。
  headSha: text("head_sha").notNull(),
  // 状態。`started`(途中)か `finished`(終えた)。値は domain が決め(`RunRecording`)、CHECK を付けない(同上)。
  state: text("state").notNull(),
  // 結果。`recorded`(録れた)か `not_recorded`(録れなかった)。途中の行は NULL。値は domain が決める。
  outcome: text("outcome"),
  // 録れなかった理由。値は domain が決める(`RECORDING_REASONS`)。`not_recorded` の行だけが持つ。
  reason: text("reason"),
  // コマンドの後に、作業のフォルダを戻せず、まだ片づけていないか。再開した実行が、検証の前に、`head_sha` へ戻してから偽にする。
  needsRestore: integer("needs_restore", { mode: "boolean" })
    .notNull()
    .default(false),
  // 始めた時刻。UTC のミリ秒。
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

// 画面の撮影の記録。リポジトリの設定に `recording.screenshots` があり、見本のある設計で実装した実行が、画面のコードを変えた PR を作るか更新する直前に、コマンドを流したか、流せなかったときに書く。
// 実行ごとに1行である。流す前に、途中(`started`)の行を書き、終えたら結果(`finished`)に書き換える。別のコミットで撮り直したときは、置き換える。
// 録画の記録(`run_recordings`)とは、有無も、途中の状態も、別々に動くので、表を分ける。
// タスクを完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const runScreenshots = sqliteTable("run_screenshots", {
  // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
  runId: text("run_id")
    .primaryKey()
    .references(() => runs.id),
  // 撮ったか、撮ろうとした、検証済みのコミット。
  headSha: text("head_sha").notNull(),
  // 状態。`started`(途中)か `finished`(終えた)。値は domain が決め(`RunScreenshots`)、CHECK を付けない(同上)。
  state: text("state").notNull(),
  // 結果。`captured`(すべて撮れた)、`partial`(一部)、`not_captured`(撮れなかった)。途中の行は NULL。値は domain が決める。
  outcome: text("outcome"),
  // 撮れなかったか、一部しか撮れなかった理由。値は domain が決める(`SCREENSHOT_REASONS`)。`captured` と途中の行は NULL。
  reason: text("reason"),
  // 並べて見る見本を持つ、設計を書いた実行。サブタスクでは、親のタスクの実行を指す。
  // 外部キーを付けない。付けると、残ったサブタスクの行のために、親のタスクを完全に消せなくなる。
  mockupRunId: text("mockup_run_id").notNull(),
  // 撮ったときに、人がその設計を承認していたか。
  mockupApproved: integer("mockup_approved", { mode: "boolean" }).notNull(),
  // 画面の名前と、幅ごとの画像の有無の JSON。並びは、画像の番号の順。`captured` と `partial` の行だけが持つ。
  screens: text("screens"),
  // コマンドの後に、作業のフォルダを戻せず、まだ片づけていないか。再開した実行が、検証の前に、`head_sha` へ戻してから偽にする。
  needsRestore: integer("needs_restore", { mode: "boolean" })
    .notNull()
    .default(false),
  // 始めた時刻。UTC のミリ秒。
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

// PR の本文の確認の結果。PR を作るか書き換える実行が、本文に書いたコマンドと主張を、記録と照らしたときに足す。
// 記録するだけで、ファクトリーの動きは変えない。実行ごとに1行で、再開した実行は、同じ行を置き換える。
// タスクを完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const prClaimChecks = sqliteTable("pr_claim_checks", {
  // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
  // 主キーなので、外部キーの子の列の索引を兼ねる。
  runId: text("run_id")
    .primaryKey()
    .references(() => runs.id),
  // 結果(`complete`、`commands_only`、`judge_only`、`failed`)。値は domain が決め(`ClaimCheck`)、CHECK を付けない(同上)。
  outcome: text("outcome").notNull(),
  // 確かめを一部か全部しなかった理由。値は domain が決める(`CLAIM_CHECK_FAILURE_REASONS`)。`complete` の行は NULL。
  reason: text("reason"),
  // 本文で見つけて、確かめの対象にしたコマンドの数。確かめなかった行も、見つけた数を持つ。
  commandCount: integer("command_count").notNull(),
  // 記録と合わない主張の JSON 文字列。形は domain の `Claim` の並びで、読み戻すときに infrastructure で確かめる。`failed` の行は `[]`。
  // 主張を挙げた手(`source`)と印(`verdict`)を持つので、手ごとの数は、JSON を読んで数える。
  claims: text("claims").notNull(),
  // 保存した時刻。UTC のミリ秒。
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

// 実行ごとの要件。要件の段階を通る実行(パターンが `requirements_first` か `requirements_design_first`)が、実装の前に、新しいセッションで書いた要件を残す。
// 実行ごとに1行である。タスクを完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const runRequirements = sqliteTable("run_requirements", {
  // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
  // 主キーなので、外部キーの子の列の索引を兼ねる。
  runId: text("run_id")
    .primaryKey()
    .references(() => runs.id),
  // 要件の JSON 文字列。形は domain の `Requirements` で、読み戻すときに infrastructure で確かめる(`parseStoredRequirements`)。
  requirements: text("requirements").notNull(),
  // 要件の内容の指紋。要件の文字列(`canonicalRequirementsText`)の SHA-256 の16進。保存するときに、保存先が付ける。
  // 人の承認を、承認した内容に結ぶための値。行は足すだけで書き換えず、読むときに、文から計算し直した値と合うかを確かめる。
  digest: text("digest").notNull(),
  // 要件のセッションが使った金額(米ドル)。役割のセッションの費用の合計。
  costUsd: real("cost_usd").notNull(),
  // 要件のセッションの起動に使った時間(ミリ秒)。
  activeMs: integer("active_ms").notNull(),
  // 記録した時刻。UTC のミリ秒。
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  // 人が「この要件で進める」を押した時刻。UTC のミリ秒。NULL なら、承認していない。
  // 要件の内容は書き換えないが、承認だけは、1回、後から書く。書いたら、変えない。approved_digest と一緒に書く。
  approvedAt: integer("approved_at", { mode: "timestamp_ms" }),
  // 人が承認したときに見ていた要件の指紋。NULL なら、承認していない。承認が有効なのは、今の要件の指紋と同じときだけ(domain の `documentApproved`)。
  approvedDigest: text("approved_digest"),
  // 人が承認と一緒に答えた、この要件の決まっていない点の JSON 文字列。点の文と答えの並び。承認と一緒に1回だけ書く。NULL なら、答えていない。
  approvedAnswers: text("approved_answers"),
  // 承認した入口(domain の `DECISION_ENTRIES`)。承認と一緒に1回だけ書く。NULL なら、承認していないか、列を足す前の承認である。値は domain が決め、CHECK を付けない(同上)。
  approvedEntry: text("approved_entry"),
});

// 要件のやり直し。人が、要件の確認で、注文を添えて要件を書き直させたことを残す。
// 要件は実行ごとに1件で書き換えないので、やり直しは新しい実行を足す。この表の行は、その新しい実行を指す。
// 実行ごとに1行である。タスクを完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const requirementsRedos = sqliteTable("requirements_redos", {
  // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
  // 主キーなので、外部キーの子の列の索引を兼ねる。
  runId: text("run_id")
    .primaryKey()
    .references(() => runs.id),
  // やり直しを頼まれて終えた、前の実行。その要件が、やり直しの対象である。
  // 一意の索引が、外部キーの子の列の索引を兼ねる。1つの実行の要件は、1回だけやり直される。
  previousRunId: text("previous_run_id")
    .notNull()
    .unique()
    .references(() => runs.id),
  // 添えた注文。前後の空白を除いた、1文字以上の文。エージェントへの頼みに、指示として渡す。
  note: text("note").notNull(),
  // 注文を送った入口。NULL なら、列を足す前のやり直し。値は domain の `DECISION_ENTRIES` で、CHECK を付けない(同上)。
  // `mcp` の注文は、利用者が判断を任せたエージェントが書いた文である。
  entry: text("entry"),
  // 頼んだ時刻。UTC のミリ秒。
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

// 実行ごとの設計。設計の段階を通る実行(パターンが `design_first` か `requirements_design_first`)が、実装の前に、新しいセッションで書いた設計を残す。
// 実行ごとに1行である。タスクを完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const runDesigns = sqliteTable("run_designs", {
  // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
  // 主キーなので、外部キーの子の列の索引を兼ねる。
  runId: text("run_id")
    .primaryKey()
    .references(() => runs.id),
  // 設計の JSON 文字列。形は domain の `Design` で、読み戻すときに infrastructure で確かめる(`parseStoredDesign`)。
  design: text("design").notNull(),
  // 設計の内容の指紋。設計の文字列(`canonicalDesignText`)の SHA-256 の16進。保存するときに、保存先が付ける。
  // 人の承認を、承認した内容に結ぶための値。行は足すだけで書き換えず、読むときに、文から計算し直した値と合うかを確かめる。
  digest: text("digest").notNull(),
  // 設計のセッションが使った金額(米ドル)。役割のセッションの費用の合計。
  costUsd: real("cost_usd").notNull(),
  // 設計のセッションの起動に使った時間(ミリ秒)。
  activeMs: integer("active_ms").notNull(),
  // 記録した時刻。UTC のミリ秒。
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  // 人が「この設計で進める」を押した時刻。UTC のミリ秒。NULL なら、承認していない。
  // 設計の内容は書き換えないが、承認だけは、1回、後から書く。書いたら、変えない。approved_digest と一緒に書く。
  approvedAt: integer("approved_at", { mode: "timestamp_ms" }),
  // 人が承認したときに見ていた設計の指紋。NULL なら、承認していない。承認が有効なのは、今の設計の指紋と同じときだけ(domain の `documentApproved`)。
  approvedDigest: text("approved_digest"),
  // 人が承認と一緒に答えた点の JSON 文字列。形は `run_requirements` の同じ名前の列と同じ。一緒に承認した要件の点への答えも含む。
  approvedAnswers: text("approved_answers"),
  // 承認した入口。形は `run_requirements` の同じ名前の列と同じ。
  approvedEntry: text("approved_entry"),
});

// 設計に添える、画面のモックアップ。画面を変える設計を書いた後に、設計のエージェントが書いた1枚の HTML か、作らなかった理由を残す。
// 実行ごとに1行で、足すだけで書き換えない。人が直させた見本は、`run_mockup_revisions` に足す。
// タスクを完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
// 設計の JSON に入れないのは、実行の一覧を読むたびに、数万文字の HTML を運ばないため。
export const runDesignMockups = sqliteTable("run_design_mockups", {
  // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
  // 主キーなので、外部キーの子の列の索引を兼ねる。
  runId: text("run_id")
    .primaryKey()
    .references(() => runs.id),
  // 結果。`drawn`、`not_needed`、`failed`、`skipped` のどれか。値は domain が決め、CHECK を付けない(同上)。
  outcome: text("outcome").notNull(),
  // 作らなかったか、作れなかった理由。`drawn` の行は NULL。`not_needed` の行は、エージェントが書いた文である。
  reason: text("reason"),
  // 見本の HTML。エージェントが書いた、信頼しない文である。`drawn` の行だけが持つ。
  html: text("html"),
  // 設計に書いていないので、仮に決めて描いたことの JSON 文字列。文字列の並び。`drawn` の行だけが持つ。
  // 欄を足す前に描いた見本は、NULL である。何も決めなかった見本と、同じに読む。
  assumptions: text("assumptions"),
  // 見本を書いて見つかった決まっていない点の JSON 文字列。文字列の並び。`drawn` の行だけが持つ。
  openPoints: text("open_points"),
  // 見本の内容の指紋。文字列(`canonicalMockupText`)の SHA-256 の16進。`drawn` の行だけが持つ。
  // 設計の指紋に混ぜるために、HTML を読まずに使えるよう、列に持つ。
  digest: text("digest"),
  // 見本の起動が使った金額(米ドル)。
  costUsd: real("cost_usd").notNull(),
  // 見本の起動に使った時間(ミリ秒)。
  activeMs: integer("active_ms").notNull(),
  // 記録した時刻。UTC のミリ秒。
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

// 設計の要点。人の確認で止まる直前に、エージェントが、設計を、承認する人が読む1ページにまとめたもの。
// 実行ごとに1行で、まとめられなかったときは、行を作らない。読み戻せる行は、書き換えない。
// タスクを完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const runDesignOverviews = sqliteTable("run_design_overviews", {
  // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
  // 主キーなので、外部キーの子の列の索引を兼ねる。
  runId: text("run_id")
    .primaryKey()
    .references(() => runs.id),
  // 要点の JSON 文字列。承認する人が読む欄と、問いの並び。エージェントが書いた、信頼しない文である。読み戻すときに infrastructure で確かめる。
  overview: text("overview").notNull(),
  // 記録した時刻。UTC のミリ秒。
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

// 画面のモックアップの直し。人が、注文を添えて見本だけを直させたことを、1回1行で残す。設計と、最初の見本の行は書き換えない。
// 頼まれたときに足し、終えたときに1回だけ、結果を書く。今の見本は、`outcome` が `drawn` の最新の行で、なければ `run_design_mockups` の行である。
// タスクを完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const runMockupRevisions = sqliteTable(
  "run_mockup_revisions",
  {
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    runId: text("run_id")
      .notNull()
      .references(() => runs.id),
    // 実行の中の、直しの番号。1から始める。最初の見本は0と数え、行を持たない。
    number: integer("number").notNull(),
    // 添えた注文。
    note: text("note").notNull(),
    // 注文を送った入口。`design_redos.entry` と同じである。
    entry: text("entry"),
    // 注文が指す場所の JSON 文字列。番号、文、見出し、要素の名前、同じ名前の中の順、断片を持つ値の並び。読み戻すときに infrastructure で確かめる。
    places: text("places").notNull(),
    // 結果。`drawn`、`declined`、`failed`、`skipped` のどれか。終えていない行は NULL。値は domain が決め、CHECK を付けない(同上)。
    outcome: text("outcome"),
    // 直さなかったか、直せなかった理由。`drawn` の行と、終えていない行は NULL。`declined` の行は、エージェントが書いた文である。
    reason: text("reason"),
    // 直した見本の HTML、仮に決めたこと、決まっていない点、内容の指紋。`drawn` の行だけが持つ。形は `run_design_mockups` の同じ名前の列と同じ。
    html: text("html"),
    assumptions: text("assumptions"),
    openPoints: text("open_points"),
    digest: text("digest"),
    // 直しの起動が使った金額(米ドル)。終えていない行は 0。
    costUsd: real("cost_usd").notNull(),
    // 直しの起動に使った時間(ミリ秒)。終えていない行は 0。
    activeMs: integer("active_ms").notNull(),
    // 頼んだ時刻と、終えた時刻。UTC のミリ秒。終えていない行の `finished_at` は NULL。
    requestedAt: integer("requested_at", { mode: "timestamp_ms" }).notNull(),
    finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
  },
  (table) => [
    // 外部キーの子の列(run_id)が先頭なので、実行ごとの読み出しと完全に消すときの確かめが、表を総なめにしない。
    primaryKey({ columns: [table.runId, table.number] }),
    // 終えていない直しは、実行ごとに1件までにする。
    uniqueIndex("run_mockup_revisions_open_unique")
      .on(table.runId)
      .where(isNull(table.outcome)),
  ],
);

// 設計の反証。設計を書いた後に、別のエージェントが反論し、設計のエージェントが答えたことを残す。
// 実行ごとに1行である。反証の前の設計を書いた時点で足し(`drafted`)、反論を受け取ったとき(`objected`)と、終えたとき(`finished`)に書き換える。
// 止まった後に、設計を書き直さずに続けるため。タスクを完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const runDesignRefutations = sqliteTable("run_design_refutations", {
  // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
  // 主キーなので、外部キーの子の列の索引を兼ねる。
  runId: text("run_id")
    .primaryKey()
    .references(() => runs.id),
  // 状態。`drafted`、`objected`、`finished` のどれか。値は domain が決め、CHECK を付けない(同上)。
  state: text("state").notNull(),
  // 反証の前の設計の JSON 文字列。形は `run_designs.design` と同じ。終えた後も、反証で何が変わったかを確かめるために残す。
  draft: text("draft").notNull(),
  // 反証の前の設計を書くのに使った金額(米ドル)。答えの上限を、ここから数える。
  draftCostUsd: real("draft_cost_usd").notNull(),
  // 反証の前の設計を書くのに使った時間(ミリ秒)。
  draftActiveMs: integer("draft_active_ms").notNull(),
  // 反論と答えの JSON 文字列。形は domain の `DecidedObjection` の並びで、読み戻すときに infrastructure で確かめる。反論を受け取っていない行は NULL。
  objections: text("objections"),
  // 除いた反論の JSON 文字列。形は domain の `DroppedObjection` の並び。反論を受け取っていない行は NULL。
  dropped: text("dropped"),
  // 結果。`refuted`、`failed`、`skipped` のどれか。途中の行は NULL。値は domain が決める。
  outcome: text("outcome"),
  // 終えられなかったか、しなかった理由。`refuted` の行と途中の行は NULL。値は domain が決める。
  reason: text("reason"),
  // 反論への答えを得られなかった理由。得たか、反論がない行は NULL。値は domain が決める。
  answerStop: text("answer_stop"),
  // 反証役のセッションが使った金額(米ドル)。答えの分は、`run_designs.cost_usd` に入る。途中の行は 0。
  costUsd: real("cost_usd").notNull(),
  // 反証役のセッションの起動に使った時間(ミリ秒)。途中の行は 0。
  activeMs: integer("active_ms").notNull(),
  // 反証の前の設計を書いた時刻。UTC のミリ秒。
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

// 設計のやり直し。人が、設計の確認で、注文を添えて設計を書き直させたことを残す。
// 設計は実行ごとに1件で書き換えないので、やり直しは新しい実行を足す。この表の行は、その新しい実行を指す。
// 実行ごとに1行である。タスクを完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const designRedos = sqliteTable("design_redos", {
  // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
  // 主キーなので、外部キーの子の列の索引を兼ねる。
  runId: text("run_id")
    .primaryKey()
    .references(() => runs.id),
  // やり直しを頼まれて終えた、前の実行。その設計が、やり直しの対象である。
  // 一意の索引が、外部キーの子の列の索引を兼ねる。1つの実行の設計は、1回だけやり直される。
  previousRunId: text("previous_run_id")
    .notNull()
    .unique()
    .references(() => runs.id),
  // 添えた注文。前後の空白を除いた、1文字以上の文。エージェントへの頼みに、指示として渡す。
  note: text("note").notNull(),
  // 注文を送った入口。NULL なら、列を足す前のやり直し。値は domain の `DECISION_ENTRIES` で、CHECK を付けない(同上)。
  // `mcp` の注文は、利用者が判断を任せたエージェントが書いた文である。
  entry: text("entry"),
  // 頼んだ時刻。UTC のミリ秒。
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

// タスクの状態の移り変わりの履歴。状態を移すたびに、状態と同じトランザクションで1行足す。
// タスクの状態の列は、今の値の写しとして残す。
// タスクを完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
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
    // 人の判断を送った入口。値は domain が決め(`DECISION_ENTRIES`)、CHECK を付けない。完了にする移り変わり(`confirmed` と `no_change_needed`)だけが持つ。ほかの行と、この列を持つ前の行は NULL。
    entry: text("entry"),
  },
  (table) => [
    // 外部キーの子の列に索引を置く。タスクと実行を完全に消すときの外部キーの確かめが、表を総なめにしないため。
    index("work_item_status_changes_work_item_id_idx").on(table.workItemId),
    index("work_item_status_changes_run_id_idx").on(table.runId),
  ],
);

// 確認待ちの PR に出した修正依頼。PR を作った実行(`origin_run_id`)ごとに数える。
// 依頼の中身は、`change_request_entries` が持つ。
// 実行を始めるまでは `run_id` が NULL で、始めた修正の実行を `run_id` で指す。
// タスクを完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const changeRequests = sqliteTable(
  "change_requests",
  {
    id: text("id").primaryKey(),
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    workItemId: text("work_item_id")
      .notNull()
      .references(() => workItems.id),
    // PR を作った実行。同じタスクの別の実行ではなく、この実行の PR への依頼として数える。
    originRunId: text("origin_run_id")
      .notNull()
      .references(() => runs.id),
    // 依頼した時刻。UTC のミリ秒。DB の既定値は付けない。
    requestedAt: integer("requested_at", { mode: "timestamp_ms" }).notNull(),
    // この依頼で始めた修正の実行。始めるまでは NULL。1つの実行は、1つの依頼だけで始まる。
    runId: text("run_id").references(() => runs.id),
    // 取り下げた時刻。UTC のミリ秒。取り下げていなければ NULL。
    withdrawnAt: integer("withdrawn_at", { mode: "timestamp_ms" }),
  },
  (table) => [
    // 外部キーの子の列に索引を置く。タスクと実行を完全に消すときの外部キーの確かめと、
    // PR を作った実行ごとの数え上げが、表を総なめにしないため。
    index("change_requests_work_item_id_idx").on(table.workItemId),
    index("change_requests_origin_run_id_idx").on(table.originRunId),
    // 実行を指す列は、1つの実行に1つの依頼だけを許す。NULL は重ならない。
    uniqueIndex("change_requests_run_id_unique").on(table.runId),
    // 並んでいる依頼(実行を始めておらず、取り下げていない)は、タスクごとに1件までにする。
    // ユースケースが先に確かめるので、この制約に当たるのは、確かめをすり抜けた書き込みだけである。
    // where に値を埋め込まない。drizzle-kit は SQL の文だけを取り、埋め込んだ値を捨てるため。
    uniqueIndex("change_requests_queued_work_item_unique")
      .on(table.workItemId)
      .where(sql`(${table.runId} is null and ${table.withdrawnAt} is null)`),
  ],
);

// 確認待ちの PR の、CI の失敗と、ファクトリーがしたことの記録。PR を作った実行(`origin_run_id`)と、先頭のコミットの組ごとに1行。
// CI のログの文は持たない。リポジトリのコードが書く文字列を、残さないため。
// タスクを完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const ciRepairs = sqliteTable(
  "ci_repairs",
  {
    id: text("id").primaryKey(),
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    workItemId: text("work_item_id")
      .notNull()
      .references(() => workItems.id),
    originRunId: text("origin_run_id")
      .notNull()
      .references(() => runs.id),
    // 失敗を見つけた、PR の先頭のコミット。
    headSha: text("head_sha").notNull(),
    // 値は domain が決め(`CiRepairState`、`CiFailureCause`、`CiRepairReason`)、CHECK を付けない。
    state: text("state").notNull(),
    // 原因を分ける前は NULL。
    cause: text("cause"),
    // 直し始めない理由か、直さないと決めた理由。なければ NULL。
    reason: text("reason"),
    // 流し直したジョブの ID(GitHub の整数)の JSON の配列。流し直していなければ NULL。
    rerunJobIds: text("rerun_job_ids"),
    rerunAt: integer("rerun_at", { mode: "timestamp_ms" }),
    // 頼んだ流し直しが、始まったと言えない理由(`CiRerunProblem`)。なければ NULL。`reason` は原因を分け直すと消えるので、別に持つ。
    rerunProblem: text("rerun_problem"),
    // 直すために並べた修正依頼。なければ NULL。
    changeRequestId: text("change_request_id").references(
      () => changeRequests.id,
    ),
    // 次の時刻は、どれも UTC のミリ秒。まだなら NULL。
    detectedAt: integer("detected_at", { mode: "timestamp_ms" }).notNull(),
    diagnosedAt: integer("diagnosed_at", { mode: "timestamp_ms" }),
    finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
  },
  (table) => [
    // 外部キーの子の列に索引を置く。PR を作った実行の列は、次の一意の索引の先頭にある。
    index("ci_repairs_work_item_id_idx").on(table.workItemId),
    index("ci_repairs_change_request_id_idx").on(table.changeRequestId),
    uniqueIndex("ci_repairs_origin_run_id_head_sha_unique").on(
      table.originRunId,
      table.headSha,
    ),
  ],
);

// 修正依頼の中身。人が頼んだことを、1件1行で持つ。依頼(`change_requests`)は、1つ以上の行を持つ。
// 画面と CLI で打った依頼は `screen` の1行になる。GitHub のコメントから受け取った依頼は、コメントごとに1行になる。
// タスクを完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const changeRequestEntries = sqliteTable(
  "change_request_entries",
  {
    id: text("id").primaryKey(),
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    changeRequestId: text("change_request_id")
      .notNull()
      .references(() => changeRequests.id),
    // 依頼の中での並び順。0 から始める。UNIQUE は付けない(docs/development/database.md の「列と制約の決まり」)。
    position: integer("position").notNull(),
    // 種別。値は domain が決め(`ChangeRequestEntryKind`)、CHECK を付けない。
    kind: text("kind").notNull(),
    // 人が書いた文。画面で打った文は、前後の空白を除いて持つ。
    body: text("body").notNull(),
    // 次の GitHub の列は、`screen` では NULL である。
    githubNodeId: text("github_node_id"),
    // REST の API で返信するときに使う整数の ID。
    githubDatabaseId: integer("github_database_id"),
    threadNodeId: text("thread_node_id"),
    path: text("path"),
    line: integer("line"),
    originalLine: integer("original_line"),
    startLine: integer("start_line"),
    diffHunk: text("diff_hunk"),
    commitOid: text("commit_oid"),
    outdated: integer("outdated", { mode: "boolean" }),
    // ほかの人が書いたコメントのあるスレッドへの返信か。この列を足す前の行は NULL で、偽として読む。
    inForeignThread: integer("in_foreign_thread", { mode: "boolean" }),
    // コメントを書いた時刻。UTC のミリ秒。
    commentedAt: integer("commented_at", { mode: "timestamp_ms" }),
    // 次の返信の列は、返すまで NULL である。値は domain が決め、CHECK を付けない。
    replyKind: text("reply_kind"),
    replyBody: text("reply_body"),
    // 返した時刻。UTC のミリ秒。
    repliedAt: integer("replied_at", { mode: "timestamp_ms" }),
  },
  (table) => [
    // 外部キーの子の列に索引を置く。タスクと実行を完全に消すときの外部キーの確かめと、依頼ごとの読み出しが、表を総なめにしないため。
    index("change_request_entries_change_request_id_idx").on(
      table.changeRequestId,
    ),
  ],
);

// レビューの指摘の依頼の中身(種別 `review_finding`)の出どころ。中身1件につき1行まで。
// 指摘の本文は、中身(`change_request_entries.body`)にある。ここには、レビューのタスクを消した後も、依頼が読めるように、指摘の写しを持つ。
// レビューの実行を指す列は、レビューのタスクを完全に消すときに NULL にする。中身を消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const reviewFindingHandoffs = sqliteTable(
  "review_finding_handoffs",
  {
    // 依頼の中身。ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    entryId: text("entry_id")
      .primaryKey()
      .references(() => changeRequestEntries.id),
    // 指摘が書かれたレビューの実行。レビューのタスクを完全に消した後は NULL。
    reviewRunId: text("review_run_id").references(() => runs.id),
    // レビュー報告の中での指摘の位置。0 から数える。
    findingIndex: integer("finding_index").notNull(),
    // レビューした PR の先頭のコミット。修正の実行の準備が、PR の先頭と照らす。
    reviewedHeadSha: text("reviewed_head_sha").notNull(),
    // 指摘の印(must、nits、imo、q)。値は domain が決め(`FindingLabel`)、CHECK を付けない。
    label: text("label").notNull(),
    // `must` の指摘の、確かめた深さ(reproduced、traced、guessed)。値は domain が決め(`FindingDepth`)、CHECK を付けない。記録がなければ NULL。
    depth: text("depth"),
    // 指摘するファイルのパスと行。PR 全体への指摘は NULL。
    path: text("path"),
    line: integer("line"),
    title: text("title").notNull(),
  },
  (table) => [
    // 外部キーの子の列(`review_run_id`)の索引。完全に消すときの確かめと、実行ごとの読み出しが、表を総なめにしないため。
    // 一意にしない。失敗した実行の指摘を、次の依頼へ持ち越すと、同じ指摘の出どころが、2つの中身に並ぶ。
    // 同じ実行の指摘を、2回、渡さないことは、判断の記録(`review_handoffs`)の主キーが決める。
    index("review_finding_handoffs_run_finding_idx").on(
      table.reviewRunId,
      table.findingIndex,
    ),
  ],
);

// レビューの実行1回の、指摘を依頼に渡すかの判断。判断した実行ごとに1行まで。
// 渡したときは `handed_off`、渡さなかったときは、渡さなかった理由を `outcome` に書く。行がない実行は、まだ判断していない。
// 実行を完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const reviewHandoffs = sqliteTable("review_handoffs", {
  // 判断したレビューの実行。ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
  runId: text("run_id")
    .primaryKey()
    .references(() => runs.id),
  // 判断。値は domain が決め(`HandoffOutcome`)、CHECK を付けない。
  outcome: text("outcome").notNull(),
  // レビュー報告の指摘の件数。渡した件数ではなく、報告が持っていた件数である。
  findingCount: integer("finding_count").notNull(),
  // 判断した時刻。UTC のミリ秒。DB の既定値は付けない。時刻の SSOT は Clock の ports である。
  decidedAt: integer("decided_at", { mode: "timestamp_ms" }).notNull(),
  // 渡した指摘を直す修正の実行が push した後の、再レビューの判断。値は domain が決め(`FixRereviewOutcome`)、CHECK を付けない。
  // NULL なら、まだ判断していない。渡していない行(`outcome` が `handed_off` でない行)は、いつも NULL。
  fixRereviewOutcome: text("fix_rereview_outcome"),
  // 再レビューの判断の元になった、修正の実行。判断を書くときに結ぶ。その実行を完全に消した後と、実行を結ばない判断は NULL。
  fixRereviewRunId: text("fix_rereview_run_id").references(() => runs.id),
  // 再レビューを判断した時刻。UTC のミリ秒。判断していなければ NULL。
  fixRereviewDecidedAt: integer("fix_rereview_decided_at", {
    mode: "timestamp_ms",
  }),
});

// GitHub のコメントの受け取りの記録。ファクトリーが見たコメントを、1件1行で持つ。
// 受け取ったコメントも、見送ったコメントも、同じ種別と ID の行を二度と足さない。取り下げた依頼のコメントも、行を残す。
// タスクを完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const githubComments = sqliteTable(
  "github_comments",
  {
    // `change_request_entries.kind` と同じ値(`review_comment`、`review`、`issue_comment`)。値は domain が決め、CHECK を付けない。
    kind: text("kind").notNull(),
    // GitHub のコメントの ID(GraphQL のノードの ID)。
    githubNodeId: text("github_node_id").notNull(),
    // コメントがある PR を作った実行。ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    originRunId: text("origin_run_id")
      .notNull()
      .references(() => runs.id),
    // 扱い。`ingested`(依頼にした)、`skipped`(見送った)、`factory_posted`(ファクトリーが投稿した)。値は domain が決め、CHECK を付けない。
    disposition: text("disposition").notNull(),
    // 見た時刻。UTC のミリ秒。DB の既定値は付けない。
    seenAt: integer("seen_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.kind, table.githubNodeId] }),
    // 外部キーの子の列に索引を置く。タスクと実行を完全に消すときの、外部キーの確かめと行の削除が、表を総なめにしないため。
    index("github_comments_origin_run_id_idx").on(table.originRunId),
  ],
);

// GitHub への返信の投稿の記録。依頼の中身への返信は、中身ごとに1行になる。
// 実行が失敗か中止で終わったときの、PR への1つの知らせは、依頼ごとに1行になり、`entry_id` が NULL になる。
// 行を足すのは、GitHub を呼ぶ前である。呼んだ結果は、同じ行に書く。結果を書く前に止まった行は、結果が分からないものとして、試し直さない。
// タスクを完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const githubPosts = sqliteTable(
  "github_posts",
  {
    id: text("id").primaryKey(),
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    changeRequestId: text("change_request_id")
      .notNull()
      .references(() => changeRequests.id),
    // 返信した中身。依頼ごとの知らせ(失敗か中止の知らせ)では NULL。
    entryId: text("entry_id").references(() => changeRequestEntries.id),
    // 投稿の状態。値は domain が決め(`ReplyPostState`)、CHECK を付けない。
    state: text("state").notNull(),
    // 止めた理由、投稿しなかった理由、失敗の種類。値は domain が決め(`ReplyPostReason`)、CHECK を付けない。NULL なら理由がない。
    reason: text("reason"),
    // GitHub を呼んだ回数。
    attempts: integer("attempts").notNull(),
    // 投稿したコメントの ID(GraphQL のノードの ID)。投稿していなければ NULL。
    commentNodeId: text("comment_node_id"),
    // 投稿したコメントの URL。GitHub が返した、同じリポジトリの URL だけを持つ。それ以外は NULL。
    commentUrl: text("comment_url"),
    // 状態を最後に書いた時刻。UTC のミリ秒。DB の既定値は付けない。
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
    // 返信したスレッドを解決した結果。レビューの指摘への返信(`review_finding`)だけが持つ。値は domain が決め(`ThreadResolveState`)、CHECK を付けない。
    // NULL なら、まだ解決を試していないか、解決しない返信である。
    resolveState: text("resolve_state"),
    // 解決した結果の理由。値は domain が決め(`ThreadResolveReason`)、CHECK を付けない。NULL なら理由がない。
    resolveReason: text("resolve_reason"),
    // 解決を試して、確かに断られたか、結果が分からなかった回数。回数の上限に当たった回は、数えない。
    // 既定値 0 を DB に持たせるのは、行のある表に NOT NULL の列を、1つのマイグレーションで足すため。
    resolveAttempts: integer("resolve_attempts").notNull().default(0),
    // 解決の結果を最後に書いた時刻。UTC のミリ秒。DB の既定値は付けない。結果がなければ NULL。
    resolveUpdatedAt: integer("resolve_updated_at", { mode: "timestamp_ms" }),
  },
  (table) => [
    // 外部キーの子の列に索引を置く。タスクを完全に消すときの外部キーの確かめと、依頼ごとの読み出しが、表を総なめにしないため。
    index("github_posts_change_request_id_idx").on(table.changeRequestId),
    // 中身ごとに1行まで。NULL は重ならない。
    uniqueIndex("github_posts_entry_id_unique").on(table.entryId),
    // 依頼ごとの知らせは、依頼ごとに1行まで。中身への返信は、索引に入らない。
    // where に値を埋め込まない。drizzle-kit は SQL の文だけを取り、埋め込んだ値を捨てるため。
    uniqueIndex("github_posts_notice_unique")
      .on(table.changeRequestId)
      .where(sql`${table.entryId} is null`),
  ],
);

// 入力待ちの止まり。実行が行き詰まって、作業のフォルダを残したまま人の補足を待つときに、1件1行で足す。
// 1つの実行に、止まりは1つ(`run_id` が一意)。1つの続きの実行は、1つの止まりだけから始まる(`continuation_run_id` が一意)。
// 続きの実行を始めるか、やり直して閉じる(`closed_at`)までが「開いた」止まりで、タスクに1つまで持つ。
// 止まりの行は、タスクを完全に消すときまで残す。実行の行を指すので、実行より先に消す(docs/development/database.md の「削除」)。
export const inputRequests = sqliteTable(
  "input_requests",
  {
    id: text("id").primaryKey(),
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    workItemId: text("work_item_id")
      .notNull()
      .references(() => workItems.id),
    // 止まった実行。
    runId: text("run_id")
      .notNull()
      .references(() => runs.id),
    // 止まった実行の失敗の種類。値は domain が決め(`FAILURE_KINDS`)、CHECK を付けない。読み戻すときに確かめる。
    failureKind: text("failure_kind").notNull(),
    // ファクトリーが確かめた事実の JSON 文字列。形は domain の `InputRequestFacts` で、読み戻すときに infrastructure で確かめる。
    facts: text("facts").notNull(),
    // エージェントの最後の文。長ければ前を省いてある。残っていなければ NULL。
    agentMessage: text("agent_message"),
    agentMessageTruncated: integer("agent_message_truncated", {
      mode: "boolean",
    }).notNull(),
    // 最後の文から作った要点の JSON 文字列。形は domain の `InputBrief`。まだ作っていないか、作れなかったときは NULL。
    brief: text("brief"),
    // 止まった時刻。UTC のミリ秒。DB の既定値は付けない。
    askedAt: integer("asked_at", { mode: "timestamp_ms" }).notNull(),
    // 渡した補足。渡していないか、補足なしで続けたときは NULL。
    note: text("note"),
    // 「続ける」を送った時刻。UTC のミリ秒。送っていなければ NULL。入力待ちの中止は、NULL に戻す。
    answeredAt: integer("answered_at", { mode: "timestamp_ms" }),
    // 「続ける」を送った入口。値は domain が決め(`DECISION_ENTRIES`)、CHECK を付けない。`answered_at` と一緒に書き、一緒に NULL に戻す。この列を持つ前の行は NULL。
    answeredEntry: text("answered_entry"),
    // 補足を受けて始めた続きの実行。始めるまでは NULL。
    continuationRunId: text("continuation_run_id").references(() => runs.id),
    // やり直して、続けないと決まった時刻。UTC のミリ秒。決まっていなければ NULL。
    closedAt: integer("closed_at", { mode: "timestamp_ms" }),
  },
  (table) => [
    // 外部キーの子の列に索引を置く。タスクを完全に消すときの外部キーの確かめと、タスクごとの読み出しが、表を総なめにしないため。
    index("input_requests_work_item_id_idx").on(table.workItemId),
    // 実行を指す2つの列は、1つの実行に1つの止まりだけを許す。NULL は重ならない。
    uniqueIndex("input_requests_run_id_unique").on(table.runId),
    uniqueIndex("input_requests_continuation_run_id_unique").on(
      table.continuationRunId,
    ),
    // 開いた止まり(続きの実行を始めておらず、閉じてもいない)は、タスクごとに1件までにする。
    // 実行が止まるときに、開いた止まりが残っていれば、書き込みごと断る。
    // where に値を埋め込まない。drizzle-kit は SQL の文だけを取り、埋め込んだ値を捨てるため。
    uniqueIndex("input_requests_open_work_item_unique")
      .on(table.workItemId)
      .where(
        sql`(${table.continuationRunId} is null and ${table.closedAt} is null)`,
      ),
  ],
);

// ファクトリーが扱いを決めた Issue。1つの Issue に1行まで。
// タスクにした Issue(`added`)は、二度と足さない。ラベルを外して付け直しても、タスクを消しても、行は残す。
// 断った Issue(`declined`)は、ラベルを付け直したときだけ、確かめ直して行を書き換える(domain の `shouldJudgeIssue`)。
// タスクを完全に消すときは、先にこの表の `work_item_id` を NULL にする(docs/development/database.md の「削除」)。
export const githubIssues = sqliteTable(
  "github_issues",
  {
    // Issue の ID(GraphQL のノードの ID)。
    githubNodeId: text("github_node_id").primaryKey(),
    // Issue があるリポジトリの、GitHub が返した正式な owner/name。登録した名前ではなく、読んだときの名前を持つ。
    repositoryFullName: text("repository_full_name").notNull(),
    // Issue があるリポジトリの GitHub の ID(GraphQL のノードの ID)。
    repositoryGithubId: text("repository_github_id").notNull(),
    // Issue の番号。
    number: integer("number").notNull(),
    // Issue の URL。GitHub が返した値のまま持つ。
    url: text("url").notNull(),
    // 扱い。`added`(タスクにした)、`declined`(断った)。値は domain が決め(`IssueDisposition`)、CHECK を付けない。
    disposition: text("disposition").notNull(),
    // 断った理由。値は domain が決め(`IssueDeclineReason`)、CHECK を付けない。タスクにした行は NULL。
    declineReason: text("decline_reason"),
    // 確かめたラベルの出来事の時刻。UTC のミリ秒。DB の既定値は付けない。出来事が読めなかったときは NULL。
    labeledAt: integer("labeled_at", { mode: "timestamp_ms" }),
    // タスクにした行の、タスク。ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    // タスクを完全に消した後と、断った行は NULL。
    workItemId: text("work_item_id").references(() => workItems.id),
    // 扱いを最後に決めた時刻。UTC のミリ秒。DB の既定値は付けない。時刻の SSOT は Clock の ports である。
    // タスクにした行では、足す文を GitHub から読んだ時刻である。
    decidedAt: integer("decided_at", { mode: "timestamp_ms" }).notNull(),
    // タスクにしたことの知らせ(Issue へのコメント)を、終えた時刻。UTC のミリ秒。DB の既定値は付けない。
    // 書けたときと、書けたか分からないまま試し直さないと決めたときに書く。NULL の間は、回ごとに試す。
    // 知らせを足す前にタスクにした行は、足した時刻と同じにして、さかのぼって書かない。
    addedNoticeAt: integer("added_notice_at", { mode: "timestamp_ms" }),
    // 断った理由を、ラベルを付けた本人に知らせるか。値は use case が決める(本人のラベルで、24時間以内に付けられ、理由が文を持つとき)。
    // 知らせる理由の、知らせ終えたものは、`github_issue_notices` が持つ。
    // 既定値 false を DB に持たせるのは、行のある表に NOT NULL の列を、1つのマイグレーションで足すため。既存の行は、知らせない。
    declineNoticeDue: integer("decline_notice_due", { mode: "boolean" })
      .notNull()
      .default(false),
    // 本文の編集とコメントの追加を、確認済みにした起点。UTC のミリ秒。DB の既定値は付けない。
    // この時刻より後の変化だけを、知らせる。NULL なら、足す文を GitHub から読んだ時刻(`decided_at`)を起点にする。
    changesSeenAt: integer("changes_seen_at", { mode: "timestamp_ms" }),
    // 起点の後に見つけた、本文の最後の編集の時刻。UTC のミリ秒。DB の既定値は付けない。NULL なら、見つけていない。
    bodyEditedAt: integer("body_edited_at", { mode: "timestamp_ms" }),
    // 起点の後に付いた、ファクトリー以外のコメントの数。回ごとに、GitHub が今返す値で書き換える。
    // 既定値 0 を DB に持たせるのは、行のある表に NOT NULL の列を、1つのマイグレーションで足すため。
    newCommentCount: integer("new_comment_count").notNull().default(0),
    // 起点の後に付いたコメントのうち、いちばん新しい作成時刻。UTC のミリ秒。DB の既定値は付けない。NULL なら、新しいコメントがない。
    latestCommentAt: integer("latest_comment_at", { mode: "timestamp_ms" }),
  },
  (table) => [
    // タスクと Issue は1対1にする。NULL は重ならない。
    uniqueIndex("github_issues_work_item_id_unique").on(table.workItemId),
  ],
);

// ラベルを付けた PR の扱いの記録。PR 1つにつき1行で、ファクトリーがレビューのタスクにした PR と、断った PR を持つ。
// タスクを完全に消すときは、先に `pull_request_reviews` の行を消し、この表の `work_item_id` を NULL にする(docs/development/database.md の「削除」)。
export const githubPullRequests = sqliteTable(
  "github_pull_requests",
  {
    // PR の ID(GraphQL のノードの ID)。
    githubNodeId: text("github_node_id").primaryKey(),
    // PR があるリポジトリの、GitHub が返した正式な owner/name。登録した名前ではなく、読んだときの名前を持つ。
    repositoryFullName: text("repository_full_name").notNull(),
    // PR があるリポジトリの GitHub の ID(GraphQL のノードの ID)。
    repositoryGithubId: text("repository_github_id").notNull(),
    // PR の番号。
    number: integer("number").notNull(),
    // PR の URL。GitHub が返した値のまま持つ。
    url: text("url").notNull(),
    // レビューのきっかけ。値は domain が決め(`ReviewTrigger`)、CHECK を付けない。今は `label` だけ。
    trigger: text("trigger").notNull(),
    // きっかけを確かめた時刻。ラベルの出来事の時刻。UTC のミリ秒。DB の既定値は付けない。出来事が読めなかったときは NULL。
    triggeredAt: integer("triggered_at", { mode: "timestamp_ms" }),
    // ラベルを付けた(同意した)ときの PR の先頭のコミット。タスクにした行は、必ず持つ。断った行は NULL。
    // 着手の準備で読み直した先頭が、これと違えば、コードを動かさない(同意したのは、別のコミットだったため)。例外は、同意を延ばしてよいファクトリーの修正と衝突の解消だけで進んだ先頭である(`readOnlyReasonOf`)。ラベルを付け直すと、書き換わる。
    // ラベルを読むのが遅れたときも NULL になる。ファクトリーが作った PR なら、方式は、作った実行の `pushed_sha` で決める。
    headShaAtLabel: text("head_sha_at_label"),
    // 再レビューを始めたきっかけで、まだ実行の準備が受け取っていないもの。値は domain が決め(`ReviewTrigger`)、CHECK を付けない。`reply` か `relabel`。
    // 再レビューを始めるときに書き、準備がレビューの記録を書くと同時に消す。NULL なら、受け取り待ちの再レビューがない(準備は `label` のきっかけで記録する)。
    rereviewTrigger: text("rereview_trigger"),
    // 実行が進んでいる間に、ラベルが付け直されたことを読んだ時刻。UTC のミリ秒。実行が終わった後に、再レビューを始めると消す。
    // 付け直しを受けていなければ NULL。受けた付け直しは、同意を書き換えず、ここに残す。走っている実行は、始めたときの同意で進むため。
    relabelPendingAt: integer("relabel_pending_at", { mode: "timestamp_ms" }),
    // `relabel_pending_at` を書いたときに、同意する先頭のコミット。再レビューを始めるときに、`head_sha_at_label` に書く。
    // 付け直しのラベルから、読むまでが `REVIEW_CONSENT_WINDOW_MS` を超えていれば NULL(同意にならない)。`relabel_pending_at` が NULL なら NULL。
    relabelHeadSha: text("relabel_head_sha"),
    // 扱い。`added`(タスクにした)、`declined`(断った)。値は domain が決め(`IssueDisposition`)、CHECK を付けない。
    disposition: text("disposition").notNull(),
    // 断った理由。値は domain が決め(`PullRequestDeclineReason`)、CHECK を付けない。タスクにした行は NULL。
    declineReason: text("decline_reason"),
    // タスクにした行の、タスク。ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    // タスクを完全に消した後と、断った行は NULL。
    workItemId: text("work_item_id").references(() => workItems.id),
    // 扱いを最後に決めた時刻。UTC のミリ秒。DB の既定値は付けない。時刻の SSOT は Clock の ports である。
    decidedAt: integer("decided_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    // タスクと PR は1対1にする。NULL は重ならない。
    uniqueIndex("github_pull_requests_work_item_id_unique").on(
      table.workItemId,
    ),
  ],
);

// レビューの実行1回につき1行の記録。どの PR の、どの先頭のコミットを、どの設定のコミットで、どの方式で読んだかを持つ。
// 行を足すのは、準備で PR の先頭を決めたときである。実行を完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const pullRequestReviews = sqliteTable(
  "pull_request_reviews",
  {
    id: text("id").primaryKey(),
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    githubNodeId: text("github_node_id")
      .notNull()
      .references(() => githubPullRequests.githubNodeId),
    // レビューした実行。実行ごとに1行まで。
    runId: text("run_id")
      .notNull()
      .references(() => runs.id),
    // レビューした PR の先頭のコミット。準備で決め、この実行は、このコミットだけを読む。
    headSha: text("head_sha").notNull(),
    // ログインしているユーザーの GitHub のログイン名。準備のときに読んだもの。
    // コードを動かすレビューでは、エージェントが読める PR の会話を、このユーザーが書いたものだけにする。一時停止から再開しても、同じ決まりで読ませるために持つ。
    viewerLogin: text("viewer_login").notNull(),
    // 指示と拡張と setup を読んだ、既定のブランチの先頭のコミット。PR の先頭からは読まない。
    configSha: text("config_sha").notNull(),
    // 方式。`executing`(コードを動かしてよい)、`read_only`(読むだけ)。値は domain が決め(`ReviewMode`)、CHECK を付けない。
    mode: text("mode").notNull(),
    // PR が許す方式。`read_only` なら、結果にほかの人の文が混ざりうる。
    // `mode` と違うのは、PR は許しているのに、選んだモデルで、リポジトリのコードを動かせなかったときだけである。
    // NULL は、この列を足す前の行で、`mode` と同じとみなす。
    allowedMode: text("allowed_mode"),
    // この実行のきっかけ。値は domain が決め(`ReviewTrigger`)、CHECK を付けない。今は `label` だけ。
    trigger: text("trigger").notNull(),
    // コードを動かして確かめ始めたか。動かし始めるときに true にする。一時停止から再開した実行が、報告に書く事実を、読み直すために持つ。
    // 既定値 false を DB に持たせるのは、行の追加を準備に任せ、動かし始めるときだけ書き換えるため。
    executed: integer("executed", { mode: "boolean" }).notNull().default(false),
    // コードを動かすつもりだったが、動かさなかった理由。動かさなかったことがなければ NULL。報告に書く事実を、一時停止の後も読み直すために持つ。
    stopReason: text("stop_reason"),
    // 再レビューの頼みが、エージェントに見せた、前のレビューの記録の ID と、見せた指摘の件数(先頭から)。
    // 頼みを作るときに書く。見せていないか、頼みを作る前なら、両方 NULL。両方が揃ったときだけ、見せたとみなす。
    // 報告の、前の指摘ごとの結果(`ReviewReport.previous`)が、どのレビューの何件目までを指すかを、報告を書くときに探し直さず、この値から決めるために持つ。
    // 前のレビューの ID は、生の値で持ち、外部キーを付けない。前のレビューの行を消しても、この行を止めないため。
    previousReviewId: text("previous_review_id"),
    previousShown: integer("previous_shown"),
    // 読むだけの起動が、作業のフォルダの外を読んでいないかの確かめの合計(`ReviewReads`)。
    // 起動を始めた数と、確かめを受けた数と、読む道具を呼んだ数と、道具の結果を受けた数と、外を読んだ数と、確かめられなかった数と、知らない形の数。読んだ後の確かめで、読むことを防ぐものではない。
    // 既定値 0 を DB に持たせるのは、行を準備が足し、起動のたびに数を足すため。
    readsStarted: integer("reads_started").notNull().default(0),
    readsAudited: integer("reads_audited").notNull().default(0),
    readsTotal: integer("reads_total").notNull().default(0),
    readsMatched: integer("reads_matched").notNull().default(0),
    readsOutside: integer("reads_outside").notNull().default(0),
    readsUnconfirmed: integer("reads_unconfirmed").notNull().default(0),
    readsUnknown: integer("reads_unknown").notNull().default(0),
    // 準備のときに手元の複製で決めた、PR の変更の範囲(`ReviewChanges`)の JSON 文字列。共通の祖先のコミットと、変わったファイルのパスを持つ。
    // 範囲を決められなかったときと、準備で書く前は NULL。エージェントに返す差分と、読まなかったファイルを数える元にし、後の再レビューに渡す、変わったファイルの一覧を絞る元にもする。
    changes: text("changes"),
    // ファクトリーが、エージェントに差分を終わりまで返したファイルのパスの JSON 配列。`changes` のファイルだけを持つ。
    // 道具が差分を返すたびに足す。既定値を DB に持たせるのは、行を準備が足し、読むたびに足すため。
    diffReadFiles: text("diff_read_files").notNull().default("[]"),
    // 準備のときに読んだ、レビューの投稿方法の設定(`ReviewDraft`)。投稿のときの設定と比べて、厳しい方に合わせるために持つ。
    // 値は domain が決め、CHECK を付けない。既定値を DB に持たせるのは、`factory_settings.review_draft` と同じ理由。
    draftPolicy: text("draft_policy").notNull().default("others"),
    // 人か、任せたエージェントが、投稿を頼んだ時刻。UTC のミリ秒。頼んでいなければ NULL。
    // 「レビューの投稿」が切れていても、この印のあるレビューだけは、投稿の見張りが書く。記録がなく頼んだときと、投稿しなかった記録を消して頼み直したときに書く。もう頼んである間は、書き換えない。
    postRequestedAt: integer("post_requested_at", { mode: "timestamp_ms" }),
    // 投稿を頼んだ入口。`post_requested_at` と一緒に書く。値は domain が決め(`DECISION_ENTRIES`)、CHECK を付けない。
    postRequestedEntry: text("post_requested_entry"),
    // 足した時刻。UTC のミリ秒。DB の既定値は付けない。
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("pull_request_reviews_run_id_unique").on(table.runId),
    // 外部キーの子の列に索引を置く。PR ごとの読み出しが、表を総なめにしないため。
    index("pull_request_reviews_github_node_id_idx").on(table.githubNodeId),
  ],
);

// レビュー1件の、GitHub への投稿の記録。レビューの実行ごとに1行まで。
// 行を足すのは、GitHub を呼ぶ前である。呼んだ結果は、同じ行に書く。結果を書く前に止まった行は、結果が分からないものとして、後で GitHub を読んで確かめる。
// 呼ばずに待つことと、止めることと、投稿しないことも、同じ行に書く。
// 実行を完全に消すときは、先に `pull_request_review_comments`、この表、`pull_request_reviews` の順に行を消す(docs/development/database.md の「削除」)。
export const pullRequestReviewPosts = sqliteTable(
  "pull_request_review_posts",
  {
    id: text("id").primaryKey(),
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    reviewId: text("review_id")
      .notNull()
      .references(() => pullRequestReviews.id),
    // 投稿の状態。値は domain が決め(`ReviewPostState`)、CHECK を付けない。
    state: text("state").notNull(),
    // 止めた理由、行のコメントをやめた理由、投稿しなかった理由、失敗の種類。値は domain が決め(`ReviewPostReason`)、CHECK を付けない。NULL なら理由がない。
    reason: text("reason"),
    // GitHub を呼んだ回数。呼ばずに待った回と、回数の上限に当たった回は、数えない。
    attempts: integer("attempts").notNull(),
    // 未送信のレビューとして書いたか。
    draft: integer("draft", { mode: "boolean" }).notNull(),
    // 書いたレビューの整数の ID。書いていなければ NULL。
    githubReviewId: integer("github_review_id"),
    // 書いたレビューの ID(GraphQL のノードの ID)。書いていなければ NULL。
    githubNodeId: text("github_node_id"),
    // 書いたレビューの URL。GitHub が返した、同じリポジトリの PR の URL だけを持つ。それ以外は NULL。
    reviewUrl: text("review_url"),
    // コミットステータスの結果。値は domain が決め(`ReviewStatusState`)、CHECK を付けない。付けなかったら NULL。
    statusState: text("status_state"),
    // 書いたレビューの行のコメントの ID を、読み戻して `pull_request_review_comments` に書き終えたか。
    commentsRead: integer("comments_read", { mode: "boolean" }).notNull(),
    // GitHub に渡した行のコメントが、どの指摘のものかの控え。渡した順に、指摘の位置とパスと行を持つ JSON 文字列。
    // 形は domain の `InlineFinding` で、読み戻すときに infrastructure で確かめる。行のコメントを読み戻すときに、コメントと指摘を結ぶ。
    // 本文だけに書き直したレビューは、書けたときに空の配列へ書き直す(`complete`)。控えは、実際に書いた行のコメントと同じにする。
    // 控えを持たない前の投稿は NULL。
    inlineFindings: text("inline_findings"),
    // 書く直前の PR の先頭が、レビューした版から動いていたか。GitHub を呼ぶ前に、`begin` が書く。
    // 呼ばずに決めた記録と、この列を足す前の記録は NULL(分からない)。
    headMoved: integer("head_moved", { mode: "boolean" }),
    // 同じ PR に新しいレビューを送った後に、このレビューを GitHub で隠した結果。値は domain が決め(`ReviewHideState`)、CHECK を付けない。隠していなければ NULL。
    hideState: text("hide_state"),
    // 隠せなかった回数。既定値 0 を DB に持たせるのは、列を足す前の行のため。
    hideAttempts: integer("hide_attempts").notNull().default(0),
    // 隠した結果を最後に書いた時刻。UTC のミリ秒。`updated_at` は、レビューを送った時刻として読まれるので、隠しても書き換えない。
    hideUpdatedAt: integer("hide_updated_at", { mode: "timestamp_ms" }),
    // 状態を最後に書いた時刻。UTC のミリ秒。DB の既定値は付けない。
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    // レビューごとに1行まで。
    uniqueIndex("pull_request_review_posts_review_id_unique").on(
      table.reviewId,
    ),
  ],
);

// ファクトリーが書いたレビューの、行のコメントの記録。コメントの ID(GraphQL のノードの ID)ごとに1行。
// 修正依頼の受け取りが、この PR の、ファクトリー自身のコメントと、その下の返信を、依頼にしないために読む。
// 実行を完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const pullRequestReviewComments = sqliteTable(
  "pull_request_review_comments",
  {
    githubNodeId: text("github_node_id").primaryKey(),
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    postId: text("post_id")
      .notNull()
      .references(() => pullRequestReviewPosts.id),
    // このコメントが書いた指摘の、レビュー報告の中での位置。0 から数える。
    // 渡した控え(`pull_request_review_posts.inline_findings`)と、読み戻したコメントが、順にもパスと行にも合ったときだけ書く。
    // 合わなかったコメントと、控えを持たない前の投稿のコメントは NULL。
    findingIndex: integer("finding_index"),
  },
  (table) => [
    // 外部キーの子の列に索引を置く。実行を完全に消すときの、外部キーの確かめと行の削除が、表を総なめにしないため。
    index("pull_request_review_comments_post_id_idx").on(table.postId),
  ],
);

// ファクトリーの指摘への返信の記録。返信(行のコメント)の ID(GraphQL のノードの ID)ごとに1行。
// 見た返信を、すべて書く。1つの返信が、2回、再レビューを始めないためと、数えなかった理由を後から調べるために持つ。
// 数えた返信(`counted`)は、再レビューの準備が、始めた実行のレビューの記録(`review_id`)に結ぶ。結ぶまでは `review_id` が NULL。
// 実行を完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const pullRequestReviewReplies = sqliteTable(
  "pull_request_review_replies",
  {
    githubNodeId: text("github_node_id").primaryKey(),
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    pullRequestId: text("pull_request_id")
      .notNull()
      .references(() => githubPullRequests.githubNodeId),
    // 返信があるスレッドの、最初のコメント(ファクトリーが書いた指摘)の ID。
    reviewCommentId: text("review_comment_id").notNull(),
    // 扱い。`counted`(再レビューのきっかけに数えた)、`ignored`(数えなかった)。値は domain が決め、CHECK を付けない。
    disposition: text("disposition").notNull(),
    // 数えなかった理由。値は domain が決め(`ReplyIgnoreReason`)、CHECK を付けない。数えた返信は NULL。
    reason: text("reason"),
    // 数えた返信が始めた実行のレビューの記録。準備が結ぶまでと、数えなかった返信は NULL。
    reviewId: text("review_id").references(() => pullRequestReviews.id),
    // 書いた人の GitHub のログイン名。エージェントに渡す、書いた人の名前。数えた返信だけが持つ。
    authorLogin: text("author_login"),
    // 書いたのが、ログインしているユーザーか。再レビューの方式を決める。ユーザーの ID で見分けた結果である。
    authorIsViewer: integer("author_is_viewer", { mode: "boolean" }).notNull(),
    // 返信の本文。見えない文字と描画されない HTML を除き、決まった長さに切ったもの。数えた返信だけが持つ。
    body: text("body"),
    // 返信があるスレッドの、ファイルのパスと行。GitHub が返した値のまま持つ。リポジトリ由来の文なので、エージェントに渡すときは、1行に直して区切りの外に書く。数えた返信だけが持つ。
    path: text("path"),
    line: integer("line"),
    // 返信を書いた時刻。UTC のミリ秒。DB の既定値は付けない。
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    // 見た時刻。UTC のミリ秒。DB の既定値は付けない。
    seenAt: integer("seen_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    // 外部キーの子の列に索引を置く。PR ごとの読み出しと、実行を完全に消すときの削除が、表を総なめにしないため。
    index("pull_request_review_replies_pull_request_id_idx").on(
      table.pullRequestId,
    ),
    index("pull_request_review_replies_review_id_idx").on(table.reviewId),
  ],
);

// 再レビューが片づいたと判断した、前のレビューの指摘のスレッドを、解決した結果の記録。再レビューと、前の指摘の位置の組ごとに1行。
// 解決を試して、結果が出たときに、行を足す。結果が出るまでは、行を持たない。試し直すときは、同じ行を書き換える。
// 実行を完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const pullRequestReviewThreadResolves = sqliteTable(
  "pull_request_review_thread_resolves",
  {
    // 判断した再レビューの記録。ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    reviewId: text("review_id")
      .notNull()
      .references(() => pullRequestReviews.id),
    // 解決する指摘の、前のレビューの報告の中での位置。0 から数える。
    findingIndex: integer("finding_index").notNull(),
    // 前のレビューの記録の ID。判断したときの値を、生の値で持つ。外部キーを付けない。前のレビューの行を消しても、この行を止めないため。
    previousReviewId: text("previous_review_id").notNull(),
    // 解決した結果。値は domain が決め(`ThreadResolveState`)、CHECK を付けない。
    state: text("state").notNull(),
    // 解決した結果の理由。値は domain が決め(`ThreadResolveReason`)、CHECK を付けない。NULL なら理由がない。
    reason: text("reason"),
    // 解決を試して、確かに断られたか、結果が分からなかった回数。回数の上限に当たった回は、数えない。
    attempts: integer("attempts").notNull(),
    // 解決の結果を最後に書いた時刻。UTC のミリ秒。DB の既定値は付けない。
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.reviewId, table.findingIndex] })],
);

// レビューの投稿が、入っている間の、入れた時刻。`id` が常に 1 の1行だけを持つ。
// この時刻より前に終わったレビューは、投稿しない。投稿が切れたことを見つけると、行を消す。次に入れたときの時刻が、新しく入る。
export const reviewPosting = sqliteTable("review_posting", {
  id: integer("id").primaryKey(),
  // UTC のミリ秒。DB の既定値は付けない。
  enabledAt: integer("enabled_at", { mode: "timestamp_ms" }).notNull(),
});

// 断った理由のうち、Issue に知らせ終えた理由。Issue と理由の組ごとに1行で、同じ理由は、1つの Issue に1回までしか知らせない。
// 書けたときと、書けたか分からないまま試し直さないと決めたとき、古くなって書かないと決めたときに、行を足す。
// Issue の行は消さないので、この表の行も消さない。
export const githubIssueNotices = sqliteTable(
  "github_issue_notices",
  {
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    githubNodeId: text("github_node_id")
      .notNull()
      .references(() => githubIssues.githubNodeId),
    // 知らせ終えた理由。値は domain が決め(`IssueDeclineReason`)、CHECK を付けない。
    reason: text("reason").notNull(),
    // 知らせ終えた時刻。UTC のミリ秒。DB の既定値は付けない。時刻の SSOT は Clock の ports である。
    noticedAt: integer("noticed_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.githubNodeId, table.reason] })],
);

// 元の Issue を閉じる予定。Issue 1つにつき1行で、人が「元の Issue も閉じる」を選んだときと、サブタスクがすべて完了したときに、完了と同じトランザクションで足す。
// PR のマージで完了した後に残った Issue を、人か、任せたエージェントが閉じると選んだときも足す。あきらめた予定があれば、同じ行を入れ直す。
// 人が閉じないと選んだときは、足さない。Issue の行は消さないので、この表の行も消さない。
export const githubIssueClosures = sqliteTable("github_issue_closures", {
  // 閉じる Issue。ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
  githubNodeId: text("github_node_id")
    .primaryKey()
    .references(() => githubIssues.githubNodeId),
  // 予定を足した時刻。UTC のミリ秒。DB の既定値は付けない。時刻の SSOT は Clock の ports である。期限の起点になる。
  requestedAt: integer("requested_at", { mode: "timestamp_ms" }).notNull(),
  // 閉じた後のコメントを、書き終えた時刻。書けたときと、書けたか分からないまま試し直さないと決めたときと、最初から閉じていたときに書く。NULL の間は、閉じた後なら回ごとに試す。
  commentedAt: integer("commented_at", { mode: "timestamp_ms" }),
  // Issue を閉じた時刻。最初から閉じていたことを読んだときも書く。NULL の間は、回ごとに試す。
  closedAt: integer("closed_at", { mode: "timestamp_ms" }),
  // 期限を過ぎて、あきらめた時刻。閉じていなければ閉じるのを、閉じた後のコメントが残るときはコメントを、あきらめた。書いた後は、もう試さない。
  gaveUpAt: integer("gave_up_at", { mode: "timestamp_ms" }),
  // 閉じた理由。予定を足すときに書く。値は domain が決める(`ISSUE_CLOSURE_REASONS`)。CHECK を付けない。
  // 既定値 'no_change_needed' を DB に持たせるのは、行のある表に NOT NULL の列を、1つのマイグレーションで足すため。既存の行は、変更不要で完了にしたものである。
  reason: text("reason").notNull().default("no_change_needed"),
  // 完了の後に閉じると選んだ入口(`IssueClosureStore.request`)。値は domain が決め(`DECISION_ENTRIES`)、CHECK を付けない。完了と一緒に足した行は null。
  entry: text("entry"),
});

// マージで完了したタスクの、元の Issue が開いたまま残っていないかの記録。Issue 1つにつき1行で、見張りが初めて読んだときに足す。
// Issue の行は消さないので、この表の行も消さない。
export const githubIssueLeftovers = sqliteTable("github_issue_leftovers", {
  // 確かめた Issue。ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
  githubNodeId: text("github_node_id")
    .primaryKey()
    .references(() => githubIssues.githubNodeId),
  // 開いていると最後に読めた時刻。UTC のミリ秒。DB の既定値は付けない。NULL なら、開いていると読めたことがない。
  openSeenAt: integer("open_seen_at", { mode: "timestamp_ms" }),
  // 最後の読み出しが失敗した時刻。読めたら NULL に戻す。
  unreadableAt: integer("unreadable_at", { mode: "timestamp_ms" }),
  // 閉じていると読めた時刻。書いた後は、もう読まず、行を変えない。
  closedSeenAt: integer("closed_seen_at", { mode: "timestamp_ms" }),
  // 人か、任せたエージェントが、開いたまま残すと決めた時刻。書いた後は、もう読まず、知らせない。
  keptAt: integer("kept_at", { mode: "timestamp_ms" }),
  // 残すと決めた入口。`kept_at` と一緒に書く。値は domain が決め(`DECISION_ENTRIES`)、CHECK を付けない。
  keptEntry: text("kept_entry"),
});

// GitHub のコメントの受け取りを、初めて動かした時刻。`id` が常に 1 の1行だけを持つ。
// この時刻より前に書かれたコメントは受け取らない。1度書いたら変えない。
export const commentIntake = sqliteTable("comment_intake", {
  id: integer("id").primaryKey(),
  // UTC のミリ秒。DB の既定値は付けない。
  enabledAt: integer("enabled_at", { mode: "timestamp_ms" }).notNull(),
});

// 最後に更新を始めた版のタグ。`id` が常に 1 の1行だけを持つ。
// 更新に失敗して戻ると、サーバーのメモリが消えるので、同じ版を自動で繰り返さないために、始める前に書く。
export const lastUpdateStart = sqliteTable("last_update_start", {
  id: integer("id").primaryKey(),
  tag: text("tag").notNull(),
});

// GitHub への返信の投稿を、初めて動かした時刻。`id` が常に 1 の1行だけを持つ。
// この時刻より前に終わった実行の返信は、投稿しない。1度書いたら変えない。
export const replyPosting = sqliteTable("reply_posting", {
  id: integer("id").primaryKey(),
  // UTC のミリ秒。DB の既定値は付けない。
  enabledAt: integer("enabled_at", { mode: "timestamp_ms" }).notNull(),
});

// 実行の worktree と、その作業ごとの複製を、後で片付ける予定。片付けたら行を消す。
// タスクを完全に消して実行の行が消えた後も残すので、外部キーを付けない。
export const runCleanups = sqliteTable("run_cleanups", {
  runId: text("run_id").primaryKey(),
  // worktree を作った複製の、リポジトリの正式な表記(owner/name)。
  repository: text("repository").notNull(),
  branch: text("branch").notNull(),
  // 実行のフォルダ(ログ、差分、拡張を含む)ごと消すか。完全に消したタスクの実行だけが真。
  removeRunFolder: integer("remove_run_folder", { mode: "boolean" }).notNull(),
  // この時刻を過ぎたら片付ける。`after_cancel` が真なら、中止の時刻。UTC のミリ秒。DB の既定値は付けない。
  dueAt: integer("due_at", { mode: "timestamp_ms" }).notNull(),
  // 利用者の中止のために残しているか。真なら、中止から設定の日数を過ぎるまで片付けない。
  afterCancel: integer("after_cancel", { mode: "boolean" })
    .notNull()
    .default(false),
});

// 実行を閉じ込めるために作った VM。VM を消したら、行も消す。
// タスクを完全に消して実行の行が消えた後も、VM を消し終えるまで残すので、外部キーを付けない。
export const runSandboxes = sqliteTable("run_sandboxes", {
  // 作業のフォルダを持つ実行の ID。VM の名前は、これから決まる(`sandboxNameOf`)。
  runId: text("run_id").primaryKey(),
  // VM を作り始めた時刻。UTC のミリ秒。DB の既定値は付けない。
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  // 準備のコマンドまで終えた時刻。UTC のミリ秒。NULL は、作る途中か、準備の途中であること。
  preparedAt: integer("prepared_at", { mode: "timestamp_ms" }),
  // VM の大きさ。Mac の半分を、何台で分けたものか。作ったときの設定(`parallelDockerRuns`)を写す。この列の前に作った VM は、半分をすべて使う。
  sharedBy: integer("shared_by").notNull().default(1),
});

// ファクトリーが足した、再発防止(繰り返す失敗を直すタスク)の元になった失敗。再発防止のタスク1つにつき1行で、タスクと同じトランザクションで足す。
// 指示の見直しのタスクは、`source` が同じ `improvement` でも、行を持たない。再発防止のタスクは、`source` ではなく、この表の行で数える。
// 同じ失敗(リポジトリ、失敗の種類、通らなかった検証)を、もう一度足してよいかを決めるために持つ。タスクを完全に消すときに、この行も消す。
export const improvementProposals = sqliteTable("improvement_proposals", {
  // 再発防止のタスク。主キーの索引が、外部キーの子の列の索引を兼ねる。ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
  workItemId: text("work_item_id")
    .primaryKey()
    .references(() => workItems.id),
  // 失敗したリポジトリの正式な表記(owner/name)。再発防止のタスクを足した時点の、登録の表記で書く。
  repository: text("repository").notNull(),
  // 失敗の種類。値は domain が決め(`ImprovableFailureKind`)、CHECK を付けない。
  failureKind: text("failure_kind").notNull(),
  // 通らなかった検証の名前。失敗の種類が検証の失敗のときだけ値を持つ。NULL なら、検証で分けない失敗か、名前がなかった失敗。
  failedCheck: text("failed_check"),
  // 再発防止のタスクを足した時刻。UTC のミリ秒。DB の既定値は付けない。時刻の SSOT は Clock の ports である。
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

// 指示の見直しを、もう知らせたモデルの名前。名前1つにつき1行で、見直しのタスクと同じトランザクションで足す。
// 同じ名前で、もう一度知らせないために持つ。タスクへの外部キーは持たない。タスクを完全に消しても、知らせ済みの名前を残すため。
// 表を足したときに `run_launches` にあった名前は、知らせずに、マイグレーションが入れた。
export const reviewedModels = sqliteTable("reviewed_models", {
  // 起動の記録にある、モデルの完全な名前。
  model: text("model").primaryKey(),
  // 名前を記録した時刻。UTC のミリ秒。DB の既定値は付けない。時刻の SSOT は Clock の ports である。
  recordedAt: integer("recorded_at", { mode: "timestamp_ms" }).notNull(),
});

// ファクトリーが足した、監査(`source` が `audit` のタスク)が見直す、マージされた PR。監査1つにつき1行で、タスクと同じトランザクションで足す。
// 同じ PR を、もう一度監査しないことと、1日に抜き取った数を数えるために持つ。タスクを完全に消すときに、この行も消す。
export const audits = sqliteTable(
  "audits",
  {
    // 監査のタスク。主キーの索引が、外部キーの子の列の索引を兼ねる。ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    workItemId: text("work_item_id")
      .primaryKey()
      .references(() => workItems.id),
    // 見直す PR を作った実行。外部キーにしない。PR を作ったタスクを、先に完全に消しても、監査は残るため。
    runId: text("run_id").notNull(),
    // 見直すマージのコミット。足した時点の `runs.merge_commit_sha` を写す。
    mergeCommitSha: text("merge_commit_sha").notNull(),
    // 監査を足した時刻。UTC のミリ秒。DB の既定値は付けない。時刻の SSOT は Clock の ports である。
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    // 報告の指摘のうち、提案を読めなかった数。報告が確定するたびに、書き直す。
    // 既定値 0 を DB に持たせるのは、行のある表に NOT NULL の列を、1つのマイグレーションで足すため。まだ報告がない監査は 0 である。
    unreadableProposalCount: integer("unreadable_proposal_count")
      .notNull()
      .default(0),
    // 監査を足した理由。値は domain が決める(`AUDIT_BASES`)。CHECK を付けず、読み戻すときに弾く(docs/development/database.md の「列と制約の決まり」)。
    // 1日に抜き取った数に数えるのは、`sample` の行だけである。
    // 既定値 `sample` を DB に持たせるのは、行のある表に NOT NULL の列を、1つのマイグレーションで足すため。前からある行は、抜き取りの監査である。
    basis: text("basis").notNull().default("sample"),
  },
  (table) => [
    // 1つの PR(実行)の監査は、1つまでにする。ユースケースが先に確かめるので、この制約に当たるのは、確かめをすり抜けた書き込みだけである。
    // 探す問い合わせの索引も兼ねる。
    uniqueIndex("audits_run_id_unique").on(table.runId),
  ],
);

// 監査の指摘が挙げた、ファクトリーの提案。同じ直し方を、何回の監査が挙げたかを数えるための台帳である。
// 案1つにつき1行。番号は、表示用の通し番号で、1 から振り、再び使わない(AUTOINCREMENT)。
// 案は、タスクと別に残す。監査のタスクを完全に消しても、案は消さない。数えた記録(`audit_proposal_sightings`)だけが消える。
export const auditProposals = sqliteTable("audit_proposals", {
  number: integer("number").primaryKey({ autoIncrement: true }),
  // 整えた、1行の題。長さの上限と整え方は domain が決める(`normalizeProposalTitle`)。
  title: text("title").notNull(),
  // 案を作った指摘が答えた、防げた段の語。値は domain が決める(`AUDIT_PREVENTABLE_STAGES`)。CHECK を付けない。
  stage: text("stage").notNull(),
  // 扱い(`open`、`dismissed`)。値は domain が決める(`AUDIT_PROPOSAL_TREATMENTS`)。CHECK を付けない(docs/development/database.md の「列と制約の決まり」)。
  treatment: text("treatment").notNull(),
  // 案を作った時刻。UTC のミリ秒。DB の既定値は付けない。
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

// 監査の報告の指摘1件が、提案に当たった記録。同じ監査の同じ指摘は、1行である。
// 監査の報告が確定するたびに、その監査の行を消して書き直す。続きの実行とやり直しで、同じ指摘を二重に数えないため。
// タスクを完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const auditProposalSightings = sqliteTable(
  "audit_proposal_sightings",
  {
    // 監査のタスク。ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    workItemId: text("work_item_id")
      .notNull()
      .references(() => workItems.id),
    // 報告の指摘の、並びの中の位置。0 から。
    findingIndex: integer("finding_index").notNull(),
    proposalNumber: integer("proposal_number")
      .notNull()
      .references(() => auditProposals.number),
    // 指摘の重さと、直す所。値は domain が決める(`AUDIT_SEVERITIES`、`AUDIT_FIX_TARGETS`)。CHECK を付けない。
    severity: text("severity").notNull(),
    fixTarget: text("fix_target").notNull(),
    // 指摘が答えた、気づけた観点。値は domain が決める(`REVIEW_ASPECTS`)。CHECK を付けない。NULL なら、記録がない(観点を頼む前の監査か、どれにも当たらない指摘)。
    aspect: text("aspect"),
    // 報告が確定した時刻。UTC のミリ秒。DB の既定値は付けない。
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.workItemId, table.findingIndex] }),
    // 外部キーの子の列に索引を置く。案ごとの数え方が、表を総なめにしないため。タスクの側は、主キーの先頭が兼ねる。
    index("audit_proposal_sightings_proposal_number_idx").on(
      table.proposalNumber,
    ),
  ],
);

// 提案から足したタスクの、結び。ファクトリーが案から足したときに、タスクと同じトランザクションで1行書く。
// 1つの案に、結んだタスクは何件でもある。案の状態は、いちばん新しく結んだタスクから決める(`standingOf`)。
// タスクを完全に消すときは、結果を案の側へ写してから、この表の行を消す(docs/development/database.md の「削除」)。案は消さない。
export const auditProposalWorkItems = sqliteTable(
  "audit_proposal_work_items",
  {
    // 足したタスク。主キーの索引が、外部キーの子の列の索引を兼ねる。ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    workItemId: text("work_item_id")
      .primaryKey()
      .references(() => workItems.id),
    proposalNumber: integer("proposal_number")
      .notNull()
      .references(() => auditProposals.number),
    // 足した時刻。UTC のミリ秒。DB の既定値は付けない。タスクの登録日時と同じにする。
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    // 外部キーの子の列に索引を置く。案ごとに、結んだタスクを探す問い合わせが、表を総なめにしないため。
    index("audit_proposal_work_items_proposal_number_idx").on(
      table.proposalNumber,
    ),
  ],
);

// gh で読んだ、登録の候補の一覧。`id` が常に 1 の1行だけを持つ。読み直すたびに、行を丸ごと置き換える。
// 中身は、候補の並び(ID、正式な名前、非公開か)の JSON 文字列。読み戻すときに zod で形を確かめる。
// 候補が0件でも、読んだ時刻を覚えるために行を書く。
export const repositoryCandidateCache = sqliteTable(
  "repository_candidate_cache",
  {
    id: integer("id").primaryKey(),
    // 読んだ時刻。UTC のミリ秒。DB の既定値は付けない。
    fetchedAt: integer("fetched_at", { mode: "timestamp_ms" }).notNull(),
    items: text("items").notNull(),
  },
);

// ファクトリー全体の設定。`id` が常に 1 の1行だけを持つ。行がなければ既定値として扱う(domain の `DEFAULT_FACTORY_SETTINGS`)。
export const factorySettings = sqliteTable("factory_settings", {
  id: integer("id").primaryKey(),
  autoRun: integer("auto_run", { mode: "boolean" }).notNull(),
  // 既定値 true を DB に持たせるのは、行のある表に NOT NULL の列を、1つのマイグレーションで足すため。
  keepAwake: integer("keep_awake", { mode: "boolean" }).notNull().default(true),
  // 既定値 false を DB に持たせるのは、`keepAwake` と同じ理由。domain の `DEFAULT_FACTORY_SETTINGS` と揃える。
  issueIntake: integer("issue_intake", { mode: "boolean" })
    .notNull()
    .default(false),
  // 既定値 false を DB に持たせるのは、`keepAwake` と同じ理由。domain の `DEFAULT_FACTORY_SETTINGS` と揃える。
  pullRequestReview: integer("pull_request_review", { mode: "boolean" })
    .notNull()
    .default(false),
  // 既定値を DB に持たせるのは、`keepAwake` と同じ理由。domain の `DEFAULT_FACTORY_SETTINGS` と揃える。
  pullRequestReviewPosting: integer("pull_request_review_posting", {
    mode: "boolean",
  })
    .notNull()
    .default(false),
  // 値は domain が決め(`ReviewDraft`)、CHECK を付けない。
  reviewDraft: text("review_draft").notNull().default("others"),
  // 既定値 true を DB に持たせるのは、`keepAwake` と同じ理由。domain の `DEFAULT_FACTORY_SETTINGS` と揃える。
  reviewFindingFix: integer("review_finding_fix", { mode: "boolean" })
    .notNull()
    .default(true),
  // 既定値 false を DB に持たせるのは、`keepAwake` と同じ理由。domain の `DEFAULT_FACTORY_SETTINGS` と揃える。
  prePrReview: integer("pre_pr_review", { mode: "boolean" })
    .notNull()
    .default(false),
  // 既定値 false を DB に持たせるのは、`keepAwake` と同じ理由。domain の `DEFAULT_FACTORY_SETTINGS` と揃える。
  mergedAudit: integer("merged_audit", { mode: "boolean" })
    .notNull()
    .default(false),
  // 既定値 true を DB に持たせるのは、`keepAwake` と同じ理由。domain の `DEFAULT_FACTORY_SETTINGS` と揃える。
  mcpDocumentApproval: integer("mcp_document_approval", { mode: "boolean" })
    .notNull()
    .default(true),
  // 既定値 true を DB に持たせるのは、`keepAwake` と同じ理由。domain の `DEFAULT_FACTORY_SETTINGS` と揃える。
  mcpResultAnswers: integer("mcp_result_answers", { mode: "boolean" })
    .notNull()
    .default(true),
  // 既定値 true を DB に持たせるのは、`keepAwake` と同じ理由。domain の `DEFAULT_FACTORY_SETTINGS` と揃える。
  mcpWorkRequests: integer("mcp_work_requests", { mode: "boolean" })
    .notNull()
    .default(true),
  // 既定値 true を DB に持たせるのは、`keepAwake` と同じ理由。domain の `DEFAULT_FACTORY_SETTINGS` と揃える。
  mcpGithubWrites: integer("mcp_github_writes", { mode: "boolean" })
    .notNull()
    .default(true),
  // 既定値 false を DB に持たせるのは、`keepAwake` と同じ理由。domain の `DEFAULT_FACTORY_SETTINGS` と揃える。
  mcpWorkflowApproval: integer("mcp_workflow_approval", { mode: "boolean" })
    .notNull()
    .default(false),
  // 既定値 false を DB に持たせるのは、`keepAwake` と同じ理由。domain の `DEFAULT_FACTORY_SETTINGS` と揃える。
  autoUpdate: integer("auto_update", { mode: "boolean" })
    .notNull()
    .default(false),
  // 自動の更新の間に空ける時間。値は domain が決め(`AUTO_UPDATE_INTERVAL_HOURS`)、CHECK を付けない。
  // 既定値 3 を DB に持たせるのは、`keepAwake` と同じ理由。domain の `DEFAULT_FACTORY_SETTINGS` と揃える。
  autoUpdateIntervalHours: integer("auto_update_interval_hours")
    .notNull()
    .default(3),
  timeLimitMinutes: integer("time_limit_minutes").notNull(),
  budgetUsd: real("budget_usd").notNull(),
  usageThresholdPercent: integer("usage_threshold_percent").notNull(),
  // 既定値 90 を DB に持たせるのは、`keepAwake` と同じ理由。domain の `DEFAULT_FACTORY_SETTINGS` と揃える。
  weeklyUsageThresholdPercent: integer("weekly_usage_threshold_percent")
    .notNull()
    .default(90),
  reviewBacklogLimit: integer("review_backlog_limit").notNull(),
  // 同時に進める実行の数。値は domain が決め(`PARALLEL_RUNS`)、CHECK を付けない。
  // 既定値 1 を DB に持たせるのは、`keepAwake` と同じ理由。domain の `DEFAULT_FACTORY_SETTINGS` と揃える。
  parallelRuns: integer("parallel_runs").notNull().default(1),
  // 同じリポジトリで同時に PR を書く実行の数。値は domain が決め(`PARALLEL_WRITES`)、CHECK を付けない。
  // 既定値 1 を DB に持たせるのは、`keepAwake` と同じ理由。domain の `DEFAULT_FACTORY_SETTINGS` と揃える。
  parallelWrites: integer("parallel_writes").notNull().default(1),
  // 同時に VM を使う実行の数。値は domain が決め(`PARALLEL_DOCKER_RUNS`)、CHECK を付けない。
  // 既定値 1 を DB に持たせるのは、`keepAwake` と同じ理由。domain の `DEFAULT_FACTORY_SETTINGS` と揃える。
  parallelDockerRuns: integer("parallel_docker_runs").notNull().default(1),
  // 中止したタスクの作業のフォルダを残す日数。値は domain が決め(`CANCELED_WORK_DAYS`)、CHECK を付けない。
  // 既定値 30 を DB に持たせるのは、`keepAwake` と同じ理由。domain の `DEFAULT_FACTORY_SETTINGS` と揃える。
  canceledWorkDays: integer("canceled_work_days").notNull().default(30),
  // 既定値 'afk' を DB に持たせるのは、`keepAwake` と同じ理由。domain の `DEFAULT_FACTORY_SETTINGS` と揃える。
  issueLabelPrefix: text("issue_label_prefix").notNull().default("afk"),
  // 提案から作るタスクの行き先。2つとも NULL か、2つとも値を持つ。NULL は、作らないこと。
  // 外部キーにしない。プロダクトを完全に消すか、リポジトリを外した後も、値は残り、使う場面で行き先がないものとして扱うため。
  // 既定値の NULL が既存の行にも入るので、`keepAwake` のような DB の既定値は要らない。
  auditItemProductId: text("audit_item_product_id"),
  auditItemRepository: text("audit_item_repository"),
  // 起動に渡すモデルの別名と effort。NULL は、渡さないこと(目的ごとの列なら、基本と同じ)。
  // effort の目的ごとの列は、レビューだけが持つ。
  // 値は domain が決め(`AGENT_MODEL_ALIASES`、`AGENT_EFFORTS`)、CHECK を付けない。
  // 既定値の NULL が既存の行にも入るので、`keepAwake` のような DB の既定値は要らない。
  agentModel: text("agent_model"),
  agentEffort: text("agent_effort"),
  reviewEffort: text("review_effort"),
  planModel: text("plan_model"),
  reviewModel: text("review_model"),
  textModel: text("text_model"),
  readinessModel: text("readiness_model"),
  // コミットの署名。整えた後の値で、複数行になりうる。決まりは domain が持ち(`commit-signature.ts`)、CHECK を付けない。
  // DB の既定値は、この列を足す前からある行に入れた値で、製品の前の名前のままである。新しい行は、いつも全部の値を書くので、使われない。
  commitSignature: text("commit_signature")
    .notNull()
    .default("Co-Authored-By: afk-factory <noreply@afk-factory.invalid>"),
  // 工程ごとの上限と、回数と件数の上限のうち、既定と違う項目だけの JSON 文字列。すべて既定なら NULL。
  // 項目と既定は domain が決める(`limit-overrides.ts`)。知らない項目は、読むときに無視する。
  limitOverrides: text("limit_overrides"),
});

// 設定の変更の履歴。追記だけで、書き換えも消しもしない。
// 設定を書くのと同じトランザクションで、変わった項目ごとに1行足す。
// 外部キーを付けない。プロダクトとリポジトリの行を完全に消した後も、履歴は残すため。
export const settingChanges = sqliteTable(
  "setting_changes",
  {
    // 足した順の通し番号。同じ時刻の変更でも、順を崩さないため。消した番号を使い直さない。
    id: integer("id").primaryKey({ autoIncrement: true }),
    // 変えたものの範囲、変えた者、入口は、CHECK を付けない。値は domain が決める(`setting-change.ts`)。
    scope: text("scope").notNull(),
    // 変えたものの ID。ファクトリー全体の設定なら NULL。
    targetId: text("target_id"),
    // 変えた時点のプロダクトの名前か `owner/name`。ファクトリー全体の設定なら NULL。
    targetLabel: text("target_label"),
    // 変えた設定の項目名か、操作の名前。
    key: text("key").notNull(),
    // 変える前と後の値の JSON 文字列。なかったときと、なくなったときは NULL。
    before: text("before"),
    after: text("after"),
    // 変えた時刻。UTC のミリ秒。DB の既定値は付けない。
    changedAt: integer("changed_at", { mode: "timestamp_ms" }).notNull(),
    actor: text("actor").notNull(),
    entry: text("entry").notNull(),
  },
  (table) => [
    // 期間で絞り、新しい順に件数を区切って読む。表を総なめにしないため。
    index("setting_changes_changed_at_idx").on(table.changedAt),
  ],
);

// 離席の記録。1離席につき1行で、始めるときに足し、終えるときに終わりの列を書く。
// 開いた行(`ended_at` が NULL)は、たかだか1つである。DB の部分一意索引が守る。
// タスクと実行の ID は、JSON の文字列で持ち、外部キーにしない。タスクを完全に消した後も、離席の記録は残し、要約から落とす。
export const awayPeriods = sqliteTable(
  "away_periods",
  {
    // 離席の ID。UUID v7。
    id: text("id").primaryKey(),
    // 離席を始めた時刻。UTC のミリ秒。DB の既定値は付けない。時刻の SSOT は Clock の ports である。
    startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
    // 始めたときのサーバーの版。版の差を、お知らせに出すために持つ。版が分からないサーバーは NULL。
    startTag: text("start_tag"),
    startCommit: text("start_commit"),
    // 始めたときの `work_item_status_changes` の最大の ID。履歴がなければ 0。これより後の ID の行が、離席の間の移り変わりである。
    firstChangeId: integer("first_change_id").notNull(),
    // 離席が自動進行を入れたときの、`setting_changes` の行の ID。入れていなければ NULL(もともと入っていた)。
    // 終えるとき、`key` が `autoRun` の最新の行がこの ID なら、切に戻す。違えば、人が操作したので触らない。
    autoRunChangeId: integer("auto_run_change_id"),
    // 始めたときに、人の番だったタスクの ID の JSON 配列。離席の間に番になったタスクを決めるために持つ。
    turnsAtStart: text("turns_at_start").notNull(),
    // 始めたときに終わっていなかった実行の、ID と費用(米ドル)の JSON オブジェクト。離席の間の費用を、差で出すために持つ。
    costsAtStart: text("costs_at_start").notNull(),
    // 終えた時刻。UTC のミリ秒。NULL なら、離席が続いている。
    endedAt: integer("ended_at", { mode: "timestamp_ms" }),
    // 終えたときの `work_item_status_changes` の最大の ID。終えるまでは NULL。
    lastChangeId: integer("last_change_id"),
    // 終えたときのサーバーの版。
    endTag: text("end_tag"),
    endCommit: text("end_commit"),
    // 終えたときに、人の番だったタスクと、その時刻の JSON 配列。並びは、要約の並びである。終えるまでは NULL。
    turns: text("turns"),
    // 離席の期間にファクトリーが作業した時間(ミリ秒)。終えるまでは NULL。
    workMs: integer("work_ms"),
    // 離席の期間の費用(米ドル)。終えるまでは NULL。
    costUsd: real("cost_usd"),
    // 離席の期間に、利用の上限で実行が止まっていた時間(ミリ秒)。終えるまでは NULL。
    limitedMs: integer("limited_ms"),
    // 離席の間に流れた点検の、結果ごとの件数の JSON 配列。例: `[{"outcome":"passed","count":2}]`
    // 結果の行は件数を超えると消えるので、要約を開き直しても合うよう、終えるときに数えて残す。
    // 終えるまでと、1件も流れなかった離席と、前のタスクを待った回(`previous_open`)だけだった離席は NULL。
    // 終えるときに結果を読めなかった離席と、この列のない版で終えた離席も NULL。
    scheduledChecks: text("scheduled_checks"),
  },
  (table) => [
    // 開いた行を、たかだか1つにする。式の索引なので、すべての開いた行が同じ値(1)を持ち、2つ目は断られる。
    // where に値を埋め込まない。drizzle-kit は SQL の文だけを取り、埋め込んだ値を捨てるため。
    uniqueIndex("away_periods_open_unique")
      .on(sql`(1)`)
      .where(isNull(table.endedAt)),
    // 最後に終えた離席を、終えた時刻の新しい順で引く。
    index("away_periods_ended_at_idx").on(table.endedAt),
  ],
);

// タスクの分割。人が、分ける案のある設計を承認して、タスクをサブタスクに分けたことを残す。
// 親ごとに1行である。親はサブタスクがすべて完了するのを待つ(`awaiting_children`)。
// タスクを完全に消すときは、先にこの表とサブタスクの表の行を消す(docs/development/database.md の「削除」)。
export const workItemSplits = sqliteTable(
  "work_item_splits",
  {
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    // 主キーなので、外部キーの子の列の索引を兼ねる。
    parentId: text("parent_id")
      .primaryKey()
      .references(() => workItems.id),
    // 分ける案を書いた設計の実行。承認した設計は、この実行の設計の行(`run_designs`)にある。
    runId: text("run_id")
      .notNull()
      .references(() => runs.id),
    // 人が承認したときに見ていた設計の指紋。設計の行の `approved_digest` と同じ値である。
    approvedDigest: text("approved_digest").notNull(),
    // 分けた時刻。UTC のミリ秒。
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("work_item_splits_run_id_idx").on(table.runId)],
);

// 分割のサブタスク。分けたときに足したサブタスクごとに1行である。
export const workItemSplitChildren = sqliteTable(
  "work_item_split_children",
  {
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    // 主キーなので、外部キーの子の列の索引を兼ねる。子は、1つの親にだけ属する。
    childId: text("child_id")
      .primaryKey()
      .references(() => workItems.id),
    parentId: text("parent_id")
      .notNull()
      .references(() => workItemSplits.parentId),
    // サブタスクの順番。分ける案の `order` で、親の中で1から n まで1つずつ持つ。
    order: integer("order").notNull(),
    // サブタスクの着手を止める、前のサブタスク(ブロック元)の順番の JSON の配列。形は domain の `DesignChild` の `dependsOn` で、読み戻すときに確かめる。
    dependsOn: text("depends_on").notNull(),
    // サブタスクが受け持つ、要件の受け入れ条件の番号の JSON の配列。1から数える。
    criteria: text("criteria").notNull(),
    // サブタスクが PR 前のレビューに着いたときの、変更の起点と先頭のコミット。2つは一緒に書く。着いていなければ、どちらも NULL。
    arrivedBaseSha: text("arrived_base_sha"),
    arrivedHeadSha: text("arrived_head_sha"),
  },
  (table) => [
    index("work_item_split_children_parent_id_idx").on(table.parentId),
  ],
);

// 人が決めた、点検の流し方。登録(リポジトリの設定のファイル)1つにつき、1行である。
// 登録そのものは持たない。持つのは、名前と、人が認めたコマンドの全文だけである。
export const scheduledChecks = sqliteTable(
  "scheduled_checks",
  {
    id: text("id").primaryKey(),
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    productId: text("product_id")
      .notNull()
      .references(() => products.id),
    repositoryId: text("repository_id")
      .notNull()
      .references(() => repositories.id),
    name: text("name").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull(),
    approvedCommand: text("approved_command").notNull(),
    // 間隔の語と、曜日、日、時刻の範囲は domain が決める。CHECK を付けない。
    cadence: text("cadence").notNull(),
    // 日曜を 0 とする。毎週でなければ NULL。
    weekday: integer("weekday"),
    // 毎月でなければ NULL。
    monthDay: integer("month_day"),
    // この Mac の時間帯の、0時からの分。
    minuteOfDay: integer("minute_of_day").notNull(),
    passGhLogin: integer("pass_gh_login", { mode: "boolean" }).notNull(),
    // 次に流す時刻。UTC のミリ秒。流さない(`enabled` が偽)なら NULL。
    nextDueAt: integer("next_due_at", { mode: "timestamp_ms" }),
    // ここから下は、流す側が書く。切にするときは、流し方の側が消す。
    // `blocked_by` の語は domain の一覧(`scheduled-check-round.ts`)が決める。CHECK を付けない。
    requestedAt: integer("requested_at", { mode: "timestamp_ms" }),
    // 既定のブランチの CI が落ちて、この点検を早めたときの、先頭のコミットの SHA。同じコミットで、重ねて早めないために持つ。
    ciFailureSha: text("ci_failure_sha"),
    retryAt: integer("retry_at", { mode: "timestamp_ms" }),
    networkAttempts: integer("network_attempts").notNull().default(0),
    runningAttemptId: text("running_attempt_id"),
    runningSince: integer("running_since", { mode: "timestamp_ms" }),
    interruptions: integer("interruptions").notNull().default(0),
    unverifiedRounds: integer("unverified_rounds").notNull().default(0),
    blockedBy: text("blocked_by"),
    blockedSince: integer("blocked_since", { mode: "timestamp_ms" }),
    // まだ終わっていない予定の、結果の行(`scheduled_check_results.id`)。流し直しは、この行を書き換える。NULL なら、次の結果は新しい行にする。
    // 外部キーを付けない。指す行がなければ、新しい行を足す。
    openResultId: integer("open_result_id"),
  },
  (table) => [
    // 先頭の列なので、外部キーの子の列(`repository_id`)の索引を兼ねる。
    unique("scheduled_checks_repository_name_unique").on(
      table.repositoryId,
      table.name,
    ),
    index("scheduled_checks_product_id_idx").on(table.productId),
  ],
);

// 流している間か、フォルダを消し終える前に、流し方の行が消えた回。フォルダとブランチを消し終えたら、行を消す。
// リポジトリの行が消えた後も残すので、外部キーを付けない。
export const scheduledCheckCleanups = sqliteTable("scheduled_check_cleanups", {
  attemptId: text("attempt_id").primaryKey(),
  // 流し方の行を消したときの、リポジトリの正式な表記(owner/name)。
  repository: text("repository").notNull(),
});

// 点検が見つけた問題。足したタスク1つにつき、1行である。前と同じ問題かと、前のタスクが終わったかを確かめるために残す。
// 流し方の行ではなく、登録(リポジトリと名前)に結ぶ。流し方を消して決め直しても、同じ登録のタスクを重ねて足さないため。
export const scheduledCheckProblems = sqliteTable(
  "scheduled_check_problems",
  {
    id: text("id").primaryKey(),
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    // リポジトリを外した後は NULL。同じプロダクトに登録し直すか、残した行が同じリポジトリだと分かると、その行に結び直す。
    repositoryId: text("repository_id").references(() => repositories.id),
    // リポジトリを外した後の、同じリポジトリの行を見分ける値。登録している間は、3つとも NULL。
    // GitHub の ID は、持たずに外した行では、外した後も NULL。
    formerProductId: text("former_product_id").references(() => products.id),
    formerGithubId: text("former_github_id"),
    formerFullName: text("former_full_name"),
    // 登録の名前。
    name: text("name").notNull(),
    // 足したタスク。人が見送ったタスクを完全に消した後は NULL。
    workItemId: text("work_item_id").references(() => workItems.id),
    // 比べる文(domain の `comparableProblem`)の SHA-256。出力そのものは残さない。
    fingerprint: text("fingerprint").notNull(),
    addedAt: integer("added_at", { mode: "timestamp_ms" }).notNull(),
    // 足した後に、点検が初めて成功した時刻。まだなら NULL。
    resolvedAt: integer("resolved_at", { mode: "timestamp_ms" }),
  },
  (table) => [
    index("scheduled_check_problems_repository_name_idx").on(
      table.repositoryId,
      table.name,
    ),
    index("scheduled_check_problems_work_item_id_idx").on(table.workItemId),
    index("scheduled_check_problems_former_product_id_idx").on(
      table.formerProductId,
    ),
  ],
);

// 点検の結果の履歴。1つの予定につき1行で、流し直しは同じ行を書き換える。古い行は、回を終えるときと、離席を終えるときに消す。
// 流し方の行ではなく、登録(リポジトリと名前)に結ぶ。流し方を消して「元に戻す」と、流し方の ID が変わるため。
// コマンドの出力は持たない。
export const scheduledCheckResults = sqliteTable(
  "scheduled_check_results",
  {
    // 新しい順の鍵。消した番号を使い直さないので、`open_result_id` が、別の行を指すことはない。
    id: integer("id").primaryKey({ autoIncrement: true }),
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    repositoryId: text("repository_id")
      .notNull()
      .references(() => repositories.id),
    // 登録の名前。
    name: text("name").notNull(),
    // 語は domain の一覧(`scheduled-check-round.ts`)が決める。CHECK を付けない。
    outcome: text("outcome").notNull(),
    // 動かせなかった訳。ほかの結果では NULL。語は `scheduled-check-failure.ts` が決める。
    reason: text("reason"),
    finishedAt: integer("finished_at", { mode: "timestamp_ms" }).notNull(),
    // 足したタスク。足していないか、タスクを完全に消した後は NULL。
    workItemId: text("work_item_id").references(() => workItems.id),
  },
  (table) => [
    index("scheduled_check_results_repository_name_idx").on(
      table.repositoryId,
      table.name,
    ),
    index("scheduled_check_results_work_item_id_idx").on(table.workItemId),
  ],
);

// タスクに付けた画像。中身も DB に置く。タスクと1つのトランザクションで書き、DB の退避だけで画像も戻るようにするため。
// 書くのはタスクを足す処理だけ、消すのは1枚を外す操作と完全な削除だけである。書き換えない。
export const workItemImages = sqliteTable(
  "work_item_images",
  {
    id: text("id").primaryKey(),
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    workItemId: text("work_item_id")
      .notNull()
      .references(() => workItems.id),
    // 付けた順。0 から振る。外した画像の番号は詰めない。
    position: integer("position").notNull(),
    // 中身の先頭のバイトから決めた形式。値は domain が決める(`work-item-image.ts`)。CHECK を付けない。
    mediaType: text("media_type").notNull(),
    byteSize: integer("byte_size").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    // Issue の画像の住所。問い合わせの部分は除く。画面から付けた画像は NULL。
    sourceUrl: text("source_url"),
    // 最後の列に置く。SQLite は、後ろの列を読まずに済むと、大きな値のページをたどらないため。
    data: blob("data", { mode: "buffer" }).notNull(),
  },
  (table) => [index("work_item_images_work_item_id_idx").on(table.workItemId)],
);

// タスクの説明の要点。説明の長いタスクを足したときと、その文を直したときに、エージェントが、説明を1ページにまとめたもの。
// タスクごとに、いちばん新しい1件だけを持ち、文が変わったら置き換える。まとめられなかったときは、書かない。
// タスクを完全に消すときは、先にこの表の行を消す(docs/development/database.md の「削除」)。
export const workItemOverviews = sqliteTable("work_item_overviews", {
  // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
  // 主キーなので、外部キーの子の列の索引を兼ねる。
  workItemId: text("work_item_id")
    .primaryKey()
    .references(() => workItems.id),
  // 元にしたタイトルと説明の SHA-256(16進)。今の文と違えば、古い要点なので、画面に出さず、まとめ直す。
  textDigest: text("text_digest").notNull(),
  // 要点の JSON 文字列。形は `ItemOverview` である。エージェントが書いた、信頼しない文である。読み戻すときに infrastructure で確かめる。
  overview: text("overview").notNull(),
  // 書いた時刻。UTC のミリ秒。
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

// Issue から取り込めなかった画像の、理由ごとの枚数。
export const workItemImageFailures = sqliteTable(
  "work_item_image_failures",
  {
    // ON DELETE の動作は付けない(docs/development/database.md の「列と制約の決まり」)。
    workItemId: text("work_item_id")
      .notNull()
      .references(() => workItems.id),
    // 理由の名前は domain が決める(`work-item-image.ts`)。CHECK を付けない。
    reason: text("reason").notNull(),
    count: integer("count").notNull(),
  },
  // 主キーの先頭の列が、外部キーの子の列の索引を兼ねる。
  (table) => [primaryKey({ columns: [table.workItemId, table.reason] })],
);

// 内部エラーの件数。1時間ごとに、起きた場所と種類の組につき1行である。同じ組は、`count` に足す。
// 場所と種類の名前は domain の一覧と形(`internal-error.ts`)が決め、読み戻すときに確かめる。CHECK を付けない。例外の文は持たない。
export const internalErrorCounts = sqliteTable(
  "internal_error_counts",
  {
    // 区切りの始まり(正時)。UTC のミリ秒。
    bucketStart: integer("bucket_start", { mode: "timestamp_ms" }).notNull(),
    source: text("source").notNull(),
    kind: text("kind").notNull(),
    count: integer("count").notNull(),
  },
  (table) => [
    // 期間は、主キーの先頭の列の範囲で引く。
    primaryKey({ columns: [table.bucketStart, table.source, table.kind] }),
  ],
);

// 失敗の記録が、いつから揃っているか。記録の種類ごとに1行である。
export const failureRecording = sqliteTable("failure_recording", {
  // 記録の種類。`internal_errors` か `server_starts` である。CHECK を付けない。
  subject: text("subject").primaryKey(),
  since: integer("since", { mode: "timestamp_ms" }).notNull(),
});

// サーバーの起動。待ち受けを始めた起動1回につき1行である。
// 理由と終わり方の名前は domain(`server-start.ts`)が決める。CHECK を付けない。
export const serverStarts = sqliteTable("server_starts", {
  // 足した順。いちばん新しい行は消さないので、消した番号を使い直さない。
  id: integer("id").primaryKey(),
  startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
  pid: integer("pid").notNull(),
  // なぜ起動したか。前の行と、CLI が残した印から、起動のときに決める。
  reason: text("reason").notNull(),
  // サーバーが合図を受けたときに、自分で書く。書かずに終わったら、どちらも NULL。
  endedAt: integer("ended_at", { mode: "timestamp_ms" }),
  endedBy: text("ended_by"),
});

// 内部エラーの急増。1つの急増につき1行で、続いている行(`ended_at` が NULL)は、たかだか1つである。
// 始まりと終わりの決め方は domain(`internal-error-surge.ts`)にある。例外の文も、場所と種類も持たない。
export const internalErrorSurges = sqliteTable(
  "internal_error_surges",
  {
    // 足した順。
    id: integer("id").primaryKey(),
    startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
    // 始まりの境の件数。終わりは、これの半分で決める。ふだんの平均は後で変わるので、始めたときの値を持つ。
    threshold: integer("threshold").notNull(),
    endedAt: integer("ended_at", { mode: "timestamp_ms" }),
  },
  (table) => [
    // 続いている行を、たかだか1つにする。作り方は、`away_periods_open_unique` と同じである。
    uniqueIndex("internal_error_surges_open_unique")
      .on(sql`(1)`)
      .where(isNull(table.endedAt)),
  ],
);

// 登録したデバイス。1台につき1行である。外したら、行を消す。
// 鍵そのものは持たず、ハッシュだけを持つ。DB の退避にも、鍵を残さないためである。
export const phones = sqliteTable("phones", {
  id: text("id").primaryKey(),
  // デバイスの側が書いた名前。信頼しない文として扱う。
  name: text("name").notNull(),
  keyHash: text("key_hash").notNull().unique("phones_key_hash_unique"),
  registeredAt: integer("registered_at", { mode: "timestamp_ms" }).notNull(),
  // 最後に使った時刻。まだ使っていなければ NULL。
  lastUsedAt: integer("last_used_at", { mode: "timestamp_ms" }),
});

// 通知を入れたデバイスの、送り先と、知らせ済みの印。デバイス1台に1行まで。登録を外すと、一緒に消す。
export const phonePushSubscriptions = sqliteTable("phone_push_subscriptions", {
  phoneId: text("phone_id")
    .primaryKey()
    .references(() => phones.id),
  // Apple の配信の住所。
  endpoint: text("endpoint").notNull(),
  // 本文を暗号にするための、デバイスの公開鍵と、共有の値。どちらも base64url。
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  // 知らせ済みにした人の出番の `key` の、JSON の配列。古い順。
  told: text("told").notNull(),
});

// デバイスの入口の持ち主。1行だけ持つ。登録を始めたときに、Tailscale の答えから書く。
export const phoneOwner = sqliteTable("phone_owner", {
  // いつも 1 である。
  id: integer("id").primaryKey(),
  // Tailscale がこの Mac に付けた名前。ポートは含まない。
  host: text("host").notNull(),
  // 持ち主の、Tailscale のログイン名。
  login: text("login").notNull(),
});

// 名前を付けて保存した、タスクを絞る条件。どの端末の画面からも使う。
export const savedFilters = sqliteTable("saved_filters", {
  id: text("id").primaryKey(),
  name: text("name").notNull().unique("saved_filters_name_unique"),
  // 条件の並び(`src/server/domain/work-filter.ts` の `WorkFilter`)の JSON。
  filter: text("filter").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});
