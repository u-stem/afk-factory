import type { ConflictReason } from "@/server/presentation/conflict-reasons";

/** タスクの状態を変える操作。今の状態ではできないことがある。 */
export type ConflictAction =
  | "hold"
  | "release"
  | "pause"
  | "resume"
  | "cancel"
  | "retry"
  | "uncancel"
  | "withdraw";

// タスクを主語にした文の、主語より後ろ。先頭の読点は、主語に続けるときだけ要る。
const REASONS = {
  hold: "今は保留にできません。",
  release: "今は保留を解けません。",
  pause: "今は一時停止できません。",
  resume: "今は再開できません。",
  cancel: "今は中止できません。",
  retry: "今はやり直せません。",
  uncancel: "元に戻せません。",
  withdraw: "今は修正の依頼を取り消せません。",
} as const satisfies Record<ConflictAction, string>;

// 409 の本文から `reason` を取り出す。本文は信頼しない値なので、オブジェクトでなければ理由を持たない。
function reasonOfBody(body: unknown): unknown {
  if (typeof body !== "object" || body === null || !("reason" in body)) {
    return undefined;
  }
  return body.reason;
}

// `key` が表の自前の名前かを答える。`toString` のような継承した名前は、理由ではない。
function isKeyOf<Table extends object>(
  table: Table,
  key: unknown,
): key is keyof Table {
  return typeof key === "string" && Object.hasOwn(table, key);
}

// 409 の本文の理由を、表から引く。表にない理由と、読めない本文は、`fallback` にする。
// 表の名前は、サーバーの `ConflictReason` に `satisfies` で結び付ける。サーバーが名前を変えると、型検査が通らなくなる。
function readConflict<Table extends object, Fallback>(
  table: Table,
  body: unknown,
  fallback: Fallback,
): Table[keyof Table] | Fallback {
  const reason = reasonOfBody(body);
  return isKeyOf(table, reason) ? table[reason] : fallback;
}

const SUBJECT = "このタスクは、";

/**
 * 今の状態ではできなかったときの文。画面のトーストと、CLI の失敗の文が同じ文を使う。
 *
 * @param action できなかった操作。
 * @returns タスクを主語にした1文。
 */
export function conflictText(action: ConflictAction): string {
  return `${SUBJECT}${REASONS[action]}`;
}

/**
 * タスクの名前の後ろに続ける、今の状態ではできなかったことの文。
 *
 * 名前を添えた行(`#4 「…」: …`)では、「このタスクは」が名前と重なるので、主語を除く。
 *
 * @param action できなかった操作。
 * @returns 主語のない文。
 */
export function conflictReason(action: ConflictAction): string {
  return REASONS[action];
}

/**
 * サブタスクに分けたタスクをやり直そうとして、断られたときの文と、次の手。CLI が使う。
 *
 * 画面は、サブタスクに分けた親に「やり直す」を置かない(`withoutSplitRetry`)。中止にした親も同じである。
 * 文に主語の「このタスクは」を付けないのは、タスクの名前を添えた行でも、そのまま読めるためである。
 */
export const SPLIT_NOT_RETRYABLE_TEXTS = {
  text: "サブタスクに分けたタスクはやり直せません。",
  next: "サブタスクをやり直すか、新しいタスクを追加してください。",
} as const;

// サブタスクに分けた親のやり直しを断った、409 の `reason`。
const SPLIT_NOT_RETRYABLE = "split_not_retryable" satisfies ConflictReason;

/**
 * 状態を変える操作の 409 の本文が、サブタスクに分けた親のやり直しを断ったものかを答える。
 *
 * 本文は信頼しない値として扱う。オブジェクトでなければ、理由を持たない。
 *
 * @param body 409 の本文を JSON として読んだ値。読めなければ undefined。
 */
export function isSplitNotRetryable(body: unknown): boolean {
  return reasonOfBody(body) === SPLIT_NOT_RETRYABLE;
}

/**
 * 修正依頼を出す操作が、今の状態では断られた理由。名前は、API の 409 の `reason` と同じ(`docs/development/entries.md` の「409 の本文」)。
 *
 * 取り消す操作の `not_withdrawable` は、ほかの状態の操作と同じく、`conflictText("withdraw")` の文で伝える。
 */
const REQUEST_CONFLICT_TEXTS = {
  not_change_requestable: "このタスクは、今は修正を依頼できません。",
  setup_not_change_requestable: "初期設定のタスクには修正を依頼できません。",
  change_request_full:
    "並んでいる依頼は中身の上限に達しています。実行が始まった後にもう一度依頼してください。",
} as const satisfies Partial<Record<ConflictReason, string>>;

/** 修正依頼を出す操作が、今の状態では断られた理由。 */
export type RequestConflictReason = keyof typeof REQUEST_CONFLICT_TEXTS;

/**
 * 修正依頼を出す操作の 409 の本文から、断られた理由を読む。
 *
 * サーバーが理由を足した後の、古い画面の応答も見分けるため、知らない理由は読まない。
 * 本文は信頼しない値として扱う。JSON として読めても、オブジェクトでなければ(`null` など)、理由を持たない。
 *
 * @param body 409 の本文を JSON として読んだ値。
 * @returns 断られた理由。理由を読めないときは undefined。
 */
export function requestConflictReasonOf(
  body: unknown,
): RequestConflictReason | undefined {
  const reason = reasonOfBody(body);
  return isKeyOf(REQUEST_CONFLICT_TEXTS, reason) ? reason : undefined;
}

/**
 * 修正依頼を出す操作が、今の状態では断られたときの文。ダイアログの保存の操作の近くに出す。
 *
 * @param reason 断られた理由。知らない理由(新しいサーバーが足したもの)は、`undefined` で受け、確認待ちでないタスクと同じ文にする。
 * @returns 1文。
 */
export function requestConflictText(
  reason: RequestConflictReason | undefined,
): string {
  return REQUEST_CONFLICT_TEXTS[reason ?? "not_change_requestable"];
}

/**
 * 衝突の解消を頼む操作が、今の状態では断られた理由。名前は、API の 409 の `reason` と同じ(`docs/development/entries.md` の「409 の本文」)。
 *
 * 衝突の解消の依頼は修正依頼の1つなので、状態の理由は修正依頼と同じ名前で、文だけを頼む操作に合わせる。
 */
const RESOLUTION_CONFLICT_TEXTS = {
  not_conflicting: "PR は既定のブランチと衝突していません。",
  not_change_requestable: "このタスクは、今は衝突の解消を依頼できません。",
  setup_not_change_requestable:
    "初期設定のタスクには衝突の解消を依頼できません。",
  change_request_full:
    "並んでいる依頼は中身の上限に達しています。実行が始まった後にもう一度依頼してください。",
} as const satisfies Partial<Record<ConflictReason, string>>;

/** 衝突の解消を頼む操作が、今の状態では断られた理由。 */
export type ResolutionConflictReason = keyof typeof RESOLUTION_CONFLICT_TEXTS;

/**
 * 衝突の解消を頼む操作の 409 の本文から、断られた理由を読む。
 *
 * 知らない理由は読まない。本文は信頼しない値として扱い、オブジェクトでなければ理由を持たない。
 *
 * @param body 409 の本文を JSON として読んだ値。
 * @returns 断られた理由。理由を読めないときは undefined。
 */
export function resolutionConflictReasonOf(
  body: unknown,
): ResolutionConflictReason | undefined {
  const reason = reasonOfBody(body);
  return isKeyOf(RESOLUTION_CONFLICT_TEXTS, reason) ? reason : undefined;
}

/**
 * 衝突の解消を頼む操作が、今の状態では断られたときの文。画面と CLI が同じ文を使う。
 *
 * @param reason 断られた理由。知らない理由(新しいサーバーが足したもの)は、`undefined` で受け、確認待ちでないタスクと同じ文にする。
 * @returns 1文。
 */
export function resolutionConflictText(
  reason: ResolutionConflictReason | undefined,
): string {
  return RESOLUTION_CONFLICT_TEXTS[reason ?? "not_change_requestable"];
}

/**
 * PR を閉じてやり直す操作と、PR を閉じて中止にする操作が、同じに言う文。各文の意味は、`CLOSE_AND_RETRY_TEXTS` にある。
 *
 * 2つの操作に共通する文は、この一式から読む。どちらかの操作の一式から読むと、もう一方の操作の文に見える。
 */
export const CLOSE_PULL_REQUEST_TEXTS = {
  prChanged: "このタスクの PR は、確認したときから変わっています。",
  closedNotFinished: "PR は閉じましたが、タスクはまだ中止になっていません。",
  closedNotFinishedNext:
    "タスクは次の確認で中止になります。閉じた理由は「状況」タブで選べます。",
  closeFailed: "PR を閉じられませんでした。",
  closeUnconfirmed: "PR を閉じられたか確認できませんでした。",
  closeUnconfirmedNext:
    "GitHub で PR を確認してください。タスクは変えていません。",
  factoryHeld: "更新の準備のため、今は PR を閉じられません。",
  factoryHeldNext:
    "何も変えていません。しばらくしてからもう一度試してください。",
} as const;

/**
 * PR を閉じてやり直す操作が、断られたときと、途中で止まったときの文。画面と CLI が同じ文を使う。
 *
 * 続きの文(`...Next`)は、画面と CLI で同じ、次にすることである。ほかの次の手は、それぞれが書く。
 *
 * - `refused`: 今の状態ではできなかった(確認待ちでない、PR がもう閉じているかマージされている、状態が動いた)。何も閉じていない
 * - `prChanged`: 確かめた PR と、タスクの今の PR が違う。何も閉じていない
 * - `closed`: PR は閉じて、タスクは中止になったが、やり直しが続かなかった。普通の「やり直す」で続けられる
 * - `closedNotFinished`: PR は閉じたが、タスクを中止にできなかった(修正の実行が始まったなど)。タスクは次の PR の確認で追いつく
 * - `closeFailed`: gh が終わりを返し、PR を閉じさせなかった。何も変わっていない
 * - `closeUnconfirmed`: gh が終わりを返さなかった。PR が閉じたかは分からない。タスクは変えていない
 * - `factoryHeld`: 新しい作業の開始を止めている(更新の準備)。PR を閉じる前に断られた。何も変えていない
 */
export const CLOSE_AND_RETRY_TEXTS = {
  ...CLOSE_PULL_REQUEST_TEXTS,
  refused: "このタスクは、今は PR を閉じてやり直せません。",
  closed: "PR は閉じましたが、やり直せませんでした。",
} as const;

/**
 * PR を閉じて中止にする操作が、断られたときと、途中で止まったときの文。画面と CLI が同じ文を使う。
 *
 * 各文の意味は、`CLOSE_AND_RETRY_TEXTS` と同じである。やり直しが続かない場面(`closed`)は、この操作にはない。
 */
export const CLOSE_AND_CANCEL_TEXTS = {
  ...CLOSE_PULL_REQUEST_TEXTS,
  refused: "このタスクは、今は PR を閉じて中止にできません。",
} as const;

/**
 * PR を閉じてやり直す操作の 409 の本文が表す、断られ方。
 *
 * - `refused`: PR を閉じる前に断られた。何も閉じていない
 * - `pr_changed`: PR を閉じる前に、確かめた PR と違うと断られた
 * - `closed_not_finished`: PR を閉じた後に、タスクを中止にできなかった
 * - `closed_not_retryable`: PR を閉じてタスクを中止にした後に、やり直しが断られた
 * - `factory_held`: 新しい作業の開始を止めている(更新の準備)ので、PR を閉じる前に断られた。何も閉じていない
 */
export type CloseAndRetryConflict =
  | "refused"
  | "pr_changed"
  | "closed_not_finished"
  | "closed_not_retryable"
  | "factory_held";

// 断られ方ごとの、サーバーの理由の名前。`refused` は、ここにない理由の既定なので載せない。
const CLOSE_AND_RETRY_REASONS = {
  pr_changed: "pr_changed",
  closed_not_finished: "closed_not_finished",
  not_retryable: "closed_not_retryable",
  factory_held: "factory_held",
} as const satisfies Partial<Record<ConflictReason, CloseAndRetryConflict>>;

/**
 * PR を閉じてやり直す操作の 409 の本文から、断られ方を読む。
 *
 * 知らない理由と、読めない本文は、何も閉じる前に断られたものとして扱う。画面は読み直すので、今の状態が出る。
 *
 * @param body 409 の本文を JSON として読んだ値。信頼しない値として扱い、オブジェクトでなければ、閉じていないとする。
 * @returns 断られ方。
 */
export function closeAndRetryConflictOf(body: unknown): CloseAndRetryConflict {
  return readConflict(CLOSE_AND_RETRY_REASONS, body, "refused");
}

/**
 * PR を閉じて中止にする操作の 409 の本文が表す、断られ方。
 *
 * `CloseAndRetryConflict` から、やり直しが断られたこと(`closed_not_retryable`)を除いたもの。この操作は、やり直さない。
 */
export type CloseAndCancelConflict = Exclude<
  CloseAndRetryConflict,
  "closed_not_retryable"
>;

/**
 * PR を閉じて中止にする操作の 409 の本文から、断られ方を読む。
 *
 * 読み方は、PR を閉じてやり直す操作と同じで、知らない理由は、何も閉じる前に断られたものとして扱う。
 *
 * @param body 409 の本文を JSON として読んだ値。信頼しない値として扱う。
 * @returns 断られ方。
 */
export function closeAndCancelConflictOf(
  body: unknown,
): CloseAndCancelConflict {
  const conflict = closeAndRetryConflictOf(body);
  return conflict === "closed_not_retryable" ? "refused" : conflict;
}

/**
 * PR を閉じてやり直す操作と、閉じて中止にする操作の 503 の本文から、閉じられなかった理由を読む。
 *
 * @param body 503 の本文を JSON として読んだ値。信頼しない値として扱う。
 * @returns `close_failed` は何も変わっていないこと、`close_unconfirmed` は閉じたか分からないこと。読めなければ undefined。
 */
export function closeFailureCodeOf(
  body: unknown,
): "close_failed" | "close_unconfirmed" | undefined {
  if (typeof body !== "object" || body === null || !("code" in body)) {
    return undefined;
  }
  return body.code === "close_failed" || body.code === "close_unconfirmed"
    ? body.code
    : undefined;
}

/**
 * 確認待ちの調査と、マージの後の CI が失敗したタスクを、完了にする操作が、断られたときの文。画面と CLI が同じ文を使う。
 *
 * - `not_confirmable`: 今の状態では完了にできない(確認待ちでも、マージ後の CI の問題でもない、結果がない、状態が動いた)
 * - `run_changed`: 確かめた結果と、タスクの今の結果が違う(調査をやり直した後の新しい結果、修正の実行の後の新しい PR)。新しい結果を、読まずに完了にしないための印である
 */
export const CONFIRM_CONFLICT_TEXTS = {
  not_confirmable: "このタスクは、今は完了にできません。",
  run_changed: "確認した結果から、今の結果が変わっています。",
} as const satisfies Partial<Record<ConflictReason, string>>;

/** 確認待ちの調査を完了にする操作が、断られた理由。 */
export type ConfirmConflict = keyof typeof CONFIRM_CONFLICT_TEXTS;

// `not_confirmable` は、ここにない理由の既定なので載せない。
const CONFIRM_REASONS = {
  run_changed: "run_changed",
} as const satisfies Partial<Record<ConflictReason, ConfirmConflict>>;

/**
 * 確認待ちの調査を完了にする操作の 409 の本文から、断られた理由を読む。
 *
 * 知らない理由と、読めない本文は、`not_confirmable` として扱う。画面は読み直すので、今の状態が出る。
 *
 * @param body 409 の本文を JSON として読んだ値。信頼しない値として扱う。
 * @returns 断られた理由。
 */
export function confirmConflictOf(body: unknown): ConfirmConflict {
  return readConflict(CONFIRM_REASONS, body, "not_confirmable");
}

/**
 * 完了したタスクの、マージした PR の監査を、人が「監査する」で頼む操作が、断られたときの文。画面と CLI が同じ文を使う。
 *
 * - `not_auditable`: 今の状態では頼めない(完了でない、マージされた PR を持たない)
 * - `already_audited`: その PR の監査を、もう足してある
 * - `repository_not_registered`: PR のリポジトリが、生きているプロダクトの、ちょうど1つのリポジトリに当たらない
 * - `records_unreadable`: 監査の頼みに添える記録を読めない。何も足していない
 */
export const AUDIT_REQUEST_CONFLICT_TEXTS = {
  not_auditable: "このタスクの PR は、今は監査できません。",
  already_audited: "このタスクの PR はすでに監査しています。",
  repository_not_registered:
    "PR のリポジトリの登録先を1つに決められないので監査できません。",
  records_unreadable:
    "監査に添える記録を読めなかったので、監査を追加できませんでした。",
} as const satisfies Partial<Record<ConflictReason, string>>;

/** 監査を頼む操作が、断られた理由。 */
export type AuditRequestConflict = keyof typeof AUDIT_REQUEST_CONFLICT_TEXTS;

// `not_auditable` は、ここにない理由の既定なので載せない。
const AUDIT_REQUEST_REASONS = {
  already_audited: "already_audited",
  repository_not_registered: "repository_not_registered",
  records_unreadable: "records_unreadable",
} as const satisfies Partial<Record<ConflictReason, AuditRequestConflict>>;

/**
 * 監査を頼む操作の 409 の本文から、断られた理由を読む。
 *
 * 知らない理由と、読めない本文は、`not_auditable` として扱う。画面は読み直すので、今の状態が出る。
 *
 * @param body 409 の本文を JSON として読んだ値。信頼しない値として扱う。
 * @returns 断られた理由。
 */
export function auditRequestConflictOf(body: unknown): AuditRequestConflict {
  return readConflict(AUDIT_REQUEST_REASONS, body, "not_auditable");
}

/**
 * 入力待ちのタスクを続ける操作が、断られたときの文。画面と CLI が同じ文を使う。
 *
 * - `not_continuable`: 今の状態では続けられない(入力待ちでない、もう答えた)
 * - `input_request_changed`: 画面が見せた止まりと、タスクの今の止まりが違う。見ていない止まりに、答えさせないための印である
 * - `worktree_missing`: 止まった実行の作業のフォルダがない。待っても戻らないので、人がすることまで言う
 */
export const CONTINUE_CONFLICT_TEXTS = {
  not_continuable: "このタスクは、今は続けられません。",
  input_request_changed:
    "入力待ちの中身が変わりました。もう一度確認してください。",
  worktree_missing:
    "作業のフォルダが見つからないため、続けられません。やり直してください。",
} as const satisfies Partial<Record<ConflictReason, string>>;

/** 入力待ちのタスクを続ける操作が、断られた理由。 */
export type ContinueConflict = keyof typeof CONTINUE_CONFLICT_TEXTS;

// `not_continuable` は、ここにない理由の既定なので載せない。
const CONTINUE_REASONS = {
  input_request_changed: "input_request_changed",
  worktree_missing: "worktree_missing",
} as const satisfies Partial<Record<ConflictReason, ContinueConflict>>;

/**
 * 入力待ちのタスクを続ける操作の 409 の本文から、断られた理由を読む。
 *
 * 知らない理由と、読めない本文は、`not_continuable` として扱う。画面は読み直すので、今の状態が出る。
 *
 * @param body 409 の本文を JSON として読んだ値。信頼しない値として扱う。
 * @returns 断られた理由。
 */
export function continueConflictOf(body: unknown): ContinueConflict {
  return readConflict(CONTINUE_REASONS, body, "not_continuable");
}

/** 要件か設計のやり直しか、画面のモックアップの直しが、断られた理由。 */
export type GateRedoConflict = "stale" | "worktree_missing" | "unaffordable";

// `stale` は、ここにない理由の既定なので載せない。
const GATE_REDO_REASONS = {
  worktree_missing: "worktree_missing",
  requirements_unaffordable: "unaffordable",
  design_unaffordable: "unaffordable",
  mockup_unaffordable: "unaffordable",
} as const satisfies Partial<Record<ConflictReason, GateRedoConflict>>;

/**
 * 要件か設計のやり直しと、画面のモックアップの直しの 409 の本文から、断られた理由を読む。
 *
 * サーバーは、足りない上限を、頼むものごとの名前(`requirements_unaffordable`、`design_unaffordable`、`mockup_unaffordable`)で返す。どれも `unaffordable` として読む。
 * 知らない理由と、読めない本文は、`stale` として扱う。画面は読み直すので、今の状態が出る。
 *
 * @param body 409 の本文を JSON として読んだ値。信頼しない値として扱う。
 * @returns 断られた理由。
 */
export function gateRedoConflictOf(body: unknown): GateRedoConflict {
  return readConflict(GATE_REDO_REASONS, body, "stale");
}

/**
 * 入力待ちのタスクを、変更不要で完了にする操作が、断られたときの文。画面と CLI が同じ文を使う。
 *
 * - `not_completable`: 今の状態では完了にできない(入力待ちでない、もう答えた、作業のフォルダがない、作業のフォルダを読めない)
 * - `input_request_changed`: 画面が見せた止まりと、タスクの今の止まりが違う。見ていない止まりを、完了にしないための印である
 * - `work_changed`: 作業のフォルダに、エージェントの変更が残っている。変更を捨てるときは「中止」、生かすときは「続ける」である
 */
export const COMPLETE_NO_CHANGE_CONFLICT_TEXTS = {
  not_completable: "このタスクは、今は変更不要で完了にできません。",
  input_request_changed: CONTINUE_CONFLICT_TEXTS.input_request_changed,
  work_changed:
    "作業のフォルダにエージェントの変更が残っています。変更を破棄するときは「中止」を選んでください。",
} as const satisfies Partial<Record<ConflictReason, string>>;

/**
 * マージの後に残った元の Issue を、閉じるか残すかを選ぶ操作が、断られたときの文。
 *
 * - `issue_not_decidable`: 残っていることの知らせが出ていないか、閉じる予定が進んでいる
 * - `issue_in_other_repository`: PR と違うリポジトリの Issue なので、ファクトリーは閉じない。残すことは選べる
 */
export const LEFTOVER_ISSUE_CONFLICT_TEXTS = {
  issue_not_decidable:
    "このタスクの元の Issue は、今は閉じるか残すかを選べません。",
  issue_in_other_repository:
    "元の Issue は PR と違うリポジトリにあるので、ファクトリーからは閉じられません。",
} as const satisfies Partial<Record<ConflictReason, string>>;

/** マージの後に残った元の Issue を、閉じるか残すかを選ぶ操作が、断られた理由。 */
export type LeftoverIssueConflict = keyof typeof LEFTOVER_ISSUE_CONFLICT_TEXTS;

// `issue_not_decidable` は、ここにない理由の既定なので載せない。
const LEFTOVER_ISSUE_REASONS = {
  issue_in_other_repository: "issue_in_other_repository",
} as const satisfies Partial<Record<ConflictReason, LeftoverIssueConflict>>;

/**
 * マージの後に残った元の Issue を、閉じるか残すかを選ぶ操作の 409 の本文から、断られた理由を読む。
 *
 * 知らない理由と、読めない本文は、`issue_not_decidable` として扱う。
 *
 * @param body 409 の本文を JSON として読んだ値。信頼しない値として扱う。
 * @returns 断られた理由。
 */
export function leftoverIssueConflictOf(body: unknown): LeftoverIssueConflict {
  return readConflict(LEFTOVER_ISSUE_REASONS, body, "issue_not_decidable");
}

/** 入力待ちのタスクを、変更不要で完了にする操作が、断られた理由。 */
export type CompleteNoChangeConflict =
  keyof typeof COMPLETE_NO_CHANGE_CONFLICT_TEXTS;

// `not_completable` は、ここにない理由の既定なので載せない。
const COMPLETE_NO_CHANGE_REASONS = {
  input_request_changed: "input_request_changed",
  work_changed: "work_changed",
} as const satisfies Partial<Record<ConflictReason, CompleteNoChangeConflict>>;

/**
 * 入力待ちのタスクを、変更不要で完了にする操作の 409 の本文から、断られた理由を読む。
 *
 * 知らない理由と、読めない本文は、`not_completable` として扱う。画面は読み直すので、今の状態が出る。
 *
 * @param body 409 の本文を JSON として読んだ値。信頼しない値として扱う。
 * @returns 断られた理由。
 */
export function completeNoChangeConflictOf(
  body: unknown,
): CompleteNoChangeConflict {
  return readConflict(COMPLETE_NO_CHANGE_REASONS, body, "not_completable");
}

/**
 * 投稿していないレビューを、人が「GitHub に投稿する」で頼む操作が、断られたときの文。画面と CLI が同じ文を使う。
 *
 * - `not_postable`: 今の状態では頼めない(確認待ちでない、「PR のレビュー」が切れている、もう投稿を試した、頼める理由で投稿しなかったのではない)
 * - `run_changed`: 確かめた結果と、タスクの今の結果が違う。やり直した後の新しい結果を、読まずに投稿しないための印である
 * - `pull_request_not_open`: PR が閉じられたか、マージされたか、GitHub が返さない
 * - `head_moved`: PR の先頭が、レビューした版から動いた。報告は古い版についての文なので、書かない
 */
export const REVIEW_POST_CONFLICT_TEXTS = {
  not_postable: "このレビューは、今は GitHub に投稿できません。",
  run_changed: "レビューの結果が、確認したときから変わっています。",
  pull_request_not_open: "PR が開いていないので投稿できません。",
  head_moved:
    "PR の先頭がレビューしたコミットから動いたので投稿できません。報告は古いコミットについてのものです。「やり直す」でもう一度レビューできます。",
} as const satisfies Partial<Record<ConflictReason, string>>;

/** 投稿を頼む操作が、断られた理由。 */
export type ReviewPostConflict = keyof typeof REVIEW_POST_CONFLICT_TEXTS;

/** GitHub で PR を読めず、投稿か再レビューを頼めなかったときの文。何も変えていないので、もう一度頼める。 */
export const REVIEW_POST_READ_FAILED_TEXT =
  "GitHub で PR を読めませんでした。もう一度試してください。";

// `not_postable` は、ここにない理由の既定なので載せない。
const REVIEW_POST_REASONS = {
  run_changed: "run_changed",
  pull_request_not_open: "pull_request_not_open",
  head_moved: "head_moved",
} as const satisfies Partial<Record<ConflictReason, ReviewPostConflict>>;

/**
 * 投稿を頼む操作の 409 の本文から、断られた理由を読む。
 *
 * 知らない理由と、読めない本文は、`not_postable` として扱う。画面は読み直すので、今の状態が出る。
 *
 * @param body 409 の本文を JSON として読んだ値。信頼しない値として扱う。
 * @returns 断られた理由。
 */
export function reviewPostConflictOf(body: unknown): ReviewPostConflict {
  return readConflict(REVIEW_POST_REASONS, body, "not_postable");
}

/**
 * 省いた再レビューを、人が「もう一度レビューする」で頼む操作が、断られたときの文。画面と CLI が同じ文を使う。
 *
 * - `not_rereviewable`: 今は頼めない(省いて完了にしたままのタスクでない、もう頼んだ、PR の今のレビューでない)
 * - `rereview_settings_off`: 「PR のレビュー」か「指摘の自動修正」が切れている
 * - `pull_request_not_open`: PR が閉じられたか、マージされたか、GitHub が返さない
 * - `head_moved`: PR の先頭が、修正の実行が push したコミットから、ファクトリーの衝突の解消のほかで動いた
 * - `pull_request_approved`、`auto_merge_enabled`: PR が承認済みか、自動マージが設定されている
 * - `label_missing`、`label_not_yours`、`label_unverified`: レビューを頼んだラベルが、利用者の付けたものとして確かめられない
 */
export const REREVIEW_CONFLICT_TEXTS = {
  not_rereviewable: "このタスクは、今は再レビューを依頼できません。",
  rereview_settings_off:
    "「PR のレビュー」か「指摘の自動修正」が無効なので再レビューを依頼できません。",
  pull_request_not_open: "PR が開いていないので再レビューを依頼できません。",
  head_moved:
    "PR の先頭が修正の push したコミットから動いたので再レビューを依頼できません。",
  pull_request_approved: "PR が承認済みなので再レビューを依頼できません。",
  auto_merge_enabled:
    "PR に自動マージが設定されているので再レビューを依頼できません。",
  label_missing: "PR のラベルが外されているので再レビューを依頼できません。",
  label_not_yours:
    "PR のラベルを付けたのが利用者でないので再レビューを依頼できません。",
  label_unverified:
    "PR のラベルを付けた人を確認できないので再レビューを依頼できません。",
} as const satisfies Partial<Record<ConflictReason, string>>;

/** 再レビューを頼む操作が、断られた理由。 */
export type RereviewConflict = keyof typeof REREVIEW_CONFLICT_TEXTS;

// `not_rereviewable` は、ここにない理由の既定なので載せない。
const REREVIEW_REASONS = {
  rereview_settings_off: "rereview_settings_off",
  pull_request_not_open: "pull_request_not_open",
  head_moved: "head_moved",
  pull_request_approved: "pull_request_approved",
  auto_merge_enabled: "auto_merge_enabled",
  label_missing: "label_missing",
  label_not_yours: "label_not_yours",
  label_unverified: "label_unverified",
} as const satisfies Partial<Record<ConflictReason, RereviewConflict>>;

/**
 * 再レビューを頼む操作の 409 の本文から、断られた理由を読む。
 *
 * 知らない理由と、読めない本文は、`not_rereviewable` として扱う。画面は読み直すので、今の状態が出る。
 *
 * @param body 409 の本文を JSON として読んだ値。信頼しない値として扱う。
 * @returns 断られた理由。
 */
export function rereviewConflictOf(body: unknown): RereviewConflict {
  return readConflict(REREVIEW_REASONS, body, "not_rereviewable");
}

/**
 * 投稿か再レビューを頼む操作の 503 の本文が、GitHub で PR を読めなかったことを言うかを答える。
 *
 * @param body 503 の本文を JSON として読んだ値。信頼しない値として扱う。
 */
export function isReviewPostReadFailed(body: unknown): boolean {
  return (
    typeof body === "object" &&
    body !== null &&
    "code" in body &&
    body.code === "read_failed"
  );
}
